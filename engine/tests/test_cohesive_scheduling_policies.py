"""Cohesive E2E & unit tests for:
1. Friday load minimization (strong soft penalty respecting hard feasibility & Jummah),
2. Per-faculty daily class cap (<= 5 classes/day + proven infeasibility diagnostics),
3. Unified 5-type room pool system (general, gallery, cse_lab, ecl_lab, physics_lab),
4. Toggleable CSE lab theory overflow (OFF vs ON, strict sessional/lab priority),
5. Section gap integrity (<= 2 consecutive empty slots in all modes + blocked-slot honesty).
"""
from __future__ import annotations

import copy
from collections import defaultdict
from pathlib import Path

import pytest

from conftest import build_workbook, make_config, make_row, period
import domain
import ingest
import policy_constraints
import preflight
import room_policy
import solver

REPO_ROOT = Path(__file__).resolve().parents[2]
SUMMER25_WB = REPO_ROOT / "workbook" / "Main_Distribution_Summer25.xlsx"
FALL2026_WB = REPO_ROOT / "workbook" / "new" / "Main_Distribution_Fall 2026.xlsx"

WEEKDAYS = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
]

PERIODS_6 = [
    period(1, "08:50", "10:05", "D"),
    period(2, "10:10", "11:25", "E"),
    period(3, "11:30", "12:45", "F"),
    period(4, "13:10", "14:25", "H"),
    period(5, "14:30", "15:45", "I"),
    period(6, "15:50", "17:05", "J"),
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


def _solve_raw(rows: list[dict], raw_cfg: dict, time_limit_s: float = 12.0) -> tuple[dict, dict, dict]:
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


# ── 1. Friday Load Minimization ──────────────────────────────────────────────

def test_friday_load_minimization_avoids_friday_when_other_days_available():
    """Strong soft Friday penalty moves all movable classes off Friday when feasible."""
    rows = [
        make_row(batch="66", section="A", code="CSE-1101", teacher="T1", classes=28),
        make_row(batch="66", section="A", code="CSE-1103", teacher="T2", classes=28),
        make_row(batch="66", section="B", code="CSE-1101", teacher="T1", classes=28),
        make_row(batch="66", section="B", code="CSE-1103", teacher="T2", classes=28),
    ]
    raw_cfg = {
        "days": list(WEEKDAYS),
        "periods": PERIODS_6,
        "friday_no_p4": True,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
            {"name": "RAB-302", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [
            {"acronym": "T1", "employment_type": "permanent", "off_days": ["Sunday", "Monday"]},
            {"acronym": "T2", "employment_type": "permanent", "off_days": ["Sunday", "Monday"]},
        ],
        "weeks_in_term": 14,
    }
    _, _, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    friday_rows = [r for r in res["rows"] if r["day"] == "Friday"]
    assert len(friday_rows) == 0, f"Expected 0 Friday classes when Tue/Wed/Thu/Sat are open, got {friday_rows}"
    assert res["validation"]["soft_metrics"]["friday_classes"]["count"] == 0


def test_friday_load_minimization_preserves_feasibility_when_friday_is_required():
    """Friday penalty is strictly soft: unavoidable Friday placements still solve cleanly."""
    rows = [
        make_row(batch="66", section="A", code="CSE-1101", teacher="GFRI", classes=14),
        make_row(batch="66", section="A", code="CSE-1103", teacher="T1", classes=28),
    ]
    raw_cfg = {
        "days": list(WEEKDAYS),
        "periods": PERIODS_6,
        "friday_no_p4": True,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [
            {
                "acronym": "GFRI",
                "employment_type": "guest",
                "off_days": [],
                "available_slots": [{"day": "Friday", "period_idx": 1}],
            },
            {"acronym": "T1", "employment_type": "permanent", "off_days": ["Sunday", "Monday"]},
        ],
        "weeks_in_term": 14,
    }
    _, _, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    friday_rows = [r for r in res["rows"] if r["day"] == "Friday"]
    # Only the guest class forced onto Friday stays on Friday; T1's 2 classes stay off Friday
    assert len(friday_rows) == 1
    assert friday_rows[0]["teacher_code"] == "GFRI"
    assert friday_rows[0]["period"] == 1
    assert res["validation"]["soft_metrics"]["friday_classes"]["count"] == 1


# ── 2. Per-Faculty Daily Class Cap (<= 5 Classes/Day) ───────────────────────

def test_faculty_daily_cap_enforces_at_most_five_classes_per_day_and_validates():
    """A faculty member with 10 classes across 2 open days on a 7-period grid
    must be scheduled 5+5 (never 6+4 or 7+3), and tampering >5 fails validation."""
    rows = [
        make_row(batch="66", section=sec, code=f"CSE-110{i*2+1}", teacher="T1", classes=14)
        for i, sec in enumerate(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"])
    ]
    raw_cfg = {
        "days": ["Sunday", "Monday"],
        "periods": PERIODS_7,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [{"acronym": "T1", "off_days": []}],
        "weeks_in_term": 14,
    }
    ds, cfg, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True

    by_day = defaultdict(int)
    for r in res["rows"]:
        by_day[r["day"]] += 1
    assert by_day["Sunday"] == 5
    assert by_day["Monday"] == 5
    assert res["validation"]["soft_metrics"]["max_faculty_daily_classes"]["max_observed"] == 5

    # Tamper one Monday row onto Sunday (making 6 classes on Sunday) -> caught by _validate
    tampered = copy.deepcopy(res["rows"])
    used_sun = {r["period"] for r in tampered if r["day"] == "Sunday"}
    free_sun_p = next(p for p in range(1, 8) if p not in used_sun)
    mon_row = next(r for r in tampered if r["day"] == "Monday")
    mon_row["day"] = "Sunday"
    mon_row["period"] = free_sun_p
    pmeta = {int(p["idx"]): p for p in cfg["periods"]}
    mon_row["time_start"] = pmeta[free_sun_p]["start"]
    mon_row["time_end"] = pmeta[free_sun_p]["end"]

    val_bad = solver._validate(ds, cfg, tampered, cfg["days"], pmeta)
    assert val_bad["ok"] is False
    assert val_bad["policy_violations"].get("faculty_daily_cap_violations", 0) >= 1


def test_faculty_daily_cap_proves_infeasibility_with_actionable_diagnostic():
    """6 classes on 1 available teaching day (7 periods available) exceeds <=5/day cap
    and reports a proven FACULTY_DAILY_CAP conflict."""
    rows = [
        make_row(batch="66", section=sec, code=f"CSE-110{i*2+1}", teacher="OVER1", classes=14)
        for i, sec in enumerate(["A", "B", "C", "D", "E", "F"])
    ]
    raw_cfg = {
        "days": ["Sunday"],
        "periods": PERIODS_7,
        "rooms": [
            {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        ],
        "teachers": [{"acronym": "OVER1", "off_days": []}],
        "weeks_in_term": 14,
    }
    _, _, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] == "INFEASIBLE"
    assert res["proven_infeasible"] is True
    cap_conflicts = [
        c for c in res["conflicts"]
        if c["rule"] == "FACULTY_DAILY_CAP" and c["code"] == "faculty_daily_cap_exceeded"
    ]
    assert len(cap_conflicts) == 1
    assert cap_conflicts[0]["entity_id"] == "OVER1"
    assert cap_conflicts[0]["proven"] is True
    assert "max 5 classes/day" in cap_conflicts[0]["message"]


# ── 3. Unified Room Pool System Across All 5 Room Types ──────────────────────

def test_unified_room_pools_cover_all_five_types_and_custom_windows():
    """General, gallery, CSE lab, ECL lab, and Physics lab are all classified,
    respect optional custom availability windows, and pass independent validation."""
    assert room_policy.classify_room_pool_role({"name": "RAB-301", "is_lab": False, "is_gallery": False}) == "general"
    assert room_policy.classify_room_pool_role({"name": "G1", "is_lab": False, "is_gallery": True}) == "gallery"
    assert room_policy.classify_room_pool_role({"name": "ACL-1", "is_lab": True, "is_gallery": False}) == "cse_lab"
    assert room_policy.classify_room_pool_role({"name": "EE-SPECIAL", "is_lab": True, "room_pool_role": "ecl_lab"}) == "ecl_lab"
    assert room_policy.classify_room_pool_role({"name": "Physics Lab", "is_lab": True, "room_pool_role": "physics_lab"}) == "physics_lab"

    rows = [
        make_row(batch="66", section="A", code="CSE-1101", title="Structured Programming", dept="CSE", teacher="T1", classes=14, credit=3.0),
        make_row(batch="66", section="B+C", code="CSE-1103", title="Discrete Math", dept="CSE", teacher="T2", classes=14, credit=3.0),
        make_row(batch="66", section="A", code="CSE-1102", title="Programming Lab", dept="CSE", teacher="T3", classes=14, credit=1.5),
        make_row(batch="66", section="A", code="EEE-1202", title="Circuits Lab", dept="EEE", teacher="T4", classes=14, credit=1.5),
        make_row(batch="66", section="A", code="PHY-1272", title="Physics Lab", dept="PHY", teacher="T5", classes=14, credit=1.5),
    ]
    raw_cfg = {
        "days": ["Sunday", "Monday"],
        "periods": PERIODS_6[:3],
        "rooms": [
            {
                "name": "RAB-301",
                "is_lab": False,
                "is_gallery": False,
                "capacity": 45,
                "room_pool_role": "general",
                # Custom availability window on a NORMAL general classroom!
                "available_slots": [{"day": "Sunday", "period_idx": 1}],
            },
            {
                "name": "G1",
                "is_lab": False,
                "is_gallery": True,
                "capacity": 100,
                "room_pool_role": "gallery",
                "available_slots": [{"day": "Sunday", "period_idx": 2}],
            },
            {
                "name": "ACL-1",
                "is_lab": True,
                "is_gallery": False,
                "capacity": 45,
                "room_pool_role": "cse_lab",
                "available_slots": [{"day": "Sunday", "period_idx": 2}],
            },
            {
                "name": "EE-LAB-2",  # Non-ECL name with explicit ecl_lab role
                "is_lab": True,
                "is_gallery": False,
                "capacity": 40,
                "room_pool_role": "ecl_lab",
                "available_slots": [{"day": "Sunday", "period_idx": 3}],
            },
            {
                "name": "Physics Lab",
                "is_lab": True,
                "is_gallery": False,
                "capacity": 40,
                "room_pool_role": "physics_lab",
                "available_slots": [{"day": "Monday", "period_idx": 1}],
            },
        ],
        "courses": [
            {
                "code": "CSE-1103",
                "title": "Discrete Math",
                "dept_code": "CSE",
                "credit": 3.0,
                "class_type": "theory",
                "is_physics_lab": False,
                "is_active": True,
                "notes": "[pool:gallery]",
            }
        ],
        "physics_lab_course_codes": ["PHY-1272"],
        "teachers": [{"acronym": f"T{i}", "off_days": []} for i in range(1, 6)],
        "lab_adjacency": "soft",
        "weeks_in_term": 14,
    }
    ds, cfg, res = _solve_raw(rows, raw_cfg)
    assert res["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res["validation"]["ok"] is True
    assert res["validation"]["lab_room_violations"] == 0
    assert res["validation"]["unplaced_rooms"] == 0

    assert cfg["room_pools"] == {
        "general": ["RAB-301"],
        "gallery": ["G1"],
        "cse_lab": ["ACL-1"],
        "ecl_lab": ["EE-LAB-2"],
        "physics_lab": ["Physics Lab"],
    }

    by_code = {r["subject_code"]: r for r in res["rows"]}
    assert by_code["CSE-1101"]["room"] == "RAB-301" and (by_code["CSE-1101"]["day"], by_code["CSE-1101"]["period"]) == ("Sunday", 1)
    assert by_code["CSE-1103"]["room"] == "G1" and (by_code["CSE-1103"]["day"], by_code["CSE-1103"]["period"]) == ("Sunday", 2)
    assert by_code["CSE-1102"]["room"] == "ACL-1" and (by_code["CSE-1102"]["day"], by_code["CSE-1102"]["period"]) == ("Sunday", 2)
    assert by_code["EEE-1202"]["room"] == "EE-LAB-2" and (by_code["EEE-1202"]["day"], by_code["EEE-1202"]["period"]) == ("Sunday", 3)
    assert by_code["PHY-1272"]["room"] == "Physics Lab" and (by_code["PHY-1272"]["day"], by_code["PHY-1272"]["period"]) == ("Monday", 1)

    # Verify preflight reports unified 5-pool summary
    pf = preflight.validate_policy_readiness({
        "policy_snapshot": {"physics_lab_course_codes": ["PHY-1272"]},
        "faculty": [{"acronym": "T1", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]}],
        "rooms": raw_cfg["rooms"],
        "courses": raw_cfg["courses"],
        "sections": [],
        "settings": {"periods": PERIODS_6[:3]},
    })
    assert pf["ok"] is True
    r14_check = next(c for c in pf["checks"] if c["id"] == "r14-baseline-pools")
    assert "1 general, 1 gallery, 1 CSE lab, 1 ECL lab, 1 Physics lab" in r14_check["description"]

    # Tamper RAB-301 outside its custom availability window -> caught by r14_room_window_violations
    tampered = copy.deepcopy(res["rows"])
    t_row = next(r for r in tampered if r["subject_code"] == "CSE-1101")
    t_row["day"] = "Monday"
    t_row["period"] = 2
    pmeta = {int(p["idx"]): p for p in cfg["periods"]}
    t_row["time_start"] = pmeta[2]["start"]
    t_row["time_end"] = pmeta[2]["end"]
    val_bad = solver._validate(ds, cfg, tampered, cfg["days"], pmeta)
    assert val_bad["ok"] is False
    assert val_bad["policy_violations"].get("r14_room_window_violations", 0) >= 1


# ── 4. Toggleable CSE Lab Overflow for CSE Theory (Strict Lab Priority) ──────

def test_cse_lab_theory_overflow_off_vs_on_and_strict_sessional_priority():
    """OFF blocks CSE theory from CSE labs; ON allows overflow strictly into
    remaining free CSE lab slots without ever starving sessional/lab courses."""
    base_rooms = [
        {"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
        {"name": "ACL-1", "is_lab": True, "is_gallery": False, "capacity": 45, "room_pool_role": "cse_lab"},
        {"name": "ACL-2", "is_lab": True, "is_gallery": False, "capacity": 45, "room_pool_role": "cse_lab"},
        {"name": "ECL-1", "is_lab": True, "is_gallery": False, "capacity": 45, "room_pool_role": "ecl_lab"},
    ]
    # 1 day, 1 period -> 1 general room + 2 CSE labs = 3 total slots if overflow ON, only 1 theory slot if OFF.
    rows_2_theory_1_lab = [
        make_row(batch="66", section="A", code="CSE-1101", title="Programming", dept="CSE", teacher="T1", classes=14, credit=3.0),
        make_row(batch="66", section="B", code="CSE-1103", title="Discrete Math", dept="CSE", teacher="T2", classes=14, credit=3.0),
        make_row(batch="66", section="C", code="CSE-1102", title="Programming Lab", dept="CSE", teacher="T3", classes=14, credit=1.5),
    ]
    cfg_template = {
        "days": ["Sunday"],
        "periods": PERIODS_6[:1],
        "rooms": base_rooms,
        "teachers": [{"acronym": f"T{i}", "off_days": []} for i in range(1, 5)],
        "lab_adjacency": "soft",
        "weeks_in_term": 14,
    }

    # (a) Toggle OFF -> 2 theory courses cannot fit into 1 general room -> INFEASIBLE
    cfg_off = copy.deepcopy(cfg_template)
    cfg_off["allow_theory_in_cse_labs"] = False
    _, _, res_off = _solve_raw(rows_2_theory_1_lab, cfg_off)
    assert res_off["outcome"] == "INFEASIBLE"

    # (b) Toggle ON -> CSE sessional gets 1 CSE lab, 1 CSE theory gets RAB-301, 2nd CSE theory overflows into remaining CSE lab!
    cfg_on = copy.deepcopy(cfg_template)
    cfg_on["allow_theory_in_cse_labs"] = True
    ds_on, norm_on, res_on = _solve_raw(rows_2_theory_1_lab, cfg_on)
    assert res_on["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res_on["validation"]["ok"] is True
    assert res_on["validation"]["lab_room_violations"] == 0
    assert res_on["validation"]["unplaced_rooms"] == 0

    by_code = {r["subject_code"]: r for r in res_on["rows"]}
    assert by_code["CSE-1102"]["room"] in {"ACL-1", "ACL-2"}
    theory_rooms_used = {by_code["CSE-1101"]["room"], by_code["CSE-1103"]["room"]}
    assert "RAB-301" in theory_rooms_used
    assert len(theory_rooms_used & {"ACL-1", "ACL-2"}) == 1
    assert "ECL-1" not in theory_rooms_used
    assert res_on["validation"]["soft_metrics"]["cse_lab_theory_overflow"]["overflow_classes"] == 1

    # (c) Strict sessional priority: add a 2nd CSE lab so BOTH CSE labs are needed by sessionals ->
    #     0 leftover CSE lab slots remain, so 2 CSE theories + 2 CSE labs on 1 general + 2 CSE labs MUST be INFEASIBLE!
    rows_no_leftover = rows_2_theory_1_lab + [
        make_row(batch="66", section="D", code="CSE-1104", title="DSA Lab", dept="CSE", teacher="T4", classes=14, credit=1.5),
    ]
    _, _, res_starve = _solve_raw(rows_no_leftover, cfg_on)
    assert res_starve["outcome"] == "INFEASIBLE"

    # (d) Non-CSE theory guard: MAT theory cannot overflow into CSE lab even when toggle is ON!
    rows_non_cse = [
        make_row(batch="66", section="A", code="MAT-1101", title="Calculus I", dept="MAT", teacher="T1", classes=14, credit=3.0),
        make_row(batch="66", section="B", code="MAT-1103", title="Calculus II", dept="MAT", teacher="T2", classes=14, credit=3.0),
    ]
    _, _, res_non_cse = _solve_raw(rows_non_cse, cfg_on)
    assert res_non_cse["outcome"] == "INFEASIBLE"

    # (e) Preference for normal rooms first: when 2 periods are open, CSE theory uses RAB-301 across P1+P2 (0 overflow)!
    cfg_2p = copy.deepcopy(cfg_on)
    cfg_2p["periods"] = PERIODS_6[:2]
    _, _, res_2p = _solve_raw(rows_2_theory_1_lab, cfg_2p)
    assert res_2p["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res_2p["validation"]["ok"] is True
    assert res_2p["validation"]["soft_metrics"]["cse_lab_theory_overflow"]["overflow_classes"] == 0


# ── 5. Section Gap Integrity (<= 2 Consecutive Empty Slots Everywhere) ───────

def test_section_gap_enforced_in_baseline_mode_and_across_friday_jummah_block():
    """Fixes the 4-slot gap flaw: baseline mode (policy_snapshot=None) forbids >2
    consecutive empty slots, and blocked slots (Friday Jummah) count honestly."""
    rows = [
        make_row(batch="66", section="A", code="CSE-1101", teacher="T1", classes=14),
        make_row(batch="66", section="A", code="CSE-1103", teacher="T2", classes=14),
    ]

    # (a) Baseline mode (NO policy_snapshot): force P1 and P6 on Sunday -> 4-slot gap (P2,P3,P4,P5) -> INFEASIBLE!
    raw_gap4 = {
        "days": ["Sunday"],
        "periods": PERIODS_6,
        "rooms": [{"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50}],
        "teachers": [
            {"acronym": "T1", "employment_type": "guest", "available_slots": [{"day": "Sunday", "period_idx": 1}]},
            {"acronym": "T2", "employment_type": "guest", "available_slots": [{"day": "Sunday", "period_idx": 6}]},
        ],
        "weeks_in_term": 14,
    }
    _, _, res_gap4 = _solve_raw(rows, raw_gap4)
    assert res_gap4["outcome"] == "INFEASIBLE"

    # (b) Baseline mode: force P1 and P5 -> 3-slot gap (P2,P3,P4) -> INFEASIBLE!
    raw_gap3 = copy.deepcopy(raw_gap4)
    raw_gap3["teachers"][1]["available_slots"] = [{"day": "Sunday", "period_idx": 5}]
    _, _, res_gap3 = _solve_raw(rows, raw_gap3)
    assert res_gap3["outcome"] == "INFEASIBLE"

    # (c) Baseline mode: P1 and P4 -> 2-slot gap (P2,P3) -> VALID (<= 2)!
    raw_gap2 = copy.deepcopy(raw_gap4)
    raw_gap2["teachers"][1]["available_slots"] = [{"day": "Sunday", "period_idx": 4}]
    ds_ok, cfg_ok, res_gap2 = _solve_raw(rows, raw_gap2)
    assert res_gap2["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert res_gap2["validation"]["ok"] is True
    assert res_gap2["validation"]["soft_metrics"]["section_max_internal_gap"]["max_observed"] == 2

    # (d) Tampering a solved baseline routine to create a 4-slot gap fails _validate()
    tampered = copy.deepcopy(res_gap2["rows"])
    tampered[1]["period"] = 6
    pmeta = {int(p["idx"]): p for p in cfg_ok["periods"]}
    tampered[1]["time_start"] = pmeta[6]["start"]
    tampered[1]["time_end"] = pmeta[6]["end"]
    val_tampered = solver._validate(ds_ok, cfg_ok, tampered, cfg_ok["days"], pmeta)
    assert val_tampered["ok"] is False
    assert val_tampered["policy_violations"].get("r3_section_gap_violations", 0) >= 1

    # (e) Friday Jummah blocked P4: P1 and P5 have 3 consecutive empty slots (P2, P3, P4[Jummah]) -> INFEASIBLE!
    raw_friday_jummah_gap3 = {
        "days": ["Friday"],
        "periods": PERIODS_6,
        "friday_no_p4": True,
        "rooms": [{"name": "RAB-301", "is_lab": False, "is_gallery": False, "capacity": 50}],
        "teachers": [
            {"acronym": "T1", "employment_type": "guest", "available_slots": [{"day": "Friday", "period_idx": 1}]},
            {"acronym": "T2", "employment_type": "guest", "available_slots": [{"day": "Friday", "period_idx": 5}]},
        ],
        "weeks_in_term": 14,
    }
    _, _, res_fri_gap = _solve_raw(rows, raw_friday_jummah_gap3)
    assert res_fri_gap["outcome"] == "INFEASIBLE"


# ── 6. Real Workbook E2E Cohesion Verification (Summer25 & Fall 2026) ────────

@pytest.mark.skipif(
    not (SUMMER25_WB.exists() and FALL2026_WB.exists()),
    reason="Real distribution workbooks not present in workspace",
)
def test_real_workbooks_enforce_five_class_cap_section_gap_and_friday_minimization():
    """Both real workbooks solve cleanly with zero clashes, <= 5 faculty classes/day,
    <= 2 consecutive empty section slots, unified room pools, and minimized Friday load."""
    base_cfg = solver.load_config()

    # Summer25 E2E (baseline config)
    ds_summer = ingest.ingest_bytes(SUMMER25_WB.read_bytes(), weeks_in_term=base_cfg["weeks_in_term"])
    ds_summer = policy_constraints.apply_policy_to_dataset(ds_summer, base_cfg)
    res_summer = solver.solve(ds_summer, base_cfg, time_limit_s=45, return_outcomes=True)
    assert res_summer["outcome"] in ("OPTIMAL", "FEASIBLE")
    val_s = res_summer["validation"]
    assert val_s["ok"] is True
    assert val_s["policy_violation_count"] == 0
    assert val_s["soft_metrics"]["max_faculty_daily_classes"]["max_observed"] <= 5
    assert val_s["soft_metrics"]["section_max_internal_gap"]["max_observed"] <= 2

    # Fall 2026 E2E (Committee Policy Mode with R11 Physics Lab & CSE Lab Overflow ON)
    cfg_fall = copy.deepcopy(base_cfg)
    cfg_fall["lab_rooms"].append("Physics Lab")
    cfg_fall["physics_lab_rooms"] = ["Physics Lab"]
    cfg_fall["room_pools"]["physics_lab"] = ["Physics Lab"]
    cfg_fall["room_metadata"]["Physics Lab"] = {
        "name": "Physics Lab",
        "is_lab": True,
        "is_gallery": False,
        "capacity": 45,
        "room_pool_role": "physics_lab",
    }
    cfg_fall["physics_lab_course_codes"] = ["PHY-1272"]
    cfg_fall["allow_theory_in_cse_labs"] = True

    ds_fall = ingest.ingest_bytes(FALL2026_WB.read_bytes(), weeks_in_term=cfg_fall["weeks_in_term"])
    # Dynamically register every teacher in Fall 2026
    teachers_list = []
    seen = set()
    for off in ds_fall["offerings"]:
        for t in off.get("teachers") or ():
            tu = str(t).strip().upper()
            if tu and tu not in seen:
                seen.add(tu)
                teachers_list.append({
                    "acronym": tu,
                    "full_name": tu,
                    "dept": off.get("course_dept") or "CSE",
                    "off_days": [],
                    "employment_type": "permanent",
                })
    cfg_fall_norm = solver.load_config(override={
        "days": cfg_fall["days"],
        "periods": cfg_fall["periods"],
        "friday_no_p4": True,
        "weeks_in_term": cfg_fall["weeks_in_term"],
        "rooms": [
            {**meta, "name": name}
            for name, meta in cfg_fall["room_metadata"].items()
        ],
        "teachers": teachers_list,
        "allow_theory_in_cse_labs": True,
        "policy_snapshot": {
            "default_section_weekend": ["Friday", "Saturday"],
            "physics_lab_course_codes": ["PHY-1272"],
            "max_section_internal_gap": 1,
            "allow_theory_in_cse_labs": True,
        },
    })
    ds_fall = policy_constraints.apply_policy_to_dataset(ds_fall, cfg_fall_norm)
    res_fall = solver.solve(ds_fall, cfg_fall_norm, time_limit_s=45, return_outcomes=True)
    assert res_fall["outcome"] in ("OPTIMAL", "FEASIBLE")
    val_f = res_fall["validation"]
    assert val_f["ok"] is True
    assert val_f["policy_violation_count"] == 0
    assert val_f["soft_metrics"]["max_faculty_daily_classes"]["max_observed"] <= 5
    assert val_f["soft_metrics"]["section_max_internal_gap"]["max_observed"] <= 1
    assert val_f["unplaced_rooms"] == 0
    assert val_f["lab_room_violations"] == 0
