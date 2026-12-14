"""End-to-end verification for:
1. All 13 EEE faculty availability entries (`EEE Teacher OFF Day and Booked Slot Form.pdf`),
   including comma/dot-separated slot specs, blank/open rows, and real Fall 2026 & Summer25
   distribution slices,
2. Full credit-to-weekly-class counts across ingestion, preflight, solver, and validator
   (Theory: 3cr -> 2/wk, 2cr -> 1/wk in 1-slot mode with ML consecutive-pair exception -> 2/wk;
    Lab: 1.5cr -> 2/wk, 2cr -> 3/wk, 1cr -> 1/wk),
3. Strict exclusive lab pool bindings (`ECL-1` for EEE lab courses; `Physics Lab` for Physics
   lab courses, including uncataloged PHY-* labs) without falling back to wrong labs or TBA.
"""

from __future__ import annotations

import copy
import re
from pathlib import Path

import pytest
from conftest import build_workbook, make_row, period

import domain
import ingest
import policy_constraints
import preflight
import room_policy
import solver

REPO_ROOT = Path(__file__).resolve().parents[2]
FALL2026_WB = REPO_ROOT / "workbook" / "new" / "Main_Distribution_Fall 2026.xlsx"
SUMMER25_WB = REPO_ROOT / "workbook" / "Main_Distribution_Summer25.xlsx"

WEEKDAYS = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
]

PERIODS_7_FALL = [
    period(1, "08:50", "10:05", "D"),
    period(2, "10:10", "11:25", "E"),
    period(3, "11:30", "12:45", "F"),
    period(4, "13:10", "14:25", "H"),  # Break after P3 (12:45-13:10)
    period(5, "14:30", "15:45", "I"),
    period(6, "15:50", "17:05", "J"),
    period(7, "17:10", "18:25", "K"),
]


def _parse_slot_spec(spec: str, max_period: int = 7) -> list[int]:
    """Parse comma-, space-, or period-separated slot numbers (e.g. `1,2,4,6,7`, `3.4`, `1.2.3.4`)."""
    out: list[int] = []
    for tok in re.split(r"[\s,.;/|]+", spec.strip()):
        if not tok:
            continue
        num = int(tok)
        if 1 <= num <= max_period and num not in out:
            out.append(num)
    return sorted(out)


def _eee_pdf_faculty_profiles() -> list[dict]:
    """Exact 13 EEE faculty rows from `EEE Teacher OFF Day and Booked Slot Form.pdf`.

    Uses a realistic mix of comma- and dot-separated strings (`1.2.3.4`, `3.4`, `1.5`,
    `1,2,4,6,7`) matching handwritten/typed committee form variants, plus blank/open rows.
    """
    raw_sheet = [
        ("MRI", "permanent", {"Monday": "2", "Tuesday": "4,5,6", "Wednesday": "6", "Thursday": "OFF", "Friday": "OFF", "Saturday": "3.4.5.6"}),
        ("FMS", "permanent", {"Sunday": "2,4,5,6", "Tuesday": "4", "Thursday": "OFF", "Friday": "OFF"}),
        ("MSU", "permanent", {"Monday": "1.2", "Tuesday": "4", "Friday": "OFF", "Saturday": "OFF"}),  # Blank Status on form, declared Fri+Sat OFF
        ("STH", "permanent", {"Sunday": "1.2.3.4", "Tuesday": "4", "Thursday": "OFF", "Friday": "OFF"}),  # Blank Status on form, declared Thu+Fri OFF
        ("RDA", "adjunct", {"Friday": "1,2,4,6,7", "Saturday": "3,4,5"}),
        ("MTM", "adjunct", {"Sunday": "4", "Monday": "2", "Wednesday": "5,6", "Thursday": "1"}),
        ("MMP", "permanent", {"Sunday": "1,2", "Monday": "3", "Tuesday": "3.4", "Wednesday": "2,3", "Thursday": "OFF", "Friday": "OFF"}),
        ("KLK", "permanent", {"Sunday": "OFF", "Monday": "1.5", "Tuesday": "4", "Wednesday": "3.4", "Thursday": "1.2.3.4", "Friday": "1,2,3,4,5,6,7", "Saturday": "OFF"}),
        ("TCS", "permanent", {"Sunday": "OFF", "Monday": "1.2.3.4", "Tuesday": "4", "Friday": "6,7", "Saturday": "OFF"}),
        ("MFA", "adjunct", {"Friday": "3,6"}),
        ("UMP", "adjunct", {}),  # Completely blank/open adjunct row
        ("KCM", "adjunct", {"Tuesday": "6,7", "Wednesday": "4,5", "Thursday": "OFF", "Friday": "OFF"}),
        ("OTR", "adjunct", {"Monday": "7", "Thursday": "3,4,5"}),
    ]

    profiles: list[dict] = []
    for acronym, emp_type, day_map in raw_sheet:
        off_days: list[str] = []
        blocked: list[dict] = []
        for day, cell in day_map.items():
            if cell.strip().upper() == "OFF":
                off_days.append(day)
            else:
                for p in _parse_slot_spec(cell, max_period=7):
                    blocked.append({"day": day, "period_idx": p})
        profiles.append({
            "acronym": acronym,
            "full_name": f"EEE Faculty {acronym}",
            "dept": "EEE",
            "employment_type": emp_type,
            "off_days": off_days,
            "external_blocked_slots": blocked,
            "is_active": True,
        })
    return profiles


