"""A small invented semester that uses every Spring 2027 committee rule.

Two bi-semester batches, one tri-semester batch and one retake section, with
invented codes and teachers. Small enough to solve in a few seconds.
"""

from __future__ import annotations

from typing import Any

import ingest
import solver
from conftest import build_workbook, make_row, period

DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
PERIODS = [
    period(1, "08:50", "10:05", "D"),
    period(2, "10:10", "11:25", "E"),
    period(3, "11:30", "12:45", "F"),
    period(4, "12:50", "14:05", "G"),
    period(5, "14:30", "15:45", "I"),
    period(6, "15:50", "17:05", "J"),
    period(7, "17:10", "18:25", "K"),
    period(8, "19:00", "20:15", "L"),
]
ALL_RULES: dict[str, Any] = {
    "schema_version": 1,
    "snapshot_id": "test",
    "version": 1,
    "name": "Committee rules",
    "allow_online_slot": False,
    "daily_slot_count": 7,
    "allow_theory_in_cse_labs": True,
    "faculty_min_days_off": 2,
    "faculty_consecutive_off_days": True,
    "light_load_extra_day_off": True,
    "light_load_max_classes": 8,
    "adjunct_day_limits": {
        "two_courses": 2,
        "three_courses": 3,
        "four_courses": 4,
        "five_plus_courses": 5,
        "mode": "hard",
    },
    "adjunct_two_classes_consecutive": True,
    "adjunct_max_gap": 2,
    "adjunct_preferred_gap": 1,
    "green_slots_mode": "first",
    "section_max_total_gaps": 1,
    "faculty_min_classes_per_day": 2,
    "count_booked_in_daily_load": False,
    "adjunct_prefer_consecutive_off_days": False,
    "section_day_targets": {
        "trimester": {"target_days": 3, "max_days": 4},
        "bi_semester": {"target_days": 5, "max_days": 5},
    },
    "never_single_class_day": True,
    "friday_layout": True,
    "double_theory_lab_layout": "one_beside_one_other_day",
    "two_credit_lab_pair_required": True,
    "online_first_prefixes": ["GED"],
}


def slots(day_periods: dict[str, list[int]]) -> list[dict[str, Any]]:
    return [{"day": d, "period_idx": p} for d, ps in day_periods.items() for p in ps]


def rows() -> list[dict[str, Any]]:
    out = []
    for section, (t1, t2, t3) in {"A": ("PA", "PB", "PC"), "B": ("PB", "PC", "PA")}.items():
        out += [
            make_row("81", section, "CSE-1111", teacher=t1),
            make_row("81", section, "CSE-1112", credit=1.5, teacher=t1),
            make_row("81", section, "MAT-1113", teacher="ADA", dept="MATH"),
            make_row("81", section, "GED-1115", teacher=t2, dept="GED"),
            make_row("81", section, "CSE-1117", teacher=t3),
        ]
    out += [
        # ML-style course: 2-credit theory in one double class, with its lab.
        make_row("80", "A", "CSE-4267", credit=2.0, teacher="PD"),
        make_row("80", "A", "CSE-4268", credit=1.5, teacher="PD"),
        # 2-credit lab: one pair and one class on another day.
        make_row("80", "A", "CSE-4116", credit=2.0, teacher="PE"),
        make_row("80", "A", "CSE-4213", teacher="ADB"),
        make_row("80", "A", "CSE-2222", credit=1.5, teacher="PE"),
        # Tri-semester batch.
        make_row("62", "A", "CSE-3111", teacher="PE"),
        make_row("62", "A", "CSE-3112", credit=1.5, teacher="PE"),
        make_row("62", "A", "CSE-3113", teacher="PD"),
        make_row("62", "A", "GED-3115", teacher="PF", dept="GED"),
        # A retake section with one course.
        make_row("99", "R", "CSE-2101", teacher="PF"),
    ]
    return out


def workbook(extra: list[dict[str, Any]] | None = None, drop: set[str] = frozenset()) -> bytes:
    return build_workbook([r for r in rows() if r["code"] not in drop] + (extra or []))


