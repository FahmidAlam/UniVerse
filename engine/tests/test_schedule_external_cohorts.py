"""Tests for the `schedule_external_cohorts` toggle (OFF = Teacher Busy Only vs. ON = Schedule Slots & Rooms)."""

from __future__ import annotations

import io

import openpyxl

from conftest import build_workbook, make_config, make_row, period
import ingest
import main
import policy_constraints
import render
import solver


def test_off_mode_blocks_teacher_without_allocating_rooms_or_consuming_room_capacity():
    """When schedule_external_cohorts=False (default), non-numeric external cohorts
    block the CSE teacher's overlapping slot without allocating or consuming CSE rooms."""
    # Single theory room R101 across 2 periods on Sunday -> exactly 2 physical room-slots.
    # Regular CSE batches 66-A (T1) and 66-B (T2) fill BOTH physical room-slots.
    # External cohort ARCH-A (T1) must still be solvable (no room consumed) and must
    # NOT clash with T1's regular 66-A class.
    rows = [
        make_row(batch="66", section="A", code="CSE-1101", title="Structured Programming",
                 credit=3.0, dept="CSE", teacher="T1", classes=14),
        make_row(batch="66", section="B", code="CSE-1103", title="Discrete Math",
                 credit=3.0, dept="CSE", teacher="T2", classes=14),
        make_row(batch="ARCH", section="A", code="CSE-1105", title="Computer Fundamentals",
                 credit=3.0, dept="CSE", teacher="T1", classes=14),
    ]
    raw_cfg = make_config(
        teachers=["T1", "T2"],
        days=["Sunday"],
        periods=[period(1, "08:50", "10:05", "D"), period(2, "10:10", "11:25", "E")],
    )
    raw_cfg["rooms"] = [
        {"name": "R101", "is_lab": False, "is_gallery": False, "capacity": 50},
        {"name": "ACL-1", "is_lab": True, "is_gallery": False, "capacity": 40},
    ]
    raw_cfg.setdefault("settings", {})["schedule_external_cohorts"] = False

    cfg = solver.load_config(override=raw_cfg)
    assert cfg["schedule_external_cohorts"] is False

    ds = ingest.ingest_bytes(
        build_workbook(rows),
        weeks_in_term=cfg["weeks_in_term"],
        schedule_external_cohorts=cfg["schedule_external_cohorts"],
    )
    assert ds["cohorts"] == ["66-A", "66-B"]
    assert any(o["cohort"] == "ARCH-A" and o["is_service"] is True for o in ds["offerings"])

    res = solver.solve(ds, cfg, time_limit_s=5.0)
    assert res["validation"]["ok"] is True
    assert res["validation"]["teacher_clashes"] == 0
    assert res["validation"]["room_clashes"] == 0
    assert res["validation"]["unplaced_rooms"] == 0

    # Regular CSE batches placed in R101; ARCH-A stays in service_rows with no CSE room allocated
    assert {r["batch"] for r in res["rows"]} == {"66"}
    assert {r["room"] for r in res["rows"]} == {"R101"}
    assert len(res["service_rows"]) == 1
    arch_row = res["service_rows"][0]
    assert arch_row["batch"] == "ARCH"
    assert arch_row["is_service"] is True
    assert arch_row["room"] == policy_constraints.TEACHER_BUSY_ONLY_ROOM

    # Teacher T1 must not be double-booked between 66-A and ARCH-A
    t1_slots = [
        (r["day"], r["period"])
        for r in res["rows"] + res["service_rows"]
        if r["teacher_code"] == "T1"
    ]
    assert len(t1_slots) == 2
    assert len(set(t1_slots)) == 2