def _all_open_slots(exclude_friday_p4: bool = True) -> list[dict]:
    return [
        {"day": d, "period_idx": p}
        for d in WEEKDAYS
        for p in range(1, 8)
        if not (exclude_friday_p4 and d == "Friday" and p == 4)
    ]


def _make_cfg(
    *,
    teachers: list[dict],
    rooms: list[dict],
    courses: list[dict] | None = None,
    policy_overrides: dict | None = None,
    settings_overrides: dict | None = None,
) -> dict:
    snap = domain.CommitteePolicySnapshot().to_dict()
    if policy_overrides:
        snap.update(policy_overrides)
    settings = {
        "semester_label": "Fall 2026",
        "periods": PERIODS_7_FALL,
        "weeks_in_term": 14,
        "friday_jummah_period": 4,
        "friday_no_p4": True,
        "online_periods": [8],
        "allow_online_periods": False,
        "weights": {"different_days": 8, "compactness": 3, "spread": 2, "late_slot": 1, "friday_penalty": 45},
    }
    if settings_overrides:
        settings.update(settings_overrides)
    return {
        "days": list(WEEKDAYS),
        "rooms": rooms,
        "teachers": teachers,
        "policy_snapshot": snap,
        **({"courses": courses} if courses is not None else {}),
        "settings": settings,
    }


def _solve_rows(rows: list[dict], raw_cfg: dict, time_limit_s: float = 20.0):
    cfg = solver.load_config(override=raw_cfg)
    ds = ingest.ingest_bytes(
        build_workbook(rows),
        weeks_in_term=cfg["weeks_in_term"],
        fixed_sessions_per_week=cfg.get("fixed_sessions_per_week"),
        committee_policy=cfg.get("committee_policy"),
        courses_catalog=cfg.get("courses_catalog"),
    )
    res = solver.solve(ds, cfg, time_limit_s=time_limit_s, return_outcomes=True)
    return ds, cfg, res


# ── 1. Full 13-Faculty EEE PDF Matrix E2E ───────────────────────────────────


