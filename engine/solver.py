"""CP-SAT timetable solver + post-generation validation.

Works only on the normalized records produced by `ingest.py` — it has no
knowledge of spreadsheets.

Phase 1 (CP-SAT) assigns every session a (day, period).
Phase 2 (greedy) assigns rooms.
Phase 3 validates the result against the distribution it came from; a routine
that loses a required course, or gives one the wrong amount of teaching time,
is a FAILURE, not a warning.
"""

from __future__ import annotations

import gc
import json
import os
import re
import time
from collections import defaultdict
from pathlib import Path

from ortools.sat.python import cp_model
import domain
from ingest import normalize_course_code
import policy_constraints
from room_policy import (
    classify_lab_kind,
    classify_room_pool_role,
    is_cse_course,
    is_cse_theory_overflow_eligible,
    is_ecl_room,
    is_eee_course,
    is_gallery_room,
    is_physics_lab_course,
    is_physics_lab_room,
    parse_room_pool_override,
    room_key,
)

CONFIG_PATH = Path(__file__).parent / "config.json"


def _env_bounded_int(names: tuple[str, ...], default: int, minimum: int, maximum: int) -> int:
    for name in names:
        raw = os.environ.get(name, "").strip()
        if not raw:
            continue
        try:
            return max(minimum, min(maximum, int(raw)))
        except ValueError:
            continue
    return default


DEFAULT_SOLVER_WORKERS = _env_bounded_int(("SOLVER_NUM_WORKERS", "SOLVER_WORKERS"), 2, 1, 8)
SOLVER_WORKERS = DEFAULT_SOLVER_WORKERS


def get_solver_runtime_config() -> dict[str, int]:
    """Resolve safe CP-SAT worker and memory parameters for constrained hosts (e.g. Render 512 MB)."""
    # Honor explicit runtime env vars first; if unset, respect module-level SOLVER_WORKERS override.
    has_worker_env = bool(
        os.environ.get("SOLVER_NUM_WORKERS", "").strip()
        or os.environ.get("SOLVER_WORKERS", "").strip()
    )
    workers = (
        _env_bounded_int(("SOLVER_NUM_WORKERS", "SOLVER_WORKERS"), SOLVER_WORKERS, 1, 8)
        if has_worker_env
        else max(1, min(8, int(SOLVER_WORKERS)))
    )
    max_memory_mb = _env_bounded_int(("SOLVER_MAX_MEMORY_MB",), 320, 0, 8192)
    linearization_level = _env_bounded_int(("SOLVER_LINEARIZATION_LEVEL",), 0, 0, 2)
    return {
        "num_search_workers": workers,
        "max_memory_in_mb": max_memory_mb,
        "linearization_level": linearization_level,
    }

#: How many offending items each validation list carries back to the client.
#: The counts are always exact; only the examples are capped.
DETAIL_LIMIT = 50


def _minutes(clock):
    match = re.fullmatch(r'(\d{1,2}):(\d{2})(?::(\d{2}))?', str(clock))
    if not match:
        raise ValueError('Period times must use HH:MM or HH:MM:SS')
    h, m, s = int(match[1]), int(match[2]), int(match[3] or 0)
    if h > 24 or m > 59 or s > 59 or (h == 24 and (m or s)):
        raise ValueError('Invalid clock boundary')
    return h * 60 + m + s / 60


def _groups(batch, section):
    """CSE import adapter: source-specified joint sections reserve all members.

    This does not create canonical aliases or infer membership in routine UI.
    """
    return {(str(batch), member.strip()) for member in str(section).split('+')}


def load_config(override: dict | None = None) -> dict:
    if override:
        return _normalize_config(override)
    return _normalize_config(json.loads(CONFIG_PATH.read_text(encoding="utf-8")))


def _normalize_config(cfg: dict) -> dict:
    """Accept either the engine config.json shape or the DB-sourced shape
    (rooms[], faculty[], settings{}) and normalise to one internal form.

    Everything the university can change between terms — days taught, period
    times, which periods are unavailable on which day, term length — arrives
    here as data. None of it may become a literal further down.
    """
    settings = cfg.get("settings", cfg)
    raw_policy = (
        cfg.get("policy_snapshot")
        or settings.get("policy_snapshot")
        or cfg.get("committee_policy")
        or settings.get("committee_policy")
    )
    committee_policy: domain.CommitteePolicySnapshot | None = None
    if isinstance(raw_policy, domain.CommitteePolicySnapshot):
        committee_policy = raw_policy
    elif isinstance(raw_policy, dict):
        committee_policy = domain.CommitteePolicySnapshot.from_dict(raw_policy)

    days = cfg.get("days") or settings.get("days") or [
        "Sunday", "Monday", "Tuesday", "Wednesday",
        "Thursday", "Friday", "Saturday"]
    periods = list(cfg.get("periods") or settings.get("periods") or [])
    weights = settings.get("weights", {"different_days": 8, "compactness": 3,
                                       "spread": 2, "late_slot": 1})

    weeks = settings.get("weeks_in_term", cfg.get("weeks_in_term", 14))
    try:
        weeks = max(1, int(weeks))
    except (TypeError, ValueError):
        weeks = 14

    # Periods the solver may use. `online_periods` (e.g. the 19:00 slot) are
    # real teachable periods that simply aren't drawn on the printed grid;
    # they are schedulable only when explicitly enabled.
    excluded = _int_set(settings.get("excluded_periods", cfg.get("excluded_periods")))
    online = settings.get("online_periods", cfg.get("online_periods"))
    if online is None:
        # Legacy default: the printed 6-slot template placed the 7:00pm "OL Class"
        # reserve slot at idx 7 (start >= 18:30). Do NOT accidentally exclude a
        # regular daytime 7th slot (e.g. 17:10-18:25 in a 7-slot R15 grid).
        p7 = next((p for p in periods if int(p["idx"]) == 7), None)
        if p7 is not None and _minutes(p7["start"]) >= 18 * 60 + 30:
            online = [7]
        else:
            online = [8]
    online_set = _int_set(online)
    allow_online = bool(
        settings.get(
            "allow_online_periods",
            cfg.get(
                "allow_online_periods",
                committee_policy.allow_online_slot if committee_policy else False,
            ),
        )
    )
    if committee_policy is not None and committee_policy.allow_online_slot:
        allow_online = True
    if not allow_online:
        excluded |= online_set

    # R15: honor daily_slot_count (6 vs 7 regular on-campus periods) when committee policy is active
    if committee_policy is not None:
        regular_candidates = sorted(
            (p for p in periods if int(p["idx"]) not in excluded and int(p["idx"]) not in online_set),
            key=lambda p: _minutes(p["start"]),
        )
        if len(regular_candidates) > committee_policy.daily_slot_count:
            for extra_p in regular_candidates[committee_policy.daily_slot_count:]:
                excluded.add(int(extra_p["idx"]))

    usable = [p for p in periods if int(p['idx']) not in excluded]
    if len({int(p['idx']) for p in usable}) != len(usable):
        raise ValueError('Duplicate period identifiers')
    spans = sorted((_minutes(p['start']), _minutes(p['end'])) for p in usable)
    if any(end <= start for start, end in spans):
        raise ValueError('Periods must be forward same-day intervals')
    if any(b[0] < a[1] for a, b in zip(spans, spans[1:])):
        raise ValueError('Configured clock periods overlap; use a non-overlapping grid')

    # Per-day unavailable periods, e.g. {"Friday": [4]}. `friday_jummah_period`
    # supersedes `friday_no_p4` dynamically (e.g. P4 in Summer 75-min, P5 in Fall 60-min,
    # or None when disabled); `friday_no_p4` remains supported as legacy fallback.
    blocked: dict[str, set[int]] = {}
    for day, plist in (settings.get("blocked_periods",
                                    cfg.get("blocked_periods")) or {}).items():
        blocked.setdefault(str(day), set()).update(_int_set(plist))

    has_explicit_jummah = "friday_jummah_period" in settings or "friday_jummah_period" in cfg
    if has_explicit_jummah:
        raw_jummah = (
            settings["friday_jummah_period"]
            if "friday_jummah_period" in settings
            else cfg["friday_jummah_period"]
        )
        friday_jummah_period: int | None = int(raw_jummah) if raw_jummah is not None else None
    elif committee_policy is not None and committee_policy.friday_jummah_period is not None:
        friday_jummah_period = committee_policy.friday_jummah_period
    else:
        friday_no_p4 = bool(
            settings.get(
                "friday_no_p4",
                cfg.get(
                    "friday_no_p4",
                    committee_policy.friday_no_p4 if committee_policy else True,
                ),
            )
        )
        if committee_policy is not None and committee_policy.friday_no_p4:
            friday_no_p4 = True
        friday_jummah_period = 4 if friday_no_p4 else None

    if friday_jummah_period is not None:
        if not 1 <= friday_jummah_period <= 12:
            raise ValueError("friday_jummah_period must be between 1 and 12")
        blocked.setdefault("Friday", set()).add(friday_jummah_period)

    aliases = cfg.get('room_aliases', settings.get('room_aliases')) or {}
    unavailable = {room_key(r, aliases) for r in
                   (cfg.get('unavailable_rooms', settings.get('unavailable_rooms')) or [])}
    active_pool_filter = (
        {room_key(name, aliases) for name in committee_policy.active_room_pool}
        if committee_policy is not None and committee_policy.active_room_pool
        else set()
    )

    rooms = []
    physical = {}
    has_extended_room_fields = False
    for raw in cfg.get('rooms') or []:
        key = room_key(raw['name'], aliases)
        if key in unavailable or not raw.get('is_active', True):
            continue
        if active_pool_filter and key not in active_pool_filter:
            continue
        if any(
            k in raw
            for k in (
                "room_pool_role",
                "available_slots",
                "booked_slots",
                "unavailable_days",
                "calendar_pool",
            )
        ):
            has_extended_room_fields = True
        if key in physical:
            old = physical[key]
            if any(old.get(field) != raw.get(field) for field in ('is_lab', 'capacity')):
                raise ValueError('Room aliases have conflicting type/capacity metadata')
            continue
        physical[key] = raw
        rooms.append(raw)

    general_rooms, gallery_rooms = [], []
    cse_lab_rooms, ecl_lab_rooms, physics_lab_rooms = [], [], []
    for r in rooms:
        name = r["name"]
        role = classify_room_pool_role(r, aliases)
        if role == "ecl_lab":
            ecl_lab_rooms.append(name)
        elif role == "physics_lab":
            physics_lab_rooms.append(name)
        elif role == "cse_lab":
            cse_lab_rooms.append(name)
        elif role == "gallery":
            gallery_rooms.append(name)
        else:
            # R14: Never drop named general classrooms (e.g. "Seminar Hall") via digit heuristic
            general_rooms.append(name)

    lab_rooms = [*cse_lab_rooms, *ecl_lab_rooms, *physics_lab_rooms]
    theory_rooms = [*general_rooms, *gallery_rooms]

    if 'rooms' not in cfg:
        def unique_rooms(values):
            by_key = {}
            for label in values:
                key = room_key(label, aliases)
                if key not in unavailable and (not active_pool_filter or key in active_pool_filter):
                    by_key.setdefault(key, label)
            return list(by_key.values())
        lab_rooms = unique_rooms(cfg.get('lab_rooms', []))
        theory_rooms = unique_rooms(cfg.get('theory_rooms', []))
        explicit_galleries = {room_key(g, aliases) for g in (cfg.get('galleries') or [])}
        if {room_key(r, aliases) for r in lab_rooms} & {room_key(r, aliases) for r in theory_rooms}:
            raise ValueError('Conflicting room kinds for physical aliases')
        ecl_lab_rooms = [r for r in lab_rooms if is_ecl_room(r, aliases)]
        ecl_set = set(ecl_lab_rooms)
        physics_lab_rooms = [r for r in lab_rooms if r not in ecl_set and is_physics_lab_room(r, aliases)]
        phy_set = set(physics_lab_rooms)
        cse_lab_rooms = [r for r in lab_rooms if r not in ecl_set and r not in phy_set]
        gallery_rooms = [
            r for r in theory_rooms
            if room_key(r, aliases) in explicit_galleries or is_gallery_room(r, aliases)
        ]
        gal_set = set(gallery_rooms)
        general_rooms = [r for r in theory_rooms if r not in gal_set]

    room_meta_map = {r['name']: r for r in rooms}
    room_pools = {
        "general": list(general_rooms),
        "gallery": list(gallery_rooms),
        "cse_lab": list(cse_lab_rooms),
        "ecl_lab": list(ecl_lab_rooms),
        "physics_lab": list(physics_lab_rooms),
    }

    teachers = cfg.get("teachers") or cfg.get("faculty") or {}
    off_days: dict[str, set[str]] = {}
    names: dict[str, str] = {}
    teacher_profiles: dict[str, dict] = {}
    has_extended_teacher_fields = False

    def _ingest_teacher(ac_raw: str, t: dict) -> None:
        nonlocal has_extended_teacher_fields
        ac = str(ac_raw).strip()
        if not ac or not t.get("is_active", True):
            return
        ac_upper = ac.upper()
        off_list = [str(d).strip() for d in (t.get("off_days") or []) if str(d).strip()]
        off_days[ac] = set(off_list)
        if ac_upper != ac:
            off_days[ac_upper] = set(off_list)
        if t.get("full_name"):
            names[ac] = t["full_name"]
            if ac_upper != ac:
                names[ac_upper] = t["full_name"]

        explicit_emp = "employment_type" in t
        if explicit_emp or any(
            k in t
            for k in (
                "allow_three_off_days",
                "is_sust_adjunct",
                "external_blocked_slots",
                "available_slots",
                "preferred_slots",
                "avoided_slots",
                "preferred_slots_mode",
                "pending_availability_mode",
            )
        ):
            has_extended_teacher_fields = True
        pref_mode = str(t.get("preferred_slots_mode") or "soft").strip().lower()
        if pref_mode not in ("soft", "strict"):
            pref_mode = "soft"
        pending_mode = str(t.get("pending_availability_mode") or "inherit").strip().lower()
        if pending_mode not in ("inherit", "strict_whitelist", "open_until_declared"):
            pending_mode = "inherit"
        teacher_profiles[ac_upper] = {
            "acronym": ac_upper,
            "employment_type": str(t.get("employment_type") or "permanent").strip().lower(),
            "explicit_employment_type": explicit_emp,
            "off_days": tuple(off_list),
            "allow_three_off_days": bool(t.get("allow_three_off_days", False)),
            "is_sust_adjunct": bool(t.get("is_sust_adjunct", False)),
            "external_blocked_slots": list(t.get("external_blocked_slots") or []),
            "available_slots": list(t.get("available_slots") or []),
            "preferred_slots": list(t.get("preferred_slots") or []),
            "avoided_slots": list(t.get("avoided_slots") or []),
            "preferred_slots_mode": pref_mode,
            "pending_availability_mode": pending_mode,
            "is_active": bool(t.get("is_active", True)),
            "dept": t.get("dept"),
        }

    if isinstance(teachers, dict):
        for ac, t in teachers.items():
            if isinstance(t, dict):
                _ingest_teacher(ac, t)
    else:
        for t in teachers:
            if isinstance(t, dict) and t.get("acronym"):
                _ingest_teacher(t["acronym"], t)

    raw_sections = list(cfg.get("sections") or settings.get("sections") or [])
    sections_catalog: dict[tuple[str, str], dict] = {}
    for sec in raw_sections:
        if not isinstance(sec, dict) or not sec.get("is_active", True):
            continue
        b = str(sec.get("batch") or "").strip()
        s = str(sec.get("section") or "").strip().upper()
        if b and s:
            sections_catalog[(b, s)] = sec

    raw_courses = list(cfg.get("courses") or settings.get("courses") or [])
    courses_catalog: dict[str, dict] = {}
    for c in raw_courses:
        if not isinstance(c, dict) or not c.get("is_active", True):
            continue
        code_u = normalize_course_code(c.get("code"))
        if code_u:
            courses_catalog[code_u] = c

    raw_overrides = cfg.get("course_room_overrides") or settings.get("course_room_overrides") or {}
    course_room_overrides: dict[str, str] = {}
    if isinstance(raw_overrides, dict):
        for k, v in raw_overrides.items():
            code_u = normalize_course_code(k)
            pool = parse_room_pool_override(v)
            if code_u and pool:
                course_room_overrides[code_u] = pool

    physics_codes_raw = {
        normalize_course_code(c)
        for c in (cfg.get("physics_lab_course_codes") or settings.get("physics_lab_course_codes") or [])
        if normalize_course_code(c)
    }
    if committee_policy is not None:
        physics_codes_raw.update(committee_policy.physics_lab_course_codes)
    for code_u, c_meta in courses_catalog.items():
        if c_meta.get("is_physics_lab"):
            physics_codes_raw.add(code_u)

    has_extended_policy_fields = bool(
        committee_policy is not None
        or has_extended_teacher_fields
        or has_extended_room_fields
        or raw_sections
        or raw_courses
    )

    allow_theory_in_cse_labs = bool(
        settings.get(
            "allow_theory_in_cse_labs",
            cfg.get(
                "allow_theory_in_cse_labs",
                settings.get(
                    "pool_cse_labs_for_theory",
                    cfg.get(
                        "pool_cse_labs_for_theory",
                        committee_policy.allow_theory_in_cse_labs if committee_policy else False,
                    ),
                ),
            ),
        )
    )

    raw_max_faculty_daily = settings.get(
        "max_faculty_classes_per_day",
        cfg.get(
            "max_faculty_classes_per_day",
            committee_policy.max_faculty_classes_per_day
            if committee_policy is not None
            else policy_constraints.DEFAULT_MAX_FACULTY_CLASSES_PER_DAY,
        ),
    )
    max_faculty_classes_per_day = (
        int(raw_max_faculty_daily)
        if raw_max_faculty_daily is not None and int(raw_max_faculty_daily) > 0
        else None
    )

    raw_target_faculty_daily = settings.get(
        "faculty_target_max_classes_per_day",
        cfg.get(
            "faculty_target_max_classes_per_day",
            committee_policy.faculty_target_max_classes_per_day
            if committee_policy is not None
            else policy_constraints.DEFAULT_FACULTY_TARGET_MAX_CLASSES_PER_DAY,
        ),
    )
    faculty_target_max_classes_per_day = (
        int(raw_target_faculty_daily)
        if raw_target_faculty_daily is not None and int(raw_target_faculty_daily) > 0
        else None
    )
    if max_faculty_classes_per_day is not None and faculty_target_max_classes_per_day is not None:
        faculty_target_max_classes_per_day = min(
            max_faculty_classes_per_day,
            faculty_target_max_classes_per_day,
        )

    raw_sec_min_daily = settings.get(
        "section_min_classes_per_day",
        cfg.get(
            "section_min_classes_per_day",
            committee_policy.section_min_classes_per_day
            if committee_policy is not None
            else policy_constraints.DEFAULT_SECTION_MIN_CLASSES_PER_DAY,
        ),
    )
    section_min_classes_per_day = (
        max(0, int(raw_sec_min_daily))
        if raw_sec_min_daily is not None
        else policy_constraints.DEFAULT_SECTION_MIN_CLASSES_PER_DAY
    )

    raw_sec_target_max = settings.get(
        "section_target_max_classes_per_day",
        cfg.get(
            "section_target_max_classes_per_day",
            committee_policy.section_target_max_classes_per_day
            if committee_policy is not None
            else policy_constraints.DEFAULT_SECTION_TARGET_MAX_CLASSES_PER_DAY,
        ),
    )
    section_target_max_classes_per_day = (
        int(raw_sec_target_max)
        if raw_sec_target_max is not None and int(raw_sec_target_max) > 0
        else None
    )

    raw_sec_hard_max = settings.get(
        "section_hard_max_classes_per_day",
        cfg.get(
            "section_hard_max_classes_per_day",
            committee_policy.section_hard_max_classes_per_day
            if committee_policy is not None
            else policy_constraints.DEFAULT_SECTION_HARD_MAX_CLASSES_PER_DAY,
        ),
    )
    section_hard_max_classes_per_day = (
        int(raw_sec_hard_max)
        if raw_sec_hard_max is not None and int(raw_sec_hard_max) > 0
        else None
    )
    if (
        section_hard_max_classes_per_day is not None
        and section_target_max_classes_per_day is not None
    ):
        section_target_max_classes_per_day = min(
            section_hard_max_classes_per_day,
            section_target_max_classes_per_day,
        )

    raw_max_sec_gap = settings.get(
        "max_section_internal_gap",
        cfg.get(
            "max_section_internal_gap",
            committee_policy.max_section_internal_gap
            if committee_policy is not None
            else policy_constraints.DEFAULT_MAX_SECTION_INTERNAL_GAP,
        ),
    )
    max_section_internal_gap = min(
        policy_constraints.DEFAULT_MAX_SECTION_INTERNAL_GAP,
        max(0, int(raw_max_sec_gap)),
    )

    if "friday_penalty_weight" in settings and settings["friday_penalty_weight"] is not None:
        friday_penalty_weight = max(0, int(settings["friday_penalty_weight"]))
    elif "friday_penalty_weight" in cfg and cfg["friday_penalty_weight"] is not None:
        friday_penalty_weight = max(0, int(cfg["friday_penalty_weight"]))
    elif isinstance(weights, dict) and "friday_penalty" in weights and weights["friday_penalty"] is not None:
        friday_penalty_weight = max(0, int(weights["friday_penalty"]))
    elif committee_policy is not None:
        friday_penalty_weight = max(0, int(committee_policy.friday_load_penalty_weight))
    else:
        friday_penalty_weight = policy_constraints.DEFAULT_FRIDAY_LOAD_PENALTY_WEIGHT

    if "low_credit_cse_theory_consecutive" in settings and settings["low_credit_cse_theory_consecutive"] is not None:
        low_credit_cse_theory_consecutive: bool | None = bool(settings["low_credit_cse_theory_consecutive"])
    elif "low_credit_cse_theory_consecutive" in cfg and cfg["low_credit_cse_theory_consecutive"] is not None:
        low_credit_cse_theory_consecutive = bool(cfg["low_credit_cse_theory_consecutive"])
    elif committee_policy is not None:
        low_credit_cse_theory_consecutive = bool(committee_policy.low_credit_cse_theory_consecutive)
    else:
        low_credit_cse_theory_consecutive = None

    raw_guest_pending = (
        settings.get("guest_pending_availability_mode")
        or cfg.get("guest_pending_availability_mode")
        or (committee_policy.guest_pending_availability_mode if committee_policy is not None else None)
        or "strict_whitelist"
    )
    guest_pending_availability_mode = str(raw_guest_pending).strip().lower()
    if guest_pending_availability_mode not in ("strict_whitelist", "open_until_declared"):
        guest_pending_availability_mode = "strict_whitelist"

    consecutive_theory_codes = {
        normalize_course_code(c)
        for c in (
            settings.get("consecutive_theory_course_codes")
            or cfg.get("consecutive_theory_course_codes")
            or []
        )
        if normalize_course_code(c)
    }
    if committee_policy is not None:
        consecutive_theory_codes.update(
            normalize_course_code(c)
            for c in (committee_policy.consecutive_theory_course_codes or ())
            if normalize_course_code(c)
        )

    return {
        "days": days,
        "periods": periods,
        "break_col": settings.get('break_col', cfg.get('break_col', 'G')),
        "break_after_period": settings.get('break_after_period', cfg.get('break_after_period')),
        "online_periods": sorted(online_set),
        "allow_online_periods": allow_online,
        "excluded_periods": excluded,
        "blocked_periods": blocked,
        "friday_jummah_period": friday_jummah_period,
        "friday_no_p4": friday_jummah_period == 4,
        "weeks_in_term": weeks,
        "weights": weights,
        "lab_rooms": lab_rooms,
        "ecl_lab_rooms": ecl_lab_rooms,
        "physics_lab_rooms": physics_lab_rooms,
        "cse_lab_rooms": cse_lab_rooms,
        "general_rooms": general_rooms,
        "gallery_rooms": gallery_rooms,
        "theory_rooms": theory_rooms,
        "room_pools": room_pools,
        "allow_theory_in_cse_labs": allow_theory_in_cse_labs,
        "low_credit_cse_theory_consecutive": low_credit_cse_theory_consecutive,
        "guest_pending_availability_mode": guest_pending_availability_mode,
        "consecutive_theory_course_codes": sorted(consecutive_theory_codes),
        "max_faculty_classes_per_day": max_faculty_classes_per_day,
        "faculty_target_max_classes_per_day": faculty_target_max_classes_per_day,
        "section_min_classes_per_day": section_min_classes_per_day,
        "section_target_max_classes_per_day": section_target_max_classes_per_day,
        "section_hard_max_classes_per_day": section_hard_max_classes_per_day,
        "max_section_internal_gap": max_section_internal_gap,
        "friday_penalty_weight": friday_penalty_weight,
        "room_metadata": room_meta_map,
        "room_aliases": aliases,
        "unavailable_rooms": unavailable,
        "off_days": off_days,
        "names": names,
        "teacher_profiles": teacher_profiles,
        "committee_policy": committee_policy,
        "physics_lab_course_codes": sorted(physics_codes_raw),
        "raw_section_overrides": raw_sections,
        "sections_catalog": sections_catalog,
        "courses_catalog": courses_catalog,
        "course_room_overrides": course_room_overrides,
        "strict_adjunct_day_bands": bool(
            cfg.get("strict_adjunct_day_bands", settings.get("strict_adjunct_day_bands", False))
        ),
        "has_extended_policy_fields": has_extended_policy_fields,
        "semester_label": settings.get("semester_label"),
        "semester_map": settings.get("semester_map", cfg.get("semester_map")) or {},
        "schedule_external_cohorts": bool(
            settings.get(
                "schedule_external_cohorts",
                cfg.get("schedule_external_cohorts", False),
            )
        ),
        "lab_adjacency": cfg.get("lab_adjacency",
                                 settings.get("lab_adjacency", "hard")),
        "allow_same_day_sessions": bool(
            settings.get("allow_same_day_sessions",
                         cfg.get("allow_same_day_sessions", False))),
        "same_day_exempt_courses": {
            normalize_course_code(c)
            for c in (settings.get("same_day_exempt_courses",
                                   cfg.get("same_day_exempt_courses")) or [])
            if normalize_course_code(c)
        },
        "fixed_sessions_per_week": _positive_int(
            settings.get("fixed_sessions_per_week",
                         cfg.get("fixed_sessions_per_week"))),
        "eligibility": _normalize_eligibility(
            settings.get("eligibility", cfg.get("eligibility"))),
    }