def test_on_mode_actively_schedules_non_numeric_and_retake_cohorts_with_pool_matched_rooms():
    """When schedule_external_cohorts=True, non-numeric external cohorts (ARCH, EEE) and
    unsectioned Retake rows taught by CSE faculty are scheduled with valid slots and pool-matched rooms."""
    rows = [
        make_row(batch="66", section="A", code="CSE-1101", title="Structured Programming",
                 credit=3.0, dept="CSE", teacher="T1", classes=14),
        make_row(batch="ARCH", section="A", code="CSE-1105", title="Computer Fundamentals",
                 credit=3.0, dept="CSE", teacher="T1", classes=14),
        make_row(batch="EEE", section="1", code="CSE-1102", title="Computer Programming Sessional",
                 credit=1.5, dept="CSE", teacher="T2", classes=14),
        make_row(batch="Retake-DLD", section="", code="CSE-1271", title="Digital Logic Design",
                 credit=3.0, dept="CSE", teacher="T2", classes=14),
    ]
    raw_cfg = make_config(
        teachers=["T1", "T2"],
        days=["Sunday", "Monday"],
        periods=[period(1, "08:50", "10:05", "D"), period(2, "10:10", "11:25", "E")],
    )
    raw_cfg["rooms"] = [
        {"name": "R101", "is_lab": False, "is_gallery": False, "capacity": 50},
        {"name": "R102", "is_lab": False, "is_gallery": False, "capacity": 50},
        {"name": "ACL-1", "is_lab": True, "is_gallery": False, "capacity": 40, "room_pool_role": "cse_lab"},
    ]
    raw_cfg.setdefault("settings", {})["schedule_external_cohorts"] = True

    cfg = solver.load_config(override=raw_cfg)
    assert cfg["schedule_external_cohorts"] is True

    ds = ingest.ingest_bytes(
        build_workbook(rows),
        weeks_in_term=cfg["weeks_in_term"],
        schedule_external_cohorts=cfg["schedule_external_cohorts"],
    )
    assert ds["excluded"] == []
    assert all(o["is_service"] is False for o in ds["offerings"])
    assert ds["cohorts"][0] == "66-A"
    assert set(ds["cohorts"]) == {"66-A", "ARCH-A", "EEE-1", "Retake-DLD"}

    res = solver.solve(ds, cfg, time_limit_s=5.0)
    assert res["validation"]["ok"] is True
    assert res["validation"]["teacher_clashes"] == 0
    assert res["validation"]["room_clashes"] == 0
    assert res["validation"]["cohort_clashes"] == 0
    assert res["validation"]["lab_room_violations"] == 0
    assert res["service_rows"] == []
    assert len(res["rows"]) == 4

    by_code = {r["subject_code"]: r for r in res["rows"]}
    # CSE-conducted sessional lab for EEE goes into CSE Lab
    assert by_code["CSE-1102"]["room"] == "ACL-1"
    # Theory courses for ARCH and Retake-DLD go into Theory Rooms
    assert by_code["CSE-1105"]["room"] in {"R101", "R102"}
    assert by_code["CSE-1271"]["room"] in {"R101", "R102"}

    # Workbook rendering succeeds cleanly with non-numeric & unsectioned Retake cohorts
    xlsx_bytes = render.render_bytes(res["rows"], ds["cohorts"], cfg)
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes))
    sunday_pairs = [
        (wb["Sunday"].cell(row=r, column=2).value, wb["Sunday"].cell(row=r, column=3).value)
        for r in range(render.DATA_FIRST_ROW, render.DATA_FIRST_ROW + len(ds["cohorts"]))
    ]
    assert (66, "A") in sunday_pairs
    assert ("ARCH", "A") in sunday_pairs
    assert ("EEE", "1") in sunday_pairs
    assert ("Retake", "DLD") in sunday_pairs


def test_main_normalize_forwards_schedule_external_cohorts_from_config():
    """FastAPI's normalize_generation_distribution must pass schedule_external_cohorts through to ingest."""
    wb_bytes = build_workbook([
        make_row(batch="ARCH", section="A", code="CSE-1105", teacher="T1", classes=14),
        make_row(batch="Retake-DLD", section="", code="CSE-1271", teacher="T1", classes=14),
    ])

    cfg_off = solver.load_config(override={"settings": {"schedule_external_cohorts": False}})
    ds_off = main.normalize_generation_distribution(wb_bytes, cfg_off)
    assert ds_off["cohorts"] == []
    assert len(ds_off["excluded"]) == 1
    assert ds_off["offerings"][0]["is_service"] is True

    cfg_on = solver.load_config(override={"settings": {"schedule_external_cohorts": True}})
    ds_on = main.normalize_generation_distribution(wb_bytes, cfg_on)
    assert ds_on["excluded"] == []
    assert set(ds_on["cohorts"]) == {"ARCH-A", "Retake-DLD"}
    assert all(o["is_service"] is False for o in ds_on["offerings"])