def test_all_13_eee_pdf_faculty_respect_off_days_booked_slots_and_exclusive_labs():
    """Models all 13 EEE PDF rows simultaneously (including dot/comma slot lists,
    KLK's full-Friday booked slots, and blank/open UMP/MSU/STH rows) with ECL-1
    and Physics Lab exclusivity."""
    eee_teachers = _eee_pdf_faculty_profiles()
    assert len(eee_teachers) == 13
    by_ac = {t["acronym"]: t for t in eee_teachers}

    # Verify dot-separated & comma-separated parsing matched exact PDF cells
    assert {(s["day"], s["period_idx"]) for s in by_ac["KLK"]["external_blocked_slots"] if s["day"] == "Monday"} == {
        ("Monday", 1),
        ("Monday", 5),
    }
    assert {(s["day"], s["period_idx"]) for s in by_ac["KLK"]["external_blocked_slots"] if s["day"] == "Thursday"} == {
        ("Thursday", 1),
        ("Thursday", 2),
        ("Thursday", 3),
        ("Thursday", 4),
    }
    assert len([s for s in by_ac["KLK"]["external_blocked_slots"] if s["day"] == "Friday"]) == 7
    assert by_ac["UMP"]["off_days"] == [] and by_ac["UMP"]["external_blocked_slots"] == []

    rooms = [
        {"name": "RAB-302", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 60, "is_active": True},
        {"name": "RAB-304", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 60, "is_active": True},
        {"name": "RAB-306", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 60, "is_active": True},
        {"name": "ACL-1", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "is_active": True},
        {"name": "ECL-1", "room_pool_role": "ecl_lab", "is_lab": True, "is_gallery": False, "capacity": 50, "available_slots": _all_open_slots(), "is_active": True},
        {"name": "Physics Lab", "room_pool_role": "physics_lab", "is_lab": True, "is_gallery": False, "capacity": 50, "available_slots": _all_open_slots(), "is_active": True},
    ]

    # Assign realistic EEE theory, 1.0cr & 1.5cr EEE labs, and Physics labs across all 13 teachers
    rows = [
        make_row(batch="67", section="A", code="PHY-1171", title="Physics", dept="EEE", teacher="MRI", classes=28, credit=3.0),
        make_row(batch="67", section="A", code="PHY-1272", title="Physics Sessional", dept="EEE", teacher="MRI", classes=28, credit=1.5),
        make_row(batch="67", section="B", code="PHY-1171", title="Physics", dept="EEE", teacher="MSU", classes=28, credit=3.0),
        make_row(batch="67", section="B", code="PHY-1272", title="Physics Sessional", dept="EEE", teacher="MSU", classes=28, credit=1.5),
        make_row(batch="66", section="A", code="EEE-1221", title="Electrical Circuits", dept="EEE", teacher="MMP", classes=28, credit=3.0),
        make_row(batch="66", section="A", code="EEE-1222", title="Electrical Circuits Sessional", dept="EEE", teacher="MMP", classes=19, credit=1.0),
        make_row(batch="66", section="B", code="EEE-1221", title="Electrical Circuits", dept="EEE", teacher="TCS", classes=28, credit=3.0),
        make_row(batch="66", section="B", code="EEE-1222", title="Electrical Circuits Sessional", dept="EEE", teacher="STH", classes=19, credit=1.0),
        make_row(batch="65", section="A", code="EEE-2121", title="Electronic Devices", dept="EEE", teacher="FMS", classes=28, credit=3.0),
        make_row(batch="65", section="A", code="EEE-2122", title="Electronic Devices Sessional", dept="EEE", teacher="FMS", classes=19, credit=1.0),
        make_row(batch="65", section="B", code="EEE-2121", title="Electronic Devices", dept="EEE", teacher="KLK", classes=28, credit=3.0),
        make_row(batch="65", section="B", code="EEE-2122", title="Electronic Devices Sessional", dept="EEE", teacher="KLK", classes=28, credit=1.5),
        make_row(batch="64", section="A", code="EEE-2121", title="Electronic Devices", dept="EEE", teacher="MTM", classes=28, credit=3.0),
        make_row(batch="64", section="A", code="EEE-2122", title="Electronic Devices Sessional", dept="EEE", teacher="RDA", classes=28, credit=1.5),
        make_row(batch="64", section="B", code="EEE-2121", title="Electronic Devices", dept="EEE", teacher="MFA", classes=28, credit=3.0),
        make_row(batch="64", section="B", code="EEE-2122", title="Electronic Devices Sessional", dept="EEE", teacher="UMP", classes=19, credit=1.0),
        make_row(batch="63", section="A", code="EEE-2121", title="Electronic Devices", dept="EEE", teacher="KCM", classes=28, credit=3.0),
        make_row(batch="63", section="A", code="EEE-2122", title="Electronic Devices Sessional", dept="EEE", teacher="OTR", classes=19, credit=1.0),
    ]

    cfg = _make_cfg(teachers=eee_teachers, rooms=rooms)
    _ds, _norm, res = _solve_rows(rows, cfg, time_limit_s=20.0)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["teacher_clashes"] == 0
    assert res["validation"]["cohort_clashes"] == 0
    assert res["validation"]["room_clashes"] == 0
    assert res["validation"]["dayoff_violations"] == 0
    assert res["validation"]["lab_room_violations"] == 0
    assert res["validation"]["unplaced_rooms"] == 0
    assert res["validation"]["policy_violation_count"] == 0

    # Verify every single one of the 13 EEE teachers was scheduled & honored OFF + booked slots
    scheduled_by_teacher: dict[str, list[dict]] = {}
    for r in res["rows"]:
        scheduled_by_teacher.setdefault(r["teacher_code"], []).append(r)
    assert set(scheduled_by_teacher.keys()) == set(by_ac.keys())

    for ac, prof in by_ac.items():
        off_set = set(prof["off_days"])
        booked_set = {(s["day"], s["period_idx"]) for s in prof["external_blocked_slots"]}
        for r in scheduled_by_teacher[ac]:
            assert r["day"] not in off_set, f"{ac} scheduled on OFF day {r['day']}"
            assert (r["day"], r["period"]) not in booked_set, f"{ac} placed in booked slot {(r['day'], r['period'])}"

    # KLK specifically has Sun/Sat OFF and Fri 1-7 booked -> only Mon-Thu unbooked slots
    assert all(r["day"] not in {"Sunday", "Friday", "Saturday"} for r in scheduled_by_teacher["KLK"])

    # Lab pool exclusivity & credit counts verified across all rows:
    # - 1.0 cr EEE labs -> 1/wk in ECL-1
    # - 1.5 cr EEE labs -> 2/wk in ECL-1
    # - 1.5 cr PHY-1272 -> 2/wk in Physics Lab (even without manual physics_lab_course_codes!)
    # - PHY-1171 theory -> 2/wk in general theory room
    by_cohort_code: dict[tuple[str, str], list[dict]] = {}
    for r in res["rows"]:
        by_cohort_code.setdefault((f"{r['batch']}-{r['section']}", r["subject_code"]), []).append(r)

    for (cohort, code), items in by_cohort_code.items():
        if code == "PHY-1272":
            assert len(items) == 2, f"{cohort} {code} expected 2/wk"
            assert {x["room"] for x in items} == {"Physics Lab"}
        elif code == "EEE-1222" or (code == "EEE-2122" and cohort in {"65-A", "64-B", "63-A"}):
            assert len(items) == 1, f"{cohort} {code} (1.0cr lab) expected 1/wk"
            assert {x["room"] for x in items} == {"ECL-1"}
        elif code == "EEE-2122" and cohort in {"65-B", "64-A"}:
            assert len(items) == 2, f"{cohort} {code} (1.5cr lab) expected 2/wk"
            assert {x["room"] for x in items} == {"ECL-1"}
        elif code in {"PHY-1171", "EEE-1221", "EEE-2121"}:
            assert len(items) == 2
            assert all(x["room"] in {"RAB-302", "RAB-304", "RAB-306"} for x in items)