def _normalize_eligibility(raw) -> dict:
    """Normalize faculty/course rules into teacher- and course-keyed lookups."""
    eligible: dict[str, set[str]] = {}
    blocked: dict[str, set[str]] = {}
    allowed_by_course: dict[str, set[str]] = {}
    blocked_by_course: dict[str, set[str]] = {}
    priority: dict[tuple[str, str], int] = {}
    declared: set[str] = set()
    section_rules: dict[tuple[str, str], dict[str, Any]] = {}
    for item in (raw or []):
        if not isinstance(item, dict):
            continue
        ac = str(item.get("acronym") or "").strip().upper()
        code = normalize_course_code(item.get("course_code"))
        if not ac or not code:
            continue
        declared.add(ac)
        is_eligible = bool(item.get("eligible", item.get("is_eligible", True)))
        if is_eligible:
            eligible.setdefault(ac, set()).add(code)
            allowed_by_course.setdefault(code, set()).add(ac)
            pr = item.get("priority")
            if pr is not None:
                try:
                    normalized_priority = int(pr)
                    if normalized_priority > 0:
                        priority[(ac, code)] = normalized_priority
                except (TypeError, ValueError):
                    pass
        else:
            blocked.setdefault(ac, set()).add(code)
            blocked_by_course.setdefault(code, set()).add(ac)

        mode = str(item.get("section_constraint_mode") or "none").strip().lower()
        if mode not in {"preferred", "required"}:
            mode = "none"
        raw_sections = item.get("preferred_sections")
        if isinstance(raw_sections, str):
            raw_sections = [raw_sections]
        if not isinstance(raw_sections, (list, tuple, set)):
            raw_sections = []
        sections = {
            policy_constraints.normalize_section_label(section)
            for section in (raw_sections or [])
            if str(section or "").strip()
        }
        if is_eligible and mode != "none" and sections:
            section_rules[(ac, code)] = {"mode": mode, "sections": sections}

    return {
        "eligible": eligible,
        "blocked": blocked,
        "allowed_by_course": allowed_by_course,
        "blocked_by_course": blocked_by_course,
        "priority": priority,
        "declared": declared,
        "section_rules": section_rules,
    }


def _positive_int(v) -> int | None:
    """A positive int, or None for "not configured"."""
    try:
        n = int(v)
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def _int_set(v) -> set[int]:
    out: set[int] = set()
    for item in (v or []):
        try:
            out.add(int(item))
        except (TypeError, ValueError):
            continue
    return out


class _Progress:
    def __init__(self, cb=None):
        self.cb = cb

    def __call__(self, value: float, detail: dict | None = None):
        if self.cb:
            try:
                self.cb(value, detail)
            except TypeError:
                self.cb(value)


def _last_digit_pos(code: str):
    """(int last digit, match) of the trailing number, or (None, None)."""
    m = re.search(r"(\d)\s*$", code)
    return (int(m.group(1)), m) if m else (None, None)


def _build_pairs(offerings: list[dict],
                 sessions_by_oid: dict[int, list[dict]]) -> list[tuple[dict, dict]]:
    """Match each lab offering to its sibling theory offering and return the
    per-occurrence (theory_session, lab_session) pairs to keep adjacent.

    Pairing key = the department's even-digit rule: a lab `code` ending in an
    even digit `d` pairs with the theory whose code is identical except the last
    digit is `d-1` (e.g. CSE-1102 <-> CSE-1101), in the same cohort. Now that a
    cohort has exactly one offering per course code, this is a direct lookup —
    the old teacher-matching fallback is gone with the duplicate rows that
    forced it. Standalone labs yield no pair and stay unconstrained.
    """
    by_cc = {(o["cohort"], o["code"]): o for o in offerings}

    pairs: list[tuple[dict, dict]] = []
    for o in offerings:
        d, m = _last_digit_pos(o["code"])
        if d is None or d % 2 != 0:
            continue
        theory = by_cc.get((o["cohort"], o["code"][:m.start(1)] + str(d - 1)
                            + o["code"][m.end(1):]))
        if theory is None:
            continue
        tsess = sorted(sessions_by_oid[theory["oid"]], key=lambda s: s["occurrence"])
        lsess = sorted(sessions_by_oid[o["oid"]], key=lambda s: s["occurrence"])
        for occ in range(min(len(tsess), len(lsess))):
            pairs.append((tsess[occ], lsess[occ]))
    return pairs


