"""Saved inputs and checkpoints, so an interrupted solve continues instead of starting over.

Each running job owns one row in `public.solver_job_inputs`: the exact workbook
and settings it was started with, plus the state after the last finished step.
The row lives in an admin-only table (not in Storage, whose `timetables` bucket
is readable by URL) and is deleted as soon as the routine is done.

Only the process holding the lease may write to a job, so two engine processes
(for example during a deploy) can never work on the same routine.
"""

from __future__ import annotations

import base64
import logging
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import job_store

logger = logging.getLogger("universe.engine.job_resume")

TABLE = "solver_job_inputs"
#: Automatic restarts allowed in a row without a single newly finished step.
MAX_STALLED_RESTARTS = 3
#: Unfinished inputs are kept this long, then removed.
KEEP_INPUT_DAYS = 14
#: After a failed save, wait before trying the network again so the solver is not held up.
SAVE_RETRY_PAUSE_S = 20.0
#: An automatic resume always gets at least this share of the original time limit.
MIN_RESUME_SHARE = 0.4
_MAX_MEMORY_INPUTS = 3

STEP_NAMES = {
    "day_plan": "planning the week",
    "day_solve": "placing the classes of each day",
    "repair": "re-planning a difficult day",
    "improve": "improving the spread over the week",
    "polish": "making the days more compact",
}

PROCESS_ID = uuid.uuid4().hex

_LOCK = threading.Lock()
_MEMORY_INPUTS: dict[str, dict[str, Any]] = {}


class LeaseLost(RuntimeError):
    """Another engine process took this job over; this one must stop quietly."""


@dataclass
class SavedRun:
    job_id: str
    file_bytes: bytes
    config: dict[str, Any] | None
    source_contract: dict[str, Any] | None
    time_limit_s: float
    semester_label: str | None
    checkpoint: dict[str, Any] | None
    resume_count: int

    @property
    def seed(self) -> int:
        """A run without a checkpoint tries a different starting point than last time."""
        return 1 if self.checkpoint else 1 + self.resume_count

    def remaining_time_s(self) -> float:
        used = float((self.checkpoint or {}).get("solve_s") or 0.0)
        return max(self.time_limit_s * MIN_RESUME_SHARE, self.time_limit_s - used)


@dataclass
class Claim:
    #: "claimed", "missing" (no saved input), "busy" (another process has it) or "stalled".
    status: str
    run: SavedRun | None = None
    #: Plain name of the step a stalled job never got past.
    step: str = ""


def clear_memory() -> None:
    with _LOCK:
        _MEMORY_INPUTS.clear()


def _request(method: str, *, params: dict[str, str], token: str | None, body: Any = None) -> Any:
    """Call the saved-input table. Returns the decoded rows, or None on any failure."""
    ctx = job_store._remote_context(caller_token=token)
    if ctx is None or not job_store.resume_schema_ready(token):
        return None
    supabase_url, headers = ctx
    url = f"{supabase_url}/rest/v1/{TABLE}"
    headers = {**headers, "Content-Type": "application/json", "Prefer": "return=representation"}
    try:
        with job_store._http_client() as client:
            if method == "get":
                resp = client.get(url, params=params, headers=headers)
            elif method == "post":
                resp = client.post(
                    url,
                    params=params,
                    headers={**headers, "Prefer": "resolution=merge-duplicates,return=representation"},
                    json=body,
                )
            elif method == "patch":
                resp = client.patch(url, params=params, headers=headers, json=body)
            else:
                resp = client.delete(url, params=params, headers=headers)
        if resp.status_code not in (200, 201):
            logger.warning("%s %s failed (%s)", TABLE, method, resp.status_code)
            return None
        rows = resp.json()
        return rows if isinstance(rows, list) else None
    except Exception as exc:  # noqa: BLE001 — a lost connection must not stop the solver
        logger.warning("%s %s exception: %s", TABLE, method, type(exc).__name__)
        return None


def save_input(
    job_id: str,
    file_bytes: bytes,
    *,
    config: dict[str, Any] | None,
    source_contract: dict[str, Any] | None,
    time_limit_s: float,
    semester_label: str | None,
    token: str | None = None,
) -> bool:
    """Keep everything needed to run this job again. True when it survives a restart."""
    record = {
        "job_id": job_id,
        "workbook_base64": base64.b64encode(file_bytes).decode("ascii"),
        "request": {
            "config": config,
            "source_contract": source_contract,
            "time_limit_s": time_limit_s,
            "semester_label": semester_label,
        },
        "checkpoint": None,
        "checkpoint_seq": 0,
        "claimed_seq": 0,
        "stalled_restarts": 0,
        "resume_count": 0,
        "lease_owner": PROCESS_ID,
    }
    saved = _request("post", params={"on_conflict": "job_id", "select": "job_id"}, token=token, body=record)
    if saved:
        return True
    with _LOCK:
        _MEMORY_INPUTS[job_id] = record
        for old in list(_MEMORY_INPUTS)[:-_MAX_MEMORY_INPUTS]:
            _MEMORY_INPUTS.pop(old)
    return False


