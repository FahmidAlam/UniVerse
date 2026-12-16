"""Tests for Section Daily Class Bounds (2-5/7 normal, 6 worst-case fallback, flexible
left-to-right/right-to-left placement) and Faculty Daily Load (0-4 normal, 5 worst-case,
hard <= 5, zero-class days allowed).
"""
from __future__ import annotations

import copy
from collections import defaultdict

from conftest import build_workbook, make_row, period
import domain
import ingest
import solver


WEEKDAYS = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
]

PERIODS_7 = [
    period(1, "08:50", "10:05", "D"),
    period(2, "10:10", "11:25", "E"),
    period(3, "11:30", "12:45", "F"),
    period(4, "12:50", "14:05", "H"),
    period(5, "14:30", "15:45", "I"),
    period(6, "15:50", "17:05", "J"),
    period(7, "17:10", "18:25", "K"),
]


def _solve_raw(rows: list[dict], raw_cfg: dict, time_limit_s: float = 15.0):
    cfg = solver.load_config(override=raw_cfg)
    ds = ingest.ingest_bytes(
        build_workbook(rows),
        weeks_in_term=cfg["weeks_in_term"],
        fixed_sessions_per_week=cfg.get("fixed_sessions_per_week"),
        committee_policy=cfg.get("committee_policy"),
        courses_catalog=cfg.get("courses_catalog") or None,
    )
    res = solver.solve(ds, cfg, time_limit_s=time_limit_s, return_outcomes=True)
    return ds, cfg, res


def test_section_daily_bounds_target_2_to_5_avoiding_single_class_and_six_class_days():
    """Section with 10 weekly classes on a 7-slot grid stays strictly within 2..5 classes
    per active day (zero 1-class days and zero 6-class days)."""
    rows = [
        make_row(batch="66", section="A", code=f"CSE-11{i*2+1:02d}", teacher=f"T{i+1}", classes=28)
        for i in range(5)
    ]  # 5 courses x 2 sessions = 10 sessions
    raw_cfg = {
        "days": list(WEEKDAYS),
        "periods": PERIODS_7,
        "friday_no_p4": True,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
            {"name": "RAB-302", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [
            {"acronym": f"T{i+1}", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]}
            for i in range(5)
        ],
        "weeks_in_term": 14,
        "policy_snapshot": domain.CommitteePolicySnapshot().to_dict(),
    }
    _, _, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True

    by_day = defaultdict(int)
    for r in res["rows"]:
        by_day[r["day"]] += 1
    assert all(2 <= cnt <= 5 for cnt in by_day.values()), f"Expected 2..5 classes/active day, got {dict(by_day)}"
    sec_metrics = res["validation"]["soft_metrics"]["section_daily_classes"]
    assert sec_metrics["min_active_observed"] >= 2
    assert sec_metrics["max_observed"] <= 5
    assert sec_metrics["days_below_target_min"] == 0
    assert sec_metrics["days_at_worst_case_six"] == 0