def solve(dataset: dict, config: dict, time_limit_s: float = 60.0,
          progress: _Progress | None = None,
          return_outcomes: bool = False) -> dict:
    progress = progress or _Progress()
    cfg = config
    days = cfg["days"]
    periods = [p for p in cfg["periods"]
               if int(p["idx"]) not in cfg["excluded_periods"]]
    pidx = [int(p["idx"]) for p in periods]
    pmeta = {int(p["idx"]): p for p in periods}
    blocked = cfg["blocked_periods"]
    off_days = cfg["off_days"]
    aliases = cfg.get("room_aliases") or {}
    lab_rooms = cfg.get("lab_rooms", [])
    ecl_lab_rooms = cfg.get("ecl_lab_rooms") or [r for r in lab_rooms if is_ecl_room(r, aliases)]
    physics_lab_rooms = cfg.get("physics_lab_rooms") or []
    cse_lab_rooms = cfg.get("cse_lab_rooms") or [
        r for r in lab_rooms if not is_ecl_room(r, aliases) and r not in set(physics_lab_rooms)
    ]
    w = cfg["weights"]
    committee_policy = cfg.get("committee_policy")
    physics_codes = policy_constraints.effective_physics_codes(cfg)
    structured_mode = bool(
        return_outcomes or committee_policy is not None or cfg.get("has_extended_policy_fields")
    )

    if (
        committee_policy is not None
        or cfg.get("courses_catalog")
        or cfg.get("course_room_overrides")
        or cfg.get("consecutive_theory_course_codes")
        or cfg.get("low_credit_cse_theory_consecutive") is not None
        or cfg.get("sections_catalog")
    ):
        dataset = policy_constraints.apply_policy_to_dataset(dataset, cfg)

    presolve_conflicts = policy_constraints.check_presolve_inputs(
        dataset, cfg, days, periods, pmeta
    )
    if presolve_conflicts:
        msg = presolve_conflicts[0]["message"]
        payload = {
            "outcome": policy_constraints.OUTCOME_INPUT_ERROR,
            "raw_status": "INPUT_ERROR",
            "termination_reason": "input_validation_failed",
            "proven_infeasible": True,
            "conflicts": presolve_conflicts,
            "error": msg,
            "stats": {
                "status": "INPUT_ERROR",
                "solve_ms": 0,
                "meetings": 0,
                "service_meetings": 0,
                "offerings": len(dataset.get("offerings", [])),
                "cohorts": len(dataset.get("cohorts", [])),
                "teachers": len(dataset.get("teachers_used", [])),
                "objective": 0,
                "lab_theory_pairs": 0,
                "lab_theory_adjacent": 0,
            },
            "validation": None,
        }
        if structured_mode:
            return payload
        raise policy_constraints.SolverOutcomeError(msg, payload)

    online_set = _int_set(
        cfg["online_periods"] if "online_periods" in cfg and cfg["online_periods"] is not None else [7]
    )
    topology = policy_constraints.build_grid_topology(
        days=days,
        periods=periods,
        online_periods=online_set,
        blocked_periods=blocked,
        break_after_period=cfg.get("break_after_period"),
    )

    adj_mode = cfg.get("lab_adjacency", "hard")
    same_day_ok = bool(cfg.get("allow_same_day_sessions", False))
    same_day_exempt = cfg.get("same_day_exempt_courses") or set()
    neighbors = topology.neighbors

    sessions = dataset["sessions"]
    offerings = dataset.get("offerings", [])
    offering_of = {o["oid"]: o for o in offerings}

    sessions_by_oid: dict[int, list[dict]] = defaultdict(list)
    for s in sessions:
        sessions_by_oid[s["oid"]].append(s)

    eligibility = cfg.get("eligibility") or {}
    allowed_by_course = eligibility.get("allowed_by_course") or {}
    section_rules = eligibility.get("section_rules") or {}
    dynamic_candidates: dict[int, list[str]] = {}
    required_assignments: list[dict[str, str]] = []

    def fixed_teachers(offering: dict) -> list[str]:
        return [
            str(teacher).strip().upper()
            for teacher in (offering.get("teachers") or [])
            if str(teacher).strip().upper()
            not in {"TBA", "FACULTY-PENDING", "PENDING", "NONE", "NULL"}
        ]

    for offering in offerings:
        oid = int(offering["oid"])
        code = str(offering.get("code") or "").strip().upper()
        if fixed_teachers(offering):
            continue
        allowed = set(allowed_by_course.get(code) or ())
        if not allowed:
            continue
        blocked_teachers = set(
            eligibility.get("blocked_by_course", {}).get(code) or ()
        )
        candidates = sorted(
            teacher
            for teacher in allowed - blocked_teachers
            if teacher in (cfg.get("teacher_profiles") or {})
        )
        cohort_key = policy_constraints.normalize_section_label(
            offering.get("cohort")
        )
        required_for_section = {
            teacher
            for (teacher, rule_code), rule in section_rules.items()
            if rule_code == code
            and rule.get("mode") == "required"
            and cohort_key in rule.get("sections", set())
        }
        if len(required_for_section) == 1:
            candidates = [next(iter(required_for_section))]
        dynamic_candidates[oid] = candidates
        for teacher in sorted(required_for_section):
            required_assignments.append(
                {
                    "teacher": teacher,
                    "course": code,
                    "section": str(offering.get("cohort") or ""),
                }
            )

    def teachers_of(s) -> list[str]:
        if s["oid"] in dynamic_candidates:
            return []
        return s.get("teachers") or ([s["teacher"]] if s.get("teacher") else [])

    def valid_slots(s) -> list[tuple[int, int]]:
        """(day, period) options for a session. Every teacher sharing the
        offering must be free — a co-teacher takes the same slot later in the
        term, so the slot has to suit all of them."""
        out = []
        blocked_days = set()
        for t in teachers_of(s):
            blocked_days |= off_days.get(t, set())
        off_obj = offering_of.get(s["oid"]) or {}
        slot_session = s
        if s["oid"] in dynamic_candidates:
            slot_session = {**s, "teacher": None, "teachers": []}
        for di, dname in enumerate(days):
            if dname in blocked_days:
                continue
            day_blocked = blocked.get(dname, set())
            for p in pidx:
                if p in day_blocked:
                    continue
                if s.get("is_lab") and p in online_set:
                    continue
                if not policy_constraints.session_slot_allowed_by_teachers_and_rooms(
                    slot_session, off_obj, dname, p, pmeta, cfg, physics_codes
                ):
                    continue
                out.append((di, p))
        return out

    model = cp_model.CpModel()
    x: dict[tuple[int, int, int], cp_model.IntVar] = {}
    slots_for: dict[int, list[tuple[int, int]]] = {}
    teacher_assign_vars: dict[tuple[int, str], cp_model.IntVar] = {}
    for s in sessions:
        sl = valid_slots(s)
        slots_for[s["sid"]] = sl
        for (d, p) in sl:
            x[(s["sid"], d, p)] = model.NewBoolVar(f"x_{s['sid']}_{d}_{p}")

    for s in sessions:
        vs = [x[(s["sid"], d, p)] for (d, p) in slots_for[s["sid"]]]
        if not vs:
            msg = _no_slot_message(s, cfg, days, pidx, teachers_of(s))
            if s["oid"] in dynamic_candidates:
                msg = (
                    f"No room- and period-valid slot is available for "
                    f"{s['code']} ({s['cohort']}) with its configured Allowed "
                    "faculty."
                )
            c_rule_id = "FAC-04"
            c_entity_type = "course"
            c_entity_id = f"{s['cohort']} {s['code']}"
            for t in teachers_of(s):
                prof = (cfg.get("teacher_profiles") or {}).get(str(t).strip().upper()) or {}
                if str(prof.get("preferred_slots_mode") or "soft").lower() == "strict" and prof.get("preferred_slots"):
                    c_rule_id = "FAC-05"
                    c_entity_type = "faculty"
                    c_entity_id = t
                    break
                if prof.get("employment_type") == "guest":
                    c_rule_id = "FAC-02"
                    c_entity_type = "faculty"
                    c_entity_id = t
                    break
                if prof.get("external_blocked_slots"):
                    c_rule_id = "FAC-01"
                    c_entity_type = "faculty"
                    c_entity_id = t
                    break
            payload = {
                "outcome": policy_constraints.OUTCOME_INFEASIBLE,
                "raw_status": "INFEASIBLE",
                "termination_reason": "empty_session_domain",
                "proven_infeasible": True,
                "conflicts": [
                    policy_constraints.make_conflict(
                        rule_id=c_rule_id,
                        code="empty_session_domain",
                        entity_type=c_entity_type,
                        entity_id=c_entity_id,
                        message=msg,
                        proven=True,
                    )
                ],
                "error": msg,
                "stats": {
                    "status": "INFEASIBLE",
                    "solve_ms": 0,
                    "meetings": 0,
                    "service_meetings": 0,
                    "offerings": len(offerings),
                    "cohorts": len(dataset.get("cohorts", [])),
                    "teachers": 0,
                    "objective": 0,
                    "lab_theory_pairs": 0,
                    "lab_theory_adjacent": 0,
                },
                "validation": None,
            }
            if structured_mode:
                return payload
            raise policy_constraints.SolverOutcomeError(msg, payload)
        model.AddExactlyOne(vs)

    # Pending offerings with a configured course allowlist choose one teacher
    # for the whole offering; each session shares that assignment.
    for oid, candidates in dynamic_candidates.items():
        candidate_vars = []
        for teacher in candidates:
            teacher_var = model.NewBoolVar(f"teacher_{oid}_{teacher}")
            teacher_assign_vars[(oid, teacher)] = teacher_var
            candidate_vars.append(teacher_var)
        if candidate_vars:
            model.AddExactlyOne(candidate_vars)

    teacher_x: dict[tuple[int, str, int, int], cp_model.IntVar] = {}
    by_teacher: dict[str, list[dict]] = defaultdict(list)
    by_cohort: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for s in sessions:
        candidates = dynamic_candidates.get(s["oid"]) or teachers_of(s)
        for t in candidates:
            by_teacher[t].append(s)
            for di, p in slots_for[s["sid"]]:
                slot_var = x[(s["sid"], di, p)]
                if s["oid"] not in dynamic_candidates:
                    teacher_x[(s["sid"], t, di, p)] = slot_var
                    continue
                teacher_var = teacher_assign_vars[(s["oid"], t)]
                teacher_x_var = model.NewBoolVar(
                    f"teacher_slot_{s['sid']}_{t}_{di}_{p}"
                )
                model.Add(teacher_x_var <= slot_var)
                model.Add(teacher_x_var <= teacher_var)
                model.Add(teacher_x_var >= slot_var + teacher_var - 1)
                teacher_x[(s["sid"], t, di, p)] = teacher_x_var

                teacher_off = days[di] in off_days.get(t, set())
                candidate_session = {**s, "teacher": t, "teachers": [t]}
                if teacher_off or not policy_constraints.session_slot_allowed_by_teachers_and_rooms(
                    candidate_session,
                    offering_of.get(s["oid"]) or {},
                    days[di],
                    p,
                    pmeta,
                    cfg,
                    physics_codes,
                ):
                    model.Add(slot_var + teacher_var <= 1)
        for group in _groups(s['batch'], s['section']):
            by_cohort[group].append(s)

    for di in range(len(days)):
        for p in pidx:
            for teacher, group in by_teacher.items():
                terms = [
                    teacher_x[(s["sid"], teacher, di, p)]
                    for s in group
                    if (s["sid"], teacher, di, p) in teacher_x
                ]
                if len(terms) > 1:
                    model.Add(sum(terms) <= 1)
            for group in by_cohort.values():
                terms = [x[(s["sid"], di, p)] for s in group if (s["sid"], di, p) in x]
                if len(terms) > 1:
                    model.Add(sum(terms) <= 1)

    penalties: list = []

    for oid, candidates in dynamic_candidates.items():
        offering = offering_of[oid]
        code = str(offering.get("code") or "").strip().upper()
        cohort_key = policy_constraints.normalize_section_label(
            offering.get("cohort")
        )
        for teacher in candidates:
            teacher_var = teacher_assign_vars[(oid, teacher)]
            rank = eligibility.get("priority", {}).get((teacher, code))
            if rank is not None and rank > 1:
                penalties.append(1000 * min(98, rank - 1) * teacher_var)

            rule = section_rules.get((teacher, code)) or {}
            if (
                rule.get("mode") == "preferred"
                and rule.get("sections")
                and cohort_key not in rule["sections"]
            ):
                penalties.append(250 * teacher_var)

    online_vars = [
        x[(s["sid"], di, p)]
        for s in sessions
        for (di, p) in slots_for[s["sid"]]
        if p in online_set
    ]
    defer_soft_for_phase1 = bool(online_vars and time_limit_s > 0.5)

    policy_meta = policy_constraints.add_policy_constraints(
        model=model,
        x=x,
        teacher_x=teacher_x,
        teacher_candidates_by_oid=dynamic_candidates,
        teacher_assign_vars=teacher_assign_vars,
        slots_for=slots_for,
        sessions=sessions,
        offerings=offerings,
        offering_of=offering_of,
        sessions_by_oid=sessions_by_oid,
        by_cohort=by_cohort,
        by_teacher=by_teacher,
        days=days,
        pidx=pidx,
        pmeta=pmeta,
        topology=topology,
        cfg=cfg,
        penalties=penalties,
        defer_soft_vars=defer_soft_for_phase1,
    )
    r13_block_oids: set[int] = policy_meta["r13_block_oids"]
    if policy_meta["early_conflicts"]:
        msg = policy_meta["early_conflicts"][0]["message"]
        payload = {
            "outcome": policy_constraints.OUTCOME_INFEASIBLE,
            "raw_status": "INFEASIBLE",
            "termination_reason": "proven_infeasible",
            "proven_infeasible": True,
            "conflicts": policy_meta["early_conflicts"],
            "error": msg,
            "stats": {
                "status": "INFEASIBLE",
                "solve_ms": 0,
                "meetings": 0,
                "service_meetings": 0,
                "offerings": len(offerings),
                "cohorts": len(dataset.get("cohorts", [])),
                "teachers": len(by_teacher),
                "objective": 0,
                "lab_theory_pairs": 0,
                "lab_theory_adjacent": 0,
            },
            "validation": None,
        }
        if structured_mode:
            return payload
        raise policy_constraints.SolverOutcomeError(msg, payload)

    # One offering may not meet twice on the same day (except R13 low-credit blocks
    # and R12 2-credit sessionals which have dedicated pattern rules).
    r12_two_cr_oids = {
        o["oid"]
        for o in offerings
        if committee_policy is not None
        and o.get("is_lab")
        and o.get("credit") is not None
        and abs(float(o["credit"]) - 2.0) < 1e-6
    }
    for oid, group in sessions_by_oid.items():
        if len(group) < 2 or oid in r13_block_oids or oid in r12_two_cr_oids:
            continue
        off_obj = offering_of.get(oid, {})
        three_cr_enforced = (
            committee_policy is not None
            and committee_policy.three_credit_theory_spread
            and not off_obj.get("is_lab")
            and not off_obj.get("is_service")
            and is_cse_course(str(off_obj.get("code") or ""), off_obj.get("course_dept"))
            and off_obj.get("credit") is not None
            and abs(float(off_obj["credit"]) - 3.0) < 1e-6
        )
        exempt = (
            not three_cr_enforced
            and (same_day_ok or off_obj.get("code") in same_day_exempt)
        )
        for di in range(len(days)):
            terms = [x[(s["sid"], di, p)] for s in group for p in pidx
                     if (s["sid"], di, p) in x]
            if len(terms) < 2:
                continue
            if exempt:
                extra = model.NewIntVar(0, len(group) - 1, f"same_{oid}_{di}")
                model.Add(extra >= sum(terms) - 1)
                penalties.append(w.get("different_days", 8) * extra)
            else:
                model.Add(sum(terms) <= 1)

    # Occurrences of one offering are interchangeable; ordering them by unique
    # slot rank removes symmetry and lets CP-SAT presolve treat `r` as an exact
    # one-hot bijection over `x[(sid, d, p)]`.
    npp = len(pidx)
    slot_rank = {p: i for i, p in enumerate(pidx)}
    for oid, group in sessions_by_oid.items():
        group = sorted(group, key=lambda s: s["occurrence"])
        if len(group) < 2:
            continue
        ranks = []
        for s in group:
            r = model.NewIntVar(0, len(days) * npp - 1, f"rank_{s['sid']}")
            model.Add(r == sum(x[(s["sid"], d, p)] * (d * npp + slot_rank[p])
                               for (d, p) in slots_for[s["sid"]]))
            ranks.append(r)
        for a, b in zip(ranks, ranks[1:]):
            model.Add(a < b)

    lt_pairs = [
        (a, b)
        for (a, b) in _build_pairs(offerings, sessions_by_oid)
        if committee_policy is None or a["oid"] not in r13_block_oids
    ]
    if adj_mode == "hard":
        for a, b in lt_pairs:
            asid, bsid = a["sid"], b["sid"]
            for di in range(len(days)):
                at = [x[(asid, di, p)] for p in pidx if (asid, di, p) in x]
                bt = [x[(bsid, di, p)] for p in pidx if (bsid, di, p) in x]
                if at or bt:
                    model.Add(sum(at) == sum(bt))
                for p in pidx:
                    if (asid, di, p) not in x:
                        continue
                    nb = [x[(bsid, di, q)] for q in neighbors[p]
                          if (bsid, di, q) in x]
                    model.Add(sum(nb) >= x[(asid, di, p)])
    elif adj_mode == "soft":
        for a, b in lt_pairs:
            asid, bsid = a["sid"], b["sid"]
            adj = model.NewBoolVar(f"adj_{asid}_{bsid}")
            zs = []
            for di in range(len(days)):
                for p in pidx:
                    if (asid, di, p) not in x:
                        continue
                    for q in neighbors[p]:
                        if (bsid, di, q) not in x:
                            continue
                        z = model.NewBoolVar(f"z_{asid}_{bsid}_{di}_{p}_{q}")
                        model.Add(z <= x[(asid, di, p)])
                        model.Add(z <= x[(bsid, di, q)])
                        zs.append(z)
            if zs:
                model.Add(adj <= sum(zs))
                penalties.append(w.get("lab_adjacency", 10) * (1 - adj))

    sec_active_vars = policy_meta.get("sec_active_vars") or {}
    compact_w = w.get("compactness", 3)
    for cohort, group in by_cohort.items():
        for di in range(len(days)):
            existing_act = sec_active_vars.get((cohort, di))
            if existing_act is not None:
                penalties.append(compact_w * existing_act)
                continue
            terms = [x[(s["sid"], di, p)] for s in group for p in pidx
                     if (s["sid"], di, p) in x]
            if not terms:
                continue
            used = model.NewBoolVar(f"used_{cohort}_{di}")
            for t in terms:
                model.Add(used >= t)
            penalties.append(compact_w * used)

    last_p = max(pidx)
    for s in sessions:
        for di in range(len(days)):
            if (s["sid"], di, last_p) in x:
                penalties.append(w.get("late_slot", 1) * x[(s["sid"], di, last_p)])

    # Strict last-resort online slot policy:
    # Online periods (e.g. P8 19:00-20:20) may ONLY be used for sessions that
    # cannot physically fit into the normal on-campus periods.
    # 1. Assign a strictly dominant tiered penalty (100,000 per online session)
    #    so soft preferences NEVER push a class online.
    # 2. When online periods exist, run an adaptive 2-phase lexicographic solve:
    #    - Phase 1 solves ONLY the pure-hard model (zero soft auxiliary-var bloat)
    #      with the exact Pigeonhole lower-bound cut `sum(online_vars) >= lb_online`
    #      and a smart callback that NEVER aborts before finding a first feasible
    #      incumbent, stops instantly upon proving `lb_online`, and hands remaining
    #      time to Phase 2 once online count converges or hits its soft budget.
    #    - Phase 2 locks `sum(online_vars) <= min_online`, attaches all soft quality
    #      objectives (max 5/7, 5-slot span, left/right edge packing, Friday, R8),
    #      and warm-starts from Phase 1 (skipped only if remaining time on a large
    #      model is too short for a second presolve, preserving Phase 1's solution).
    attach_soft_objectives = policy_meta.get("attach_soft_objectives")
    lb_online = 0
    daytime_cse_cap = 0
    if online_vars:
        online_last_resort_w = max(100_000, int(w.get("online_slot", 100_000)))
        for ov in online_vars:
            penalties.append(online_last_resort_w * ov)
        lb_online, daytime_cse_cap = policy_constraints.compute_theoretical_min_online(
            sessions, offering_of, days, pidx, pmeta, cfg, physics_codes, online_set
        )
        if lb_online > 0:
            model.Add(sum(online_vars) >= lb_online)

    runtime_cfg = get_solver_runtime_config()

    def _configure_cp_solver(cp_s: cp_model.CpSolver, limit_s: float) -> None:
        cp_s.parameters.max_time_in_seconds = max(0.01, float(limit_s))
        cp_s.parameters.num_search_workers = runtime_cfg["num_search_workers"]
        cp_s.parameters.linearization_level = runtime_cfg["linearization_level"]
        if runtime_cfg["max_memory_in_mb"] > 0 and hasattr(cp_s.parameters, "max_memory_in_mb"):
            cp_s.parameters.max_memory_in_mb = runtime_cfg["max_memory_in_mb"]
        if len(sessions) >= 200 and runtime_cfg["linearization_level"] == 0:
            if hasattr(cp_s.parameters, "cp_model_probing_level"):
                cp_s.parameters.cp_model_probing_level = 0
            if hasattr(cp_s.parameters, "max_presolve_iterations"):
                cp_s.parameters.max_presolve_iterations = 1
            if runtime_cfg["num_search_workers"] == 2 and hasattr(cp_s.parameters, "subsolvers"):
                cp_s.parameters.subsolvers.extend(["no_lp", "quick_restart"])

    gc.collect()
    progress(
        0.35,
        {
            "phase": "phase1_daytime_exhaustion" if defer_soft_for_phase1 else "solving",
            "label": (
                f"Phase 1 · Exhausting daytime CSE rooms & labs (floor: {lb_online} online)"
                if defer_soft_for_phase1
                else "CP-SAT optimizing timetable constraints"
            ),
            "online_floor": lb_online if online_vars else None,
            "online_current": None,
            "daytime_utilization_pct": None,
        },
    )
    t0 = time.time()

    solver = cp_model.CpSolver()
    status = cp_model.UNKNOWN

    if defer_soft_for_phase1:
        is_large = len(sessions) >= 200
        single_worker = runtime_cfg["num_search_workers"] == 1
        # Prioritize 100% daytime room exhaustion: NEVER abort Phase 1 before
        # finding a valid incumbent, exit immediately the millisecond `lb_online`
        # (100% daytime room utilization) is reached, and only hand off to Phase 2
        # early if Phase 1 hits its max budget (85% of total budget, leaving a
        # right-sized reserve for Phase 2 polish).
        phase2_reserve = (
            min(90.0, max(25.0, float(time_limit_s) * 0.15))
            if is_large
            else 0.5
        )
        phase1_hard_limit = (
            max(1.0, float(time_limit_s) - 2.0)
            if is_large
            else max(0.5, float(time_limit_s) * 0.50)
        )
        phase1_soft_budget = (
            max(45.0, min(float(time_limit_s) * 0.80, float(time_limit_s) - phase2_reserve))
            if is_large
            else max(0.5, float(time_limit_s) * 0.45)
        )
        phase1_max_budget = (
            max(phase1_soft_budget, float(time_limit_s) - phase2_reserve)
            if is_large
            else phase1_hard_limit
        )
        phase1_stall_s = 45.0 if single_worker else 18.0

        class _Phase1OnlineCallback(cp_model.CpSolverSolutionCallback):
            def __init__(self) -> None:
                super().__init__()
                self.start_wall = time.time()
                self.best_obj: int | None = None
                self.last_improve_wall = self.start_wall
                self.last_report_wall = 0.0

            def on_solution_callback(self) -> None:
                now = time.time()
                val = int(round(self.ObjectiveValue()))
                improved = self.best_obj is None or val < self.best_obj
                if improved:
                    self.best_obj = val
                    self.last_improve_wall = now
                if improved and (val <= lb_online or now - self.last_report_wall >= 1.2):
                    self.last_report_wall = now
                    excess = max(0, val - lb_online)
                    util_pct = (
                        round(max(0.0, (1.0 - excess / daytime_cse_cap)) * 100.0, 1)
                        if daytime_cse_cap > 0
                        else 100.0
                    )
                    frac = 0.38 + 0.30 * (util_pct / 100.0)
                    progress(
                        round(min(0.68, frac), 2),
                        {
                            "phase": "phase1_daytime_exhaustion",
                            "label": (
                                f"Phase 1 · 100% daytime rooms filled ({val} online = floor)"
                                if val <= lb_online
                                else f"Phase 1 · Exhausting daytime rooms ({util_pct}% used · {val} → {lb_online} online)"
                            ),
                            "online_floor": lb_online,
                            "online_current": val,
                            "daytime_utilization_pct": util_pct,
                        },
                    )
                if val <= lb_online:
                    self.StopSearch()
                    return
                elapsed = now - self.start_wall
                if is_large and elapsed >= phase1_soft_budget:
                    if (now - self.last_improve_wall >= phase1_stall_s) or (elapsed >= phase1_max_budget):
                        self.StopSearch()
                        return

        model.Minimize(sum(online_vars))
        solver_p1 = cp_model.CpSolver()
        _configure_cp_solver(solver_p1, phase1_hard_limit)
        cb_p1 = _Phase1OnlineCallback()
        status_p1 = solver_p1.Solve(model, cb_p1)
        p1_elapsed = time.time() - t0

        if status_p1 == cp_model.INFEASIBLE:
            solver = solver_p1
            status = status_p1
        elif status_p1 in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            min_online = int(round(solver_p1.ObjectiveValue()))
            excess_p1 = max(0, min_online - lb_online)
            util_p1 = (
                round(max(0.0, (1.0 - excess_p1 / daytime_cse_cap)) * 100.0, 1)
                if daytime_cse_cap > 0
                else 100.0
            )
            remaining_s = float(time_limit_s) - p1_elapsed
            # Run Phase 2 quality optimization when enough budget remains for presolve + search
            min_phase2_s = (
                min(60.0, max(20.0, float(time_limit_s) * 0.12))
                if (is_large and single_worker)
                else (20.0 if is_large else 0.5)
            )
            if remaining_s >= min_phase2_s:
                progress(
                    0.70,
                    {
                        "phase": "phase2_quality_polish",
                        "label": f"Phase 2 · Polishing 2–5 daily bounds & left/right packing (online locked ≤ {min_online})",
                        "online_floor": lb_online,
                        "online_current": min_online,
                        "daytime_utilization_pct": util_p1,
                    },
                )
                model.Add(sum(online_vars) <= min_online)
                if callable(attach_soft_objectives):
                    attach_soft_objectives()
                model.ClearHints()
                for var in x.values():
                    model.AddHint(var, solver_p1.Value(var))
                for var in teacher_assign_vars.values():
                    model.AddHint(var, solver_p1.Value(var))

                model.Minimize(sum(penalties))
                solver_p2 = cp_model.CpSolver()
                _configure_cp_solver(solver_p2, max(1.0, remaining_s))
                status_p2 = solver_p2.Solve(model)
                if status_p2 in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                    solver = solver_p2
                    status = status_p2
                else:
                    solver = solver_p1
                    status = status_p1
            else:
                solver = solver_p1
                status = status_p1
        else:
            solver = solver_p1
            status = status_p1
    else:
        if callable(attach_soft_objectives):
            attach_soft_objectives()
        model.Minimize(sum(penalties))
        _configure_cp_solver(solver, time_limit_s)
        status = solver.Solve(model)

    solve_ms = int((time.time() - t0) * 1000)
    progress(0.82)

    raw_status = solver.StatusName(status)
    wall_s = float(time.time() - t0)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        if status == cp_model.INFEASIBLE:
            outcome = policy_constraints.OUTCOME_INFEASIBLE
            term_reason = "proven_infeasible"
            proven_infeasible = True
        elif status == cp_model.MODEL_INVALID:
            outcome = policy_constraints.OUTCOME_INPUT_ERROR
            term_reason = "model_invalid"
            proven_infeasible = False
        elif status == cp_model.UNKNOWN and (
            (time_limit_s > 0 and wall_s >= max(0.0, time_limit_s * 0.7))
            or time_limit_s <= 0.1
        ):
            outcome = policy_constraints.OUTCOME_TIME_LIMIT
            term_reason = "time_limit_no_incumbent"
            proven_infeasible = False
        else:
            outcome = policy_constraints.OUTCOME_UNKNOWN
            term_reason = "solver_unknown"
            proven_infeasible = False

        msg, conflicts = policy_constraints.diagnose_infeasibility(
            raw_status=raw_status,
            termination_reason=term_reason,
            sessions=sessions,
            offerings=offerings,
            offering_of=offering_of,
            slots_for=slots_for,
            days=days,
            pidx=pidx,
            pmeta=pmeta,
            cfg=cfg,
            early_conflicts=[],
        )
        payload = {
            "outcome": outcome,
            "raw_status": raw_status,
            "termination_reason": term_reason,
            "proven_infeasible": proven_infeasible,
            "conflicts": conflicts,
            "error": msg,
            "stats": {
                "status": raw_status,
                "solve_ms": solve_ms,
                "meetings": 0,
                "service_meetings": 0,
                "offerings": len(offerings),
                "cohorts": len(dataset.get("cohorts", [])),
                "teachers": len(by_teacher),
                "objective": 0,
                "lab_theory_pairs": 0,
                "lab_theory_adjacent": 0,
            },
            "validation": None,
        }
        if structured_mode:
            return payload
        raise policy_constraints.SolverOutcomeError(msg, payload)

    selected_teachers = {
        oid: teacher
        for (oid, teacher), variable in teacher_assign_vars.items()
        if solver.Value(variable) == 1
    }
    if selected_teachers:
        for offering in offerings:
            oid = int(offering["oid"])
            selected = selected_teachers.get(oid)
            if selected is None:
                continue
            offering["teachers"] = [selected]
            offering.pop("pending_faculty_source_rows", None)
        for session in sessions:
            selected = selected_teachers.get(session["oid"])
            if selected is not None:
                session["teacher"] = selected
                session["teachers"] = [selected]

    placed = []
    for s in sessions:
        for (d, p) in slots_for[s["sid"]]:
            if solver.Value(x[(s["sid"], d, p)]) == 1:
                placed.append({"s": s, "day": d, "period": p})
                break
    progress(0.88)

    rows, service_rows, room_failures = _assign_rooms(
        dataset,
        cfg,
        placed,
        days,
        pmeta,
        policy_meta=policy_meta,
        solver=solver,
    )
    progress(0.96)

    resolved_off_days_by_teacher: dict[str, list[str]] = {}
    for tu, day_vars in (policy_meta.get("hybrid_off_day_vars") or {}).items():
        resolved_off_days_by_teacher[tu] = [
            days[di] for di, var in sorted(day_vars.items()) if solver.Value(var) == 1
        ]

    if online_set:
        lt_paired_oids = {a["oid"] for a, _ in lt_pairs} | {b["oid"] for _, b in lt_pairs}
        _pull_online_sessions_into_free_daytime_rooms(
            rows=rows,
            service_rows=service_rows,
            dataset=dataset,
            cfg=cfg,
            days=days,
            pmeta=pmeta,
            topology=topology,
            online_set=online_set,
            protected_oids=lt_paired_oids | r13_block_oids,
            resolved_off_days_by_teacher=resolved_off_days_by_teacher,
        )

    place_of = {q["s"]["sid"]: (q["day"], q["period"]) for q in placed}
    adj_ok = 0
    for a, b in lt_pairs:
        pa, pb = place_of.get(a["sid"]), place_of.get(b["sid"])
        if pa and pb and pa[0] == pb[0] and pb[1] in neighbors.get(pa[1], []):
            adj_ok += 1

    validation = _validate(
        dataset,
        cfg,
        rows + service_rows,
        days,
        pmeta,
        resolved_off_days_by_teacher=resolved_off_days_by_teacher,
    )
    if room_failures:
        validation["details"]["unplaced_rooms"] = room_failures[:DETAIL_LIMIT]
    validation["lab_theory_pairs"] = len(lt_pairs)
    validation["lab_theory_adjacent"] = adj_ok
    validation["lab_theory_violations"] = len(lt_pairs) - adj_ok
    if adj_mode == "hard" and validation["lab_theory_violations"] > 0:
        validation["ok"] = False

    outcome = (
        policy_constraints.OUTCOME_OPTIMAL
        if status == cp_model.OPTIMAL
        else policy_constraints.OUTCOME_FEASIBLE
    )
    term_reason = (
        "optimal"
        if status == cp_model.OPTIMAL
        else (
            "time_limit_with_incumbent"
            if (time_limit_s > 0 and wall_s >= max(0.05, time_limit_s * 0.85))
            else "feasible"
        )
    )
    policy_warnings = list(dataset.get("policy_warnings") or [])
    if room_failures:
        for rf in room_failures[:10]:
            policy_warnings.append(
                policy_constraints.make_conflict(
                    rule_id="RM-05",
                    code="room_allocation_failed",
                    entity_type="room",
                    entity_id=f"{rf['cohort']} {rf['code']}",
                    message=rf["reason"],
                    proven=True,
                )
            )

    del model
    gc.collect()

    return {
        "outcome": outcome,
        "raw_status": raw_status,
        "termination_reason": term_reason,
        "proven_infeasible": False,
        "conflicts": policy_warnings,
        "rows": rows,
        "service_rows": service_rows,
        "stats": {
            "status": raw_status,
            "outcome": outcome,
            "termination_reason": term_reason,
            "solve_ms": solve_ms,
            "meetings": len(rows),
            "service_meetings": len(service_rows),
            "offerings": len(offerings),
            "cohorts": len(dataset["cohorts"]),
            "teachers": len(by_teacher),
            "objective": int(solver.ObjectiveValue()),
            "lab_theory_pairs": len(lt_pairs),
            "lab_theory_adjacent": adj_ok,
            "online_sessions": sum(
                1 for r in (rows + service_rows) if int(r.get("period") or 0) in online_set
            ),
            "resolved_faculty_off_days": validation.get("resolved_faculty_off_days", []),
        },
        "validation": validation,
        "soft_metrics": validation.get("soft_metrics"),
    }