@pytest.mark.skipif(
    not (FALL2026_WB.exists() and SUMMER25_WB.exists()),
    reason="Real distribution workbooks not present in workspace",
)
def test_eee_pdf_matrix_solves_real_fall2026_and_summer25_eee_phy_slices():
    """Extracts the real EEE & Physics offerings from BOTH Fall 2026 and Summer25 workbooks,
    applies the exact EEE PDF faculty OFF days & booked slots, and verifies zero clashes,
    strict ECL-1 / Physics Lab placement, and exact credit-based weekly counts."""
    eee_pdf = _eee_pdf_faculty_profiles()
    pdf_by_ac = {t["acronym"]: t for t in eee_pdf}

    rooms = [
        {"name": "RAB-302", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 90, "is_active": True},
        {"name": "RAB-304", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 90, "is_active": True},
        {"name": "RAB-306", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 90, "is_active": True},
        {"name": "RAB-G-2", "room_pool_role": "gallery", "is_lab": False, "is_gallery": True, "capacity": 120, "is_active": True},
        {"name": "ACL-1", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 50, "is_active": True},
        {"name": "ECL-1", "room_pool_role": "ecl_lab", "is_lab": True, "is_gallery": False, "capacity": 90, "available_slots": _all_open_slots(), "is_active": True},
        {"name": "Physics Lab", "room_pool_role": "physics_lab", "is_lab": True, "is_gallery": False, "capacity": 90, "available_slots": _all_open_slots(), "is_active": True},
    ]

    for wb_path, label in ((FALL2026_WB, "Fall 2026"), (SUMMER25_WB, "Summer25")):
        raw_ds = ingest.ingest_path(str(wb_path), weeks_in_term=14)
        slice_offerings = [
            o for o in raw_ds["offerings"]
            if not o["is_service"]
            and (
                room_policy.is_eee_course(o["code"], o["course_dept"])
                or room_policy.is_physics_course(o["code"], o["course_dept"])
                or any(t.upper() in pdf_by_ac for t in o["teachers"])
            )
        ]
        assert len(slice_offerings) >= 20, f"Expected real EEE/PHY slice in {label}"

        # Build clean teacher registry combining exact PDF profiles + any extra workbook teachers (e.g. N2, N3)
        teachers_map = {ac: copy.deepcopy(prof) for ac, prof in pdf_by_ac.items()}
        for o in slice_offerings:
            for t in o["teachers"]:
                tu = t.strip().upper()
                if tu and tu not in teachers_map:
                    teachers_map[tu] = {
                        "acronym": tu,
                        "dept": "EEE",
                        "employment_type": "permanent",
                        "off_days": [],
                        "is_active": True,
                    }

        # Rebuild synthetic workbook bytes from real extracted rows to test full ingest -> policy -> solve
        slice_rows = [
            make_row(
                batch=o["batch"],
                section=o["section"],
                code=o["code"],
                title=o["title"],
                credit=o["credit"],
                dept=o["course_dept"] or "EEE",
                students=o["students"] or 45,
                teacher=o["teachers"][0] if o["teachers"] else "TBA",
                classes=o["classes_total"],
            )
            for o in slice_offerings
        ]

        cfg = _make_cfg(
            teachers=list(teachers_map.values()),
            rooms=rooms,
            policy_overrides={
                "low_credit_cse_theory_consecutive": False,
                "max_section_internal_gap": 2,
            },
            settings_overrides={"low_credit_cse_theory_consecutive": False},
        )
        _ds, _norm, res = _solve_rows(slice_rows, cfg, time_limit_s=30.0)
        assert res["outcome"] in ("OPTIMAL", "FEASIBLE"), f"{label} EEE slice failed: {res.get('error')}"
        assert res["validation"]["ok"] is True, f"{label} validation errors: {res['validation']}"
        assert res["validation"]["lab_room_violations"] == 0
        assert res["validation"]["unplaced_rooms"] == 0
        assert res["validation"]["policy_violation_count"] == 0

        # Confirm strict room exclusivity and exact PDF OFF-day/booked-slot adherence
        for r in res["rows"]:
            ac = str(r["teacher_code"] or "").upper()
            if ac in pdf_by_ac:
                prof = pdf_by_ac[ac]
                assert r["day"] not in set(prof["off_days"]), f"{label}: {ac} on OFF day {r['day']}"
                booked = {(s["day"], s["period_idx"]) for s in prof["external_blocked_slots"]}
                assert (r["day"], r["period"]) not in booked, f"{label}: {ac} in booked slot"
            if r["is_lab"]:
                if str(r["subject_code"]).upper().startswith("PHY"):
                    assert r["room"] == "Physics Lab"
                elif str(r["subject_code"]).upper().startswith("EEE"):
                    assert r["room"] == "ECL-1"
            else:
                assert r["room"] not in {"ACL-1", "ECL-1", "Physics Lab"}


