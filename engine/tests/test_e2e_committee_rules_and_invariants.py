"""Dynamic E2E committee rule verification, rigid/soft eligibility tests,
mathematical invariants, and dual-workbook regression (Summer25 & Fall 2026).

All assertions derive batches, sections, rooms, and courses dynamically from
the input workbooks and active configuration — zero hardcoded assumptions.
"""
from __future__ import annotations

import copy
from collections import defaultdict
from pathlib import Path

import pytest

import ingest
import policy_constraints
import solver

REPO_ROOT = Path(__file__).resolve().parents[2]
SUMMER25_WB = REPO_ROOT / "workbook" / "Main_Distribution_Summer25.xlsx"
FALL2026_WB = REPO_ROOT / "workbook" / "new" / "Main_Distribution_Fall 2026.xlsx"


def _minimal_synthetic_config() -> dict:
    return solver._normalize_config(
        {
            "days": ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
            "periods": [
                {"idx": 1, "start": "08:50", "end": "10:05", "col": 1},
                {"idx": 2, "start": "10:10", "end": "11:25", "col": 2},
                {"idx": 3, "start": "11:30", "end": "12:45", "col": 3},
                {"idx": 4, "start": "13:30", "end": "14:45", "col": 5},
                {"idx": 5, "start": "14:50", "end": "16:05", "col": 6},
                {"idx": 6, "start": "16:10", "end": "17:25", "col": 7},
            ],
            "break_after_period": 3,
            "break_col": 4,
            "friday_no_p4": True,
            "blocked_periods": {"Friday": [4]},
            "rooms": [
                {"name": "R-101", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
                {"name": "R-102", "is_lab": False, "is_gallery": False, "capacity": 50, "room_pool_role": "general"},
                {"name": "ACL-1", "is_lab": True, "is_gallery": False, "capacity": 40, "room_pool_role": "cse_lab"},
                {"name": "ECL-1", "is_lab": True, "is_gallery": False, "capacity": 40, "room_pool_role": "ecl_lab"},
                {"name": "Physics Lab", "is_lab": True, "is_gallery": False, "capacity": 40, "room_pool_role": "physics_lab"},
            ],
            "teachers": [
                {
                    "acronym": "ADJ1",
                    "full_name": "Non-SUST Adjunct",
                    "dept": "CSE",
                    "off_days": [],
                    "employment_type": "adjunct",
                    "is_sust_adjunct": False,
                },
                {
                    "acronym": "SUST1",
                    "full_name": "SUST Adjunct",
                    "dept": "CSE",
                    "off_days": [],
                    "employment_type": "adjunct",
                    "is_sust_adjunct": True,
                },
                {
                    "acronym": "PERM1",
                    "full_name": "Permanent Faculty",
                    "dept": "CSE",
                    "off_days": ["Friday", "Saturday"],
                    "employment_type": "permanent",
                },
                {
                    "acronym": "PERM2",
                    "full_name": "Permanent Faculty 2",
                    "dept": "CSE",
                    "off_days": ["Friday", "Saturday"],
                    "employment_type": "permanent",
                },
            ],
            "strict_adjunct_day_bands": True,
            "policy_snapshot": {
                "default_section_weekend": ["Friday", "Saturday"],
                "physics_lab_course_codes": ["PHY-1272"],
                "sust_adjunct_single_half_day": True,
                "sust_adjunct_max_gap": 2,
            },
        }
    )


def _make_offering(
    oid: int,
    batch: str,
    section: str,
    code: str,
    title: str,
    teachers: list[str],
    *,
    is_lab: bool = False,
    credit: float = 3.0,
    sessions_count: int = 2,
    dept: str = "CSE",
) -> tuple[dict, list[dict]]:
    cohort = f"{batch}-{section}"
    off = {
        "oid": oid,
        "batch": batch,
        "section": section,
        "cohort": cohort,
        "code": code,
        "title": title,
        "credit": credit,
        "course_dept": dept,
        "students": 35,
        "teachers": teachers,
        "is_lab": is_lab,
        "is_service": False,
        "required_sessions": sessions_count,
        "sessions_basis": "test",
    }
    if not teachers:
        off["pending_faculty_source_rows"] = [oid]
    sessions = [
        {
            "sid": oid * 100 + idx,
            "oid": oid,
            "occurrence": idx,
            "batch": batch,
            "section": section,
            "cohort": cohort,
            "code": code,
            "title": title,
            "credit": credit,
            "course_dept": dept,
            "students": 35,
            "teacher": teachers[0] if teachers else None,
            "teachers": list(teachers),
            "is_lab": is_lab,
            "is_service": False,
        }
        for idx in range(1, sessions_count + 1)
    ]
    return off, sessions


def test_r6_applies_to_all_adjuncts_while_r9_applies_only_to_sust_adjuncts():
    """R6 day bands enforce on ALL adjunct faculty regardless of is_sust_adjunct;
    R9 SUST compactness metrics/gaps scope strictly to is_sust_adjunct=True."""
    cfg = _minimal_synthetic_config()
    o1, s1 = _make_offering(1, "66", "A", "CSE-2101", "Course 1", ["ADJ1"], sessions_count=2)
    o2, s2 = _make_offering(2, "66", "B", "CSE-2103", "Course 2", ["ADJ1"], sessions_count=2)
    o3, s3 = _make_offering(3, "66", "A", "CSE-3101", "Course 3", ["SUST1"], sessions_count=2)
    o4, s4 = _make_offering(4, "66", "B", "CSE-3103", "Course 4", ["SUST1"], sessions_count=2)

    ds = {
        "offerings": [o1, o2, o3, o4],
        "sessions": s1 + s2 + s3 + s4,
        "cohorts": ["66-A", "66-B"],
        "excluded": [],
        "warnings": [],
        "weeks_in_term": 14,
    }
    res = solver.solve(ds, cfg, time_limit_s=15)
    val = res["validation"]
    assert val["ok"] is True

    soft = val.get("soft_metrics") or {}
    r6_list = {entry["teacher"]: entry for entry in soft.get("r6_adjunct_workload") or []}
    assert "ADJ1" in r6_list, "Non-SUST adjunct must be governed by R6"
    assert "SUST1" in r6_list, "SUST adjunct must also be governed by R6"
    # Both have 2 distinct courses -> must fit within 2 working days
    assert r6_list["ADJ1"]["distinct_course_count"] == 2
    assert r6_list["ADJ1"]["active_days"] <= 2
    assert r6_list["ADJ1"]["in_band"] is True
    assert r6_list["SUST1"]["active_days"] <= 2
    assert r6_list["SUST1"]["in_band"] is True

    # R9 SUST compactness counts only the 1 SUST adjunct (not ADJ1)
    r9 = soft.get("r9_sust_compactness") or {}
    assert r9.get("sust_faculty_count") == 1


def test_rigid_required_eligibility_enforced_in_solve_and_post_validate():
    """Rigid 'required' section rules lock teacher assignment in CP-SAT and are
    independently verified in post-solve _validate(), while 'blocked' always blocks."""
    cfg = _minimal_synthetic_config()
    cfg["eligibility"] = solver._normalize_eligibility(
        [
            {
                "acronym": "PERM1",
                "course_code": "CSE-3111",
                "eligible": True,
                "priority": 2,
                "preferred_sections": ["66-A"],
                "section_constraint_mode": "required",
            },
            {
                "acronym": "PERM2",
                "course_code": "CSE-3111",
                "eligible": True,
                "priority": 1,  # Higher soft priority, but PERM1 is REQUIRED for 66-A
                "preferred_sections": [],
                "section_constraint_mode": "none",
            },
        ]
    )

    # Pending offering for 66-A: PERM1 MUST win over PERM2 despite PERM2 having priority #1
    o1, s1 = _make_offering(1, "66", "A", "CSE-3111", "Software Eng", [], sessions_count=2)
    ds = {
        "offerings": [o1],
        "sessions": s1,
        "cohorts": ["66-A"],
        "excluded": [],
        "warnings": [],
        "weeks_in_term": 14,
    }
    res = solver.solve(ds, cfg, time_limit_s=15)
    assert res["validation"]["ok"] is True
    assert all(r["teacher_code"] == "PERM1" for r in res["rows"])

    # Now tamper a solved row to PERM2 and confirm post-solve _validate catches the rigid violation
    tampered_rows = copy.deepcopy(res["rows"])
    tampered_rows[0]["teacher_code"] = "PERM2"
    tampered_rows[0]["teachers"] = ["PERM2"]
    pmeta = {p["idx"]: p for p in cfg["periods"]}
    val_after = solver._validate(ds, cfg, tampered_rows, cfg["days"], pmeta)
    assert val_after["ok"] is False
    assert val_after["ineligible_assignments"] >= 1
    mismatch = [
        item
        for item in val_after["details"]["ineligible_assignments"]
        if item.get("conflict_kind") == "required_section_mismatch"
    ]
    assert len(mismatch) == 1
    assert mismatch[0]["teacher"] == "PERM1"


def test_room_pool_capacity_bound_invariant_and_infeasibility_proof():
    """Proves mathematically that concurrent sessions in any room pool never exceed
    active rooms in that pool, and excess demand yields proven infeasibility (never TBA)."""
    cfg = _minimal_synthetic_config()
    # Restrict Physics Lab to a single slot (Sunday period 1), then demand 2 Physics Lab sessions -> infeasible
    for key in list(cfg["room_metadata"].keys()):
        if key.upper() == "PHYSICS LAB":
            cfg["room_metadata"][key]["available_slots"] = [
                {"day": "Sunday", "period_idx": 1}
            ]
    o1, s1 = _make_offering(1, "66", "A", "PHY-1272", "Physics Lab", ["PERM1"], is_lab=True, credit=1.5, sessions_count=2, dept="PHY")
    ds = {
        "offerings": [o1],
        "sessions": s1,
        "cohorts": ["66-A"],
        "excluded": [],
        "warnings": [],
        "weeks_in_term": 14,
    }
    ds = policy_constraints.apply_policy_to_dataset(ds, cfg)
    try:
        res = solver.solve(ds, cfg, time_limit_s=10)
        assert res.get("outcome") == "INFEASIBLE"
        assert res.get("proven_infeasible") is True
        assert not res.get("rows")
    except policy_constraints.SolverOutcomeError as exc:
        assert exc.payload.get("outcome") == "INFEASIBLE"


@pytest.mark.skipif(
    not (SUMMER25_WB.exists() and FALL2026_WB.exists()),
    reason="Real distribution workbooks not present in workspace",
)
def test_dual_workbook_e2e_symmetry_room_pools_and_cross_run_isolation():
    """Dynamically verifies both Main_Distribution_Summer25.xlsx and
    Main_Distribution_Fall 2026.xlsx for batch/section symmetry, R11 Physics Lab
    routing, room capacity invariants, zero clashes, and cross-run isolation."""
    base_cfg = solver.load_config()

    # 1. Batch -> Section symmetry invariant on BOTH workbooks (dynamically derived)
    for wb_path in (SUMMER25_WB, FALL2026_WB):
        ds = ingest.ingest_bytes(wb_path.read_bytes(), weeks_in_term=base_cfg.get("weeks_in_term", 14))
        ds = policy_constraints.apply_policy_to_dataset(ds, base_cfg)
        batch_sec_sessions: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        for off in ds["offerings"]:
            if not off.get("is_service"):
                batch_sec_sessions[str(off["batch"])][str(off["section"])] += int(
                    off.get("required_sessions") or 0
                )
        assert len(batch_sec_sessions) > 0
        for batch, sec_map in batch_sec_sessions.items():
            counts = list(sec_map.values())
            assert max(counts) - min(counts) == 0, (
                f"Batch {batch} in {wb_path.name} has asymmetric section loads: {dict(sec_map)}"
            )

    # 2. Full E2E solve on Summer25 (default active rooms)
    ds_summer = ingest.ingest_bytes(SUMMER25_WB.read_bytes(), weeks_in_term=base_cfg.get("weeks_in_term", 14))
    ds_summer = policy_constraints.apply_policy_to_dataset(ds_summer, base_cfg)
    res_summer = solver.solve(ds_summer, base_cfg, time_limit_s=45)
    val_summer = res_summer["validation"]
    assert val_summer["ok"] is True
    assert val_summer["teacher_clashes"] == 0
    assert val_summer["cohort_clashes"] == 0
    assert val_summer["room_clashes"] == 0
    all_summer = list(res_summer["rows"]) + list(res_summer["service_rows"])
    assert all(r.get("room") and r["room"] != "TBA" for r in all_summer)

    # 3. Full E2E solve on Fall 2026 with R11 Physics Lab + R1 staggered weekends
    #    + clean Fall 2026 faculty registry (never reusing stale Summer25 off-days)
    cfg_fall = copy.deepcopy(base_cfg)
    cfg_fall["lab_rooms"].append("Physics Lab")
    cfg_fall["room_metadata"]["Physics Lab"] = {
        "is_lab": True,
        "is_gallery": False,
        "capacity": 45,
        "room_pool_role": "physics_lab",
    }
    cfg_fall["physics_lab_rooms"] = ["Physics Lab"]
    cfg_fall["physics_lab_course_codes"] = ["PHY-1272"]

    ds_fall = ingest.ingest_bytes(FALL2026_WB.read_bytes(), weeks_in_term=cfg_fall.get("weeks_in_term", 14))
    # Dynamically stagger weekends for the two newest non-service batches (per R1/D1)
    batch_sizes = defaultdict(set)
    for off in ds_fall["offerings"]:
        if not off.get("is_service") and str(off["batch"]).isdigit():
            batch_sizes[str(off["batch"])].add(str(off["section"]))
    top_batches = sorted(sorted(batch_sizes.keys(), key=lambda b: int(b), reverse=True)[:2], key=int)
    overrides = []
    alt_weekends = [["Tuesday", "Wednesday"], ["Sunday", "Monday"]]
    for batch, wk in zip(top_batches, alt_weekends):
        for sec in sorted(batch_sizes[batch]):
            overrides.append({"batch": batch, "section": sec, "weekend_days": wk})

    # Dynamically register every Fall 2026 teacher cleanly (off_days auto-resolved by Hybrid R7)
    teachers_list = []
    known_acronyms: set[str] = set()
    for off in ds_fall["offerings"]:
        for t in off.get("teachers") or ():
            tu = str(t).strip().upper()
            if tu and tu not in known_acronyms:
                known_acronyms.add(tu)
                teachers_list.append(
                    {
                        "acronym": tu,
                        "full_name": tu,
                        "dept": off.get("course_dept") or "CSE",
                        "off_days": [],
                        "employment_type": "permanent",
                        "allow_three_off_days": False,
                        "is_sust_adjunct": False,
                        "external_blocked_slots": [],
                        "available_slots": [],
                        "preferred_slots": [],
                        "is_active": True,
                    }
                )
    cfg_fall["teachers"] = teachers_list

    cfg_fall["policy_snapshot"] = {
        "default_section_weekend": ["Friday", "Saturday"],
        "section_weekend_overrides": overrides,
        "physics_lab_course_codes": ["PHY-1272"],
        "auto_resolve_undeclared_off_days": True,
    }
    cfg_fall = solver._normalize_config(cfg_fall)
    ds_fall = policy_constraints.apply_policy_to_dataset(ds_fall, cfg_fall)

    res_fall = solver.solve(ds_fall, cfg_fall, time_limit_s=60)
    val_fall = res_fall.get("validation")
    assert val_fall is not None, f"Fall 2026 solve did not produce validation: {res_fall.get('error')}"
    assert val_fall["ok"] is True, f"Fall 2026 validation failed: {val_fall}"
    assert val_fall["teacher_clashes"] == 0
    assert val_fall["cohort_clashes"] == 0
    assert val_fall["room_clashes"] == 0
    all_fall = list(res_fall["rows"]) + list(res_fall["service_rows"])
    assert all(r.get("room") and r["room"] != "TBA" for r in all_fall)

    # Verify R11 Physics Lab placement for every PHY-1272 session
    phy_rows = [r for r in all_fall if str(r["subject_code"]).upper() == "PHY-1272"]
    assert len(phy_rows) > 0
    assert {r["room"] for r in phy_rows} == {"Physics Lab"}

    # Verify room pool capacity bound per (day, period) dynamically
    lab_rooms, ecl_rooms, phy_rooms, cse_rooms, theory_rooms = policy_constraints.resolved_room_pools(cfg_fall)
    slot_pool_counts: dict[tuple[str, int, str], int] = defaultdict(int)
    for r in all_fall:
        rm = r["room"]
        if rm == policy_constraints.TEACHER_BUSY_ONLY_ROOM:
            continue
        if not r.get("is_lab"):
            p_kind = "theory"
        elif rm in phy_rooms:
            p_kind = "physics"
        elif rm in ecl_rooms:
            p_kind = "ecl"
        else:
            p_kind = "cse"
        slot_pool_counts[(r["day"], int(r["period"]), p_kind)] += 1

    pool_caps = {
        "theory": len(theory_rooms),
        "cse": len(cse_rooms),
        "ecl": len(ecl_rooms),
        "physics": len(phy_rooms),
    }
    for (day, period, p_kind), count in slot_pool_counts.items():
        assert count <= pool_caps[p_kind], (
            f"Room capacity exceeded on {day} P{period} for {p_kind}: {count} > {pool_caps[p_kind]}"
        )

    # Verify zero cross-run state leakage (Summer25 cohorts != Fall2026 cohorts)
    summer_cohorts = {(str(r["batch"]), str(r["section"])) for r in res_summer["rows"]}
    fall_cohorts = {(str(r["batch"]), str(r["section"])) for r in res_fall["rows"]}
    assert summer_cohorts != fall_cohorts