def _no_slot_message(s, cfg, days, pidx, teachers) -> str:
    """Traceable failure for a session with an empty domain: name the course,
    the cohort, every teacher involved, and the rule that emptied it."""
    parts = []
    for t in teachers:
        off = sorted(cfg["off_days"].get(t, set()))
        parts.append(f"{t} off {off or 'never'}")
    blocked = {d: sorted(p) for d, p in cfg["blocked_periods"].items() if p}
    return (
        f"No valid slot for {s['code']} ({s['cohort']}, occurrence "
        f"{s['occurrence']}). Teachers: {'; '.join(parts)}. "
        f"Days taught: {days}. Periods available: {pidx}. "
        f"Per-day blocked periods: {blocked or 'none'}. "
        f"Free a day-off, add a period, or reassign the course.")


def _infeasible_message(status_name, sessions, teachers_of, slots_for,
                        offering_of, days, pidx, cfg=None) -> str:
    """Explain WHY the model has no solution instead of returning a bare
    INFEASIBLE. The usual cause is a teacher whose demand exceeds the slots
    their day-offs leave them, so name the worst offenders."""
    load: dict[str, int] = defaultdict(int)
    capacity: dict[str, int] = {}
    for s in sessions:
        for t in teachers_of(s):
            load[t] += 1
            capacity[t] = min(capacity.get(t, 10**9), len(slots_for[s["sid"]]))

    over = sorted(((t, load[t], capacity.get(t, 0)) for t in load
                   if load[t] > capacity.get(t, 0)),
                  key=lambda r: r[1] - r[2], reverse=True)[:5]
    lines = [f"No feasible timetable (status={status_name})."]
    if over:
        lines.append("Over-committed teachers (sessions needed vs slots free):")
        lines += [f"  - {t}: needs {n}, has {cap} usable (day,period) slots"
                  for t, n, cap in over]
        lines.append("Reduce their load, remove a day-off, or add periods.")
    else:
        aliases = (cfg or {}).get("room_aliases") or {}
        lab_rooms = (cfg or {}).get("lab_rooms") or []
        ecl_labs = [r for r in lab_rooms if is_ecl_room(r, aliases)]
        cse_labs = [r for r in lab_rooms if not is_ecl_room(r, aliases)]
        has_eee_lab = any(s.get("is_lab") and is_eee_course(s.get("code", ""), (offering_of.get(s.get("oid")) or {}).get("course_dept")) for s in sessions)
        has_cse_lab = any(s.get("is_lab") and is_cse_course(s.get("code", ""), (offering_of.get(s.get("oid")) or {}).get("course_dept")) for s in sessions)
        if has_eee_lab and not ecl_labs:
            lines.append("No ECL laboratory rooms are configured or available, but EEE laboratory courses require ECL rooms.")
        if has_cse_lab and not cse_labs:
            lines.append("No CSE laboratory rooms are configured or available, but CSE laboratory courses require CSE rooms.")
        lines.append(
            "No single teacher is over-committed, so the clash is structural: "
            "room capacity, lab/theory adjacency, or cohort load across active "
            "constraints. Add rooms, resolve availability blocks, or raise the time limit.")
    return " ".join(lines) if len(lines) == 2 else "\n".join(lines)


