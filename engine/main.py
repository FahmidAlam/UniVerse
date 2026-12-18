
from __future__ import annotations

from contextlib import asynccontextmanager
import gc
import json
import logging
import threading
import time
import uuid
from threading import Thread

import anyio
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

import auth
import distribution
import domain
import job_resume
import job_store
import parse_rendered
import policy_constraints
import preflight
import readiness
import render
import routine_check
import rule_registry
import security_guards
import solver

logger = logging.getLogger("universe.engine.main")


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    # On container boot (including after a Render OOM restart), continue the jobs
    # the last process left unfinished. Runs in the background so health checks
    # stay instant.
    Thread(
        target=_recover_interrupted_jobs,
        name="solver-startup-recovery",
        daemon=True,
    ).start()
    yield


app = FastAPI(title="UniVerse Timetable Engine", version="2.0.0", lifespan=_lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=auth.get_allowed_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Guarantee structured JSON + CORS headers on unexpected 500s so browsers do not report bare Failed to fetch."""
    logger.exception("Unhandled engine error on %s %s", request.method, request.url.path)
    headers: dict[str, str] = {"Vary": "Origin"}
    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    if origin and origin in auth.get_allowed_origins():
        headers["Access-Control-Allow-Origin"] = origin
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal timetable engine error."},
        headers=headers,
    )

#: Longest solve a caller may ask for; a shared free instance needs the headroom.
MAX_TIME_LIMIT_S = 3600.0

JOBS: dict[str, dict] = job_store._MEMORY_JOBS
GENERATE_RATE_LIMITER, PARSE_RATE_LIMITER, SOLVE_CONCURRENCY_GUARD = (
    security_guards.build_default_guards()
)


def _caller_rate_key(request: Request, caller: auth.VerifiedCaller | None) -> str:
    if caller is not None and caller.user_id:
        return f"user:{caller.user_id}"
    host = request.client.host if request.client else "unknown"
    return f"ip:{host}"


def normalize_generation_distribution(file_bytes: bytes, cfg: dict,
                                      source_contract: dict | None = None) -> dict:
    """Bind generation to an immutable source revision before solver input.

    Uploads currently create revision zero in memory. Persisted accepted
    revisions will use this same normalization boundary after Phase 2a storage
    integration, rather than introducing a second spreadsheet parser.
    """
    classes_per_week = cfg.get("classes_per_week")
    schedule_external_cohorts = bool(cfg.get("schedule_external_cohorts", False))
    if source_contract is not None:
        return distribution.normalize_persisted_revision(
            file_bytes, source_contract,
            classes_per_week=classes_per_week,
            schedule_external_cohorts=schedule_external_cohorts)
    draft = distribution.DistributionDraft.create(file_bytes)
    return distribution.normalize(
        draft, classes_per_week=classes_per_week,
        schedule_external_cohorts=schedule_external_cohorts)


def _start_job(job_id: str, *args) -> None:
    """Run a job in the background. The caller already holds the concurrency slot."""
    job_store.mark_job_active(job_id)
    try:
        Thread(target=_run_job, args=(job_id, *args), daemon=True).start()
    except Exception:
        job_store.mark_job_inactive(job_id)
        SOLVE_CONCURRENCY_GUARD.release()
        raise


def _continue_job(
    job_id: str, caller_token: str | None, *, manual: bool = False, start_over: bool = False
) -> job_resume.Claim:
    """Continue an unfinished job from its last saved step, with its own saved input."""
    try:
        SOLVE_CONCURRENCY_GUARD.acquire_or_reject()
    except HTTPException:
        if manual:
            raise
        return job_resume.Claim("busy")
    claimed = job_resume.claim(job_id, token=caller_token, manual=manual, start_over=start_over)
    run = claimed.run
    if run is None:
        SOLVE_CONCURRENCY_GUARD.release()
        return claimed
    job_store.mark_job_active(job_id)
    job_store.get_job(job_id, caller_token=caller_token)  # bring the whole record back into memory
    job_store.update_job(
        job_id,
        {
            "state": "queued",
            "progress": 0.0,
            "outcome": None,
            "raw_status": None,
            "termination_reason": None,
            "proven_infeasible": False,
            "conflicts": [],
            "error": None,
            "structured_terminal": False,
            "can_resume": False,
            "resume_count": run.resume_count,
        },
        caller_token=caller_token,
    )
    _start_job(
        job_id,
        run.file_bytes,
        run.config,
        run.time_limit_s if manual else run.remaining_time_s(),
        run.source_contract,
        caller_token,
        run.semester_label,
        run.checkpoint,
        run.seed,
    )
    return claimed


def _resume_interrupted(job: dict, caller_token: str | None) -> dict | None:
    """`job_store.resume_hook`: what to show for a job whose engine process died."""
    job_id = str(job["job_id"])
    outcome = _continue_job(job_id, caller_token)
    if outcome.status == "claimed":
        return job_store.get_job_status(job_id, caller_token=caller_token)
    if outcome.status == "busy":
        waiting = {"phase": "waiting", "label": "Waiting for the engine to pick this routine up again"}
        return {**job, "progress_detail": waiting}
    if outcome.status == "stalled":
        stopped = {
            "state": "failed",
            "progress": 1.0,
            "outcome": "UNKNOWN",
            "raw_status": "ENGINE_RESTARTED",
            "termination_reason": "resume_limit",
            "proven_infeasible": False,
            "can_resume": True,
            "error": (
                f"The engine restarted {job_resume.MAX_STALLED_RESTARTS} times while {outcome.step}. "
                "Everything finished so far is saved. You can resume, or start over."
            ),
        }
        job_store.update_job(job_id, stopped, caller_token=caller_token)
        return {**job, **stopped}
    return None


def _recover_interrupted_jobs() -> None:
    if not job_store.resume_schema_ready():
        job_store.mark_orphaned_jobs_on_startup()
        return
    job_resume.remove_expired_inputs()
    # A job is only taken over once its last heartbeat is old, because the
    # previous process may still be finishing (for example during a deploy).
    pause = min(15.0, job_store.get_stale_job_timeout_s())
    deadline = time.monotonic() + 6 * 3600
    while time.monotonic() < deadline:
        waiting = [
            checked
            for job in job_store.list_interrupted_jobs()
            if not job_store.is_job_locally_active(job["job_id"])
            and (checked := job_store._maybe_mark_orphaned_job(job))["state"] not in ("done", "failed")
            and not job_store.is_job_locally_active(job["job_id"])
        ]
        if not waiting:
            return
        time.sleep(pause)


job_store.resume_hook = _resume_interrupted


def _require_settings(config_override: dict | None) -> None:
    """Never build a routine from the engine's own sample settings."""
    if not config_override:
        raise ValueError("No settings were sent. Generate the routine from the website, which sends them.")


#: The routine was finished but broke a hard rule, so there is no file to download.
OUTCOME_RULE_CHECK_FAILED = "RULE_CHECK_FAILED"


def _failed_checks(validation: dict) -> list[str]:
    """Names of the hard checks a finished routine did not pass."""
    counts = {**validation, **(validation.get("policy_violations") or {})}
    out = []
    for key, value in counts.items():
        rule = rule_registry.rule_for_violation_key(key)
        if rule is not None and isinstance(value, (int, float)) and value > 0 and key != "policy_violation_count":
            out.append(f"{rule.violation_labels[key]}: {int(value)} ({rule.id})")
    return out


def _run_job(
    job_id: str,
    file_bytes: bytes,
    config_override: dict | None,
    time_limit_s: float,
    source_contract: dict | None = None,
    caller_token: str | None = None,
    resolved_semester_label: str | None = None,
    resume_state: dict | None = None,
    seed: int = 1,
) -> None:
    job_store.mark_job_active(job_id)
    stop_heartbeat = threading.Event()

    def _heartbeat_loop() -> None:
        interval = job_store.get_heartbeat_interval_s()
        while not stop_heartbeat.wait(interval):
            job_store.touch_heartbeat(job_id, caller_token=caller_token)

    heartbeat_thread = Thread(
        target=_heartbeat_loop,
        name=f"solver-heartbeat-{job_id}",
        daemon=True,
    )
    heartbeat_thread.start()
    save_step = job_resume.CheckpointWriter(
        job_id, token=caller_token, seq=job_resume.saved_steps(resume_state)
    )
    try:
        job_store.update_job(
            job_id,
            {"state": "ingesting", "progress": 0.08},
            caller_token=caller_token,
            force_remote=True,
        )
        # Config first: the parser needs `weeks_in_term` to turn each
        # offering's whole-term class count into weekly sessions.
        _require_settings(config_override)
        cfg = solver.load_config(override=config_override)
        dataset = normalize_generation_distribution(
            file_bytes, cfg, source_contract=source_contract)
        # Release raw uploaded workbook bytes before CP-SAT allocates search buffers.
        file_bytes = b""
        gc.collect()

        job_store.update_job(
            job_id,
            {"state": "solving", "progress": 0.2},
            caller_token=caller_token,
            force_remote=True,
        )

        def on_progress(value: float, detail: dict | None = None) -> None:
            patch: dict[str, object] = {"progress": round(0.2 + (float(value) * 0.75), 2)}
            if detail is not None:
                patch["progress_detail"] = detail
            job_store.update_job(
                job_id,
                patch,
                caller_token=caller_token,
                force_remote=False,
            )

        result = solver.solve(
            dataset,
            cfg,
            time_limit_s=time_limit_s,
            progress=solver._Progress(on_progress),
            return_outcomes=True,
            checkpoint=save_step,
            resume_state=resume_state,
            seed=seed,
        )
        save_step.flush()

        outcome = result.get("outcome", "OPTIMAL")
        raw_status = result.get("raw_status", outcome)
        termination_reason = result.get("termination_reason", "")
        proven_infeasible = bool(result.get("proven_infeasible", False))
        conflicts = result.get("conflicts", [])
        soft_metrics = result.get("soft_metrics")

        if outcome not in ("OPTIMAL", "FEASIBLE"):
            report_payload = {
                "source_contract": dataset["source_contract"],
                "cohorts": dataset["cohorts"],
                "meta": dataset["meta"],
                "excluded": dataset["excluded"],
                "warnings": dataset["warnings"],
                "offerings": dataset["offerings"],
            }
            # Out of time is not the end: the finished steps stay saved for Resume.
            can_resume = outcome == policy_constraints.OUTCOME_TIME_LIMIT and job_resume.has_input(job_id, token=caller_token)
            if not can_resume:
                job_resume.discard(job_id, token=caller_token)
            job_store.update_job(
                job_id,
                {
                    "state": "failed",
                    "structured_terminal": True,
                    "can_resume": can_resume,
                    "outcome": outcome,
                    "raw_status": raw_status,
                    "termination_reason": termination_reason,
                    "proven_infeasible": proven_infeasible,
                    "conflicts": conflicts,
                    "soft_metrics": soft_metrics,
                    "error": result.get("error") or f"Solver terminated with outcome {outcome}.",
                    "stats": result.get("stats") or {"status": raw_status},
                    "validation": result.get("validation"),
                    "source_contract": dataset["source_contract"],
                    "report": report_payload,
                    "progress": 1.0,
                },
                caller_token=caller_token,
                force_remote=True,
            )
            return

        result["validation"] = {
            **result["validation"],
            "source_contract": dataset["source_contract"],
        }
        if not result["validation"].get("ok"):
            failed = _failed_checks(result["validation"])
            job_resume.discard(job_id, token=caller_token)
            job_store.update_job(
                job_id,
                {
                    "state": "failed",
                    "structured_terminal": True,
                    "can_resume": False,
                    "outcome": OUTCOME_RULE_CHECK_FAILED,
                    "raw_status": raw_status,
                    "termination_reason": "failed_final_check",
                    "proven_infeasible": False,
                    "conflicts": conflicts,
                    "soft_metrics": soft_metrics,
                    "error": "The finished routine breaks a hard rule, so no file was made. "
                    + ("; ".join(failed) + "." if failed else "See the check results."),
                    "stats": result["stats"],
                    "validation": result["validation"],
                    "source_contract": dataset["source_contract"],
                    "progress": 1.0,
                },
                caller_token=caller_token,
                force_remote=True,
            )
            return

        job_store.update_job(
            job_id,
            {"state": "rendering", "progress": 0.97},
            caller_token=caller_token,
            force_remote=True,
        )
        semester_label = render.resolve_semester_label(
            resolved_semester_label
            or (
                (config_override or {}).get("settings", {}).get("semester_label")
                if isinstance((config_override or {}).get("settings"), dict)
                else (config_override or {}).get("semester_label")
            )
            or cfg.get("semester_label")
        )
        xlsx_bytes = render.render_bytes(
            result["rows"], dataset["cohorts"], cfg,
            source_contract=dataset["source_contract"],
            semester_label=semester_label,
            service_rows=result.get("service_rows"))
        storage_path = job_store.save_workbook(
            job_id,
            xlsx_bytes,
            caller_token=caller_token,
        )

        report_payload = {
            "source_contract": dataset["source_contract"],
            "cohorts": dataset["cohorts"],
            "meta": dataset["meta"],
            "excluded": dataset["excluded"],
            "warnings": dataset["warnings"],
            "offerings": dataset["offerings"],
        }
        done_patch: dict[str, object] = {
            "state": "done",
            "progress": 1.0,
            "outcome": outcome,
            "raw_status": raw_status,
            "termination_reason": termination_reason,
            "proven_infeasible": proven_infeasible,
            "conflicts": conflicts,
            "soft_metrics": soft_metrics,
            "rows": result["rows"],
            # Service / non-CSE classes are not drawn on the printed grid, but they
            # occupy real teachers and rooms and must be published so Room
            # Availability and Find Teacher tell the truth.
            "service_rows": result["service_rows"],
            "stats": result["stats"],
            "validation": result["validation"],
            "source_contract": dataset["source_contract"],
            "report": report_payload,
            "semester_label": semester_label,
        }
        if storage_path:
            done_patch["workbook_storage_path"] = storage_path
        job_store.update_job(
            job_id,
            done_patch,
            caller_token=caller_token,
            force_remote=True,
        )
        job_resume.discard(job_id, token=caller_token)
    except job_resume.LeaseLost:
        logger.warning("Job %s was taken over by another engine process; stopping here.", job_id)
    except Exception as e:  # noqa: BLE001 — surface any error to the client
        logger.exception("Job %s stopped", job_id)
        # Wrong input stays wrong; anything else may work on a second try.
        can_resume = not isinstance(e, ValueError) and job_resume.has_input(job_id, token=caller_token)
        if not can_resume:
            job_resume.discard(job_id, token=caller_token)
        job_store.update_job(
            job_id,
            {
                "state": "failed",
                "error": str(e),
                "outcome": "INPUT_ERROR",
                "raw_status": "INPUT_ERROR",
                "termination_reason": "unexpected_exception",
                "proven_infeasible": False,
                "conflicts": [],
                "progress": 1.0,
                "can_resume": can_resume,
            },
            caller_token=caller_token,
            force_remote=True,
        )
    finally:
        stop_heartbeat.set()
        job_store.mark_job_inactive(job_id)
        SOLVE_CONCURRENCY_GUARD.release()
        gc.collect()


@app.get("/")
def health() -> dict:
    return {
        "service": "universe-timetable-engine",
        "version": "2.0.0",
        "ok": True,
        "auth_mode": auth.get_auth_mode(),
    }


@app.post("/api/timetable/parse-rendered-workbook")
async def parse_rendered_workbook_endpoint(
    request: Request,
    file: UploadFile = File(...),
    config: str | None = Form(None),
    subject_titles: str | None = Form(None),
    validation_policy: str | None = Form(None),
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    """Phase 3B strictly non-mutating rendered-workbook parser & validator."""
    PARSE_RATE_LIMITER.check(_caller_rate_key(request, _caller))
    file_bytes = await file.read()
    security_guards.validate_xlsx_upload(file.filename, file_bytes)

    config_obj = None
    if config:
        try:
            config_obj = json.loads(config)
        except json.JSONDecodeError:
            raise HTTPException(status_code=400, detail="config is not valid JSON.")
        if not isinstance(config_obj, dict):
            raise HTTPException(status_code=400, detail="config must be a JSON object.")

    titles_obj = None
    if subject_titles:
        try:
            titles_obj = json.loads(subject_titles)
        except json.JSONDecodeError:
            raise HTTPException(status_code=400, detail="subject_titles is not valid JSON.")
        if not isinstance(titles_obj, dict):
            raise HTTPException(status_code=400, detail="subject_titles must be a JSON object.")

    policy_obj = None
    if validation_policy:
        try:
            policy_obj = json.loads(validation_policy)
        except json.JSONDecodeError:
            raise HTTPException(status_code=400, detail="validation_policy is not valid JSON.")
        if not isinstance(policy_obj, dict):
            raise HTTPException(status_code=400, detail="validation_policy must be a JSON object.")

    def _parse() -> dict:
        parsed = parse_rendered.parse_rendered_workbook(
            file_bytes,
            config=config_obj,
            subject_titles=titles_obj,
            validation_policy=policy_obj,
        )
        routine_check.add_to_upload(parsed, config_obj)
        return parsed

    try:
        return await anyio.to_thread.run_sync(_parse)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _parse_config_policy_snapshot(config_override: dict | None) -> domain.CommitteePolicySnapshot | None:
    if not config_override or "policy_snapshot" not in config_override:
        return None
    raw_snapshot = config_override.get("policy_snapshot")
    if raw_snapshot is None:
        return None
    if not isinstance(raw_snapshot, dict):
        raise HTTPException(status_code=400, detail="config.policy_snapshot must be a JSON object.")
    try:
        return domain.CommitteePolicySnapshot.from_dict(raw_snapshot)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid config.policy_snapshot: {exc}") from exc


@app.post("/api/timetable/validate-policy-readiness")
async def validate_policy_readiness_endpoint(
    request: Request,
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    """Stage 5A (Gate C) strictly non-mutating server preflight validator."""
    PARSE_RATE_LIMITER.check(_caller_rate_key(request, _caller))
    try:
        body = await request.json()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Request body must be valid JSON.") from exc
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Request body must be a JSON object.")
    try:
        return preflight.validate_policy_readiness(body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


MAX_EXPORT_BODY_BYTES = 4 * 1024 * 1024
MAX_EXPORT_ROWS = 5000
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _export_rows(raw: object, cfg: dict) -> list[dict]:
    """The rows of a routine that is already published or being edited, if they are usable."""
    if not isinstance(raw, list) or not raw:
        raise ValueError("There are no classes to export.")
    if len(raw) > MAX_EXPORT_ROWS:
        raise ValueError(f"At most {MAX_EXPORT_ROWS} classes can be exported.")
    days, periods = set(cfg["days"]), {int(p["idx"]) for p in cfg["periods"]}
    rows = []
    for n, item in enumerate(raw, start=1):
        if not isinstance(item, dict):
            raise ValueError(f"Class {n} is not an object.")
        period = item.get("period")
        if isinstance(period, bool) or not isinstance(period, int) or period not in periods:
            raise ValueError(f"Class {n} has a slot that is not in Settings.")
        if item.get("day") not in days:
            raise ValueError(f"Class {n} has a day that is not a teaching day.")
        row = {k: str(item.get(k) or "").strip()[:120] for k in ("batch", "section", "subject_code", "teacher_code", "room")}
        if not row["batch"] or not row["subject_code"]:
            raise ValueError(f"Class {n} needs a batch and a course code.")
        if any(v[:1] in "=+-@" for v in row.values() if v):
            raise ValueError(f"Class {n} starts with a sign that Excel would read as a formula.")
        codes = item.get("teacher_codes")
        row["teacher_codes"] = [str(c).strip()[:20] for c in codes[:10]] if isinstance(codes, list) else []
        rows.append({**row, "day": item["day"], "period": period})
    return rows


@app.post("/api/timetable/export")
async def export_routine(
    request: Request,
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> Response:
    """The routine as it is now, as an Excel file. Nothing is solved or saved."""
    PARSE_RATE_LIMITER.check(_caller_rate_key(request, _caller))
    body = await _routine_body(request)

    def _render() -> tuple[bytes, str]:
        config_override = body.get("config")
        if config_override is not None and not isinstance(config_override, dict):
            raise ValueError("config must be a JSON object.")
        cfg = solver.load_config(override=config_override)
        rows = _export_rows(body.get("rows"), cfg)
        label = render.resolve_semester_label(cfg.get("semester_label"))
        return render.render_bytes(rows, render.ordered_cohorts(rows), cfg, semester_label=label), label

    try:
        data, label = await anyio.to_thread.run_sync(_render)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    name = "".join(ch if ch.isalnum() else "_" for ch in label) or "timetable"
    return Response(
        content=data,
        media_type=XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="CSE_Routine_{name}.xlsx"'},
    )


@app.post("/api/timetable/check-routine")
async def check_routine(
    request: Request,
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    """Check a published or edited routine against the saved rules. Changes nothing."""
    PARSE_RATE_LIMITER.check(_caller_rate_key(request, _caller))
    body = await _routine_body(request)

    def _check() -> dict:
        config_override = body.get("config")
        if config_override is not None and not isinstance(config_override, dict):
            raise ValueError("config must be a JSON object.")
        _require_settings(config_override)
        cfg = solver.load_config(override=config_override)
        return routine_check.check_rows(_export_rows(body.get("rows"), cfg), cfg)

    try:
        return await anyio.to_thread.run_sync(_check)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


async def _routine_body(request: Request) -> dict:
    """The JSON body of a request that carries a whole routine, up to the size limit."""
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_EXPORT_BODY_BYTES:
            raise HTTPException(status_code=413, detail="The routine is too large.")
        chunks.append(chunk)
    return _parse_json_object(b"".join(chunks).decode("utf-8", errors="replace") or "{}", "Request body") or {}


def _parse_json_object(raw: str | None, name: str) -> dict | None:
    if not raw:
        return None
    try:
        value = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail=f"{name} is not valid JSON.") from exc
    if not isinstance(value, dict):
        raise HTTPException(status_code=400, detail=f"{name} must be a JSON object.")
    return value


@app.post("/api/timetable/check")
async def check_readiness_endpoint(
    request: Request,
    file: UploadFile = File(...),
    config: str | None = Form(None),
    source_contract: str | None = Form(None),
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    """The Ready check: the solver's own input checks, without solving. Changes nothing."""
    PARSE_RATE_LIMITER.check(_caller_rate_key(request, _caller))
    file_bytes = await file.read()
    security_guards.validate_xlsx_upload(file.filename, file_bytes)
    config_override = _parse_json_object(config, "config")
    contract = _parse_json_object(source_contract, "source_contract")
    _parse_config_policy_snapshot(config_override)
    filename = file.filename

    def _check() -> dict:
        _require_settings(config_override)
        cfg = solver.load_config(override=config_override)
        dataset = normalize_generation_distribution(file_bytes, cfg, source_contract=contract)
        # The web page sends the faculty list as "teachers".
        faculty = (config_override or {}).get("faculty") or (config_override or {}).get("teachers")
        return readiness.check(
            dataset,
            cfg,
            faculty_rows=[row for row in faculty if isinstance(row, dict)] if isinstance(faculty, list) else None,
            distribution_workbook=file_bytes,
            filename=filename,
        )

    try:
        return await anyio.to_thread.run_sync(_check)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/timetable/generate")
async def generate(
    request: Request,
    file: UploadFile = File(...),
    config: str | None = Form(None),
    source_contract: str | None = Form(None),
    time_limit_s: float = Form(600.0),
    scheduling_scope_id: str | None = Form(None),
    revision_id: str | None = Form(None),
    revision_version: int | None = Form(None),
    policy_snapshot_id: str | None = Form(None),
    semester_label: str | None = Form(None),
    semester: str | None = Form(None),
    input_fingerprint: str | None = Form(None, max_length=128),
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    GENERATE_RATE_LIMITER.check(_caller_rate_key(request, _caller))
    file_bytes = await file.read()
    security_guards.validate_xlsx_upload(file.filename, file_bytes)
    config_override = None
    if config:
        try:
            config_override = json.loads(config)
        except json.JSONDecodeError:
            raise HTTPException(status_code=400, detail="config is not valid JSON.")
    try:
        _require_settings(config_override)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    _parse_config_policy_snapshot(config_override)
    persisted_contract = None
    if source_contract:
        try:
            persisted_contract = json.loads(source_contract)
        except json.JSONDecodeError:
            raise HTTPException(status_code=400, detail="source_contract is not valid JSON.")
        if not isinstance(persisted_contract, dict):
            raise HTTPException(status_code=400, detail="source_contract must be a JSON object.")

    caller_token = auth._extract_bearer_token(request.headers.get("authorization"))
    explicit_semester = (semester_label or "").strip() or (semester or "").strip() or None
    if not explicit_semester and isinstance(config_override, dict):
        explicit_semester = (
            (config_override.get("settings") or {}).get("semester_label")
            if isinstance(config_override.get("settings"), dict)
            else config_override.get("semester_label")
        )
    if not explicit_semester and isinstance(persisted_contract, dict):
        explicit_semester = persisted_contract.get("semester_label")

    resolved_semester = render.resolve_semester_label(
        explicit_semester,
        distribution_workbook=file_bytes,
        filename=file.filename,
    )

    SOLVE_CONCURRENCY_GUARD.acquire_or_reject()
    job_id = uuid.uuid4().hex[:12]
    safe_time_limit_s = min(max(1.0, float(time_limit_s)), MAX_TIME_LIMIT_S)

    def _record_job() -> bool:
        job_store.create_job(
            job_id,
            scheduling_scope_id=scheduling_scope_id or None,
            revision_id=revision_id or None,
            revision_version=revision_version,
            policy_snapshot_id=policy_snapshot_id or None,
            semester_label=resolved_semester,
            created_by=_caller.user_id if _caller and _caller.user_id else None,
            input_fingerprint=input_fingerprint or None,
            caller_token=caller_token,
        )
        return job_resume.save_input(
            job_id,
            file_bytes,
            config=config_override,
            source_contract=persisted_contract,
            time_limit_s=safe_time_limit_s,
            semester_label=resolved_semester,
            token=caller_token,
        )

    try:
        survives_restart = await anyio.to_thread.run_sync(_record_job)
    except Exception:
        SOLVE_CONCURRENCY_GUARD.release()
        job_store.delete_job(job_id)
        raise
    try:
        _start_job(
            job_id,
            file_bytes,
            config_override,
            safe_time_limit_s,
            persisted_contract,
            caller_token,
            resolved_semester,
        )
    except Exception:
        job_store.delete_job(job_id)
        raise
    return {"job_id": job_id, "survives_restart": survives_restart}


@app.post("/api/timetable/jobs/{job_id}/resume")
async def resume_job(
    job_id: str,
    request: Request,
    start_over: bool = False,
    input_fingerprint: str | None = None,
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    """Continue a stopped job, or run it again from the beginning, with its saved input.

    The saved workbook and settings are always the ones used, so a routine is
    never built from mixed data. A client that knows its distribution or settings
    changed since then sends the new fingerprint and gets a 409.
    """
    GENERATE_RATE_LIMITER.check(_caller_rate_key(request, _caller))
    caller_token = auth._extract_bearer_token(request.headers.get("authorization"))
    job = await anyio.to_thread.run_sync(lambda: job_store.get_job_status(job_id, caller_token=caller_token))
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown job_id.")
    if job["state"] != "failed":
        return {"job_id": job_id, "state": job["state"]}
    saved_fingerprint = job.get("input_fingerprint")
    if input_fingerprint and saved_fingerprint and input_fingerprint != saved_fingerprint:
        raise HTTPException(
            status_code=409,
            detail="The distribution or settings changed since this routine was started. Generate a new routine instead.",
        )
    claimed = await anyio.to_thread.run_sync(
        lambda: _continue_job(job_id, caller_token, manual=True, start_over=start_over)
    )
    if claimed.status == "missing":
        raise HTTPException(
            status_code=410, detail="The saved input of this routine is gone. Generate a new routine instead."
        )
    if claimed.status != "claimed":
        raise HTTPException(status_code=409, detail="This routine is already being continued.")
    return {"job_id": job_id, "state": "queued"}


@app.get("/api/timetable/jobs")
def list_jobs(
    request: Request,
    revision_id: str | None = None,
    scheduling_scope_id: str | None = None,
    limit: int = 20,
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    caller_token = auth._extract_bearer_token(request.headers.get("authorization"))
    return {
        "jobs": job_store.list_jobs(
            revision_id=revision_id,
            scheduling_scope_id=scheduling_scope_id,
            limit=limit,
            caller_token=caller_token,
        )
    }


@app.get("/api/timetable/status/{job_id}")
def status(
    job_id: str,
    request: Request,
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    caller_token = auth._extract_bearer_token(request.headers.get("authorization"))
    job = job_store.get_job_status(job_id, caller_token=caller_token)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown job_id.")
    out = {
        "job_id": job_id,
        "state": job["state"],
        "progress": job.get("progress", 0.0),
        "progress_detail": job.get("progress_detail"),
        "scheduling_scope_id": job.get("scheduling_scope_id"),
        "revision_id": job.get("revision_id"),
        "revision_version": job.get("revision_version"),
        "policy_snapshot_id": job.get("policy_snapshot_id"),
        "workbook_storage_path": job.get("workbook_storage_path"),
        "created_at": job.get("created_at"),
        "updated_at": job.get("updated_at"),
        "resume_count": int(job.get("resume_count") or 0),
        "can_resume": bool(job.get("can_resume")),
        "input_fingerprint": job.get("input_fingerprint"),
    }
    if job.get("outcome"):
        out["outcome"] = job.get("outcome")
        out["raw_status"] = job.get("raw_status")
        out["termination_reason"] = job.get("termination_reason")
        out["proven_infeasible"] = job.get("proven_infeasible", False)
        out["conflicts"] = job.get("conflicts", [])
    if job["state"] == "done":
        out["stats"] = job.get("stats")
        out["validation"] = job.get("validation")
        out["source_contract"] = job.get("source_contract")
        out["soft_metrics"] = job.get("soft_metrics")
    if job["state"] == "failed":
        out["error"] = job.get("error")
        if job.get("stats") is not None:
            out["stats"] = job.get("stats")
        if job.get("validation") is not None:
            out["validation"] = job.get("validation")
    return out


@app.get("/api/timetable/result/{job_id}")
def result(
    job_id: str,
    request: Request,
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
) -> dict:
    caller_token = auth._extract_bearer_token(request.headers.get("authorization"))
    job = job_store.get_job(job_id, caller_token=caller_token)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown job_id.")
    if job["state"] != "done" and not job.get("structured_terminal"):
        raise HTTPException(status_code=409, detail=f"Job not finished (state={job['state']}).")
    return {
        "job_id": job_id,
        "outcome": job.get("outcome", "OPTIMAL"),
        "raw_status": job.get("raw_status", "OPTIMAL"),
        "termination_reason": job.get("termination_reason", "optimal"),
        "proven_infeasible": job.get("proven_infeasible", False),
        "conflicts": job.get("conflicts", []),
        "error": job.get("error"),
        "rows": job.get("rows", []),
        "service_rows": job.get("service_rows", []),
        "stats": job.get("stats") or {},
        "validation": job.get("validation") or {"ok": False},
        "soft_metrics": job.get("soft_metrics"),
        "source_contract": job.get("source_contract"),
        "scheduling_scope_id": job.get("scheduling_scope_id"),
        "revision_id": job.get("revision_id"),
        "revision_version": job.get("revision_version"),
        "policy_snapshot_id": job.get("policy_snapshot_id"),
        "workbook_storage_path": job.get("workbook_storage_path"),
        "created_at": job.get("created_at"),
        "updated_at": job.get("updated_at"),
        "report": job.get("report") or {
            "cohorts": [], "meta": {}, "excluded": [], "warnings": [], "offerings": []
        },
        "has_workbook": bool(job.get("file") is not None or job.get("workbook_storage_path")),
    }


@app.get("/api/timetable/download/{job_id}")
def download(
    job_id: str,
    request: Request,
    _caller: auth.VerifiedCaller | None = Depends(auth.require_admin_caller),
):
    caller_token = auth._extract_bearer_token(request.headers.get("authorization"))
    data, job = job_store.get_workbook(job_id, caller_token=caller_token)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown job_id.")
    if data is None:
        raise HTTPException(status_code=409, detail="No workbook for this job yet.")
    label = (job.get("semester_label") or "timetable").replace(" ", "_")
    return Response(
        content=data,
        media_type=XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="CSE_Routine_{label}.xlsx"'},
    )
