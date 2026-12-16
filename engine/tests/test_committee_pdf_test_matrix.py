"""End-to-end tests for Committee Test Configuration (Teacher OFF Day & Slot Information PDF).

Covers every faculty, room/lab, and course scheduling rule in the committee specification
dynamically (zero hardcoded initials, rooms, or course codes in solver logic) in full
harmony with R1-R16, D1-D6, Friday minimization, faculty/section daily bounds, section
gap limits, and CSE lab theory overflow.
"""

from __future__ import annotations

import copy
from conftest import build_workbook, make_row, period

import domain
import ingest
import policy_constraints
import preflight
import room_policy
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

PERIODS_7_FALL = [
    period(1, "08:50", "10:05", "D"),
    period(2, "10:10", "11:25", "E"),
    period(3, "11:30", "12:45", "F"),
    period(4, "13:10", "14:25", "H"),  # Break sits after P3 (12:45-13:10)
    period(5, "14:30", "15:45", "I"),
    period(6, "15:50", "17:05", "J"),
    period(7, "17:10", "18:25", "K"),
]


def _solve_matrix(rows: list[dict], raw_cfg: dict, time_limit_s: float = 15.0):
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


def _base_pdf_rooms() -> list[dict]:
    return [
        {"name": "RAB-302", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "is_active": True},
        {"name": "RAB-304", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "is_active": True},
        {"name": "RAB-306", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "is_active": True},
        {"name": "RAB-401", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "calendar_pool": "tri_semester", "is_active": True},
        {"name": "RAB-G-2", "room_pool_role": "gallery", "is_lab": False, "is_gallery": True, "capacity": 100, "is_active": True},
        {
            "name": "RAB-111 (LL)",
            "room_pool_role": "general",
            "is_lab": False,
            "is_gallery": False,
            "capacity": 50,
            "unavailable_days": ["Friday", "Saturday"],
            "is_active": True,
        },
        {
            "name": "RKB-106",
            "room_pool_role": "general",
            "is_lab": False,
            "is_gallery": False,
            "capacity": 55,
            "booked_slots": [{"day": "Monday", "period_idx": 2}],
            "is_active": True,
        },
        {
            "name": "RKB-407",
            "room_pool_role": "general",
            "is_lab": False,
            "is_gallery": False,
            "capacity": 55,
            "booked_slots": [
                {"day": "Monday", "period_idx": 3},
                {"day": "Thursday", "period_idx": 4},
            ],
            "is_active": True,
        },
        {"name": "RKB-403", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "calendar_pool": "tri_semester", "is_active": True},
        {"name": "ACL-1", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "is_active": True},
        {"name": "ACL-2", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "calendar_pool": "tri_semester", "is_active": True},
        {"name": "ACL-4", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "calendar_pool": "tri_semester", "is_active": True},
        {"name": "NL", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "is_active": True},
    ]


def _make_cfg(
    *,
    teachers: list[dict],
    rooms: list[dict] | None = None,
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
        "rooms": rooms if rooms is not None else _base_pdf_rooms(),
        "teachers": teachers,
        "policy_snapshot": snap,
        **({"courses": courses} if courses is not None else {}),
        "settings": settings,
    }