def _assign_rooms(dataset, cfg, placed, days, pmeta,
                  policy_meta: dict | None = None, solver=None):
    busy: dict[tuple[int, int], set[str]] = {}
    names = cfg["names"]
    semester_map = cfg.get("semester_map") or {}
    physics_codes = policy_constraints.effective_physics_codes(cfg)

    numeric_batches = [int(p["s"]["batch"]) for p in placed
                       if p["s"]["batch"].isdigit()]
    max_batch = max(numeric_batches) if numeric_batches else 0

    def semester_for(batch: str) -> int:
        """Which study semester a batch is in.

        An explicit `semester_map` from configuration wins. The fallback assumes
        one intake per term and counts down from the newest batch — correct for a
        bi-semester year but wrong under a tri-semester calendar, which is why
        the map exists. Set it in Timetable Settings rather than relying on this.
        """
        mapped = semester_map.get(batch)
        if mapped is not None:
            try:
                return int(mapped)
            except (TypeError, ValueError):
                pass
        if not batch.isdigit() or max_batch == 0:
            return 1
        return min(8, max(1, max_batch - int(batch) + 1))

    offering_of = {o['oid']: o for o in dataset.get('offerings', [])}

    def sorted_candidates(pool, session):
        students = offering_of.get(session['oid'], {}).get('students')
        if students is None:
            return list(pool)
        return sorted(
            pool,
            key=lambda r: (
                cfg.get('room_metadata', {}).get(r, {}).get('capacity')
                if cfg.get('room_metadata', {}).get(r, {}).get('capacity') is not None
                else float('inf')
            ),
        )

    def pick_multi(pool, slots_dp: list[tuple[int, int]], session):
        students = offering_of.get(session['oid'], {}).get('students')
        for r in sorted_candidates(pool, session):
            if not policy_constraints.room_fits_students(r, students, cfg):
                continue
            if all(
                policy_constraints.room_is_open_at(r, days[d], p, pmeta, cfg)
                and r not in busy.get((d, p), set())
                for d, p in slots_dp
            ):
                return r
        return None

    def _placement_priority(q):
        s = q["s"]
        code = s["code"]
        off = offering_of.get(s["oid"]) or {}
        dept = off.get("course_dept")
        students = off.get("students") or 0
        override = parse_room_pool_override(off.get("room_pool_override"))
        if s["is_lab"]:
            lab_kind = classify_lab_kind(
                code,
                dept,
                physics_lab_course_codes=physics_codes,
                is_physics_lab=bool(off.get("is_physics_lab")),
                room_pool_override=override,
            )
            if lab_kind == "physics":
                category_rank = 0
            elif lab_kind == "ecl":
                category_rank = 1
            else:
                category_rank = 2
        elif override == "gallery":
            category_rank = 3
        elif not is_cse_theory_overflow_eligible(
            code, dept, is_lab=False, room_pool_override=override
        ):
            # Non-CSE theory cannot overflow into CSE labs, so place before CSE theory
            category_rank = 4
        else:
            # CSE theory placed last so sessional/lab rooms and strict theory rooms allocate first
            category_rank = 5
        return (category_rank, -students, q["day"], q["period"])

    pools_detailed = policy_constraints.resolved_room_pools_detailed(cfg)
    tri_pools = policy_constraints.tri_semester_room_pools(cfg)
    tri_th_set = set(tri_pools["theory"])
    tri_cse_set = set(tri_pools["cse_lab"])
    non_tri_cse_labs = [r for r in pools_detailed["cse_lab"] if r not in tri_cse_set]
    non_tri_general = [r for r in pools_detailed["general"] if r not in tri_th_set]
    non_tri_gallery = [r for r in pools_detailed["gallery"] if r not in tri_th_set]
    allow_cse_lab_overflow = policy_constraints.effective_allow_theory_in_cse_labs(cfg)

    def _is_trimester_session(session) -> bool:
        return policy_constraints.is_trimester_section_cohort(
            session.get("batch"), session.get("section"), cfg
        )

    def _ordered_theory_primary_pool(session, off) -> list[str]:
        """Prefer general classrooms for standard sections and gallery halls for joint sections.

        Trimester sections use strictly `tri_semester` theory rooms when configured;
        bi-semester sections prefer non-trimester rooms first so trimester rooms stay open
        unless bi-semester genuinely needs the remaining free slots.
        """
        is_joint = "+" in str(session.get("section") or "")
        if _is_trimester_session(session) and tri_pools["theory"]:
            tri_gen = sorted_candidates(tri_pools["general"], session)
            tri_gal = sorted_candidates(tri_pools["gallery"], session)
            return (tri_gal + tri_gen) if is_joint else (tri_gen + tri_gal)

        non_tri_gen_cands = sorted_candidates(non_tri_general, session)
        non_tri_gal_cands = sorted_candidates(non_tri_gallery, session)
        tri_gen_cands = sorted_candidates(tri_pools["general"], session)
        tri_gal_cands = sorted_candidates(tri_pools["gallery"], session)
        if is_joint:
            return non_tri_gal_cands + non_tri_gen_cands + tri_gal_cands + tri_gen_cands
        return non_tri_gen_cands + non_tri_gal_cands + tri_gen_cands + tri_gal_cands

    def _pick_room_for_offering(off, slots_dp: list[tuple[int, int]], session) -> tuple[str | None, str, list[str]]:
        override = parse_room_pool_override(off.get("room_pool_override"))
        is_tri = _is_trimester_session(session)
        if session["is_lab"] or override == "gallery":
            pool, kind = policy_constraints.offering_room_pool(off, cfg, physics_codes)
            if (
                session["is_lab"]
                and not is_tri
                and kind == "CSE lab"
                and tri_cse_set
            ):
                # Bi-semester CSE labs prefer shared CSE labs first, then leftover free tri-semester labs
                pool = non_tri_cse_labs + list(tri_pools["cse_lab"])
            return pick_multi(pool, slots_dp, session), kind, pool

        primary_pool = _ordered_theory_primary_pool(session, off)
        room = pick_multi(primary_pool, slots_dp, session)
        if room is not None:
            return room, ("Tri-semester theory" if (is_tri and tri_pools["theory"]) else "theory"), primary_pool

        if is_tri and tri_pools["theory"]:
            return None, "Tri-semester theory", primary_pool

        if (
            allow_cse_lab_overflow
            and is_cse_theory_overflow_eligible(
                session["code"],
                off.get("course_dept"),
                is_lab=False,
                room_pool_override=override,
            )
        ):
            cse_pool = (
                non_tri_cse_labs + list(tri_pools["cse_lab"])
                if tri_cse_set
                else pools_detailed["cse_lab"]
            )
            room = pick_multi(cse_pool, slots_dp, session)
            if room is not None:
                return room, "CSE lab (theory overflow)", cse_pool
            return None, "theory (+CSE lab overflow)", primary_pool + cse_pool

        return None, "theory", primary_pool

    # Identify coupled pairs: separate R12 lab pairs (Pass 1) from R13 CSE theory pairs (Pass 3)
    # so sessional/lab courses ALWAYS claim CSE lab slots before any theory course!
    assigned_room_by_sid: dict[int, str] = {}
    lab_coupled_pairs: list[tuple[dict, dict]] = []
    theory_coupled_pairs: list[tuple[dict, dict]] = []
    coupled_sids: set[int] = set()

    if policy_meta is not None and solver is not None:
        placed_by_oid_dp: dict[tuple[int, int, int], dict] = {
            (q["s"]["oid"], q["day"], q["period"]): q for q in placed
        }
        for pair_map, bucket in (
            (policy_meta.get("r12_pair_vars") or {}, lab_coupled_pairs),
            (policy_meta.get("r13_pair_vars") or {}, theory_coupled_pairs),
        ):
            for (oid, di, p_a, p_b), pvar in pair_map.items():
                if solver.Value(pvar) == 1:
                    qa = placed_by_oid_dp.get((oid, di, p_a))
                    qb = placed_by_oid_dp.get((oid, di, p_b))
                    if qa and qb and qa["s"]["sid"] not in coupled_sids and qb["s"]["sid"] not in coupled_sids:
                        bucket.append((qa, qb))
                        coupled_sids.add(qa["s"]["sid"])
                        coupled_sids.add(qb["s"]["sid"])

    lab_coupled_pairs.sort(key=lambda pair: _placement_priority(pair[0]))
    theory_coupled_pairs.sort(key=lambda pair: _placement_priority(pair[0]))
    room_failures: list[dict] = []

    def _record_failure(q, kind, pool):
        s, d, p = q["s"], q["day"], q["period"]
        room_failures.append({
            "cohort": s["cohort"], "code": s["code"],
            "teacher": s["teacher"], "day": days[d], "period": p,
            "room_kind": kind, "pool_size": len(pool),
            "in_use_here": sorted(busy.get((d, p), set())),
            "reason": (f"No free {kind} room at {days[d]} P{p}: the "
                       f"{kind} pool has {len(pool)} room(s) and all are "
                       f"taken or closed." if pool else
                       f"No {kind} rooms are configured at all."),
            "fix": (f"Add a {kind} room in Manage Rooms, or free one by "
                    f"moving another class out of {days[d]} P{p}."),
        })

    def _assign_coupled_pairs(pairs: list[tuple[dict, dict]]) -> None:
        for qa, qb in pairs:
            s_a = qa["s"]
            off = offering_of.get(s_a["oid"]) or {"code": s_a["code"], "is_lab": s_a["is_lab"]}
            slots_dp = [(qa["day"], qa["period"]), (qb["day"], qb["period"])]
            room, kind, pool = _pick_room_for_offering(off, slots_dp, s_a)
            if room is not None:
                for d, p in slots_dp:
                    busy.setdefault((d, p), set()).add(room)
                assigned_room_by_sid[qa["s"]["sid"]] = room
                assigned_room_by_sid[qb["s"]["sid"]] = room
            else:
                for q in (qa, qb):
                    r_single, kind_s, pool_s = _pick_room_for_offering(
                        off, [(q["day"], q["period"])], q["s"]
                    )
                    if r_single is None:
                        r_single = "TBA"
                        _record_failure(q, kind_s, pool_s)
                    busy.setdefault((q["day"], q["period"]), set()).add(r_single)
                    assigned_room_by_sid[q["s"]["sid"]] = r_single

    def _assign_singles(items: list[dict]) -> None:
        for q in items:
            sid = q["s"]["sid"]
            if sid in assigned_room_by_sid:
                continue
            s, d, p = q["s"], q["day"], q["period"]
            if policy_constraints.is_teacher_busy_only_session(s, cfg):
                assigned_room_by_sid[sid] = policy_constraints.TEACHER_BUSY_ONLY_ROOM
                continue
            off = offering_of.get(s["oid"]) or {"code": s["code"], "is_lab": s["is_lab"]}
            room, kind, pool = _pick_room_for_offering(off, [(d, p)], s)
            if room is None:
                room = "TBA"
                _record_failure(q, kind, pool)
            busy.setdefault((d, p), set()).add(room)
            assigned_room_by_sid[sid] = room

    placed_sorted = sorted(placed, key=_placement_priority)
    tri_lab_pairs = [p for p in lab_coupled_pairs if _is_trimester_session(p[0]["s"])]
    bi_lab_pairs = [p for p in lab_coupled_pairs if not _is_trimester_session(p[0]["s"])]
    tri_th_pairs = [p for p in theory_coupled_pairs if _is_trimester_session(p[0]["s"])]
    bi_th_pairs = [p for p in theory_coupled_pairs if not _is_trimester_session(p[0]["s"])]

    # Pass 1a: Trimester labs claim their dedicated tri_semester lab pool FIRST
    _assign_coupled_pairs(tri_lab_pairs)
    _assign_singles([q for q in placed_sorted if q["s"]["is_lab"] and _is_trimester_session(q["s"])])
    # Pass 1b: Bi-semester / remaining sessional/lab courses claim remaining lab rooms
    _assign_coupled_pairs(bi_lab_pairs)
    _assign_singles([q for q in placed_sorted if q["s"]["is_lab"] and not _is_trimester_session(q["s"])])
    # Pass 2a: Trimester theory courses claim their dedicated tri_semester classrooms BEFORE bi-semester theory
    _assign_coupled_pairs(tri_th_pairs)
    _assign_singles([q for q in placed_sorted if not q["s"]["is_lab"] and _is_trimester_session(q["s"])])
    # Pass 2b: Gallery-only & non-CSE theory courses claim normal/gallery classrooms next
    _assign_singles([
        q for q in placed_sorted
        if not q["s"]["is_lab"]
        and not _is_trimester_session(q["s"])
        and not is_cse_theory_overflow_eligible(
            q["s"]["code"],
            (offering_of.get(q["s"]["oid"]) or {}).get("course_dept"),
            is_lab=False,
            room_pool_override=(offering_of.get(q["s"]["oid"]) or {}).get("room_pool_override"),
        )
    ])
    # Pass 3: Bi-semester CSE theory courses claim remaining normal/gallery rooms first,
    # overflowing into leftover free CSE lab slots ONLY if toggle is ON
    _assign_coupled_pairs(bi_th_pairs)
    _assign_singles([q for q in placed_sorted if not q["s"]["is_lab"] and not _is_trimester_session(q["s"])])

    rows, service_rows = [], []
    for i, q in enumerate(placed_sorted):
        s, d, p = q["s"], q["day"], q["period"]
        room = assigned_room_by_sid[s["sid"]]
        meta = pmeta[p]
        row = {
            "id": f"gen-{i}",
            "day": days[d],
            "period": p,
            "time_start": meta["start"],
            "time_end": meta["end"],
            "subject": s["title"],
            "subject_code": s["code"],
            "teacher_name": names.get(s["teacher"]),
            "teacher_code": s["teacher"],
            "room": room,
            "batch": s["batch"],
            "section": s["section"],
            "semester": semester_for(s["batch"]),
            "is_active": True,
            # Engine-side metadata. `RoutineEntry.toMap()` only emits the
            # `routines` columns, so these never reach Postgres.
            "oid": s["oid"],
            "teachers": s.get('teachers') or ([s['teacher']] if s.get('teacher') else []),
            "teacher_state": 'assigned' if s.get('teacher') else 'pending',
            "is_service": s["is_service"],
            "is_lab": s["is_lab"],
        }
        (service_rows if s["is_service"] else rows).append(row)

    day_order = {d: i for i, d in enumerate(days)}
    rows.sort(key=lambda r: (r["batch"], r["section"],
                             day_order.get(r["day"], 99), r["period"]))
    return rows, service_rows, room_failures


