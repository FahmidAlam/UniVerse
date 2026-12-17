"""Save and resume: an interrupted routine continues from its last finished step."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import auth
import committee_term as term
import fake_supabase
import job_resume
import job_store
import main

ENGINE_DIR = Path(main.__file__).parent
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
LIMIT = 30.0


class Killed(BaseException):
    """Stands in for the engine process dying: nothing in the engine may catch it."""


def restart_engine(monkeypatch, name: str) -> None:
    """A fresh engine process: same database, empty memory, new identity."""
    job_store.clear_memory_jobs()
    job_resume.clear_memory()
    main.SOLVE_CONCURRENCY_GUARD.reset()
    monkeypatch.setattr(job_resume, "PROCESS_ID", name)


def use(fake, monkeypatch) -> None:
    for name in ("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("SUPABASE_URL", fake.url)
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_test")
    monkeypatch.setenv("ENGINE_AUTH_MODE", "optional")
    monkeypatch.setenv("SOLVER_NUM_WORKERS", "1")
    auth.clear_verification_cache()
    main.GENERATE_RATE_LIMITER.reset()
    restart_engine(monkeypatch, "engine-1")


@pytest.fixture
def db(monkeypatch):
    with fake_supabase.running() as fake:
        use(fake, monkeypatch)
        yield fake
    restart_engine(monkeypatch, "none")


def create(job_id="job-1", *, limit=LIMIT) -> tuple:
    """Record a job the way `/generate` does; returns the `_run_job` arguments."""
    config, book = term.raw_config(), term.workbook()
    job_store.create_job(job_id, input_fingerprint="abc")
    job_resume.save_input(
        job_id, book, config=config, source_contract=None, time_limit_s=limit, semester_label="Spring 2027"
    )
    return (job_id, book, config, limit, None, None, "Spring 2027")


def run_and_die(monkeypatch, args, step: int) -> bool:
    """Run until the `step`-th finished step is saved, then die. False if it ended first."""
    with monkeypatch.context() as patch:
        save = job_resume.CheckpointWriter.__call__
        count = {"n": 0}

        def save_then_die(self, state):
            save(self, state)
            count["n"] += 1
            if count["n"] == step:
                raise Killed

        patch.setattr(job_resume.CheckpointWriter, "__call__", save_then_die)
        # The database is told nothing more once the process is dead.
        patch.setattr(main.job_resume, "discard", lambda *a, **k: None)
        try:
            main._run_job(*args)
        except Killed:
            return True
    return False


def continue_here(monkeypatch, job_id="job-1", **kwargs):
    """Continue the job on this thread. Returns the claim and the checkpoint it started from."""
    started = {}

    def run_now(job, *args):
        started["checkpoint"] = args[6]
        main._run_job(job, *args)

    with monkeypatch.context() as patch:
        patch.setattr(main, "_start_job", run_now)
        claim = main._continue_job(job_id, None, **kwargs)
    return claim, started.get("checkpoint")


def assert_good_routine(job) -> None:
    assert job["state"] == "done", job.get("error")
    rows = job["rows"] + job["service_rows"]
    assert len(rows) == 41
    assert job["validation"]["ok"] is True
    assert term.judge(rows)["ok"] is True


# ── Killed at every step ────────────────────────────────────────────────────


def test_killed_after_every_step_the_routine_is_still_finished_and_correct(db, monkeypatch):
    stages = []
    for step in range(1, 100):
        restart_engine(monkeypatch, f"engine-{step}a")
        job_id = f"job-{step}"
        if not run_and_die(monkeypatch, create(job_id), step):
            break
        assert db.inputs[job_id]["checkpoint_seq"] == step
        stages.append(db.inputs[job_id]["checkpoint"]["stage"])

        restart_engine(monkeypatch, f"engine-{step}b")
        claim, checkpoint = continue_here(monkeypatch, job_id)
        assert claim.status == "claimed"
        assert job_resume.saved_steps(checkpoint) == step, "it must start from the last finished step"
        job = job_store.get_job(job_id)
        assert_good_routine(job)
        assert job["resume_count"] == 1
        assert job_id not in db.inputs, "a finished routine leaves no saved input behind"
    # The plan for the week, then at least one step for each teaching day, then the finishing touches.
    assert len(stages) >= 6
    assert stages[0] == "day_solve" and stages[-1] != "day_solve"


def test_killed_again_and_again_it_still_finishes(db, monkeypatch):
    args = create()
    assert run_and_die(monkeypatch, args, 1)
    for n in range(2, 6):
        restart_engine(monkeypatch, f"engine-{n}")
        claim = job_resume.claim("job-1")
        assert claim.status == "claimed"
        run = claim.run
        died = run_and_die(
            monkeypatch,
            ("job-1", run.file_bytes, run.config, LIMIT, None, None, "Spring 2027", run.checkpoint, run.seed),
            1,
        )
        assert died
        assert db.inputs["job-1"]["checkpoint_seq"] == n
        assert db.inputs["job-1"]["stalled_restarts"] == 0, "each restart finished a step"
    restart_engine(monkeypatch, "engine-9")
    continue_here(monkeypatch)
    assert_good_routine(job_store.get_job("job-1"))


# ── No endless loop ─────────────────────────────────────────────────────────


def test_three_restarts_without_progress_stop_and_name_the_step(db, monkeypatch):
    args = create()
    assert run_and_die(monkeypatch, args, 1)
    seeds = []
    for n in range(1, 5):
        restart_engine(monkeypatch, f"engine-{n}")
        claim = job_resume.claim("job-1")
        assert claim.status == "claimed"
        seeds.append(claim.run.seed)
    restart_engine(monkeypatch, "engine-9")
    job = main._resume_interrupted({**db.jobs["job-1"]}, None)
    assert job["state"] == "failed" and job["can_resume"] is True
    assert job["termination_reason"] == "resume_limit"
    assert "3 times while placing the classes of each day" in job["error"]

    # A person can still continue it.
    claim, _ = continue_here(monkeypatch, manual=True)
    assert claim.status == "claimed"
    assert_good_routine(job_store.get_job("job-1"))


def test_without_a_finished_step_each_restart_tries_another_starting_point(db):
    create()
    assert [job_resume.claim("job-1").run.seed for _ in range(3)] == [2, 3, 4]


# ── Two engine processes never work on the same routine ─────────────────────


def test_only_one_process_can_take_a_job_over(db, monkeypatch):
    create()
    row = dict(db.inputs["job-1"])
    monkeypatch.setattr(job_resume, "PROCESS_ID", "engine-2")
    assert job_resume.claim("job-1").status == "claimed"

    # engine-3 read the row before engine-2 won.
    monkeypatch.setattr(job_resume, "PROCESS_ID", "engine-3")
    request = job_resume._request
    with monkeypatch.context() as patch:
        patch.setattr(
            job_resume, "_request", lambda method, **kw: [row] if method == "get" else request(method, **kw)
        )
        assert job_resume.claim("job-1").status == "busy"
    assert db.inputs["job-1"]["lease_owner"] == "engine-2"


def test_a_process_that_lost_the_job_stops_without_touching_it(db, monkeypatch):
    args = create()
    db.inputs["job-1"]["lease_owner"] = "engine-2"
    main._run_job(*args)
    assert db.jobs["job-1"]["state"] == "solving"
    assert db.inputs["job-1"]["checkpoint"] is None


# ── Network trouble ─────────────────────────────────────────────────────────


def test_a_lost_connection_does_not_stop_the_solver(db, monkeypatch):
    args = create()
    monkeypatch.setattr(job_resume, "SAVE_RETRY_PAUSE_S", 0.0)
    save = job_resume.CheckpointWriter.__call__
    count = {"n": 0}

    def cut_then_restore(self, state):
        count["n"] += 1
        db.offline = 2 <= count["n"] <= 4
        save(self, state)

    monkeypatch.setattr(job_resume.CheckpointWriter, "__call__", cut_then_restore)
    main._run_job(*args)
    assert count["n"] > 4
    assert_good_routine(job_store.get_job("job-1"))
    assert "job-1" not in db.inputs


# ── Out of time ─────────────────────────────────────────────────────────────


def test_out_of_time_keeps_the_input_for_resume(db, monkeypatch):
    main._run_job(*create(limit=0.01))
    job = job_store.get_job_status("job-1")
    assert job["state"] == "failed" and job["outcome"] == "TIME_LIMIT_EXHAUSTED"
    assert job["can_resume"] is True
    db.inputs["job-1"]["request"]["time_limit_s"] = LIMIT
    continue_here(monkeypatch, manual=True)
    assert_good_routine(job_store.get_job("job-1"))


def test_an_impossible_distribution_is_not_offered_for_resume(db):
    job_id, book, config, *rest = create()
    main._run_job(job_id, book, term.edit_faculty(config, "PE", max_classes_per_day=1), *rest)
    job = job_store.get_job_status(job_id)
    assert job["state"] == "failed" and not job.get("can_resume")
    assert job_id not in db.inputs


# ── Before the migration is applied, and without a database ─────────────────


def test_without_the_migration_jobs_work_as_before(monkeypatch):
    with fake_supabase.running(resume_migration=False) as fake:
        use(fake, monkeypatch)
        job_id, *rest = create()
        assert not {"resume_count", "can_resume", "input_fingerprint"} & set(fake.jobs[job_id])
        main._run_job(job_id, *rest)
        assert_good_routine(job_store.get_job(job_id))

        # A dead process can't be continued, so the job ends with a clear message.
        create("job-2")
        fake.jobs["job-2"]["updated_at"] = "2026-01-01T00:00:00+00:00"
        restart_engine(monkeypatch, "engine-2")
        job = job_store.get_job_status("job-2")
        assert job["state"] == "failed" and job["termination_reason"] == "engine_restarted"


# ── API ─────────────────────────────────────────────────────────────────────


def wait_for(read, *, seconds=60.0):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = read()
        if value:
            return value
        time.sleep(0.1)
    pytest.fail("timed out")


def finished(client, job_id):
    body = client.get(f"/api/timetable/status/{job_id}").json()
    return body if body.get("state") in ("done", "failed") else None


def test_resume_endpoint(db, monkeypatch):
    client = TestClient(main.app)
    assert client.post("/api/timetable/jobs/nope/resume").status_code == 404

    main._run_job(*create(limit=0.01))
    changed = client.post("/api/timetable/jobs/job-1/resume", params={"input_fingerprint": "other"})
    assert changed.status_code == 409 and "changed" in changed.json()["detail"]
    assert db.jobs["job-1"]["state"] == "failed"

    db.inputs["job-1"]["request"]["time_limit_s"] = LIMIT
    accepted = client.post("/api/timetable/jobs/job-1/resume", params={"input_fingerprint": "abc"})
    assert accepted.status_code == 200 and accepted.json()["state"] == "queued"
    assert wait_for(lambda: finished(client, "job-1"))["state"] == "done"
    # Pressing Resume on a finished routine changes nothing.
    assert client.post("/api/timetable/jobs/job-1/resume").json()["state"] == "done"


def test_start_over_forgets_the_finished_steps(db, monkeypatch):
    assert run_and_die(monkeypatch, create(), 3)
    restart_engine(monkeypatch, "engine-2")
    claim, checkpoint = continue_here(monkeypatch, manual=True, start_over=True)
    assert claim.status == "claimed" and checkpoint is None
    assert_good_routine(job_store.get_job("job-1"))


def test_resume_without_saved_input_says_so(db):
    main._run_job(*create(limit=0.01))
    db.inputs.clear()
    response = TestClient(main.app).post("/api/timetable/jobs/job-1/resume")
    assert response.status_code == 410 and "saved input" in response.json()["detail"]


def test_resume_needs_an_admin(db, monkeypatch):
    monkeypatch.setenv("ENGINE_AUTH_MODE", "enforced")
    client = TestClient(main.app)
    assert client.post("/api/timetable/jobs/job-1/resume").status_code == 401


# ── A real engine process, really killed ────────────────────────────────────


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_engine(db) -> tuple[subprocess.Popen, str]:
    port = free_port()
    env = {
        **os.environ,
        "SUPABASE_URL": db.url,
        "SUPABASE_SECRET_KEY": "sb_secret_test",
        "ENGINE_AUTH_MODE": "optional",
        "SOLVER_NUM_WORKERS": "1",
        "SOLVER_HEARTBEAT_INTERVAL_S": "1",
        "STALE_JOB_TIMEOUT_S": "5",
    }
    process = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "main:app", "--port", str(port), "--log-level", "warning"],
        cwd=ENGINE_DIR,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    url = f"http://127.0.0.1:{port}"

    def up():
        try:
            return httpx.get(url, timeout=1.0).status_code == 200
        except httpx.HTTPError:
            return False

    wait_for(up)
    return process, url


def test_a_killed_engine_process_is_continued_by_the_next_one(db):
    first, url = start_engine(db)
    second = None
    try:
        response = httpx.post(
            f"{url}/api/timetable/generate",
            files={"file": ("Spring 2027.xlsx", term.workbook(), XLSX)},
            data={"config": json.dumps(term.raw_config()), "time_limit_s": "60", "input_fingerprint": "abc"},
            timeout=20.0,
        ).json()
        job_id = response["job_id"]
        assert response["survives_restart"] is True
        wait_for(lambda: (db.inputs.get(job_id) or {}).get("checkpoint_seq"))
        first.kill()
        first.wait(10)
        assert db.jobs[job_id]["state"] == "solving"
        steps = db.inputs[job_id]["checkpoint_seq"]

        # Nobody asks for it: the new process picks it up by itself.
        second, _ = start_engine(db)
        wait_for(lambda: db.jobs[job_id]["state"] in ("done", "failed"))
        job = db.jobs[job_id]
        assert job["state"] == "done", job.get("error")
        assert job["resume_count"] == 1 and steps >= 1
        assert len(job["rows"]) + len(job["service_rows"]) == 41
        assert job["validation"]["ok"] is True
    finally:
        for process in (first, second):
            if process is not None:
                process.kill()
                process.wait(10)