def test_pdf_mixed_faculty_constraints_booked_avoided_soft_strict_and_contractual():
    """Models ARU, AIC (time range), ISH, SAB (avoid P1), KJH (P1-2), PRB (booked+pref),
    MKH & SDR (strict 4-slot SUST windows), and NI & ARK (Contractual CE with Sat booked)."""
    teachers = [
        {"acronym": "ARU", "employment_type": "permanent", "off_days": ["Thursday", "Friday"]},
        {
            "acronym": "AIC",
            "employment_type": "permanent",
            "off_days": ["Thursday", "Friday"],
            "external_blocked_slots": [{"day": "Monday", "start": "13:10", "end": "16:10"}],
        },
        {
            "acronym": "ISH",
            "employment_type": "permanent",
            "off_days": ["Friday", "Saturday"],
            "external_blocked_slots": [
                {"day": "Sunday", "period_idx": 5},
                {"day": "Monday", "period_idx": 1},
                {"day": "Monday", "period_idx": 3},
                {"day": "Monday", "period_idx": 4},
                {"day": "Monday", "period_idx": 7},
                {"day": "Wednesday", "period_idx": 4},
                {"day": "Thursday", "period_idx": 3},
                {"day": "Thursday", "period_idx": 4},
            ],
        },
        {
            "acronym": "SAB",
            "employment_type": "permanent",
            "off_days": ["Friday", "Saturday"],
            "avoided_slots": [
                {"day": d, "period_idx": 1}
                for d in ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday")
            ],
        },
        {
            "acronym": "KJH",
            "employment_type": "permanent",
            "off_days": ["Friday", "Saturday"],
            "preferred_slots": [
                {"day": d, "period_idx": p}
                for d in ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday")
                for p in (1, 2)
            ],
            "preferred_slots_mode": "soft",
        },
        {
            "acronym": "PRB",
            "employment_type": "permanent",
            "off_days": ["Thursday", "Friday"],
            "external_blocked_slots": [
                {"day": "Monday", "period_idx": 4},
                {"day": "Tuesday", "period_idx": 4},
                {"day": "Saturday", "period_idx": 3},
                {"day": "Saturday", "period_idx": 4},
            ],
            "preferred_slots": [
                {"day": d, "period_idx": p}
                for d in ("Monday", "Tuesday")
                for p in (2, 3, 5, 6)
            ],
            "preferred_slots_mode": "soft",
        },
        {
            "acronym": "MKH",
            "employment_type": "adjunct",
            "is_sust_adjunct": True,
            "off_days": [],
            "preferred_slots": [
                {"day": "Tuesday", "period_idx": 2},
                {"day": "Tuesday", "period_idx": 3},
                {"day": "Saturday", "period_idx": 2},
                {"day": "Saturday", "period_idx": 3},
            ],
            "preferred_slots_mode": "strict",
        },
        {
            "acronym": "SDR",
            "employment_type": "adjunct",
            "is_sust_adjunct": True,
            "off_days": [],
            "preferred_slots": [
                {"day": "Sunday", "period_idx": 1},
                {"day": "Sunday", "period_idx": 2},
                {"day": "Tuesday", "period_idx": 1},
                {"day": "Tuesday", "period_idx": 2},
            ],
            "preferred_slots_mode": "strict",
        },
        {
            "acronym": "NI",
            "employment_type": "contractual",
            "dept": "CE",
            "off_days": ["Thursday", "Friday"],
            "external_blocked_slots": [
                {"day": "Saturday", "period_idx": p} for p in range(1, 8)
            ],
        },
        {
            "acronym": "ARK",
            "employment_type": "contractual",
            "dept": "CE",
            "off_days": ["Thursday", "Friday"],
            "external_blocked_slots": [
                {"day": "Saturday", "period_idx": p} for p in range(1, 8)
            ],
        },
    ]

    rows = [
        make_row(batch="61", section="A", code="CSE-1101", teacher="ARU", classes=28, credit=3.0),
        make_row(batch="61", section="A", code="CSE-1103", teacher="AIC", classes=28, credit=3.0),
        make_row(batch="61", section="A", code="CSE-1105", teacher="ISH", classes=28, credit=3.0),
        make_row(batch="61", section="A", code="CSE-1107", teacher="SAB", classes=28, credit=3.0),
        make_row(batch="61", section="A", code="CSE-1109", teacher="KJH", classes=28, credit=3.0),
        make_row(batch="61", section="B", code="CSE-2101", teacher="PRB", classes=28, credit=3.0),
        make_row(batch="61", section="B", code="CSE-2103", teacher="MKH", classes=28, credit=3.0),
        make_row(batch="61", section="B", code="CSE-2105", teacher="SDR", classes=28, credit=3.0),
        make_row(batch="61", section="B", code="CE-1101", teacher="NI", dept="CE", classes=28, credit=3.0),
        make_row(batch="61", section="B", code="CE-1103", teacher="ARK", dept="CE", classes=28, credit=3.0),
    ]

    cfg = _make_cfg(
        teachers=teachers,
        policy_overrides={
            # Section 61-B has MKH on Saturday, so allow Thursday+Friday weekend for 61-B
            "section_weekend_overrides": [
                {"batch": "61", "section": "B", "weekend_days": ["Thursday", "Friday"], "calendar_system": "bi_semester"},
            ],
        },
    )
    _ds, _norm_cfg, res = _solve_matrix(rows, cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["policy_violation_count"] == 0

    by_t: dict[str, list[dict]] = {}
    for r in res["rows"]:
        by_t.setdefault(r["teacher_code"], []).append(r)

    # ARU: Thu, Fri OFF
    assert all(r["day"] not in ("Thursday", "Friday") for r in by_t["ARU"])

    # AIC: Thu, Fri OFF + Monday 13:10-16:10 (P4, P5, P6) hard-booked
    for r in by_t["AIC"]:
        assert r["day"] not in ("Thursday", "Friday")
        if r["day"] == "Monday":
            assert r["period"] not in (4, 5, 6)

    # ISH: Fri, Sat OFF + specific booked slots hard-excluded
    ish_booked = {
        ("Sunday", 5),
        ("Monday", 1),
        ("Monday", 3),
        ("Monday", 4),
        ("Monday", 7),
        ("Wednesday", 4),
        ("Thursday", 3),
        ("Thursday", 4),
    }
    for r in by_t["ISH"]:
        assert r["day"] not in ("Friday", "Saturday")
        assert (r["day"], r["period"]) not in ish_booked

    # SAB: avoided slot 1 -> zero classes in P1
    assert all(r["period"] != 1 for r in by_t["SAB"])
    assert res["soft_metrics"]["r8_faculty_preferences"]["avoided_hits"] == 0

    # KJH: preferred P1, P2 -> every class in P1 or P2
    assert all(r["period"] in (1, 2) for r in by_t["KJH"])

    # PRB: never in booked slots Mon 4, Tue 4, Sat 3/4; prefers Mon/Tue 2/3/5/6
    prb_booked = {("Monday", 4), ("Tuesday", 4), ("Saturday", 3), ("Saturday", 4)}
    for r in by_t["PRB"]:
        assert r["day"] not in ("Thursday", "Friday")
        assert (r["day"], r["period"]) not in prb_booked

    # MKH: STRICT exclusive 4-slot window (Tue 2/3, Sat 2/3)
    mkh_allowed = {("Tuesday", 2), ("Tuesday", 3), ("Saturday", 2), ("Saturday", 3)}
    assert len(by_t["MKH"]) == 2
    assert all((r["day"], r["period"]) in mkh_allowed for r in by_t["MKH"])

    # SDR: STRICT exclusive 4-slot window (Sun 1/2, Tue 1/2)
    sdr_allowed = {("Sunday", 1), ("Sunday", 2), ("Tuesday", 1), ("Tuesday", 2)}
    assert len(by_t["SDR"]) == 2
    assert all((r["day"], r["period"]) in sdr_allowed for r in by_t["SDR"])

    # NI & ARK: Contractual CE -> Thu, Fri OFF + Saturday P1-P7 booked (never scheduled Thu/Fri/Sat)
    for tc in ("NI", "ARK"):
        assert all(r["day"] not in ("Thursday", "Friday", "Saturday") for r in by_t[tc])


def test_pdf_strict_preferred_window_infeasibility_and_validator():
    """Over-committing a strict window reports R8 INFEASIBLE, and post-solve validation flags escapes."""
    teachers = [
        {
            "acronym": "MKH",
            "employment_type": "adjunct",
            "is_sust_adjunct": True,
            "preferred_slots": [
                {"day": "Tuesday", "period_idx": 2},
                {"day": "Wednesday", "period_idx": 2},
            ],
            "preferred_slots_mode": "strict",
        },
    ]
    rows = [
        make_row(batch="61", section="A", code="CSE-3101", teacher="MKH", classes=42, credit=3.0),  # 3/wk > 2 strict slots
    ]
    cfg = _make_cfg(teachers=teachers)
    _ds, _norm, res = _solve_matrix(rows, cfg)
    assert res["outcome"] == "INFEASIBLE"
    assert any(c["rule"] == "R8" and c["entity_id"] == "MKH" for c in res["conflicts"])

    # Independent validator check: placing MKH outside strict window raises r8_strict_window_violations
    ok_rows = [make_row(batch="61", section="A", code="CSE-3101", teacher="MKH", classes=28, credit=3.0)]
    ds_ok, norm_ok, res_ok = _solve_matrix(ok_rows, cfg)
    assert res_ok["outcome"] in ("OPTIMAL", "FEASIBLE")
    tampered = copy.deepcopy(res_ok["rows"])
    tampered[0]["day"] = "Sunday"
    tampered[0]["period"] = 1
    tampered[0]["time_start"] = "08:50"
    tampered[0]["time_end"] = "10:05"
    val = solver._validate(
        ds_ok,
        norm_ok,
        tampered,
        norm_ok["days"],
        {int(p["idx"]): p for p in norm_ok["periods"]},
    )
    assert val["ok"] is False
    assert val["policy_violations"].get("r8_strict_window_violations", 0) >= 1


def test_pdf_pending_eee_guest_availability_modes():
    """EEE 'To be filled in later' guest faculty: blocked under strict_whitelist, solvable under open_until_declared,
    while declared guest whitelists remain strictly enforced."""
    teachers = [
        {"acronym": "MRI", "employment_type": "guest", "dept": "EEE", "available_slots": []},
        {
            "acronym": "FMS",
            "employment_type": "guest",
            "dept": "EEE",
            "available_slots": [{"day": "Sunday", "period_idx": 1}, {"day": "Tuesday", "period_idx": 1}],
        },
    ]
    rows = [
        make_row(batch="61", section="A", code="EEE-1101", teacher="MRI", dept="EEE", classes=28, credit=3.0),
        make_row(batch="61", section="A", code="EEE-1103", teacher="FMS", dept="EEE", classes=28, credit=3.0),
    ]

    # 1. Default strict_whitelist -> MRI fails with R5 INPUT_ERROR
    strict_cfg = _make_cfg(teachers=teachers, settings_overrides={"guest_pending_availability_mode": "strict_whitelist"})
    _ds1, _cfg1, res1 = _solve_matrix(rows, strict_cfg)
    assert res1["outcome"] == "INPUT_ERROR"
    assert any(c["rule"] == "R5" and c["entity_id"] == "MRI" for c in res1["conflicts"])

    # Preflight mirrors strict blocker
    pf_strict = preflight.validate_policy_readiness({
        "policy_snapshot": strict_cfg["policy_snapshot"],
        "faculty": teachers,
        "rooms": strict_cfg["rooms"],
        "courses": [],
        "sections": [],
        "settings": strict_cfg["settings"],
    })
    assert pf_strict["ok"] is False
    assert any(b["rule_id"] == "FAC-02" and b["legacy_rule"] == "R5" and "MRI" in b["affected_entities"] for b in pf_strict["blockers"])

    # 2. Global open_until_declared -> MRI solves cleanly AND FMS still strictly honors Sun P1 & Tue P1
    open_cfg = _make_cfg(
        teachers=teachers,
        policy_overrides={"guest_pending_availability_mode": "open_until_declared"},
        settings_overrides={"guest_pending_availability_mode": "open_until_declared"},
    )
    _ds2, _cfg2, res2 = _solve_matrix(rows, open_cfg)
    assert res2["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res2["validation"]["ok"] is True
    assert res2["validation"]["policy_violation_count"] == 0
    fms_rows = [r for r in res2["rows"] if r["teacher_code"] == "FMS"]
    assert len(fms_rows) == 2
    assert all((r["day"], r["period"]) in {("Sunday", 1), ("Tuesday", 1)} for r in fms_rows)

    # Preflight emits warning (not blocker) under open_until_declared
    pf_open = preflight.validate_policy_readiness({
        "policy_snapshot": open_cfg["policy_snapshot"],
        "faculty": teachers,
        "rooms": open_cfg["rooms"],
        "courses": [],
        "sections": [],
        "settings": open_cfg["settings"],
    })
    assert pf_open["ok"] is True
    assert any(w["rule_id"] == "FAC-02" and w["legacy_rule"] == "R5" and "MRI" in w["affected_entities"] for w in pf_open["warnings"])

    # 3. Per-faculty open_until_declared overrides global strict_whitelist
    per_fac_teachers = [
        {
            "acronym": "MRI",
            "employment_type": "guest",
            "dept": "EEE",
            "available_slots": [],
            "pending_availability_mode": "open_until_declared",
        },
        teachers[1],
    ]
    per_fac_cfg = _make_cfg(
        teachers=per_fac_teachers,
        settings_overrides={"guest_pending_availability_mode": "strict_whitelist"},
    )
    _ds3, _cfg3, res3 = _solve_matrix(rows, per_fac_cfg)
    assert res3["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res3["validation"]["ok"] is True


def test_pdf_room_booked_slots_and_weekday_only_rab_111_hard_exclusion():
    """RKB-106 Mon P2, RKB-407 Mon P3 & Thu P4, and RAB-111 (LL) Fri/Sat closed are hard-excluded
    in CP-SAT slot capacity, room assignment, and _validate()."""
    # Single-room stress test for RKB-106 (Mon P2 booked) and RKB-407 (Mon P3, Thu P4 booked)
    rooms = [
        {
            "name": "RKB-106",
            "room_pool_role": "general",
            "is_lab": False,
            "is_gallery": False,
            "capacity": 55,
            "booked_slots": [{"day": "Monday", "period_idx": 2}],
            "is_active": True,
        },
        {
            "name": "RKB-407",
            "room_pool_role": "general",
            "is_lab": False,
            "is_gallery": False,
            "capacity": 55,
            "booked_slots": [
                {"day": "Monday", "period_idx": 3},
                {"day": "Thursday", "period_idx": 4},
            ],
            "is_active": True,
        },
        {
            "name": "RAB-111 (LL)",
            "room_pool_role": "general",
            "is_lab": False,
            "is_gallery": False,
            "capacity": 50,
            "unavailable_days": ["Friday", "Saturday"],
            "is_active": True,
        },
    ]
    teachers = [
        {"acronym": "T1", "employment_type": "permanent", "off_days": ["Thursday", "Friday"]},
        {"acronym": "T2", "employment_type": "permanent", "off_days": ["Thursday", "Friday"]},
        {"acronym": "T3", "employment_type": "permanent", "off_days": ["Thursday", "Friday"]},
    ]
    rows = [
        make_row(batch="61", section="A", code="CSE-1101", teacher="T1", classes=28, credit=3.0),
        make_row(batch="61", section="B", code="CSE-1103", teacher="T2", classes=28, credit=3.0),
        make_row(batch="61", section="C", code="CSE-1105", teacher="T3", classes=28, credit=3.0),
    ]
    cfg = _make_cfg(
        teachers=teachers,
        rooms=rooms,
        policy_overrides={
            "default_section_weekend": ["Thursday", "Friday"],
        },
    )
    ds, norm_cfg, res = _solve_matrix(rows, cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True

    for r in res["rows"]:
        if r["room"] == "RKB-106":
            assert not (r["day"] == "Monday" and r["period"] == 2)
        if r["room"] == "RKB-407":
            assert not (r["day"] == "Monday" and r["period"] == 3)
            assert not (r["day"] == "Thursday" and r["period"] == 4)
        if r["room"] == "RAB-111 (LL)":
            assert r["day"] not in ("Friday", "Saturday")

    # Tamper a row into RKB-106 Mon P2 and RAB-111 Saturday -> _validate MUST catch both!
    tampered = copy.deepcopy(res["rows"])
    tampered[0]["room"] = "RKB-106"
    tampered[0]["day"] = "Monday"
    tampered[0]["period"] = 2
    tampered[0]["time_start"] = "10:10"
    tampered[0]["time_end"] = "11:25"
    tampered[1]["room"] = "RAB-111 (LL)"
    tampered[1]["day"] = "Saturday"
    tampered[1]["period"] = 1
    tampered[1]["time_start"] = "08:50"
    tampered[1]["time_end"] = "10:05"
    val = solver._validate(
        ds,
        norm_cfg,
        tampered,
        norm_cfg["days"],
        {int(p["idx"]): p for p in norm_cfg["periods"]},
    )
    assert val["ok"] is False
    assert val["policy_violations"].get("r14_room_window_violations", 0) >= 2


def test_pdf_two_credit_theory_single_slot_mode_with_ml_consecutive_exception():
    """PDF Section 3: 2-credit theory courses run as 1 slot per class (separate days),
    with exception course ML (CSE-4115) running as 2 consecutive slots (same day & room)."""
    teachers = [
        {"acronym": "ARU", "employment_type": "permanent", "off_days": ["Thursday", "Friday"]},
        {"acronym": "EBH", "employment_type": "permanent", "off_days": ["Thursday", "Friday"]},
    ]
    courses = [
        {
            "code": "CSE-3105",
            "title": "Software Engineering",
            "dept_code": "CSE",
            "credit": 2.0,
            "class_type": "theory",
            "is_service": False,
            "is_physics_lab": False,
            "theory_slot_mode": "default",
            "is_active": True,
        },
        {
            "code": "CSE-4115",
            "title": "Machine Learning (ML)",
            "dept_code": "CSE",
            "credit": 2.0,
            "class_type": "theory",
            "is_service": False,
            "is_physics_lab": False,
            "theory_slot_mode": "consecutive_pair",
            "is_active": True,
        },
        {
            "code": "CSE-4117",
            "title": "AI Seminar (Note-Tag Exception)",
            "dept_code": "CSE",
            "credit": 2.0,
            "class_type": "theory",
            "is_service": False,
            "is_physics_lab": False,
            "notes": "[r13:consecutive_pair]",
            "is_active": True,
        },
    ]
    rows = [
        make_row(batch="61", section="A", code="CSE-3105", title="Software Engineering", teacher="ARU", classes=28, credit=2.0),
        make_row(batch="61", section="A", code="CSE-4115", title="Machine Learning (ML)", teacher="EBH", classes=28, credit=2.0),
        make_row(batch="61", section="A", code="CSE-4117", title="AI Seminar", teacher="ARU", classes=28, credit=2.0),
    ]
    cfg = _make_cfg(
        teachers=teachers,
        courses=courses,
        policy_overrides={"low_credit_cse_theory_consecutive": False},
        settings_overrides={"low_credit_cse_theory_consecutive": False},
    )
    ds, norm_cfg, res = _solve_matrix(rows, cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["policy_violation_count"] == 0
    assert res["validation"]["same_day_sessions"] == 0

    by_code: dict[str, list[dict]] = {}
    for r in res["rows"]:
        by_code.setdefault(r["subject_code"], []).append(r)

    # Regular 2-credit theory CSE-3105 runs 1 slot/class per week in 1-slot-per-class mode
    se_rows = by_code["CSE-3105"]
    assert len(se_rows) == 1

    # Exception ML (CSE-4115) and note-tagged CSE-4117 run as 2 consecutive slots on the same day & room
    for exc_code in ("CSE-4115", "CSE-4117"):
        exc_rows = sorted(by_code[exc_code], key=lambda item: item["period"])
        assert len(exc_rows) == 2
        assert exc_rows[0]["day"] == exc_rows[1]["day"]
        assert exc_rows[1]["period"] == exc_rows[0]["period"] + 1
        assert not (exc_rows[0]["period"] == 3 and exc_rows[1]["period"] == 4)  # never crosses midday break
        assert exc_rows[0]["room"] == exc_rows[1]["room"]

    # Tamper ML so its 2 classes are on different rooms -> _validate must flag r13_low_credit_theory_violations
    tampered = copy.deepcopy(res["rows"])
    ml_idx = [i for i, r in enumerate(tampered) if r["subject_code"] == "CSE-4115"]
    tampered[ml_idx[1]]["room"] = "RAB-306" if tampered[ml_idx[0]]["room"] != "RAB-306" else "RAB-304"
    val = solver._validate(
        ds,
        norm_cfg,
        tampered,
        norm_cfg["days"],
        {int(p["idx"]): p for p in norm_cfg["periods"]},
    )
    assert val["ok"] is False
    assert val["policy_violations"].get("r13_low_credit_theory_violations", 0) >= 1


def test_pdf_full_harmony_with_existing_rules_friday_caps_and_cse_lab_overflow():
    """Full integrated check combining PDF faculty/room/2-cr rules with Friday minimization,
    <= 5 faculty daily cap, 2-5/6 section daily bounds, <= 2 section gap, and CSE lab overflow."""
    rooms = [
        {"name": "RAB-302", "room_pool_role": "general", "is_lab": False, "is_gallery": False, "capacity": 55, "is_active": True},
        {
            "name": "RKB-106",
            "room_pool_role": "general",
            "is_lab": False,
            "is_gallery": False,
            "capacity": 55,
            "booked_slots": [{"day": "Monday", "period_idx": 2}],
            "is_active": True,
        },
        {
            "name": "RAB-111 (LL)",
            "room_pool_role": "general",
            "is_lab": False,
            "is_gallery": False,
            "capacity": 50,
            "unavailable_days": ["Friday", "Saturday"],
            "is_active": True,
        },
        {"name": "ACL-1", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "is_active": True},
        {"name": "ACL-2", "room_pool_role": "cse_lab", "is_lab": True, "is_gallery": False, "capacity": 45, "calendar_pool": "tri_semester", "is_active": True},
    ]
    teachers = [
        {"acronym": "SAB", "employment_type": "permanent", "off_days": ["Friday", "Saturday"], "avoided_slots": [{"day": d, "period_idx": 1} for d in WEEKDAYS[:5]]},
        {"acronym": "KJH", "employment_type": "permanent", "off_days": ["Friday", "Saturday"], "preferred_slots": [{"day": d, "period_idx": p} for d in WEEKDAYS[:5] for p in (1, 2)]},
        {"acronym": "MKH", "employment_type": "adjunct", "is_sust_adjunct": True, "preferred_slots": [{"day": "Tuesday", "period_idx": 2}, {"day": "Tuesday", "period_idx": 3}, {"day": "Saturday", "period_idx": 2}, {"day": "Saturday", "period_idx": 3}], "preferred_slots_mode": "strict"},
        {"acronym": "NI", "employment_type": "contractual", "dept": "CE", "off_days": ["Thursday", "Friday"], "external_blocked_slots": [{"day": "Saturday", "period_idx": p} for p in range(1, 8)]},
        {"acronym": "MRI", "employment_type": "guest", "dept": "EEE", "available_slots": []},
    ]
    courses = [
        {"code": "CSE-4115", "title": "Machine Learning", "dept_code": "CSE", "credit": 2.0, "class_type": "theory", "theory_slot_mode": "consecutive_pair", "is_active": True},
        {"code": "CSE-3105", "title": "Software Engineering", "dept_code": "CSE", "credit": 2.0, "class_type": "theory", "theory_slot_mode": "default", "is_active": True},
    ]
    rows = [
        make_row(batch="61", section="A", code="CSE-3105", teacher="SAB", classes=28, credit=2.0),
        make_row(batch="61", section="A", code="CSE-4115", teacher="KJH", classes=28, credit=2.0),
        make_row(batch="61", section="A", code="CSE-3102", title="Software Engineering Lab", teacher="SAB", classes=28, credit=1.5),
        make_row(batch="61", section="A", code="CE-1101", teacher="NI", dept="CE", classes=28, credit=3.0),
        make_row(batch="61", section="A", code="EEE-1101", teacher="MRI", dept="EEE", classes=28, credit=3.0),
        make_row(batch="61", section="B", code="CSE-4101", teacher="MKH", classes=28, credit=3.0),
        make_row(batch="61", section="B", code="CSE-4115", teacher="KJH", classes=28, credit=2.0),
    ]
    cfg = _make_cfg(
        teachers=teachers,
        rooms=rooms,
        courses=courses,
        policy_overrides={
            "low_credit_cse_theory_consecutive": False,
            "guest_pending_availability_mode": "open_until_declared",
            "allow_theory_in_cse_labs": True,
            "section_weekend_overrides": [
                {"batch": "61", "section": "B", "weekend_days": ["Thursday", "Friday"], "calendar_system": "bi_semester"},
            ],
        },
        settings_overrides={
            "low_credit_cse_theory_consecutive": False,
            "guest_pending_availability_mode": "open_until_declared",
            "allow_theory_in_cse_labs": True,
        },
    )
    _ds, _norm, res = _solve_matrix(rows, cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["policy_violation_count"] == 0

    sm = res["soft_metrics"]
    assert sm["friday_classes"]["count"] == 0
    assert sm["max_faculty_daily_classes"]["max_observed"] <= 5
    assert sm["section_max_internal_gap"]["max_observed"] <= 1
    assert sm["cse_lab_theory_overflow"]["enabled"] is True
    assert room_policy.parse_theory_slot_mode("[r13:consecutive_pair]") == "consecutive_pair"