def _pull_online_sessions_into_free_daytime_rooms(
    *,
    rows: list[dict],
    service_rows: list[dict],
    dataset: dict,
    cfg: dict,
    days: list[str],
    pmeta: dict[int, dict],
    topology: policy_constraints.GridTopology,
    online_set: set[int],
    protected_oids: set[int],
    resolved_off_days_by_teacher: dict[str, list[str]],
) -> int:
    """Deterministic zero-violation pass pulling any Online-period class into a free
    on-campus daytime room whenever teacher, section, and policy constraints allow.

    Guarantees no class remains in an Online slot if a valid daytime room + slot is open.
    """
    online_indices = [
        idx
        for idx, r in enumerate(rows)
        if not r.get("is_service")
        and not r.get("is_lab")
        and r.get("period") is not None
        and int(r["period"]) in online_set
        and r.get("oid") not in protected_oids
        and r.get("room") != policy_constraints.TEACHER_BUSY_ONLY_ROOM
    ]
    if not online_indices:
        return 0

    aliases = cfg.get("room_aliases") or {}
    physics_codes = policy_constraints.effective_physics_codes(cfg)
    pools = policy_constraints.resolved_room_pools_detailed(cfg)
    tri_pools = policy_constraints.tri_semester_room_pools(cfg)
    tri_th_set = set(tri_pools["theory"])
    tri_cse_set = set(tri_pools["cse_lab"])
    non_tri_theory = [r for r in pools["theory"] if r not in tri_th_set]
    non_tri_cse = [r for r in pools["cse_lab"] if r not in tri_cse_set]
    allow_overflow = policy_constraints.effective_allow_theory_in_cse_labs(cfg)
    offering_of = {o["oid"]: o for o in dataset.get("offerings", [])}
    off_days_cfg = cfg.get("off_days") or {}
    teacher_profiles = cfg.get("teacher_profiles") or {}
    policy = cfg.get("committee_policy")
    sust_max_gap = policy.sust_adjunct_max_gap if policy is not None else 2
    max_faculty_daily = policy_constraints.effective_max_faculty_classes_per_day(cfg)
    sec_target_min, sec_target_max, sec_hard_max = policy_constraints.effective_section_daily_bounds(cfg)
    max_sec_gap = policy_constraints.effective_max_section_internal_gap(cfg)
    day_idx_map = {d: i for i, d in enumerate(days)}
    same_day_ok = bool(cfg.get("allow_same_day_sessions", False))
    same_day_exempt = cfg.get("same_day_exempt_courses") or set()

    all_rows = rows + service_rows
    room_busy: set[tuple[str, int, str]] = set()
    teacher_busy: set[tuple[str, str, int]] = set()
    teacher_day_periods: dict[tuple[str, str], list[int]] = defaultdict(list)
    sec_busy: set[tuple[tuple[str, str], str, int]] = set()
    sec_day_all_periods: dict[tuple[tuple[str, str], str], list[int]] = defaultdict(list)
    sec_day_daytime_periods: dict[tuple[tuple[str, str], str], list[int]] = defaultdict(list)
    cohort_course_days: dict[tuple[str, str], set[str]] = defaultdict(set)

    def _row_teachers(r: dict) -> list[str]:
        ts = r.get("teachers") or ([r["teacher_code"]] if r.get("teacher_code") else [])
        return [str(t).strip().upper() for t in ts if str(t or "").strip()]

    batch_sections: dict[str, set[tuple[str, str]]] = defaultdict(set)
    for r in all_rows:
        dname = str(r["day"])
        p = int(r["period"])
        rm = str(r.get("room") or "")
        if rm and rm not in ("TBA", policy_constraints.TEACHER_BUSY_ONLY_ROOM):
            room_busy.add((dname, p, room_key(rm, aliases)))
        for t in _row_teachers(r):
            teacher_busy.add((t, dname, p))
            teacher_day_periods[(t, dname)].append(p)
        if not r.get("is_service"):
            cohort = f"{r['batch']}-{r['section']}" if r.get("section") else str(r["batch"])
            cohort_course_days[(cohort, str(r["subject_code"]))].add(dname)
            di = day_idx_map.get(dname)
            seq_set = set(topology.day_grid_pidx.get(di, [])) if di is not None else set()
            for grp in _groups(r["batch"], r["section"]):
                sec_busy.add((grp, dname, p))
                sec_day_all_periods[(grp, dname)].append(p)
                if p in seq_set:
                    sec_day_daytime_periods[(grp, dname)].append(p)
                if grp[1]:
                    batch_sections[grp[0]].add(grp)

    batch_max_spread = policy.batch_max_off_day_spread if policy is not None else None

    def _vacating_old_day_preserves_r2(groups_list: list[tuple[str, str]], old_d: str, new_d: str) -> bool:
        """Ensure vacating an online-only day does not violate R2 batch off-day spread."""
        if policy is None or batch_max_spread is None or len(days) != 7 or old_d == new_d:
            return True
        for g in groups_list:
            if not g[1]:
                continue
            # Would removing 1 class from old_d leave g with 0 total classes on old_d?
            if len(sec_day_all_periods[(g, old_d)]) == 1:
                siblings = batch_sections.get(g[0]) or set()
                if len(siblings) < 2:
                    continue
                cur_offs = {}
                for sib in siblings:
                    active_d = sum(1 for dn in days if sec_day_all_periods[(sib, dn)])
                    cur_offs[sib] = 7 - active_d
                # After moving from old_d (becomes inactive) to new_d (already active):
                cur_offs[g] = cur_offs[g] + 1
                if max(cur_offs.values()) - min(cur_offs.values()) > batch_max_spread:
                    return False
        return True

    def _room_candidates_for_row(r: dict) -> list[tuple[str, bool]]:
        off = offering_of.get(r["oid"]) or {}
        code = str(r["subject_code"])
        dept = off.get("course_dept")
        override = parse_room_pool_override(off.get("room_pool_override"))
        is_tri = policy_constraints.is_trimester_section_cohort(r["batch"], r["section"], cfg)
        if r.get("is_lab"):
            lab_kind = classify_lab_kind(
                code,
                dept,
                physics_lab_course_codes=physics_codes,
                is_physics_lab=bool(off.get("is_physics_lab")),
                room_pool_override=override,
            )
            if lab_kind == "physics":
                return [(rn, False) for rn in pools["physics_lab"]]
            if lab_kind == "ecl":
                return [(rn, False) for rn in pools["ecl_lab"]]
            if is_tri and tri_pools["cse_lab"]:
                return [(rn, False) for rn in tri_pools["cse_lab"]]
            return [(rn, False) for rn in non_tri_cse] + [(rn, False) for rn in tri_pools["cse_lab"]]
        if override == "gallery":
            return [(rn, False) for rn in pools["gallery"]]
        if is_tri and tri_pools["theory"]:
            return [(rn, False) for rn in tri_pools["theory"]]
        cands = [(rn, False) for rn in non_tri_theory] + [(rn, False) for rn in tri_pools["theory"]]
        if allow_overflow and is_cse_theory_overflow_eligible(
            code, dept, is_lab=False, room_pool_override=override
        ):
            cands.extend((rn, True) for rn in non_tri_cse)
            cands.extend((rn, True) for rn in tri_pools["cse_lab"])
        return cands

    def _can_place_row_at(
        row_idx: int,
        target_day: str,
        target_p: int,
        *,
        ignore_row_idx: int | None = None,
        forced_room: str | None = None,
        require_active_day: bool = True,
    ) -> tuple[tuple[int, ...], str] | None:
        r = rows[row_idx]
        old_day = str(r["day"])
        old_p = int(r["period"])
        if target_day == old_day and target_p == old_p:
            return None
        if target_p in online_set:
            return None
        di = day_idx_map.get(target_day)
        if di is None:
            return None
        teachable = topology.day_teachable_pidx.get(di, [])
        if target_p not in teachable:
            return None
        seq = topology.day_grid_pidx.get(di, [])
        off = offering_of.get(r["oid"]) or {}
        code = str(r["subject_code"])
        dept = off.get("course_dept")
        students = off.get("students")
        teachers = _row_teachers(r)
        groups = list(_groups(r["batch"], r["section"]))
        cohort = f"{r['batch']}-{r['section']}" if r.get("section") else str(r["batch"])

        if not _vacating_old_day_preserves_r2(groups, old_day, target_day):
            return None

        # Check if moving a daytime row off old_day would leave old_day with 1 daytime class or huge gap
        old_di = day_idx_map.get(old_day)
        old_seq = topology.day_grid_pidx.get(old_di, []) if old_di is not None else []
        if old_p in old_seq and old_day != target_day:
            for g in groups:
                rem = [sp for sp in sec_day_daytime_periods[(g, old_day)] if sp != old_p]
                if 0 < len(rem) < sec_target_min:
                    return None
                if len(rem) >= 2:
                    pos_old = sorted(old_seq.index(sp) for sp in set(rem) if sp in old_seq)
                    if len(pos_old) >= 2 and max(b - a - 1 for a, b in zip(pos_old, pos_old[1:])) > max_sec_gap:
                        return None
                if len(rem) == 0 and len(sec_day_all_periods[(g, old_day)]) == 1:
                    # Vacating a daytime day changes active days — preserve R1/R2 by disallowing
                    return None

        if require_active_day:
            if not all(len(sec_day_daytime_periods[(g, target_day)]) >= max(1, sec_target_min) for g in groups):
                return None

        same_day_banned = not (same_day_ok or code.upper() in same_day_exempt)
        if (
            policy is not None
            and policy.three_credit_theory_spread
            and not r.get("is_lab")
            and is_cse_course(code, dept)
            and off.get("credit") is not None
            and abs(float(off["credit"]) - 3.0) < 1e-6
        ):
            same_day_banned = True
        if same_day_banned and target_day != old_day and target_day in cohort_course_days[(cohort, code)]:
            return None

        ignored_row = rows[ignore_row_idx] if ignore_row_idx is not None else None
        ignored_teachers = set(_row_teachers(ignored_row)) if ignored_row is not None else set()
        ignored_groups = set(_groups(ignored_row["batch"], ignored_row["section"])) if ignored_row is not None else set()
        ignored_same_slot = (
            ignored_row is not None
            and str(ignored_row["day"]) == target_day
            and int(ignored_row["period"]) == target_p
        )

        # Teacher checks
        for t in teachers:
            if dname_check := (target_day in (off_days_cfg.get(t) or set())):
                return None
            if target_day in set(resolved_off_days_by_teacher.get(t) or ()):
                return None
            if (t, target_day, target_p) in teacher_busy and not (ignored_same_slot and t in ignored_teachers):
                return None
            cur_t_cnt = len(teacher_day_periods[(t, target_day)]) - (1 if target_day == old_day else 0)
            if ignored_row is not None and str(ignored_row["day"]) == target_day and t in ignored_teachers:
                cur_t_cnt -= 1
            if max_faculty_daily is not None and cur_t_cnt + 1 > max_faculty_daily:
                return None

        for g in groups:
            if (g, target_day, target_p) in sec_busy and not (ignored_same_slot and g in ignored_groups):
                return None

        fake_sess = {
            "batch": r["batch"],
            "section": r["section"],
            "code": code,
            "is_lab": bool(r.get("is_lab")),
            "is_service": False,
            "teachers": teachers,
            "teacher": teachers[0] if teachers else None,
        }
        if not policy_constraints.session_slot_allowed_by_teachers_and_rooms(
            fake_sess, off, target_day, target_p, pmeta, cfg, physics_codes
        ):
            return None

        # SUST adjunct gap check
        for t in teachers:
            prof = teacher_profiles.get(t) or {}
            if not prof.get("is_sust_adjunct"):
                continue
            t_dt = [
                tp for tp in teacher_day_periods[(t, target_day)]
                if tp in seq and not (target_day == old_day and tp == old_p)
            ] + [target_p]
            t_pos = sorted(seq.index(tp) for tp in set(t_dt) if tp in seq)
            if len(t_pos) >= 2 and max(b - a - 1 for a, b in zip(t_pos, t_pos[1:])) > sust_max_gap:
                return None

        # Section daily cap, span, and gap checks
        exceeds_target_5 = 0
        exceeds_span_5 = 0
        new_holes = 0
        edge_bonus = 0
        for g in groups:
            all_cnt = len(sec_day_all_periods[(g, target_day)]) - (1 if target_day == old_day else 0) + 1
            dt_list = [
                sp for sp in sec_day_daytime_periods[(g, target_day)]
                if not (target_day == old_day and sp == old_p)
            ] + [target_p]
            if ignored_row is not None and str(ignored_row["day"]) == target_day and g in ignored_groups:
                all_cnt -= 1
                if int(ignored_row["period"]) in dt_list:
                    dt_list.remove(int(ignored_row["period"]))
            dt_cnt = len(dt_list)
            if sec_hard_max is not None and (all_cnt > sec_hard_max or dt_cnt > sec_hard_max):
                return None
            pos = sorted(seq.index(sp) for sp in set(dt_list) if sp in seq)
            if pos:
                span = pos[-1] - pos[0] + 1
                if sec_hard_max is not None and len(seq) > sec_hard_max and span > sec_hard_max:
                    return None
                if len(pos) >= 2:
                    if max(b - a - 1 for a, b in zip(pos, pos[1:])) > max_sec_gap:
                        return None
                    new_holes += sum(1 for a, b in zip(pos, pos[1:]) if b - a - 1 > 0)
                if sec_target_max is not None and dt_cnt > sec_target_max:
                    exceeds_target_5 += 1
                if sec_target_max is not None and span > sec_target_max:
                    exceeds_span_5 += 1
                if pos[0] == 0 or pos[-1] == len(seq) - 1:
                    edge_bonus += 1

        # Room check
        cands = _room_candidates_for_row(r)
        picked_room = None
        picked_overflow = False
        if forced_room is not None:
            forced_rk = room_key(forced_room, aliases)
            for rn, is_ov in cands:
                if room_key(rn, aliases) == forced_rk:
                    if (
                        policy_constraints.room_is_open_at(rn, target_day, target_p, pmeta, cfg)
                        and policy_constraints.room_fits_students(rn, students, cfg)
                    ):
                        picked_room = rn
                        picked_overflow = is_ov
                    break
        else:
            for rn, is_ov in cands:
                rk = room_key(rn, aliases)
                if (target_day, target_p, rk) in room_busy:
                    continue
                if not policy_constraints.room_is_open_at(rn, target_day, target_p, pmeta, cfg):
                    continue
                if not policy_constraints.room_fits_students(rn, students, cfg):
                    continue
                picked_room = rn
                picked_overflow = is_ov
                break
        if picked_room is None:
            return None

        is_friday = 1 if target_day.strip().casefold() == "friday" else 0
        score = (
            exceeds_target_5,
            exceeds_span_5,
            1 if picked_overflow else 0,
            new_holes,
            is_friday,
            -edge_bonus,
            di,
            target_p,
        )
        return score, picked_room

    def _commit_move(row_idx: int, new_day: str, new_p: int, new_room: str) -> None:
        r = rows[row_idx]
        old_day = str(r["day"])
        old_p = int(r["period"])
        old_rk = room_key(str(r.get("room") or ""), aliases)
        teachers = _row_teachers(r)
        groups = list(_groups(r["batch"], r["section"]))
        cohort = f"{r['batch']}-{r['section']}" if r.get("section") else str(r["batch"])
        code = str(r["subject_code"])

        room_busy.discard((old_day, old_p, old_rk))
        room_busy.add((new_day, new_p, room_key(new_room, aliases)))
        for t in teachers:
            teacher_busy.discard((t, old_day, old_p))
            teacher_busy.add((t, new_day, new_p))
            if old_p in teacher_day_periods[(t, old_day)]:
                teacher_day_periods[(t, old_day)].remove(old_p)
            teacher_day_periods[(t, new_day)].append(new_p)
        if old_day != new_day:
            still_on_old = any(
                j != row_idx
                and not rows[j].get("is_service")
                and (f"{rows[j]['batch']}-{rows[j]['section']}" if rows[j].get("section") else str(rows[j]["batch"])) == cohort
                and str(rows[j]["subject_code"]) == code
                and str(rows[j]["day"]) == old_day
                for j in range(len(rows))
            )
            if not still_on_old:
                cohort_course_days[(cohort, code)].discard(old_day)
            cohort_course_days[(cohort, code)].add(new_day)
        old_di = day_idx_map.get(old_day)
        old_seq_set = set(topology.day_grid_pidx.get(old_di, [])) if old_di is not None else set()
        for g in groups:
            sec_busy.discard((g, old_day, old_p))
            sec_busy.add((g, new_day, new_p))
            if old_p in sec_day_all_periods[(g, old_day)]:
                sec_day_all_periods[(g, old_day)].remove(old_p)
            sec_day_all_periods[(g, new_day)].append(new_p)
            if old_p in old_seq_set and old_p in sec_day_daytime_periods[(g, old_day)]:
                sec_day_daytime_periods[(g, old_day)].remove(old_p)
            sec_day_daytime_periods[(g, new_day)].append(new_p)

        meta = pmeta[new_p]
        r["day"] = new_day
        r["period"] = new_p
        r["time_start"] = meta["start"]
        r["time_end"] = meta["end"]
        r["room"] = new_room

    moved = 0
    # Pass A: Direct 0-hop moves into currently free daytime rooms
    remaining_online: list[int] = []
    for idx in online_indices:
        best_choice: tuple[tuple[int, ...], str, int, str] | None = None
        for di, dname in enumerate(days):
            for p in topology.day_teachable_pidx.get(di, []):
                res = _can_place_row_at(idx, dname, p)
                if res is not None:
                    sc, rn = res
                    if best_choice is None or sc < best_choice[0]:
                        best_choice = (sc, dname, p, rn)
        if best_choice is not None:
            _, new_day, new_p, new_room = best_choice
            _commit_move(idx, new_day, new_p, new_room)
            moved += 1
        else:
            remaining_online.append(idx)

    # Pass B: 1-hop augmenting-path swaps (move daytime class B -> free daytime room,
    # then pull online class O -> B's vacated daytime room & slot).
    if remaining_online:
        movable_daytime = [
            j
            for j, r in enumerate(rows)
            if not r.get("is_service")
            and r.get("period") is not None
            and int(r["period"]) not in online_set
            and r.get("oid") not in protected_oids
            and r.get("room") not in ("", "TBA", policy_constraints.TEACHER_BUSY_ONLY_ROOM)
        ]
        for idx in remaining_online:
            swap_done = False
            for j in movable_daytime:
                rj = rows[j]
                d1, p1, rm1 = str(rj["day"]), int(rj["period"]), str(rj["room"])
                # Quick check: can online row `idx` legally take `(d1, p1, rm1)` if `j` leaves?
                o_check = _can_place_row_at(idx, d1, p1, ignore_row_idx=j, forced_room=rm1)
                if o_check is None:
                    continue
                # Can daytime row `j` legally move to some currently free daytime slot `(d2, p2)`?
                best_b: tuple[tuple[int, ...], str, int, str] | None = None
                for di2, d2 in enumerate(days):
                    for p2 in topology.day_teachable_pidx.get(di2, []):
                        if d2 == d1 and p2 == p1:
                            continue
                        b_check = _can_place_row_at(j, d2, p2)
                        if b_check is not None:
                            sc_b, rn_b = b_check
                            if best_b is None or sc_b < best_b[0]:
                                best_b = (sc_b, d2, p2, rn_b)
                if best_b is None:
                    continue
                # Commit B first, then O into B's exact vacated room (guaranteed free & valid!)
                _, d2, p2, rm2 = best_b
                _commit_move(j, d2, p2, rm2)
                # Re-verify O now that B has moved (guards any shared teacher/section overlap)
                o_final = _can_place_row_at(idx, d1, p1, forced_room=rm1)
                if o_final is not None:
                    _commit_move(idx, d1, p1, o_final[1])
                    moved += 1
                    swap_done = True
                    break
                else:
                    # Rollback B cleanly
                    _commit_move(j, d1, p1, rm1)
            if swap_done:
                continue

    if moved > 0:
        day_order = {d: i for i, d in enumerate(days)}
        rows.sort(
            key=lambda r: (
                r["batch"],
                r["section"],
                day_order.get(r["day"], 99),
                r["period"],
            )
        )
    return moved


