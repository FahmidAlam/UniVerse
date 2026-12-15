"""Generate a safe, idempotent, non-destructive reset + Spring 2027 seed SQL script.

Reads:
  - workbook/new/Track Main_Distribution_Spring_2027.xlsx (via engine/ingest.py,
    which automatically skips red-marked other-department rows)
  - Structured faculty & room constraints from:
      * workbook/new/Teacher OFF Day and Slot Information.pdf
      * workbook/new/EEE Teacher OFF Day and Booked Slot Form.pdf

Emits:
  - supabase/seed/reset_and_seed_spring_2027.sql

Safety guarantees:
  - Never drops tables, schemas, or migrations.
  - Never executes against any remote database; emits SQL for manual execution
    in Local / Dev / Staging Supabase SQL Editor ONLY.
  - Wraps all statements inside `begin; ... commit;` and uses idempotent
    `on conflict (...) do update` upserts so running it repeatedly yields the
    exact same clean state with zero duplicates.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ENGINE_DIR.parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

import ingest  # noqa: E402
import policy_constraints  # noqa: E402

DEFAULT_WORKBOOK = REPO_ROOT / "workbook" / "new" / "Track Main_Distribution_Spring_2027.xlsx"
DEFAULT_OUTPUT = REPO_ROOT / "supabase" / "seed" / "reset_and_seed_spring_2027.sql"
DEFAULT_ELIGIBILITY_OUTPUT = (
    REPO_ROOT / "supabase" / "seed" / "seed_spring_2027_eligibility_and_matrix.sql"
)

WEEKDAYS_SUN_THU = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]


def _slot_entries(day_periods: dict[str, list[int]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for day, periods in day_periods.items():
        for p in periods:
            out.append({"day": day, "period_idx": int(p)})
    return out


# ── Verified data from `Teacher OFF Day and Slot Information.pdf` (Pages 1 & 3)
#    and `EEE Teacher OFF Day and Booked Slot Form.pdf` (Pages 1 & 2) ─────────
PDF_FACULTY_CONSTRAINTS: dict[str, dict[str, Any]] = {
    # Page 1 — CSE / Shared Faculty (13 rows)
    "ARU": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Thursday", "Friday"],
    },
    "AIC": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Thursday", "Friday"],
        # Booked Mon after break (1:10-4:10, other dept. -> periods 4, 5, 6)
        "external_blocked_slots": _slot_entries({"Monday": [4, 5, 6]}),
    },
    "ISH": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Friday", "Saturday"],
        # Booked Sun 5; Mon 1, 3, 4, 7; Wed 4; Thu 3, 4 (no class booked Tuesday)
        "external_blocked_slots": _slot_entries(
            {
                "Sunday": [5],
                "Monday": [1, 3, 4, 7],
                "Wednesday": [4],
                "Thursday": [3, 4],
            }
        ),
    },
    "SAB": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Friday", "Saturday"],
        # Preference: any slot except the first slot (Sun-Thu P1)
        "avoided_slots": _slot_entries({d: [1] for d in WEEKDAYS_SUN_THU}),
    },
    "KJH": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Friday", "Saturday"],
        "preferred_slots": _slot_entries({d: [1, 2] for d in WEEKDAYS_SUN_THU}),
        "preferred_slots_mode": "soft",
    },
    "SKB": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Friday", "Saturday"],
    },
    "EBH": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Thursday", "Friday"],
    },
    "PRB": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Thursday", "Friday"],
        "external_blocked_slots": _slot_entries(
            {"Monday": [4], "Tuesday": [4], "Saturday": [3, 4]}
        ),
        "preferred_slots": _slot_entries(
            {"Monday": [2, 3, 5, 6], "Tuesday": [2, 3, 5, 6]}
        ),
        "preferred_slots_mode": "soft",
    },
    "AFZ": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Friday", "Saturday"],
    },
    "MJR": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Friday", "Saturday"],
    },
    "JIM": {
        "dept": "CSE",
        "employment_type": "permanent",
        "off_days": ["Friday", "Saturday"],
    },
    "MKH": {
        "dept": "CSE",
        "employment_type": "adjunct",
        "is_sust_adjunct": True,
        "off_days": [],
        "preferred_slots": _slot_entries({"Tuesday": [2, 3], "Saturday": [2, 3]}),
        "preferred_slots_mode": "strict",
    },
    "SDR": {
        "dept": "MATH",
        "employment_type": "adjunct",
        "is_sust_adjunct": True,
        "off_days": [],
        "preferred_slots": _slot_entries({"Sunday": [1, 2], "Tuesday": [1, 2]}),
        "preferred_slots_mode": "strict",
    },
    # Page 3 — Civil Engineering (CE) Contractual Faculty (2 rows)
    "NI": {
        "dept": "CE",
        "employment_type": "contractual",
        "off_days": ["Thursday", "Friday"],
        "external_blocked_slots": _slot_entries({"Saturday": [1, 2, 3, 4, 5, 6, 7]}),
    },
    "ARK": {
        "dept": "CE",
        "employment_type": "contractual",
        "off_days": ["Thursday", "Friday"],
        "external_blocked_slots": _slot_entries({"Saturday": [1, 2, 3, 4, 5, 6, 7]}),
    },
    # EEE Teacher OFF Day and Booked Slot Form.pdf (13 EEE faculty)
    "MRI": {
        "dept": "EEE",
        "employment_type": "permanent",
        "off_days": ["Thursday", "Friday"],
        "external_blocked_slots": _slot_entries(
            {
                "Monday": [2],
                "Tuesday": [4, 5, 6],
                "Wednesday": [6],
                "Saturday": [3, 4, 5, 6],
            }
        ),
    },
    "FMS": {
        "dept": "EEE",
        "employment_type": "permanent",
        "off_days": ["Thursday", "Friday"],
        "external_blocked_slots": _slot_entries(
            {"Sunday": [2, 4, 5, 6], "Tuesday": [4]}
        ),
    },
    "MSU": {
        "dept": "EEE",
        "employment_type": "permanent",
        "off_days": ["Friday", "Saturday"],
        "external_blocked_slots": _slot_entries({"Monday": [1, 2], "Tuesday": [4]}),
    },
    "STH": {
        "dept": "EEE",
        "employment_type": "permanent",
        "off_days": ["Thursday", "Friday"],
        "external_blocked_slots": _slot_entries(
            {"Sunday": [1, 2, 3, 4], "Tuesday": [4]}
        ),
    },
    "RDA": {
        "dept": "EEE",
        "employment_type": "adjunct",
        "off_days": [],
        "external_blocked_slots": _slot_entries(
            {"Friday": [1, 2, 4, 6, 7], "Saturday": [3, 4, 5]}
        ),
    },
    "MTM": {
        "dept": "EEE",
        "employment_type": "adjunct",
        "off_days": [],
        "external_blocked_slots": _slot_entries(
            {"Sunday": [4], "Monday": [2], "Wednesday": [5, 6], "Thursday": [1]}
        ),
    },
    "MMP": {
        "dept": "EEE",
        "employment_type": "permanent",
        "off_days": ["Thursday", "Friday"],
        "external_blocked_slots": _slot_entries(
            {
                "Sunday": [1, 2],
                "Monday": [3],
                "Tuesday": [3, 4],
                "Wednesday": [2, 3],
            }
        ),
    },
    "KLK": {
        "dept": "EEE",
        "employment_type": "permanent",
        "off_days": ["Sunday", "Saturday"],
        "external_blocked_slots": _slot_entries(
            {
                "Monday": [1, 5],
                "Tuesday": [4],
                "Wednesday": [3, 4],
                "Thursday": [1, 2, 3, 4],
                "Friday": [1, 2, 3, 4, 5, 6, 7],
            }
        ),
    },
    "TCS": {
        "dept": "EEE",
        "employment_type": "permanent",
        "off_days": ["Sunday", "Saturday"],
        "external_blocked_slots": _slot_entries(
            {"Monday": [1, 2, 3, 4], "Tuesday": [4], "Friday": [6, 7]}
        ),
    },
    "MFA": {
        "dept": "EEE",
        "employment_type": "adjunct",
        "off_days": [],
        "external_blocked_slots": _slot_entries({"Friday": [3, 6]}),
    },
    "UMP": {
        "dept": "EEE",
        "employment_type": "adjunct",
        "off_days": [],
        "external_blocked_slots": [],
    },
    "KCM": {
        "dept": "EEE",
        "employment_type": "adjunct",
        "off_days": ["Thursday", "Friday"],
        "external_blocked_slots": _slot_entries(
            {"Tuesday": [6, 7], "Wednesday": [4, 5]}
        ),
    },
    "OTR": {
        "dept": "EEE",
        "employment_type": "adjunct",
        "off_days": [],
        "external_blocked_slots": _slot_entries({"Monday": [7], "Thursday": [3, 4, 5]}),
    },
}

OPEN_DAYTIME_SLOTS_48: list[dict[str, Any]] = [
    {"day": d, "period_idx": p}
    for d in ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    for p in range(1, 8)
    if not (d == "Friday" and p == 4)
]

# ── Verified rooms & labs from `Teacher OFF Day and Slot Information.pdf` (Page 2)
#    plus ECL-1 & Physics Lab required by Spring 2027 EEE/PHY lab offerings ───
PDF_ROOMS: list[dict[str, Any]] = [
    # RAB Classrooms
    {"name": "RAB-302", "building": "Ragib Ali Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "all"},
    {"name": "RAB-304", "building": "Ragib Ali Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "all"},
    {"name": "RAB-306", "building": "Ragib Ali Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "all"},
    {"name": "RAB-401", "building": "Ragib Ali Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "tri_semester"},
    {"name": "RAB-G-2", "building": "Ragib Ali Building", "is_lab": False, "is_gallery": True, "room_pool_role": "gallery", "calendar_pool": "all"},
    {
        "name": "RAB-111 (LL)",
        "building": "Ragib Ali Building",
        "is_lab": False,
        "is_gallery": False,
        "room_pool_role": "general",
        "calendar_pool": "all",
        "unavailable_days": ["Friday", "Saturday"],
    },
    # RKB Classrooms
    {"name": "RKB-103", "building": "Rabeya Khatun Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "all"},
    {
        "name": "RKB-106",
        "building": "Rabeya Khatun Building",
        "is_lab": False,
        "is_gallery": False,
        "room_pool_role": "general",
        "calendar_pool": "all",
        "booked_slots": _slot_entries({"Monday": [2]}),
    },
    {"name": "RKB-303", "building": "Rabeya Khatun Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "all"},
    {"name": "RKB-402", "building": "Rabeya Khatun Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "all"},
    {"name": "RKB-403", "building": "Rabeya Khatun Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "tri_semester"},
    {"name": "RKB-404", "building": "Rabeya Khatun Building", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "calendar_pool": "all"},
    {
        "name": "RKB-407",
        "building": "Rabeya Khatun Building",
        "is_lab": False,
        "is_gallery": False,
        "room_pool_role": "general",
        "calendar_pool": "all",
        "booked_slots": _slot_entries({"Monday": [3], "Thursday": [4]}),
    },
    # Labs
    {"name": "ACL-1", "building": "Ragib Ali Building", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "calendar_pool": "all", "dept": "CSE"},
    {"name": "ACL-2", "building": "Ragib Ali Building", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "calendar_pool": "tri_semester", "dept": "CSE"},
    {"name": "ACL-3", "building": "Ragib Ali Building", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "calendar_pool": "all", "dept": "CSE"},
    {"name": "ACL-4", "building": "Ragib Ali Building", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "calendar_pool": "tri_semester", "dept": "CSE"},
    {"name": "ACL-5", "building": "Ragib Ali Building", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "calendar_pool": "all", "dept": "CSE"},
    {"name": "NL", "building": "Ragib Ali Building", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "calendar_pool": "all", "dept": "CSE"},
    {
        "name": "ECL-1",
        "building": "Rabeya Khatun Building",
        "is_lab": True,
        "is_gallery": False,
        "room_pool_role": "ecl_lab",
        "calendar_pool": "all",
        "dept": "EEE",
        "available_slots": OPEN_DAYTIME_SLOTS_48,
    },
    {
        "name": "Physics Lab",
        "building": "Rabeya Khatun Building",
        "is_lab": True,
        "is_gallery": False,
        "room_pool_role": "physics_lab",
        "calendar_pool": "all",
        "dept": "PHY",
        "available_slots": OPEN_DAYTIME_SLOTS_48,
    },
]

SPRING_2027_PERIODS: list[dict[str, Any]] = [
    {"idx": 1, "label": "08:50-10:05", "start": "08:50", "end": "10:05", "col": "D"},
    {"idx": 2, "label": "10:10-11:25", "start": "10:10", "end": "11:25", "col": "E"},
    {"idx": 3, "label": "11:30-12:45", "start": "11:30", "end": "12:45", "col": "F"},
    {"idx": 4, "label": "12:50-14:05", "start": "12:50", "end": "14:05", "col": "H"},
    {"idx": 5, "label": "14:30-15:45", "start": "14:30", "end": "15:45", "col": "I"},
    {"idx": 6, "label": "15:50-17:05", "start": "15:50", "end": "17:05", "col": "J"},
    {"idx": 7, "label": "17:10-18:25", "start": "17:10", "end": "18:25", "col": "K"},
    {"idx": 8, "label": "19:00-20:20", "start": "19:00", "end": "20:20", "col": "L"},
]


def _sql_str(value: str | None) -> str:
    if value is None:
        return "null"
    return "'" + str(value).replace("'", "''") + "'"


def _sql_text_array(items: list[str]) -> str:
    if not items:
        return "'{}'::text[]"
    escaped = [str(x).replace("\\", "\\\\").replace('"', '\\"').replace("'", "''") for x in items]
    return "'{" + ",".join(f'"{x}"' for x in escaped) + "}'::text[]"


def _sql_jsonb(obj: Any) -> str:
    dumped = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    return "'" + dumped.replace("'", "''") + "'::jsonb"


def build_spring_2027_seed_sql(workbook_path: Path) -> str:
    """Build deterministic idempotent reset + seed SQL from Spring 2027 workbook + both PDFs."""
    ds = ingest.ingest_path(str(workbook_path), weeks_in_term=14)

    # 1. Discover active faculty from non-red workbook rows + merge both PDFs
    faculty_dept_votes: dict[str, dict[str, int]] = {}
    for off in ds["offerings"]:
        dept = str(off.get("course_dept") or "").strip().upper() or "CSE"
        for t in off.get("teachers") or ():
            acro = str(t).strip().upper()
            if not acro:
                continue
            faculty_dept_votes.setdefault(acro, {})
            faculty_dept_votes[acro][dept] = faculty_dept_votes[acro].get(dept, 0) + 1

    all_acronyms = sorted(set(faculty_dept_votes) | set(PDF_FACULTY_CONSTRAINTS))
    faculty_rows: list[dict[str, Any]] = []
    for acro in all_acronyms:
        pdf_spec = PDF_FACULTY_CONSTRAINTS.get(acro, {})
        votes = faculty_dept_votes.get(acro, {})
        inferred_dept = (
            max(votes.items(), key=lambda kv: (kv[1], kv[0]))[0]
            if votes
            else "CSE"
        )
        faculty_rows.append(
            {
                "acronym": acro,
                "dept": pdf_spec.get("dept") or inferred_dept,
                "off_days": list(pdf_spec.get("off_days") or []),
                "employment_type": pdf_spec.get("employment_type") or "permanent",
                "is_sust_adjunct": bool(pdf_spec.get("is_sust_adjunct", False)),
                "external_blocked_slots": list(pdf_spec.get("external_blocked_slots") or []),
                "available_slots": list(pdf_spec.get("available_slots") or []),
                "preferred_slots": list(pdf_spec.get("preferred_slots") or []),
                "avoided_slots": list(pdf_spec.get("avoided_slots") or []),
                "preferred_slots_mode": pdf_spec.get("preferred_slots_mode") or "soft",
                "pending_availability_mode": pdf_spec.get("pending_availability_mode") or "inherit",
            }
        )

    # 2. Discover active courses from non-red workbook rows with committee credit-rule counts
    courses_by_code: dict[str, dict[str, Any]] = {}
    for off in ds["offerings"]:
        code = ingest.normalize_course_code(off.get("code"))
        if not code or code in courses_by_code:
            continue
        title = str(off.get("title") or code).strip()
        dept_code = str(off.get("course_dept") or "CSE").strip().upper() or "CSE"
        credit = float(off["credit"]) if off.get("credit") is not None else 3.0
        is_lab = bool(off.get("is_lab"))
        is_physics_lab = is_lab and (code.startswith("PHY") or dept_code in ("PHY", "PHYSICS"))
        is_ml = (
            (not is_lab)
            and abs(credit - 2.0) < 1e-6
            and policy_constraints.is_machine_learning_theory_title(title)
        )
        theory_slot_mode = "consecutive_pair" if is_ml else "default"

        if is_lab:
            if abs(credit - 1.0) < 1e-6:
                weekly = 1
            elif abs(credit - 1.5) < 1e-6:
                weekly = 2
            elif abs(credit - 2.0) < 1e-6:
                weekly = 3
            else:
                weekly = None
        else:
            if abs(credit - 3.0) < 1e-6:
                weekly = 2
            elif abs(credit - 2.0) < 1e-6:
                weekly = 2 if is_ml else 1
            else:
                weekly = None

        courses_by_code[code] = {
            "code": code,
            "title": title,
            "dept_code": dept_code,
            "credit": credit,
            "class_type": "lab" if is_lab else "theory",
            "is_service": False,
            "is_physics_lab": is_physics_lab,
            "default_weekly_sessions": weekly,
            "theory_slot_mode": theory_slot_mode,
        }

    lines: list[str] = [
        "-- ============================================================",
        "-- SAFE RESET & CLEAN SEED — Spring 2027 + Committee PDFs",
        "-- ============================================================",
        "-- WARNING: LOCAL / DEV / STAGING SQL EDITOR ONLY.",
        "-- NEVER execute against Production (yxqyrjyzxitrgkhgauli) without",
        "-- explicit owner confirmation and a verified backup.",
        "--",
        "-- Generated by: engine/tools/generate_spring_2027_seed.py",
        f"-- Source workbook: {workbook_path.name}",
        "-- Source PDFs:",
        "--   1. workbook/new/Teacher OFF Day and Slot Information.pdf",
        "--   2. workbook/new/EEE Teacher OFF Day and Booked Slot Form.pdf",
        "--",
        "-- Non-destructive & Idempotent:",
        "--   * Preserves all schema, migrations, routines history, and FK targets.",
        "--   * Clears stale timetable_course_eligibility & timetable_distribution_boards.",
        "--   * Deactivates stale faculty/rooms/catalog_courses (is_active = false)",
        "--     before upserting the fresh Spring 2027 + PDF active set.",
        "--   * Skips all red-marked other-department rows (R530-R541).",
        "--   * Enforces committee credit-to-weekly-class rules (3cr theory=2/wk,",
        "--     2cr theory=1/wk except ML=2 consecutive/wk; labs 1cr=1, 1.5cr=2, 2cr=3).",
        "-- ============================================================",
        "",
        "begin;",
        "",
        "-- ─── 1. Clear stale test eligibility & saved distribution matrix ────────",
        "delete from public.timetable_course_eligibility;",
        "do $$",
        "begin",
        "  if to_regclass('public.timetable_distribution_boards') is not null then",
        "    execute 'delete from public.timetable_distribution_boards';",
        "  end if;",
        "end $$;",
        "",
        "-- ─── 2. Non-destructively deactivate stale catalog/resource rows ────────",
        "update public.timetable_faculty set is_active = false;",
        "update public.timetable_rooms set is_active = false;",
        "do $$",
        "begin",
        "  if to_regclass('public.catalog_courses') is not null then",
        "    execute 'update public.catalog_courses set is_active = false';",
        "  end if;",
        "end $$;",
        "",
        f"-- ─── 3. Upsert Fresh Active Rooms & Labs ({len(PDF_ROOMS)} rooms) ──────────────",
    ]

    for r in PDF_ROOMS:
        lines.append(
            "insert into public.timetable_rooms "
            "(name, building, is_lab, is_gallery, capacity, dept, room_pool_role, available_slots, booked_slots, unavailable_days, calendar_pool, is_active) "
            f"values ({_sql_str(r['name'])}, {_sql_str(r.get('building'))}, "
            f"{'true' if r['is_lab'] else 'false'}, {'true' if r['is_gallery'] else 'false'}, null, "
            f"{_sql_str(r.get('dept'))}, {_sql_str(r['room_pool_role'])}, "
            f"{_sql_jsonb(r.get('available_slots') or [])}, "
            f"{_sql_jsonb(r.get('booked_slots') or [])}, {_sql_text_array(list(r.get('unavailable_days') or []))}, "
            f"{_sql_str(r['calendar_pool'])}, true) "
            "on conflict (name) do update set "
            "building=excluded.building, is_lab=excluded.is_lab, is_gallery=excluded.is_gallery, "
            "capacity=excluded.capacity, dept=excluded.dept, room_pool_role=excluded.room_pool_role, "
            "available_slots=excluded.available_slots, booked_slots=excluded.booked_slots, "
            "unavailable_days=excluded.unavailable_days, calendar_pool=excluded.calendar_pool, is_active=true;"
        )

    lines.append("")
    lines.append(
        f"-- ─── 4. Upsert Fresh Active Faculty ({len(faculty_rows)} teachers; red-row-only acronyms excluded) ───"
    )
    for f in faculty_rows:
        lines.append(
            "insert into public.timetable_faculty "
            "(acronym, dept, off_days, employment_type, is_sust_adjunct, "
            "external_blocked_slots, available_slots, preferred_slots, avoided_slots, "
            "preferred_slots_mode, pending_availability_mode, is_active) "
            f"values ({_sql_str(f['acronym'])}, {_sql_str(f['dept'])}, "
            f"{_sql_text_array(f['off_days'])}, {_sql_str(f['employment_type'])}, "
            f"{'true' if f['is_sust_adjunct'] else 'false'}, "
            f"{_sql_jsonb(f['external_blocked_slots'])}, {_sql_jsonb(f['available_slots'])}, "
            f"{_sql_jsonb(f['preferred_slots'])}, {_sql_jsonb(f['avoided_slots'])}, "
            f"{_sql_str(f['preferred_slots_mode'])}, {_sql_str(f['pending_availability_mode'])}, true) "
            "on conflict (acronym) do update set "
            "dept=excluded.dept, off_days=excluded.off_days, employment_type=excluded.employment_type, "
            "is_sust_adjunct=excluded.is_sust_adjunct, external_blocked_slots=excluded.external_blocked_slots, "
            "available_slots=excluded.available_slots, preferred_slots=excluded.preferred_slots, "
            "avoided_slots=excluded.avoided_slots, preferred_slots_mode=excluded.preferred_slots_mode, "
            "pending_availability_mode=excluded.pending_availability_mode, is_active=true;"
        )

    lines.append("")
    lines.append(
        f"-- ─── 5. Upsert Fresh Active Catalog Courses ({len(courses_by_code)} courses; credit-rule counts) ───"
    )
    lines.append("do $$")
    lines.append("begin")
    lines.append("  if to_regclass('public.catalog_courses') is not null then")
    for code in sorted(courses_by_code):
        c = courses_by_code[code]
        weekly_sql = "null" if c["default_weekly_sessions"] is None else str(c["default_weekly_sessions"])
        lines.append(
            "    insert into public.catalog_courses "
            "(code, title, dept_code, credit, class_type, is_service, is_physics_lab, "
            "default_weekly_sessions, theory_slot_mode, is_active) "
            f"values ({_sql_str(c['code'])}, {_sql_str(c['title'])}, {_sql_str(c['dept_code'])}, "
            f"{c['credit']:.1f}, {_sql_str(c['class_type'])}, "
            f"{'true' if c['is_service'] else 'false'}, {'true' if c['is_physics_lab'] else 'false'}, "
            f"{weekly_sql}, {_sql_str(c['theory_slot_mode'])}, true) "
            "on conflict ((academic_private.label_key(code))) do update set "
            "title=excluded.title, dept_code=excluded.dept_code, credit=excluded.credit, "
            "class_type=excluded.class_type, is_service=excluded.is_service, "
            "is_physics_lab=excluded.is_physics_lab, "
            "default_weekly_sessions=excluded.default_weekly_sessions, "
            "theory_slot_mode=excluded.theory_slot_mode, is_active=true;"
        )
    lines.append("  end if;")
    lines.append("end $$;")

    lines.append("")
    lines.append("-- ─── 6. Upsert Spring 2027 Timetable Settings (id = 1) ──────────────────")
    working_days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    weights = {"different_days": 8, "compactness": 3, "spread": 2, "late_slot": 1, "friday_penalty": 45}
    lines.append(
        "insert into public.timetable_settings "
        "(id, semester_label, working_days, periods, weeks_in_term, fixed_sessions_per_week, "
        "friday_no_p4, friday_jummah_period, blocked_periods, online_periods, allow_online_periods, "
        "excluded_periods, semester_map, service_scope, schedule_external_cohorts, "
        "allow_theory_in_cse_labs, low_credit_cse_theory_consecutive, "
        "guest_pending_availability_mode, weights) "
        f"values (1, 'Spring 2027', {_sql_text_array(working_days)}, {_sql_jsonb(SPRING_2027_PERIODS)}, "
        f"14, null, true, 4, {_sql_jsonb({'Friday': [4]})}, '[8]'::jsonb, true, '[]'::jsonb, "
        f"'{{}}'::jsonb, 'resource_only', false, true, false, 'open_until_declared', {_sql_jsonb(weights)}) "
        "on conflict (id) do update set "
        "semester_label=excluded.semester_label, working_days=excluded.working_days, "
        "periods=excluded.periods, weeks_in_term=excluded.weeks_in_term, "
        "fixed_sessions_per_week=excluded.fixed_sessions_per_week, "
        "friday_no_p4=excluded.friday_no_p4, friday_jummah_period=excluded.friday_jummah_period, "
        "blocked_periods=excluded.blocked_periods, online_periods=excluded.online_periods, "
        "allow_online_periods=excluded.allow_online_periods, excluded_periods=excluded.excluded_periods, "
        "semester_map=excluded.semester_map, service_scope=excluded.service_scope, "
        "schedule_external_cohorts=excluded.schedule_external_cohorts, "
        "allow_theory_in_cse_labs=excluded.allow_theory_in_cse_labs, "
        "low_credit_cse_theory_consecutive=excluded.low_credit_cse_theory_consecutive, "
        "guest_pending_availability_mode=excluded.guest_pending_availability_mode, "
        "weights=excluded.weights;"
    )
    lines.append("")
    lines.append("commit;")
    lines.append("")
    return "\n".join(lines)


def build_spring_2027_eligibility_and_matrix_sql(workbook_path: Path) -> str:
    """Build deterministic idempotent SQL populating:
      1. public.timetable_course_eligibility (all (acronym, course_code) + preferred_sections + mode)
      2. public.timetable_distribution_boards (canonical 491-row JSONB matrix snapshot)
      3. public.section_policies (all 64 active Spring 2027 batch-section pairs)

    Strictly excludes red-marked other-department rows and non-timetabled Project/Thesis rows,
    and applies committee credit-to-weekly-class counts on every matrix row.
    """
    import domain  # noqa: E402

    wb_bytes = workbook_path.read_bytes()
    source_hash = hashlib.sha256(wb_bytes).hexdigest()

    policy = domain.CommitteePolicySnapshot(
        low_credit_cse_theory_consecutive=False,
        guest_pending_availability_mode="open_until_declared",
        friday_jummah_period=4,
        friday_no_p4=True,
    )
    ds = ingest.ingest_bytes(
        wb_bytes,
        weeks_in_term=14,
        committee_policy=policy,
    )

    board_rows: list[dict[str, Any]] = []
    # Track teachers per (courseCode, sectionKey) to detect co-taught sections
    teachers_by_course_section: dict[tuple[str, str], set[str]] = defaultdict(set)
    # Track pairings: (acronym, courseCode) -> set of sectionKeys
    sections_by_pairing: dict[tuple[str, str], set[str]] = defaultdict(set)
    active_sections: set[tuple[str, str]] = set()

    for off in ds["offerings"]:
        code = ingest.normalize_course_code(off.get("code"))
        batch = str(off.get("batch") or "").strip()
        section = str(off.get("section") or "").strip()
        if not code or not batch:
            continue
        section_key = f"{batch}-{section}" if section else batch
        teachers = [str(t).strip().upper() for t in (off.get("teachers") or ()) if str(t).strip()]
        if not teachers:
            continue
        src_row = (off.get("source_rows") or [off["oid"] + 6])[0]
        dept = str(off.get("course_dept") or "CSE").strip().upper() or "CSE"
        credit = float(off["credit"]) if off.get("credit") is not None else None

        board_rows.append(
            {
                "id": f"spring2027-row-{src_row}",
                "batch": batch,
                "section": section,
                "sectionKey": section_key,
                "courseCode": code,
                "courseTitle": str(off.get("title") or code).strip(),
                "credit": credit,
                "conductingDept": dept,
                "teacherRaw": " / ".join(teachers),
                "teacherAcronyms": teachers,
                "isService": bool(off.get("is_service", False)),
                "students": off.get("students"),
                "classesPerWeek": int(off["required_sessions"]),
            }
        )

        if section:
            active_sections.add((batch, section))
        for acro in teachers:
            teachers_by_course_section[(code, section_key)].add(acro)
            sections_by_pairing[(acro, code)].add(section_key)

    pairings_sql_rows: list[tuple[str, str, list[str], str]] = []
    for (acro, code), sec_set in sorted(sections_by_pairing.items()):
        sorted_secs = sorted(sec_set)
        has_cotaught = any(
            len(teachers_by_course_section[(code, sk)]) > 1 for sk in sorted_secs
        )
        mode = "none" if not sorted_secs else ("preferred" if has_cotaught else "required")
        pairings_sql_rows.append((acro, code, sorted_secs, mode))

    sorted_sections = sorted(
        active_sections,
        key=lambda bs: (-int(bs[0]) if bs[0].isdigit() else 0, bs[0], bs[1]),
    )

    lines: list[str] = [
        "-- ============================================================",
        "-- BULK SEED — Spring 2027 Course Eligibility Matrix & Sections",
        "-- ============================================================",
        "-- Run in Supabase Dashboard -> SQL Editor AFTER reset_and_seed_spring_2027.sql.",
        "-- Safe, non-destructive, atomic (begin..commit), and 100% idempotent.",
        "--",
        f"-- Source workbook: {workbook_path.name} (sha256: {source_hash[:16]}...)",
        f"-- Matrix rows: {len(board_rows)} taught offerings (red rows & Project rows excluded)",
        f"-- Eligibility pairings: {len(pairings_sql_rows)} unique (faculty, course) rules",
        f"-- Active sections: {len(sorted_sections)} cohorts (Batch 62 = trimester; Batches 63-70 = bi_semester)",
        "--",
        "-- After running this script, refresh Course Eligibility in the Web UI:",
        "-- every row loads as 'Saved in database' and the committee can edit",
        "-- teachers, sections, credits, or courses directly in the browser.",
        "-- ============================================================",
        "",
        "begin;",
        "",
        "-- ─── 1. Replace stale eligibility pairings with fresh Spring 2027 rules ──",
        "delete from public.timetable_course_eligibility;",
        "",
        "insert into public.timetable_course_eligibility",
        "  (acronym, course_code, is_eligible, priority, preferred_sections, section_constraint_mode)",
        "values",
    ]

    for idx, (acro, code, secs, mode) in enumerate(pairings_sql_rows):
        comma = "," if idx < len(pairings_sql_rows) - 1 else ""
        lines.append(
            f"  ({_sql_str(acro)}, {_sql_str(code)}, true, null, "
            f"{_sql_text_array(secs)}, {_sql_str(mode)}){comma}"
        )

    lines.extend(
        [
            "on conflict (acronym, course_code) do update set",
            "  is_eligible = excluded.is_eligible,",
            "  preferred_sections = excluded.preferred_sections,",
            "  section_constraint_mode = excluded.section_constraint_mode,",
            "  updated_at = now();",
            "",
            "-- ─── 2. Persist canonical Spring 2027 Course Distribution Matrix snapshot ─",
            "delete from public.timetable_distribution_boards;",
            "",
            "insert into public.timetable_distribution_boards",
            "  (source_name, source_hash, sheet_name, row_count, rows, resolved_at, updated_at)",
            "values (",
            f"  {_sql_str(workbook_path.name)},",
            f"  {_sql_str(source_hash)},",
            "  'Course Distribution',",
            f"  {len(board_rows)},",
            f"  {_sql_jsonb(board_rows)},",
            "  now(),",
            "  now()",
            ");",
            "",
            "-- ─── 3. Sync active Spring 2027 Batches & Sections (`section_policies`) ───",
            "do $$",
            "begin",
            "  if to_regclass('public.section_policies') is not null then",
            "    execute 'update public.section_policies set is_active = false';",
            "    insert into public.section_policies (batch, section, calendar_system, is_active, notes)",
            "    values",
        ]
    )

    for idx, (batch, sec) in enumerate(sorted_sections):
        comma = "," if idx < len(sorted_sections) - 1 else ""
        calendar_system = "trimester" if batch == "62" else "bi_semester"
        lines.append(
            f"      ({_sql_str(batch)}, {_sql_str(sec)}, {_sql_str(calendar_system)}, true, 'Seeded from Spring 2027 distribution'){comma}"
        )

    lines.extend(
        [
            "    on conflict (batch, section) do update set",
            "      calendar_system = excluded.calendar_system,",
            "      is_active = true,",
            "      updated_at = now();",
            "  end if;",
            "end $$;",
            "",
            "commit;",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate safe reset + Spring 2027 seed SQL.")
    parser.add_argument("--workbook", type=Path, default=DEFAULT_WORKBOOK)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--eligibility-out",
        type=Path,
        default=DEFAULT_ELIGIBILITY_OUTPUT,
    )
    args = parser.parse_args()

    sql = build_spring_2027_seed_sql(args.workbook)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(sql, encoding="utf-8")
    print(f"Wrote {args.out} ({len(sql.splitlines())} lines)")

    elig_sql = build_spring_2027_eligibility_and_matrix_sql(args.workbook)
    args.eligibility_out.parent.mkdir(parents=True, exist_ok=True)
    args.eligibility_out.write_text(elig_sql, encoding="utf-8")
    print(f"Wrote {args.eligibility_out} ({len(elig_sql.splitlines())} lines, {len(elig_sql):,} bytes)")


if __name__ == "__main__":
    main()