def raw_config(policy: dict[str, Any] | None = None, **overrides: Any) -> dict[str, Any]:
    def room(name: str, role: str, **extra: Any) -> dict[str, Any]:
        return {
            "name": name,
            "is_lab": role.endswith("lab"),
            "is_gallery": role == "gallery",
            "room_pool_role": role,
            "calendar_pool": "all",
            **extra,
        }

    config: dict[str, Any] = {
        "days": DAYS,
        "rooms": [
            room("R-101", "general"),
            room("R-102", "general"),
            room("T-401", "general", calendar_pool="tri_semester"),
            room("ACL-1", "cse_lab", dept="CSE"),
            room("ACL-2", "cse_lab", dept="CSE", calendar_pool="tri_semester"),
            room("ECL-1", "ecl_lab", dept="EEE"),
        ],
        "faculty": [
            {"acronym": "PA", "employment_type": "permanent", "off_days": ["Friday", "Saturday"]},
            {"acronym": "PB", "employment_type": "permanent", "external_blocked_slots": slots({"Sunday": [1, 2]})},
            {"acronym": "PC", "employment_type": "contractual", "max_classes_per_day": 3},
            {
                "acronym": "PD",
                "employment_type": "permanent",
                "preferred_slots": slots({"Monday": [1, 2], "Tuesday": [1, 2, 3]}),
                "preferred_slots_mode": "inherit",
            },
            {"acronym": "PE", "employment_type": "permanent"},
            {"acronym": "PF", "employment_type": "permanent"},
            {"acronym": "ADA", "employment_type": "adjunct"},
            {"acronym": "ADB", "employment_type": "adjunct"},
        ],
        "sections": [
            {"batch": "81", "section": "A", "calendar_system": "bi_semester"},
            {"batch": "81", "section": "B", "calendar_system": "bi_semester", "avoid_days": ["Friday"], "avoid_day_rank": 1},
            {"batch": "80", "section": "A", "calendar_system": "bi_semester", "avoid_days": ["Friday"]},
            {"batch": "62", "section": "A", "calendar_system": "trimester"},
        ],
        "courses": [
            {"code": "CSE-2222", "title": "EDL lab", "class_type": "lab", "fixed_rooms": ["ECL-1"]},
            {"code": "CSE-4267", "title": "ML", "class_type": "theory", "credit": 2.0, "theory_slot_mode": "consecutive_pair"},
        ],
        "policy_snapshot": {**ALL_RULES, **(policy or {})},
        "settings": {
            "periods": PERIODS,
            "online_periods": [8],
            "allow_online_periods": False,
            "break_after_period": 4,
            "friday_jummah_period": 4,
            "semester_label": "Spring 2027",
            "allow_theory_in_cse_labs": True,
        },
    }
    for key, value in overrides.items():
        if key == "settings":
            config["settings"] = {**config["settings"], **value}
        else:
            config[key] = value
    return config


def edit_faculty(config: dict[str, Any], acronym: str, **changes: Any) -> dict[str, Any]:
    config["faculty"] = [{**f, **changes} if f["acronym"] == acronym else f for f in config["faculty"]]
    return config


def dataset(file_bytes: bytes | None = None) -> dict[str, Any]:
    return ingest.ingest_bytes(file_bytes or workbook())


def solve(config: dict[str, Any] | None = None, file_bytes: bytes | None = None, *, limit: float = 12.0, **kwargs: Any) -> dict[str, Any]:
    return solver.solve(
        dataset(file_bytes),
        solver._normalize_config(config or raw_config()),
        time_limit_s=limit,
        return_outcomes=True,
        **kwargs,
    )


def all_rows(result: dict[str, Any]) -> list[dict[str, Any]]:
    return result["rows"] + result["service_rows"]


def judge(rows_: list[dict[str, Any]], config: dict[str, Any] | None = None, file_bytes: bytes | None = None) -> dict[str, Any]:
    """Validate rows from scratch, the way an edited routine would be."""
    cfg = solver._normalize_config(config or raw_config())
    data = solver.policy_constraints.apply_policy_to_dataset(dataset(file_bytes), cfg)
    return solver._validate(data, cfg, rows_, cfg["days"], {int(p["idx"]): p for p in cfg["periods"]})