class CheckpointWriter:
    """Saves each finished step of one job. Network trouble never stops the solver."""

    def __init__(self, job_id: str, *, token: str | None = None, seq: int = 0) -> None:
        self.job_id = job_id
        self.token = token
        self.seq = seq
        self._paused_until = 0.0
        self._unsaved: dict[str, Any] | None = None

    def __call__(self, state: dict[str, Any]) -> None:
        self.seq += 1
        state = {**state, "saved_steps": self.seq}
        with _LOCK:
            held = _MEMORY_INPUTS.get(self.job_id)
            if held is not None:
                held["checkpoint"], held["checkpoint_seq"] = state, self.seq
                return
        self._unsaved = state
        if time.monotonic() >= self._paused_until:
            self.flush()

    def flush(self) -> None:
        if self._unsaved is None:
            return
        rows = _request(
            "patch",
            params={"job_id": f"eq.{self.job_id}", "lease_owner": f"eq.{PROCESS_ID}", "select": "job_id"},
            token=self.token,
            body={"checkpoint": self._unsaved, "checkpoint_seq": self.seq},
        )
        if rows is None:
            self._paused_until = time.monotonic() + SAVE_RETRY_PAUSE_S
            return
        if not rows:
            raise LeaseLost(self.job_id)
        self._unsaved = None


def saved_steps(state: dict[str, Any] | None) -> int:
    return int((state or {}).get("saved_steps") or 0)


def _to_run(job_id: str, row: dict[str, Any]) -> SavedRun:
    request = row["request"]
    return SavedRun(
        job_id=job_id,
        file_bytes=base64.b64decode(row["workbook_base64"]),
        config=request.get("config"),
        source_contract=request.get("source_contract"),
        time_limit_s=float(request.get("time_limit_s") or 600.0),
        semester_label=request.get("semester_label"),
        checkpoint=row.get("checkpoint"),
        resume_count=int(row.get("resume_count") or 0),
    )


def claim(job_id: str, *, token: str | None = None, manual: bool = False, start_over: bool = False) -> Claim:
    """Take over an interrupted job. Only one caller can succeed."""
    with _LOCK:
        row = _MEMORY_INPUTS.get(job_id)
    in_memory = row is not None
    if row is None:
        found = _request("get", params={"job_id": f"eq.{job_id}", "select": "*", "limit": "1"}, token=token)
        if not found:
            return Claim("missing")
        row = found[0]

    stalled = 0
    if not manual and int(row.get("checkpoint_seq") or 0) <= int(row.get("claimed_seq") or 0):
        stalled = int(row.get("stalled_restarts") or 0) + 1
        if stalled > MAX_STALLED_RESTARTS:
            stage = str((row.get("checkpoint") or {}).get("stage") or "")
            return Claim("stalled", step=STEP_NAMES.get(stage, "reading the distribution"))
    patch = {
        "lease_owner": PROCESS_ID,
        "claimed_seq": int(row.get("checkpoint_seq") or 0),
        "stalled_restarts": stalled,
        "resume_count": int(row.get("resume_count") or 0) + 1,
    }
    if start_over:
        patch |= {"checkpoint": None, "checkpoint_seq": 0, "claimed_seq": 0}
    if in_memory:
        with _LOCK:
            row.update(patch)
        return Claim("claimed", _to_run(job_id, row))
    won = _request(
        "patch",
        params={
            "job_id": f"eq.{job_id}",
            "lease_owner": f"eq.{row['lease_owner']}",
            "resume_count": f"eq.{int(row.get('resume_count') or 0)}",
            "select": "job_id",
        },
        token=token,
        body=patch,
    )
    if not won:
        return Claim("busy")
    return Claim("claimed", _to_run(job_id, {**row, **patch}))


def has_input(job_id: str, *, token: str | None = None) -> bool:
    with _LOCK:
        if job_id in _MEMORY_INPUTS:
            return True
    return bool(_request("get", params={"job_id": f"eq.{job_id}", "select": "job_id", "limit": "1"}, token=token))


def discard(job_id: str, *, token: str | None = None) -> None:
    """The job is finished for good: remove its saved input."""
    with _LOCK:
        if _MEMORY_INPUTS.pop(job_id, None) is not None:
            return
    _request(
        "delete",
        params={"job_id": f"eq.{job_id}", "lease_owner": f"eq.{PROCESS_ID}", "select": "job_id"},
        token=token,
    )


def remove_expired_inputs() -> None:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=KEEP_INPUT_DAYS)).isoformat()
    _request("delete", params={"updated_at": f"lt.{cutoff}", "select": "job_id"}, token=None)