# ── 2. Full Credit-to-Weekly-Class Counts Verification ──────────────────────


def test_credit_to_weekly_class_counts_across_ingest_preflight_solver_and_validator():
    """Verifies exact credit-to-weekly-class rules end-to-end:
    - Theory 3 cr -> 2 classes/wk (2 distinct days)
    - Theory 2 cr -> 1 class/wk in 1-slot mode, EXCEPT designated ML -> 2 consecutive/wk (same day & room)
    - Lab 1.5 cr -> 2 classes/wk
    - Lab 2.0 cr -> 3 classes/wk (same-lab consecutive pair, never crossing midday break when D5=False)
    - Lab 1.0 cr -> 1 class/wk
    """
    # (a) Ingest missing-count credit defaults
    ds_defaults = ingest.ingest_bytes(
        build_workbook([
            make_row(batch="66", section="A", code="CSE-1101", title="Intro Theory", teacher="T1", classes=None, per_week=None, credit=3.0),
            make_row(batch="66", section="A", code="CSE-1102", title="Intro Lab", teacher="T1", classes=None, per_week=None, credit=1.5),
            make_row(batch="66", section="A", code="CSE-2202", title="Big Lab", teacher="T1", classes=None, per_week=None, credit=2.0),
            make_row(batch="66", section="A", code="EEE-1222", title="Circuits Lab", dept="EEE", teacher="T2", classes=None, per_week=None, credit=1.0),
        ]),
        weeks_in_term=14,
    )
    req_by_code = {o["code"]: o["required_sessions"] for o in ds_defaults["offerings"]}
    assert req_by_code == {
        "CSE-1101": 2,
        "CSE-1102": 2,
        "CSE-2202": 3,
        "EEE-1222": 1,
    }

    # (b) Full Committee Policy Mode solve with realistic Fall-2026-style raw spreadsheet counts
    #     (where 2cr theory & 1cr lab have 19 classes -> ceil=2 in raw sheet, and 2cr lab has 28 -> ceil=2)
    rooms = [
        {"name": "RAB-302", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "is_active": True},
        {"name": "RAB-304", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "is_active": True},
        {"name": "ACL-1", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "is_active": True},
        {"name": "ECL-1", "room_pool_role": "ecl_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "available_slots": _all_open_slots(), "is_active": True},
    ]
    teachers = [
        {"acronym": "T1", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]},
        {"acronym": "T2", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]},
        {"acronym": "T3", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]},
    ]
    courses = [
        {"code": "CSE-3101", "title": "Algorithms", "dept_code": "CSE", "credit": 3.0, "class_type": "theory", "default_weekly_sessions": 2, "is_active": True},
        {"code": "CSE-3105", "title": "Software Engineering", "dept_code": "CSE", "credit": 2.0, "class_type": "theory", "default_weekly_sessions": 1, "theory_slot_mode": "default", "is_active": True},
        {"code": "CSE-4115", "title": "Machine Learning (ML)", "dept_code": "CSE", "credit": 2.0, "class_type": "theory", "default_weekly_sessions": 2, "theory_slot_mode": "consecutive_pair", "is_active": True},
        {"code": "CSE-3102", "title": "Algorithms Lab", "dept_code": "CSE", "credit": 1.5, "class_type": "lab", "default_weekly_sessions": 2, "is_active": True},
        {"code": "CSE-4116", "title": "Software Lab", "dept_code": "CSE", "credit": 2.0, "class_type": "lab", "default_weekly_sessions": 3, "is_active": True},
        {"code": "EEE-1222", "title": "Circuits Lab", "dept_code": "EEE", "credit": 1.0, "class_type": "lab", "default_weekly_sessions": 1, "is_active": True},
    ]
    rows = [
        make_row(batch="61", section="A", code="CSE-3101", title="Algorithms", dept="CSE", teacher="T1", classes=28, credit=3.0),
        make_row(batch="61", section="A", code="CSE-3105", title="Software Engineering", dept="CSE", teacher="T1", classes=19, credit=2.0),
        make_row(batch="61", section="A", code="CSE-4115", title="Machine Learning (ML)", dept="CSE", teacher="T2", classes=19, credit=2.0),
        make_row(batch="61", section="A", code="CSE-3102", title="Algorithms Lab", dept="CSE", teacher="T2", classes=28, credit=1.5),
        make_row(batch="61", section="A", code="CSE-4116", title="Software Lab", dept="CSE", teacher="T3", classes=28, credit=2.0),
        make_row(batch="61", section="A", code="EEE-1222", title="Circuits Lab", dept="EEE", teacher="T3", classes=19, credit=1.0),
    ]
    cfg = _make_cfg(
        teachers=teachers,
        rooms=rooms,
        courses=courses,
        policy_overrides={"low_credit_cse_theory_consecutive": False, "allow_sessional_across_break": False},
        settings_overrides={"low_credit_cse_theory_consecutive": False},
    )
    _ds, _norm, res = _solve_rows(rows, cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["policy_violation_count"] == 0

    by_code: dict[str, list[dict]] = {}
    for r in res["rows"]:
        by_code.setdefault(r["subject_code"], []).append(r)

    # Theory 3cr -> 2/wk on 2 separate days
    assert len(by_code["CSE-3101"]) == 2
    assert len({r["day"] for r in by_code["CSE-3101"]}) == 2

    # Theory 2cr (1-slot mode) -> 1/wk
    assert len(by_code["CSE-3105"]) == 1

    # Designated ML exception (2cr theory, consecutive_pair) -> 2 consecutive/wk same day & room
    ml_rows = sorted(by_code["CSE-4115"], key=lambda x: x["period"])
    assert len(ml_rows) == 2
    assert ml_rows[0]["day"] == ml_rows[1]["day"]
    assert ml_rows[1]["period"] == ml_rows[0]["period"] + 1
    assert not (ml_rows[0]["period"] == 3 and ml_rows[1]["period"] == 4)
    assert ml_rows[0]["room"] == ml_rows[1]["room"]

    # Lab 1.5cr -> 2/wk in CSE lab
    assert len(by_code["CSE-3102"]) == 2
    assert all(r["room"] == "ACL-1" for r in by_code["CSE-3102"])

    # Lab 2.0cr -> 3/wk in CSE lab (with 2 consecutive in same lab, never crossing break)
    assert len(by_code["CSE-4116"]) == 3
    assert all(r["room"] == "ACL-1" for r in by_code["CSE-4116"])
    assert res["validation"]["soft_metrics"]["r12_sessional_pairs"]["paired_two_credit_labs"] == 1

    # Lab 1.0cr -> 1/wk strictly in ECL-1
    assert len(by_code["EEE-1222"]) == 1
    assert by_code["EEE-1222"][0]["room"] == "ECL-1"

    # (c) Preflight check agrees with all 6 courses (0 credit mismatches) and flags bad counts
    pf_ok = preflight.validate_policy_readiness({
        "policy_snapshot": {"low_credit_cse_theory_consecutive": False},
        "faculty": teachers,
        "rooms": rooms,
        "courses": courses,
        "sections": [],
        "settings": {"periods": PERIODS_7_FALL, "low_credit_cse_theory_consecutive": False},
    })
    assert pf_ok["ok"] is True
    assert not any(w["id"] == "r12-r13-credit-sessions" for w in pf_ok["warnings"])

    bad_courses = copy.deepcopy(courses)
    bad_courses[-1]["default_weekly_sessions"] = 2  # 1.0cr lab wrong (expected 1)
    bad_courses[1]["default_weekly_sessions"] = 2   # 2.0cr 1-slot theory wrong (expected 1)
    pf_warn = preflight.validate_policy_readiness({
        "policy_snapshot": {"low_credit_cse_theory_consecutive": False},
        "faculty": teachers,
        "rooms": rooms,
        "courses": bad_courses,
        "sections": [],
        "settings": {"periods": PERIODS_7_FALL, "low_credit_cse_theory_consecutive": False},
    })
    mismatch = next(w for w in pf_warn["warnings"] if w["id"] == "r12-r13-credit-sessions")
    assert any("EEE-1222" in e and "expected 1" in e for e in mismatch["affected_entities"])
    assert any("CSE-3105" in e and "expected 1" in e for e in mismatch["affected_entities"])


# ── 3. Exclusive Lab Pool Bindings (`ECL-1` & `Physics Lab`) ────────────────


def test_exclusive_ecl1_and_physics_lab_bindings_never_leak_or_fallback_to_tba():
    """Verifies end-to-end that:
    - EEE labs bind strictly to `ECL-1` within declared windows (respecting booked slots),
    - Physics labs (`PHY-1272`, even without explicit physics_lab_course_codes) bind strictly
      to `Physics Lab` within declared windows and never leak into CSE labs or ECL-1,
    - Physics theory (`PHY-1171`) stays strictly in general classrooms,
    - Missing ECL-1 / Physics Lab rooms or exhausted windows yield proven INPUT_ERROR / INFEASIBLE,
    - Independent `_validate()` catches tampered wrong-pool or outside-window placements.
    """
    teachers = [
        {"acronym": "MRI", "employment_type": "permanent", "dept": "EEE", "off_days": ["Thursday", "Friday"]},
        {"acronym": "MMP", "employment_type": "permanent", "dept": "EEE", "off_days": ["Thursday", "Friday"]},
        {"acronym": "CSE1", "employment_type": "permanent", "dept": "CSE", "off_days": ["Friday", "Saturday"]},
    ]
    rooms = [
        {"name": "RAB-302", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "is_active": True},
        {"name": "ACL-1", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "is_active": True},
        {
            "name": "ECL-1",
            "room_pool_role": "ecl_lab",
            "is_lab": True,
            "is_gallery": False,
            "capacity": 45,
            "available_slots": [
                {"day": "Sunday", "period_idx": 2},
                {"day": "Monday", "period_idx": 2},
                {"day": "Tuesday", "period_idx": 2},
            ],
            "booked_slots": [{"day": "Monday", "period_idx": 2}],  # Leaves Sun P2 & Tue P2 only
            "is_active": True,
        },
        {
            "name": "Physics Lab",
            "room_pool_role": "physics_lab",
            "is_lab": True,
            "is_gallery": False,
            "capacity": 45,
            "available_slots": [
                {"day": "Sunday", "period_idx": 3},
                {"day": "Wednesday", "period_idx": 3},
            ],
            "is_active": True,
        },
    ]
    rows = [
        make_row(batch="67", section="A", code="EEE-2122", title="Electronics Lab", dept="EEE", teacher="MMP", classes=28, credit=1.5),
        make_row(batch="67", section="A", code="PHY-1272", title="Physics Sessional", dept="EEE", teacher="MRI", classes=28, credit=1.5),
        make_row(batch="67", section="A", code="PHY-1171", title="Physics", dept="EEE", teacher="MRI", classes=28, credit=3.0),
        make_row(batch="67", section="A", code="CSE-1102", title="Programming Lab", dept="CSE", teacher="CSE1", classes=28, credit=1.5),
    ]

    # Note: physics_lab_course_codes is intentionally empty [] to prove PHY-1272 STILL never leaks to ACL-1!
    cfg = _make_cfg(teachers=teachers, rooms=rooms, policy_overrides={"physics_lab_course_codes": []})
    ds, norm_cfg, res = _solve_rows(rows, cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["lab_room_violations"] == 0
    assert res["validation"]["unplaced_rooms"] == 0

    eee_lab = [r for r in res["rows"] if r["subject_code"] == "EEE-2122"]
    phy_lab = [r for r in res["rows"] if r["subject_code"] == "PHY-1272"]
    phy_th = [r for r in res["rows"] if r["subject_code"] == "PHY-1171"]
    cse_lab = [r for r in res["rows"] if r["subject_code"] == "CSE-1102"]

    assert len(eee_lab) == 2
    assert {r["room"] for r in eee_lab} == {"ECL-1"}
    assert {(r["day"], r["period"]) for r in eee_lab} == {("Sunday", 2), ("Tuesday", 2)}
    assert ("Monday", 2) not in {(r["day"], r["period"]) for r in eee_lab}  # Booked slot excluded

    assert len(phy_lab) == 2
    assert {r["room"] for r in phy_lab} == {"Physics Lab"}
    assert {(r["day"], r["period"]) for r in phy_lab} == {("Sunday", 3), ("Wednesday", 3)}

    assert len(phy_th) == 2
    assert {r["room"] for r in phy_th} == {"RAB-302"}
    assert len(cse_lab) == 2
    assert {r["room"] for r in cse_lab} == {"ACL-1"}

    # Tamper EEE-2122 into ACL-1 and PHY-1272 into ECL-1 -> _validate MUST reject both!
    tampered = copy.deepcopy(res["rows"])
    for r in tampered:
        if r["subject_code"] == "EEE-2122":
            r["room"] = "ACL-1"
            break
    for r in tampered:
        if r["subject_code"] == "PHY-1272":
            r["room"] = "ECL-1"
            break
    val_bad = solver._validate(ds, norm_cfg, tampered, norm_cfg["days"], {int(p["idx"]): p for p in norm_cfg["periods"]})
    assert val_bad["ok"] is False
    assert val_bad["lab_room_violations"] >= 2

    # Missing ECL-1 room -> proven R10 INPUT_ERROR (never falls back to ACL-1 or TBA)
    rooms_no_ecl = [r for r in rooms if r["name"] != "ECL-1"]
    _, _, res_no_ecl = _solve_rows(rows, _make_cfg(teachers=teachers, rooms=rooms_no_ecl))
    assert res_no_ecl["outcome"] == "INPUT_ERROR"
    assert any(c["rule"] == "R10" and c["code"] == "ecl_lab_no_room" for c in res_no_ecl["conflicts"])

    # Missing Physics Lab room -> proven R11 INPUT_ERROR (never leaks to ACL-1 or TBA)
    rooms_no_phy = [r for r in rooms if r["name"] != "Physics Lab"]
    _, _, res_no_phy = _solve_rows(rows, _make_cfg(teachers=teachers, rooms=rooms_no_phy, policy_overrides={"physics_lab_course_codes": []}))
    assert res_no_phy["outcome"] == "INPUT_ERROR"
    assert any(c["rule"] == "R11" and c["code"] == "physics_lab_no_room" for c in res_no_phy["conflicts"])

    # Exhausted ECL-1 windows (only 1 unbooked slot for a 2-session 1.5cr EEE lab) -> proven INFEASIBLE
    rooms_tight_ecl = copy.deepcopy(rooms)
    rooms_tight_ecl[2]["available_slots"] = [{"day": "Sunday", "period_idx": 2}]
    rooms_tight_ecl[2]["booked_slots"] = []
    _, _, res_tight = _solve_rows(rows, _make_cfg(teachers=teachers, rooms=rooms_tight_ecl))
    assert res_tight["outcome"] == "INFEASIBLE"
    assert res_tight["proven_infeasible"] is True