def test_section_six_classes_ignored_when_five_feasible_but_allowed_as_worst_case_fallback():
    """On 2 open days (7 slots/day): 10 classes -> strictly 5+5 (0 days at 6);
    11 classes -> 6+5 fallback succeeds; 13 classes -> INFEASIBLE (>6/day hard cap)."""
    def _build_case(num_courses: int):
        rows = [
            make_row(batch="66", section="A", code=f"CSE-21{i*2+1:02d}", teacher=f"T{i+1}", classes=14)
            for i in range(num_courses)
        ]
        raw_cfg = {
            "days": ["Sunday", "Monday"],
            "periods": PERIODS_7,
            "rooms": [
                {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
            ],
            "teachers": [{"acronym": f"T{i+1}", "off_days": []} for i in range(num_courses)],
            "weeks_in_term": 14,
        }
        return _solve_raw(rows, raw_cfg)

    # (a) 10 classes on 2 days -> strictly 5+5 (worst-case 6 completely avoided)
    _, _, res_10 = _build_case(10)
    assert res_10["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res_10["validation"]["ok"] is True
    by_day_10 = defaultdict(int)
    for r in res_10["rows"]:
        by_day_10[r["day"]] += 1
    assert sorted(by_day_10.values()) == [5, 5]
    assert res_10["validation"]["soft_metrics"]["section_daily_classes"]["days_at_worst_case_six"] == 0

    # (b) 11 classes on 2 days -> worst-case 6+5 fallback succeeds cleanly
    ds_11, cfg_11, res_11 = _build_case(11)
    assert res_11["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res_11["validation"]["ok"] is True
    by_day_11 = defaultdict(int)
    for r in res_11["rows"]:
        by_day_11[r["day"]] += 1
    assert sorted(by_day_11.values()) == [5, 6]
    assert res_11["validation"]["soft_metrics"]["section_daily_classes"]["days_at_worst_case_six"] == 1

    # Tampering one class onto the 6-class day (making 7) fails _validate()
    tampered = copy.deepcopy(res_11["rows"])
    six_day = "Sunday" if by_day_11["Sunday"] == 6 else "Monday"
    other_day = "Monday" if six_day == "Sunday" else "Sunday"
    used_p = {r["period"] for r in tampered if r["day"] == six_day}
    free_p = next(p for p in range(1, 8) if p not in used_p)
    moved = next(r for r in tampered if r["day"] == other_day)
    moved["day"] = six_day
    moved["period"] = free_p
    pmeta = {int(p["idx"]): p for p in cfg_11["periods"]}
    moved["time_start"] = pmeta[free_p]["start"]
    moved["time_end"] = pmeta[free_p]["end"]
    val_bad = solver._validate(ds_11, cfg_11, tampered, cfg_11["days"], pmeta)
    assert val_bad["ok"] is False
    assert val_bad["policy_violations"].get("section_daily_cap_violations", 0) >= 1

    # (c) 13 classes on 2 days (max capacity 2 x 6 = 12) -> INFEASIBLE with proven SECTION_DAILY_CAP
    _, _, res_13 = _build_case(13)
    assert res_13["outcome"] == "INFEASIBLE"
    assert res_13["proven_infeasible"] is True
    sec_cap_conflicts = [
        c for c in res_13["conflicts"]
        if c["rule"] == "SECTION_DAILY_CAP" and c["code"] == "section_daily_cap_exceeded"
    ]
    assert len(sec_cap_conflicts) == 1
    assert sec_cap_conflicts[0]["entity_id"] == "66-A"


def test_section_allows_right_to_left_afternoon_slot_placement_without_gap_violation():
    """Flexible placement: when teachers are only free in late afternoon slots (P4..P7),
    the solver packs right-to-left cleanly without artificial infeasibility or >2-slot gaps."""
    rows = [
        make_row(batch="66", section="A", code="CSE-3101", teacher="G1", classes=14),
        make_row(batch="66", section="A", code="CSE-3103", teacher="G2", classes=14),
        make_row(batch="66", section="A", code="CSE-3105", teacher="G3", classes=14),
        make_row(batch="66", section="A", code="CSE-3107", teacher="G4", classes=14),
    ]
    raw_cfg = {
        "days": ["Sunday"],
        "periods": PERIODS_7,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [
            {
                "acronym": f"G{i}",
                "employment_type": "guest",
                "available_slots": [
                    {"day": "Sunday", "period_idx": p} for p in (4, 5, 6, 7)
                ],
            }
            for i in range(1, 5)
        ],
        "weeks_in_term": 14,
    }
    _, _, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    periods_used = sorted(r["period"] for r in res["rows"])
    assert periods_used == [4, 5, 6, 7]
    assert res["validation"]["soft_metrics"]["section_max_internal_gap"]["max_observed"] == 0


def test_faculty_daily_load_allows_zero_class_days_and_prefers_0_to_4_over_5():
    """Faculty members have zero every-day requirement (0-class days are natural),
    stay within 0..4 classes/day whenever feasible (e.g. 10 classes across 3 days -> max 4,
    never 5+5+0), and only use 5/day when strictly forced."""
    # (a) 10 classes across 3 open days -> max 4/day (e.g., 4+4+2 or 4+3+3), NOT 5+5+0
    rows_10 = [
        make_row(batch="66", section=sec, code=f"CSE-12{i*2+1:02d}", teacher="PROF1", classes=14)
        for i, sec in enumerate(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"])
    ]
    cfg_3days = {
        "days": ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"],
        "periods": PERIODS_7,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [
            {"acronym": "PROF1", "employment_type": "permanent", "off_days": ["Wednesday", "Thursday"]},
        ],
        "weeks_in_term": 14,
    }
    _, _, res_3d = _solve_raw(rows_10, cfg_3days)
    assert res_3d["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res_3d["validation"]["ok"] is True
    by_day_3d = defaultdict(int)
    for r in res_3d["rows"]:
        by_day_3d[r["day"]] += 1
    assert max(by_day_3d.values()) <= 4, f"Expected <=4 classes/day across 3 open days, got {dict(by_day_3d)}"
    fac_metrics = res_3d["validation"]["soft_metrics"]["max_faculty_daily_classes"]
    assert fac_metrics["max_observed"] <= 4
    assert fac_metrics["days_at_worst_case"] == 0
    assert fac_metrics["zero_class_days_allowed"] is True

    # (b) Lightly loaded permanent teacher (2 classes across 5 attendance days) naturally has 0-class days
    rows_light = [
        make_row(batch="66", section="A", code="CSE-1201", teacher="LIGHT1", classes=28),
    ]
    cfg_light = {
        "days": list(WEEKDAYS),
        "periods": PERIODS_7,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [
            {"acronym": "LIGHT1", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]},
        ],
        "weeks_in_term": 14,
        "policy_snapshot": domain.CommitteePolicySnapshot().to_dict(),
    }
    _, _, res_light = _solve_raw(rows_light, cfg_light)
    assert res_light["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res_light["validation"]["ok"] is True
    active_days = {r["day"] for r in res_light["rows"]}
    assert len(active_days) == 2
    assert res_light["validation"]["soft_metrics"]["max_faculty_daily_classes"]["teachers_with_zero_class_days"] == 1


def test_section_min_two_and_max_six_span_are_hard_enforced_and_validated():
    """Reachable sections MUST have >= 2 daytime classes on every active day and
    span <= 6 slots out of 7 (never occupying both P1 and P7); tampering fails _validate()."""
    rows = [
        make_row(batch="66", section="A", code=f"CSE-31{i*2+1:02d}", teacher=f"T{i+1}", classes=28)
        for i in range(4)
    ]  # 4 courses x 2 = 8 sessions across 7-day grid
    raw_cfg = {
        "days": list(WEEKDAYS),
        "periods": PERIODS_7,
        "friday_no_p4": True,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [
            {"acronym": f"T{i+1}", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]}
            for i in range(4)
        ],
        "weeks_in_term": 14,
        "policy_snapshot": domain.CommitteePolicySnapshot().to_dict(),
    }
    ds, cfg, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    sm = res["validation"]["soft_metrics"]["section_daily_classes"]
    assert sm["days_below_target_min"] == 0
    assert sm["min_active_observed"] >= 2
    assert sm["days_at_worst_case_six"] == 0
    assert sm["edge_anchored_pct"] == 100.0

    # Tamper 1: Move one class onto an empty open day so that day has ONLY 1 class -> MUST FAIL
    pmeta = {int(p["idx"]): p for p in cfg["periods"]}
    used_days = {r["day"] for r in res["rows"]}
    empty_open_days = [d for d in WEEKDAYS[:5] if d not in used_days]
    if empty_open_days:
        tampered_single = copy.deepcopy(res["rows"])
        day_counts = defaultdict(int)
        for r in tampered_single:
            day_counts[r["day"]] += 1
        donor_day = next(d for d, c in day_counts.items() if c >= 3) if any(c >= 3 for c in day_counts.values()) else next(iter(day_counts))
        moved = next(r for r in tampered_single if r["day"] == donor_day)
        moved["day"] = empty_open_days[0]
        moved["period"] = 1
        moved["time_start"] = pmeta[1]["start"]
        moved["time_end"] = pmeta[1]["end"]
        val_single = solver._validate(ds, cfg, tampered_single, cfg["days"], pmeta)
        assert val_single["ok"] is False
        assert val_single["policy_violations"].get("section_min_daily_violations", 0) >= 1

    # Tamper 2: Stretch a section's active day across P1 and P7 (7-slot span) -> MUST FAIL
    tampered_span = copy.deepcopy(res["rows"])
    first_day = res["rows"][0]["day"]
    same_day_rows = [r for r in tampered_span if r["day"] == first_day]
    assert len(same_day_rows) >= 2
    same_day_rows[0]["period"] = 1
    same_day_rows[0]["time_start"] = pmeta[1]["start"]
    same_day_rows[0]["time_end"] = pmeta[1]["end"]
    same_day_rows[-1]["period"] = 7
    same_day_rows[-1]["time_start"] = pmeta[7]["start"]
    same_day_rows[-1]["time_end"] = pmeta[7]["end"]
    val_span = solver._validate(ds, cfg, tampered_span, cfg["days"], pmeta)
    assert val_span["ok"] is False
    assert val_span["policy_violations"].get("section_daily_span_violations", 0) >= 1


def test_trimester_sections_strictly_use_tri_semester_rooms_and_labs():
    """Sections marked `calendar_system = 'trimester'` MUST strictly use rooms tagged
    `calendar_pool = 'tri_semester'` (for both theory and CSE labs), while bi-semester
    sections prefer shared rooms and may overflow into free tri-semester rooms."""
    rows = [
        # Trimester cohort 62-A (theory + CSE lab)
        make_row(batch="62", section="A", code="CSE-4203", title="Theory A", dept="CSE", teacher="T1", classes=28, credit=3.0),
        make_row(batch="62", section="A", code="CSE-4204", title="Lab A", dept="CSE", teacher="T2", classes=28, credit=1.5),
        # Bi-semester cohort 66-A (theory + CSE lab)
        make_row(batch="66", section="A", code="CSE-2101", title="Theory B", dept="CSE", teacher="T3", classes=28, credit=3.0),
        make_row(batch="66", section="A", code="CSE-2102", title="Lab B", dept="CSE", teacher="T4", classes=28, credit=1.5),
    ]
    raw_cfg = {
        "days": list(WEEKDAYS),
        "periods": PERIODS_7,
        "friday_no_p4": True,
        "rooms": [
            {"name": "RAB-302", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "shared", "is_active": True},
            {"name": "RAB-401", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "tri_semester", "is_active": True},
            {"name": "ACL-1", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "calendar_pool": "shared", "is_active": True},
            {"name": "ACL-4", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "calendar_pool": "tri_semester", "is_active": True},
        ],
        "sections": [
            {"batch": "62", "section": "A", "calendar_system": "trimester", "is_active": True},
            {"batch": "66", "section": "A", "calendar_system": "bi_semester", "is_active": True},
        ],
        "teachers": [
            {"acronym": f"T{i}", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]}
            for i in range(1, 5)
        ],
        "weeks_in_term": 14,
        "policy_snapshot": domain.CommitteePolicySnapshot().to_dict(),
    }
    ds, cfg, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["policy_violations"] == {}

    b62_th = [r["room"] for r in res["rows"] if r["batch"] == "62" and not r["is_lab"]]
    b62_lab = [r["room"] for r in res["rows"] if r["batch"] == "62" and r["is_lab"]]
    assert b62_th and all(rm == "RAB-401" for rm in b62_th), b62_th
    assert b62_lab and all(rm == "ACL-4" for rm in b62_lab), b62_lab

    # Tampering a trimester theory class into a shared room MUST fail _validate()
    pmeta = {int(p["idx"]): p for p in cfg["periods"]}
    tampered = copy.deepcopy(res["rows"])
    tri_row = next(r for r in tampered if r["batch"] == "62" and not r["is_lab"])
    tri_row["room"] = "RAB-302"
    val_bad = solver._validate(ds, cfg, tampered, cfg["days"], pmeta)
    assert val_bad["ok"] is False
    assert val_bad["policy_violations"].get("tri_semester_room_pool_violations", 0) == 1


def test_online_slot_never_used_when_daytime_cse_rooms_or_labs_remain_free():
    """With 2 daytime slots and 2 open classrooms (4 daytime room-slots) plus Online P8:
    4 sessions MUST fill daytime classrooms with 0 online classes and 0 unused daytime slots;
    5 sessions MUST fill all 4 daytime slots (0 unused) and place exactly 1 session online."""
    periods_with_online = [
        period(1, "08:50", "10:05", "D"),
        period(2, "10:10", "11:25", "E"),
        period(8, "19:00", "20:20", "L"),
    ]
    base_cfg = {
        "days": ["Sunday"],
        "periods": periods_with_online,
        "online_periods": [8],
        "allow_online_periods": True,
        "rooms": [
            {"name": "RAB-302", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "is_active": True},
            {"name": "RKB-404", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "is_active": True},
        ],
        "teachers": [{"acronym": f"T{i}", "off_days": []} for i in range(1, 6)],
        "weeks_in_term": 14,
    }
    rows_4 = [
        make_row(batch="66", section="A", code="CSE-1101", teacher="T1", classes=14),
        make_row(batch="66", section="A", code="CSE-1103", teacher="T2", classes=14),
        make_row(batch="67", section="A", code="CSE-2101", teacher="T3", classes=14),
        make_row(batch="67", section="A", code="CSE-2103", teacher="T4", classes=14),
    ]
    _, _, res_4 = _solve_raw(rows_4, base_cfg)
    assert res_4["validation"]["ok"] is True
    ol_4 = res_4["validation"]["soft_metrics"]["online_last_resort"]
    assert ol_4["online_sessions"] == 0
    assert ol_4["unused_daytime_cse_room_slots"] == 0

    rows_5 = rows_4 + [make_row(batch="68", section="A", code="CSE-3101", teacher="T5", classes=14)]
    _, _, res_5 = _solve_raw(rows_5, base_cfg)
    assert res_5["validation"]["ok"] is True
    ol_5 = res_5["validation"]["soft_metrics"]["online_last_resort"]
    assert ol_5["online_sessions"] == 1
    assert ol_5["theoretical_min_online"] == 1
    assert ol_5["unused_daytime_cse_room_slots"] == 0


def _min_daily_case(courses: list[tuple[str, float]], **settings):
    rows = [
        make_row(batch="66", section="A", code=code, teacher=f"T{i}", classes=28, credit=credit)
        for i, (code, credit) in enumerate(courses)
    ]
    raw_cfg = {
        "days": list(WEEKDAYS),
        "rooms": [
            {"name": "R-1", "is_lab": False, "is_gallery": False, "is_active": True},
            {"name": "ACL-1", "is_lab": True, "is_gallery": False, "is_active": True},
        ],
        "teachers": [
            {"acronym": f"T{i}", "employment_type": "permanent", "off_days": []}
            for i in range(len(courses))
        ],
        "policy_snapshot": domain.CommitteePolicySnapshot().to_dict(),
        "settings": {
            "semester_label": "Fall 2026",
            "periods": PERIODS_7,
            "weeks_in_term": 14,
            "online_periods": [8],
            "allow_online_periods": False,
            **settings,
        },
    }
    return _solve_raw(rows, raw_cfg)


def test_min_daily_softens_only_when_no_timetable_could_meet_it():
    """A 2-slot block plus a 3-credit course: four classes, but the 3-credit course needs
    two days and the block can only accompany one of them. The session count alone
    (4 >= 2 x 2) used to call that reachable and make the whole solve INFEASIBLE."""
    _, _, res = _min_daily_case([("CSE-1201", 1.5), ("CSE-3101", 3.0)])
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["policy_violations"].get("section_min_daily_violations", 0) == 0
    # Softened, not dropped: the one avoidable single-class day is still avoided.
    assert res["validation"]["soft_metrics"]["section_daily_classes"]["days_below_target_min"] == 1


def test_min_daily_stays_hard_when_a_companion_course_makes_it_reachable():
    """Adding one more 3-credit course gives both days a companion, so the minimum is hard
    again: the solver meets it, and the validator rejects a tampered single-class day."""
    ds, cfg, res = _min_daily_case([("CSE-1201", 1.5), ("CSE-3101", 3.0), ("CSE-3201", 3.0)])
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["soft_metrics"]["section_daily_classes"]["days_below_target_min"] == 0

    tampered = copy.deepcopy(res["rows"])
    used_days = {r["day"] for r in tampered}
    moved = next(r for r in tampered if r["subject_code"] == "CSE-3101")
    moved["day"] = next(d for d in WEEKDAYS if d not in used_days)
    bad = solver._validate(ds, cfg, tampered, cfg["days"], {int(p["idx"]): p for p in cfg["periods"]})
    assert bad["ok"] is False
    assert bad["policy_violations"].get("section_min_daily_violations", 0) >= 1