def _validate(dataset, cfg, all_rows, days, pmeta,
              resolved_off_days_by_teacher: dict[str, list[str]] | None = None) -> dict:
    """Compare the generated routine back against the distribution it came from.

    Course completeness and session allocation are correctness failures, not
    quality metrics: a routine that loses a required course must never be
    publishable. Every failure carries enough identity to act on.
    """
    offerings = dataset.get("offerings", [])
    day_set = set(days)
    valid_slots = {(str(p["start"]), str(p["end"])) for p in pmeta.values()}
    aliases = cfg.get('room_aliases') or {}
    lab_set = {room_key(r,aliases) for r in cfg['lab_rooms']}
    off_days = cfg["off_days"]
    blocked = cfg["blocked_periods"]

    # ── Distribution -> Routine reconciliation ────────────────────────────
    required = {(o["cohort"], o["code"]): o for o in offerings}
    actual: dict[tuple[str, str], int] = defaultdict(int)
    for r in all_rows:
        cohort = f"{r['batch']}-{r['section']}" if r["section"] else r["batch"]
        actual[(cohort, r["subject_code"])] += 1

    missing, under, over, unexpected = [], [], [], []
    for key, o in required.items():
        got = actual.get(key, 0)
        if got == 0:
            missing.append({"cohort": o["cohort"], "code": o["code"],
                            "teacher": o["teachers"][0] if o['teachers'] else None,
                            "required": o["required_sessions"]})
        elif got < o["required_sessions"]:
            under.append({"cohort": o["cohort"], "code": o["code"],
                          "required": o["required_sessions"], "scheduled": got})
        elif got > o["required_sessions"]:
            over.append({"cohort": o["cohort"], "code": o["code"],
                         "required": o["required_sessions"], "scheduled": got})
    for key, got in actual.items():
        if key not in required:
            unexpected.append({"cohort": key[0], "code": key[1], "scheduled": got})

    # ── Conflicts, rules and slot validity ───────────────────────────────
    # Every check below records the offending rows, not just a count: a bare
    # `"teacher_clashes": 2` is not actionable, and chasing it meant re-running
    # the engine by hand. Counts stay exact; only the example lists are capped.
    seen_t: dict[tuple, list] = defaultdict(list)
    seen_c: dict[tuple, list] = defaultdict(list)
    seen_r: dict[tuple, list] = defaultdict(list)
    dayoff_d, blocked_d, lab_bad_d, tba_d, bad_slot_d, bad_day_d = [], [], [], [], [], []
    inelig_d = []
    assignment_d, unknown_room_d, capacity_d, unknown_teacher_d = [], [], [], []
    room_set = {room_key(r,aliases) for r in cfg['lab_rooms']+cfg['theory_rooms']}
    room_metadata = {room_key(k,aliases):v for k,v in cfg.get('room_metadata',{}).items()}
    pending_faculty = 0

    elig = cfg.get("eligibility") or {}
    blocked_by_course = elig.get("blocked_by_course") or {}
    allowed_by_course = elig.get("allowed_by_course") or {}
    blocked_by_teacher = elig.get("blocked") or {}
    section_rules = elig.get("section_rules") or {}

    def _who(r) -> dict:
        return {"cohort": f"{r['batch']}-{r['section']}" if r["section"]
                else str(r["batch"]),
                "code": r["subject_code"], "teacher": r["teacher_code"],
                "day": r["day"], "period": r["period"], "room": r["room"]}

    schedule_external_cohorts = bool(cfg.get("schedule_external_cohorts", False))

    for r in all_rows:
        cohort = f"{r['batch']}-{r['section']}" if r['section'] else str(r['batch'])
        offering = required.get((cohort, r['subject_code']))
        assigned = r.get('teachers') or ([r['teacher_code']] if r.get('teacher_code') else [])
        is_busy_only_row = (
            bool(r.get("is_service"))
            and not schedule_external_cohorts
            and r.get("room") == policy_constraints.TEACHER_BUSY_ONLY_ROOM
        )
        if not r.get('teacher_code'):
            pending_faculty += 1
        if offering is not None and (
                r.get('teacher_code') != (offering['teachers'][0] if offering['teachers'] and not offering.get('pending_faculty_source_rows') else None) or
                set(assigned) != set(offering['teachers'])):
            assignment_d.append(_who(r))
        physical_room = room_key(r['room'],aliases)
        if not is_busy_only_row:
            if r['room'] != 'TBA' and physical_room not in room_set:
                unknown_room_d.append(_who(r))
            students = offering.get('students') if offering else None
            capacity = room_metadata.get(physical_room,{}).get('capacity')
            if students is not None and capacity is not None and students > capacity:
                capacity_d.append(_who(r))
        for t in assigned:
            if t not in off_days:
                unknown_teacher_d.append({**_who(r), 'teacher': t})
            seen_t[(t, r["day"], r["period"])].append(r)
            if r["day"] in off_days.get(t, set()):
                dayoff_d.append({**_who(r), "teacher": t, "off_day": r["day"]})
            # A configured Blocked rule always wins; otherwise a course
            # allowlist excludes every teacher not explicitly marked Allowed.
            tu, cu = t.upper(), str(r["subject_code"]).upper()
            course_allowlist = set(allowed_by_course.get(cu) or ())
            is_blocked = (
                cu in blocked_by_teacher.get(tu, set())
                or tu in blocked_by_course.get(cu, set())
            )
            is_outside_allowlist = bool(course_allowlist) and tu not in course_allowlist
            if is_blocked or is_outside_allowlist:
                section = (
                    f"{r['batch']}-{r['section']}"
                    if r["section"]
                    else str(r["batch"])
                )
                conflict_kind = "blocked" if is_blocked else "not_in_allowlist"
                reason = (
                    f"Teacher {tu} is blocked from teaching {cu} "
                    f"(assigned to section {section})."
                    if is_blocked
                    else f"Teacher {tu} is not on the Allowed list for {cu} "
                    f"(assigned to section {section})."
                )
                inelig_d.append({
                    **_who(r),
                    "teacher": tu,
                    "course_code": cu,
                    "section": section,
                    "conflict_kind": conflict_kind,
                    "eligible_for": sorted(course_allowlist)[:8],
                    "blocked": is_blocked,
                    "reason": reason,
                })
        # Hard required-section enforcement in post-solve validation:
        # if a teacher is marked `required` for (course_code, cohort), they must be assigned.
        row_code_u = normalize_course_code(r.get("subject_code"))
        cohort_key = policy_constraints.normalize_section_label(cohort)
        assigned_upper = {str(t).strip().upper() for t in assigned if str(t).strip()}
        for (req_teacher, req_code), rule in section_rules.items():
            if (
                req_code == row_code_u
                and rule.get("mode") == "required"
                and cohort_key in rule.get("sections", set())
                and req_teacher not in assigned_upper
            ):
                inelig_d.append({
                    **_who(r),
                    "teacher": req_teacher,
                    "course_code": row_code_u,
                    "section": cohort,
                    "conflict_kind": "required_section_mismatch",
                    "eligible_for": sorted(allowed_by_course.get(row_code_u) or ())[:8],
                    "blocked": False,
                    "reason": (
                        f"Teacher {req_teacher} is required to teach {row_code_u} "
                        f"in section {cohort}, but the routine assigned "
                        f"{', '.join(sorted(assigned_upper)) or 'TBA'}."
                    ),
                })
        for batch, section in _groups(r['batch'], r['section']):
            seen_c[(batch, section, r['day'], r['period'])].append(r)
        if not is_busy_only_row:
            if r["room"] != "TBA":
                seen_r[(physical_room, r["day"], r["period"])].append(r)
            else:
                tba_d.append(_who(r))
        if r["period"] in blocked.get(r["day"], set()):
            blocked_d.append(_who(r))
        if not is_busy_only_row and r["room"] != "TBA":
            dept = (offering or {}).get("course_dept")
            override = parse_room_pool_override((offering or {}).get("room_pool_override"))
            physics_codes = policy_constraints.effective_physics_codes(cfg)
            rm_meta = room_metadata.get(physical_room)
            if rm_meta:
                room_role = classify_room_pool_role(
                    {**rm_meta, "name": rm_meta.get("name") or r["room"], "is_lab": rm_meta.get("is_lab", physical_room in lab_set)},
                    aliases,
                )
            else:
                room_role = classify_room_pool_role(
                    {"name": r["room"], "is_lab": physical_room in lab_set, "is_gallery": is_gallery_room(physical_room, aliases)},
                    aliases,
                )

            if r["is_lab"]:
                lab_kind = classify_lab_kind(
                    r["subject_code"],
                    dept,
                    physics_lab_course_codes=physics_codes,
                    is_physics_lab=bool((offering or {}).get("is_physics_lab")),
                    room_pool_override=override,
                )
                if physical_room not in lab_set:
                    lab_bad_d.append({**_who(r), "reason": f"Lab {r['subject_code']} in non-lab room {r['room']}"})
                elif lab_kind == "physics" and room_role != "physics_lab":
                    lab_bad_d.append({**_who(r), "reason": f"Physics lab {r['subject_code']} in non-Physics room {r['room']}"})
                elif lab_kind == "ecl" and room_role != "ecl_lab":
                    lab_bad_d.append({**_who(r), "reason": f"EEE lab {r['subject_code']} in non-ECL room {r['room']}"})
                elif lab_kind == "cse" and room_role != "cse_lab":
                    lab_bad_d.append({**_who(r), "reason": f"CSE lab {r['subject_code']} in {room_role} room {r['room']}"})
            else:
                allow_overflow = policy_constraints.effective_allow_theory_in_cse_labs(cfg)
                if override == "gallery" and room_role != "gallery":
                    lab_bad_d.append({**_who(r), "reason": f"Gallery course {r['subject_code']} in non-gallery room {r['room']}"})
                elif room_role in ("ecl_lab", "physics_lab"):
                    lab_bad_d.append({**_who(r), "reason": f"Theory course {r['subject_code']} in restricted {room_role} room {r['room']}"})
                elif room_role == "cse_lab":
                    if not (
                        allow_overflow
                        and is_cse_theory_overflow_eligible(
                            r["subject_code"],
                            dept,
                            is_lab=False,
                            room_pool_override=override,
                        )
                    ):
                        lab_bad_d.append({**_who(r), "reason": f"Theory course {r['subject_code']} placed in CSE lab {r['room']} while overflow is disallowed"})
        if (str(r["time_start"]), str(r["time_end"])) not in valid_slots:
            bad_slot_d.append({**_who(r), "time_start": str(r["time_start"]),
                               "time_end": str(r["time_end"])})
        if r["day"] not in day_set:
            bad_day_d.append(_who(r))

    def _clashes(seen, label) -> tuple[int, list]:
        n, out = 0, []
        for key, rs in seen.items():
            if len(rs) < 2:
                continue
            n += len(rs) - 1
            out.append({label: key[0], "day": key[-2], "period": key[-1],
                        "courses": [f"{x['subject_code']} "
                                    f"({x['batch']}-{x['section']})" for x in rs],
                        "rooms": sorted({x["room"] for x in rs})})
        return n, out

    tclash, tclash_d = _clashes(seen_t, "teacher")
    rclash, rclash_d = _clashes(seen_r, "room")
    cclash, cclash_d = 0, []
    for (b, s, d, pd), rs in seen_c.items():
        if len(rs) < 2:
            continue
        cclash += len(rs) - 1
        cclash_d.append({"cohort": f"{b}-{s}" if s else str(b), "day": d,
                         "period": pd,
                         "courses": [x["subject_code"] for x in rs]})

    # ── Same course, same day ────────────────────────────────────────────
    # A correctness failure, not a quality metric, unless the configuration
    # says otherwise. In Committee Policy Mode, R13 low-credit CSE theory blocks
    # and R12 2-credit sessional 2+1 pairs are verified by `validate_policy_compliance`.
    committee_policy = cfg.get("committee_policy")
    same_day_ok = bool(cfg.get("allow_same_day_sessions", False))
    exempt = cfg.get("same_day_exempt_courses") or set()
    per_offering_day: dict[tuple, list] = defaultdict(list)
    for r in all_rows:
        cohort = f"{r['batch']}-{r['section']}" if r["section"] else str(r["batch"])
        per_offering_day[(cohort, r["subject_code"], r["day"])].append(r)
    same_day, same_day_d = 0, []
    for (cohort, code, day), rs in per_offering_day.items():
        if len(rs) < 2:
            continue
        off_obj = required.get((cohort, code)) or {}
        if policy_constraints.is_r13_consecutive_theory_offering(off_obj, cfg):
            continue
        if committee_policy is not None:
            cr = off_obj.get("credit")
            is_r12_two_cr = (
                off_obj.get("is_lab")
                and cr is not None
                and abs(float(cr) - 2.0) < 1e-6
            )
            if is_r12_two_cr:
                continue
        three_cr_enforced = (
            committee_policy is not None
            and committee_policy.three_credit_theory_spread
            and not off_obj.get("is_lab")
            and not off_obj.get("is_service")
            and is_cse_course(str(code), off_obj.get("course_dept"))
            and off_obj.get("credit") is not None
            and abs(float(off_obj["credit"]) - 3.0) < 1e-6
        )
        if not three_cr_enforced and (same_day_ok or str(code).upper() in exempt):
            continue
        same_day += len(rs) - 1
        same_day_d.append({"cohort": cohort, "code": code, "day": day,
                           "periods": sorted(x["period"] for x in rs),
                           "teacher": rs[0]["teacher_code"]})

    online_set = _int_set(
        cfg["online_periods"] if "online_periods" in cfg and cfg["online_periods"] is not None else [7]
    )
    periods_list = [p for p in (cfg.get("periods") or []) if int(p["idx"]) not in (cfg.get("excluded_periods") or set())]
    if not periods_list:
        periods_list = list(pmeta.values())
    topology = policy_constraints.build_grid_topology(
        days=days,
        periods=periods_list,
        online_periods=online_set,
        blocked_periods=blocked,
        break_after_period=cfg.get("break_after_period"),
    )
    policy_report = policy_constraints.validate_policy_compliance(
        dataset=dataset,
        cfg=cfg,
        all_rows=all_rows,
        days=days,
        pmeta=pmeta,
        topology=topology,
        resolved_off_days_by_teacher=resolved_off_days_by_teacher,
    )

    fatal = (len(missing), len(under), len(over), len(unexpected),
             tclash, cclash, rclash, len(dayoff_d), len(blocked_d),
             len(lab_bad_d), len(tba_d), len(bad_slot_d), len(bad_day_d),
             same_day, len(inelig_d), len(assignment_d), len(unknown_room_d),
             len(capacity_d), len(unknown_teacher_d),
             policy_report["policy_violation_count"])

    details = {
        "missing_courses": missing[:DETAIL_LIMIT],
        "under_scheduled": under[:DETAIL_LIMIT],
        "over_scheduled": over[:DETAIL_LIMIT],
        "unexpected_courses": unexpected[:DETAIL_LIMIT],
        "teacher_clashes": tclash_d[:DETAIL_LIMIT],
        "cohort_clashes": cclash_d[:DETAIL_LIMIT],
        "room_clashes": rclash_d[:DETAIL_LIMIT],
        "same_day_sessions": same_day_d[:DETAIL_LIMIT],
        "ineligible_assignments": inelig_d[:DETAIL_LIMIT],
        "teacher_assignment_mismatches": assignment_d[:DETAIL_LIMIT],
        "unknown_rooms": unknown_room_d[:DETAIL_LIMIT],
        "room_capacity_violations": capacity_d[:DETAIL_LIMIT],
        "unresolved_teachers": unknown_teacher_d[:DETAIL_LIMIT],
        "dayoff_violations": dayoff_d[:DETAIL_LIMIT],
        "blocked_period_violations": blocked_d[:DETAIL_LIMIT],
        "lab_room_violations": lab_bad_d[:DETAIL_LIMIT],
        "unplaced_rooms": tba_d[:DETAIL_LIMIT],
        "invalid_time_slots": bad_slot_d[:DETAIL_LIMIT],
        "invalid_days": bad_day_d[:DETAIL_LIMIT],
    }
    for k, v in policy_report["policy_details"].items():
        details[k] = v[:DETAIL_LIMIT]

    return {
        # correctness against the distribution
        "required_offerings": len(required),
        "scheduled_offerings": len(actual),
        "missing_courses": len(missing),
        "under_scheduled": len(under),
        "over_scheduled": len(over),
        "unexpected_courses": len(unexpected),
        # conflicts and rules
        "teacher_clashes": tclash,
        "cohort_clashes": cclash,
        "room_clashes": rclash,
        "dayoff_violations": len(dayoff_d),
        "blocked_period_violations": len(blocked_d),
        "lab_room_violations": len(lab_bad_d),
        "unplaced_rooms": len(tba_d),
        "invalid_time_slots": len(bad_slot_d),
        "invalid_days": len(bad_day_d),
        "same_day_sessions": same_day,
        "ineligible_assignments": len(inelig_d),
        "teacher_assignment_mismatches": len(assignment_d),
        "unknown_rooms": len(unknown_room_d),
        "room_capacity_violations": len(capacity_d),
        "unresolved_teachers": len(unknown_teacher_d),
        "pending_faculty_assignments": pending_faculty,
        "same_day_rule": "off" if same_day_ok else "enforced",
        # Stage 5B R1-R16 additive policy counters & soft optimization scorecard
        "policy_violations": policy_report["policy_violations"],
        "policy_violation_count": policy_report["policy_violation_count"],
        "soft_metrics": policy_report["soft_metrics"],
        "resolved_faculty_off_days": policy_report["resolved_faculty_off_days"],
        # traceability — what failed, for which course, cohort and teacher
        "details": details,
        "ok": all(v == 0 for v in fatal),
    }


if __name__ == "__main__":
    import sys
    import ingest

    path = sys.argv[1] if len(sys.argv) > 1 else \
        "routine generation files/Main_Distribution_Summer25.xlsx"
    cfg = load_config()
    ds = ingest.ingest_path(
        path, weeks_in_term=cfg["weeks_in_term"],
        fixed_sessions_per_week=cfg.get("fixed_sessions_per_week"))
    res = solve(ds, cfg, time_limit_s=float(sys.argv[2]) if len(sys.argv) > 2 else 60.0)
    print(json.dumps({"stats": res["stats"], "validation": res["validation"]},
                     indent=2))
    print(f"\nfirst 8 of {len(res['rows'])} CSE rows:")
    for r in res["rows"][:8]:
        print(f"  {r['batch']}-{r['section']:4} {r['day']:9} P{r['period']} "
              f"{r['time_start']}-{r['time_end']} {r['subject_code']:10} "
              f"{r['teacher_code']:4} {r['room']}")
