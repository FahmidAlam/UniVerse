"""Independent checks of the committee rules on a finished routine.

These checks read only the published rows and the configuration. They never look
at what the solver intended, so a hand-made or edited routine is judged by the
same rules as a generated one.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Callable

import committee_problem as cpm
import policy_constraints as pc
from room_policy import room_key
from teacher_week import TeacherNeed, teacher_need

Record = Callable[[str, dict[str, Any]], None]


def check_committee_rules(
    *,
    dataset: dict[str, Any],
    cfg: dict[str, Any],
    rows: list[dict[str, Any]],
    days: list[str],
    topology: pc.GridTopology,
    record: Record,
) -> dict[str, Any]:
    """Record violations and return the soft measurements of the same rules."""
    policy = cfg.get("committee_policy")
    offerings = [o for o in dataset.get("offerings") or [] if int(o.get("required_sessions") or 0) > 0]
    by_course: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        if r.get("period") is not None:
            by_course[_cohort(r), str(r["subject_code"])].append(r)

    soft: dict[str, Any] = {}
    _check_fixed_rooms(offerings, by_course, cfg, record)
    _check_batch_rooms(rows, cfg, record)
    _check_teacher_rooms(rows, cfg, record)
    _check_required_days_off(rows, cfg, record)
    _check_other_department_rooms(rows, cfg, record)
    _check_online(rows, cfg, topology, record)
    soft["avoided_day_classes"] = _avoided_days(rows, cfg)
    if policy is None:
        return soft
    retake = cpm.single_course_groups(offerings) if policy.never_single_class_day else set()
    soft.update(_check_teachers(
        offerings, rows, cfg, days, topology, record,
        cpm.load_elsewhere(dataset.get("other_department_offerings") or []),
    ))
    soft.update(_check_teaching_days(dataset, rows, cfg, days, record))
    soft.update(_check_sections(offerings, rows, cfg, days, topology, retake, record))
    _check_section_gaps(rows, cfg, topology, record)
    _check_retake_blocks(offerings, by_course, cfg, retake, topology, days, record)
    if policy.friday_layout:
        _check_friday(rows, cfg, topology, retake, record)
    _check_double_theory_labs(offerings, by_course, cfg, topology, record)
    if policy.two_credit_lab_pair_required:
        _check_two_credit_labs(offerings, by_course, topology, days, policy, record)
    return soft


def _cohort(row: dict[str, Any]) -> str:
    return f"{row['batch']}-{row['section']}" if row.get("section") else str(row["batch"])


def _teachers_of(row: dict[str, Any]) -> list[str]:
    raw = row.get("teachers") or ([row["teacher_code"]] if row.get("teacher_code") else [])
    return [str(t).strip().upper() for t in raw if str(t).strip()]


def _longest_gap(used: set[int], grid: list[int]) -> int:
    at = sorted(grid.index(p) for p in used if p in grid)
    return max((b - a - 1 for a, b in zip(at, at[1:])), default=0)


def _back_to_back(pair: list[dict[str, Any]], topology: pc.GridTopology, *, across_break: bool = False) -> bool:
    if len(pair) != 2 or pair[0]["day"] != pair[1]["day"]:
        return False
    a, b = sorted(int(r["period"]) for r in pair)
    if b in topology.neighbors.get(a, ()):
        return True
    grid = topology.regular_pidx
    return across_break and a in grid and b in grid and grid.index(b) == grid.index(a) + 1


def _check_fixed_rooms(offerings, by_course, cfg, record: Record) -> None:
    """RM-09: a course with fixed rooms is taught only there."""
    aliases = cfg.get("room_aliases") or {}
    for o in offerings:
        if not o.get("fixed_rooms") or o.get("is_service"):
            continue
        allowed = {room_key(r, aliases) for r in o["fixed_rooms"]}
        for r in by_course.get((str(o["cohort"]), str(o["code"])), ()):
            if r.get("room") not in (None, "", "TBA") and room_key(str(r["room"]), aliases) not in allowed:
                record(
                    "fixed_room_violations",
                    {
                        "cohort": o["cohort"], "code": o["code"], "day": r["day"], "period": r["period"],
                        "room": r["room"], "fixed_rooms": list(o["fixed_rooms"]),
                    },
                )


def _check_batch_rooms(rows, cfg, record: Record) -> None:
    """RM-10: a batch never uses a room that is closed to it. Theory and labs have their own lists."""
    aliases = cfg.get("room_aliases") or {}
    closed = {
        (room_key(room, aliases), kind): {str(b).strip().upper() for b in meta.get(f"excluded_batches_{kind}") or ()}
        for room, meta in (cfg.get("room_metadata") or {}).items()
        for kind in ("theory", "lab")
    }
    for r in rows:
        if r.get("is_service") or not r.get("room"):
            continue
        kind = "lab" if r.get("is_lab") else "theory"
        if str(r["batch"]).strip().upper() in closed.get((room_key(str(r["room"]), aliases), kind), ()):
            record(
                "batch_room_violations",
                {
                    "cohort": _cohort(r), "code": r["subject_code"], "day": r["day"], "period": r.get("period"),
                    "room": r["room"], "reason": f"Batch {r['batch']} may not use {r['room']} for {kind} classes",
                },
            )


def _check_teacher_rooms(rows, cfg, record: Record) -> None:
    """RM-11: a teacher with requested rooms teaches only there."""
    aliases = cfg.get("room_aliases") or {}
    profiles = cfg.get("teacher_profiles") or {}
    for r in rows:
        if r.get("is_service") or r.get("room") in (None, "", "TBA"):
            continue
        field = "required_rooms_lab" if r.get("is_lab") else "required_rooms_theory"
        for t in _teachers_of(r):
            wanted = list((profiles.get(t) or {}).get(field) or ())
            if wanted and room_key(str(r["room"]), aliases) not in {room_key(w, aliases) for w in wanted}:
                record(
                    "teacher_room_violations",
                    {
                        "teacher": t, "cohort": _cohort(r), "code": r["subject_code"], "day": r["day"],
                        "period": r.get("period"), "room": r["room"], "requested_rooms": wanted,
                    },
                )


def _check_required_days_off(rows, cfg, record: Record) -> None:
    """SEC-10: a section has no class at all on its required days off."""
    catalog = cfg.get("sections_catalog") or {}
    for r in rows:
        if r.get("is_service"):
            continue
        for batch, section in sorted(pc.atomic_groups(r["batch"], r["section"])):
            meta = catalog.get((batch.strip(), section.strip().upper())) or {}
            if str(r["day"]) in {str(d).strip() for d in meta.get("required_off_days") or ()}:
                record(
                    "section_required_day_off_violations",
                    {
                        "section": f"{batch}-{section}" if section else batch, "code": r["subject_code"],
                        "day": r["day"], "period": r.get("period"),
                    },
                )


def _check_other_department_rooms(rows, cfg, record: Record) -> None:
    """SEC-06: other departments' classes and ours never share a room."""
    aliases = cfg.get("room_aliases") or {}
    metadata = cfg.get("room_metadata") or {}
    set_aside = {room_key(r, aliases): bool((metadata.get(r) or {}).get("is_lab")) for r in cfg.get("other_rooms") or ()}
    for r in rows:
        room = str(r.get("room") or "")
        if room in ("", "TBA"):
            continue
        key = room_key(room, aliases)
        if r.get("is_service"):
            if key not in set_aside:
                reason = f"{room} is one of our rooms, not set aside for other departments"
            elif set_aside[key] != bool(r.get("is_lab")):
                reason = f"{room} is {'a lab' if set_aside[key] else 'not a lab'}"
            else:
                continue
        elif key in set_aside:
            reason = f"{room} is set aside for other departments"
        else:
            continue
        record(
            "other_department_room_violations",
            {
                "cohort": _cohort(r), "code": r["subject_code"], "day": r["day"], "period": r.get("period"),
                "room": room, "reason": reason,
            },
        )


def _check_online(rows, cfg, topology, record: Record) -> None:
    """CAL-05: nothing online while the switch is off, and never a lab class."""
    online = set(topology.online_pidx) | {int(p) for p in cfg.get("online_periods") or ()}
    allowed = bool(cfg.get("allow_online_periods"))
    for r in rows:
        if r.get("period") is None or int(r["period"]) not in online:
            continue
        if not allowed or r.get("is_lab"):
            record(
                "online_session_violations",
                {
                    "cohort": _cohort(r), "code": r["subject_code"], "day": r["day"], "period": r["period"],
                    "reason": "Lab classes are never online" if allowed else "Online classes are switched off",
                },
            )


def _avoided_days(rows, cfg) -> list[dict[str, Any]]:
    """SEC-08: classes on a day the section should avoid, with its place in the order."""
    catalog = cfg.get("sections_catalog") or {}
    counts: dict[tuple[str, str, str], int] = defaultdict(int)
    for r in rows:
        if r.get("is_service"):
            continue
        for batch, section in pc.atomic_groups(r["batch"], r["section"]):
            meta = catalog.get((batch.strip(), section.strip().upper())) or {}
            if str(r["day"]) in {str(d).strip() for d in meta.get("avoid_days") or ()}:
                counts[batch, section, str(r["day"])] += 1
    return [
        {
            "section": f"{b}-{s}" if s else b,
            "day": d,
            "classes": n,
            "order": (catalog.get((b.strip(), s.strip().upper())) or {}).get("avoid_day_rank"),
        }
        for (b, s, d), n in sorted(counts.items())
    ]


def _check_teachers(offerings, rows, cfg, days, topology, record: Record, elsewhere: dict[str, int]) -> dict[str, Any]:
    policy = cfg["committee_policy"]
    profiles = cfg.get("teacher_profiles") or {}
    by_day: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r.get("period") is None:
            continue
        for t in _teachers_of(r):
            by_day[t][str(r["day"])].append(int(r["period"]))
    cap = cpm.weekly_day_cap(cfg, days)
    light, light_met, wide_gaps = 0, 0, 0
    over_preferred: list[dict[str, Any]] = []
    limits_report: list[dict[str, Any]] = []
    for t, week in sorted(by_day.items()):
        profile = profiles.get(t) or {}
        emp = str(profile.get("employment_type") or "permanent").strip().lower()
        load = sum(len(ps) for ps in week.values())
        if cap is not None and len(week) > cap:
            record(
                "faculty_weekly_days_off_violations",
                {"teacher": t, "teaching_days": len(week), "max_days": cap, "days_off_needed": len(days) - cap},
            )
        if policy.faculty_consecutive_off_days and emp in ("permanent", "contractual"):
            calendar = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
            if not any(calendar[i - 1] not in week and calendar[i] not in week for i in range(7)):
                record(
                    "faculty_consecutive_days_off_violations",
                    {"teacher": t, "days_off": [day for day in days if day not in week]},
                )
        own_max = profile.get("max_classes_per_day")
        if own_max:
            for day, ps in sorted(week.items()):
                if len(ps) > int(own_max):
                    record(
                        "faculty_daily_cap_violations",
                        {"teacher": t, "day": day, "classes": len(ps), "max_allowed": int(own_max)},
                    )
        if (
            policy.light_load_extra_day_off
            and emp in ("permanent", "contractual")
            and load + elsewhere[t] <= policy.light_load_max_classes
        ):
            light += 1
            light_met += len(week) <= (cap if cap is not None else len(days) - 2) - 1
        if emp != "adjunct":
            continue
        limits = policy.adjunct_day_limits
        if limits is not None:
            courses = len(pc.section_assignments(t, offerings))
            limit = limits.days_for(courses)
            limits_report.append(
                {"teacher": t, "section_assignments": courses, "classes": load, "active_days": len(week), "day_limit": limit}
            )
            if limit is not None and len(week) > limit:
                detail = {"teacher": t, "section_assignments": courses, "active_days": len(week), "max_days": limit}
                if limits.mode == "hard":
                    record("r6_adjunct_band_violations", detail)
                else:
                    over_preferred.append(detail)
        if policy.adjunct_two_classes_consecutive and load == 2:
            day_lists = list(week.values())
            if len(day_lists) != 1 or max(day_lists[0]) not in topology.neighbors.get(min(day_lists[0]), ()):
                record(
                    "adjunct_compactness_violations",
                    {"teacher": t, "reason": "Two classes a week must be back to back on one side of the break"},
                )
        elif policy.adjunct_max_gap is not None:
            for day, ps in sorted(week.items()):
                gap = _longest_gap(set(ps), topology.regular_pidx)
                wide_gaps += gap > policy.adjunct_preferred_gap
                if gap > policy.adjunct_max_gap:
                    record(
                        "adjunct_compactness_violations",
                        {"teacher": t, "day": day, "gap_slots": gap, "max_allowed": policy.adjunct_max_gap},
                    )
    return {
        "light_load_extra_day_off": {"teachers": light, "with_extra_day_off": light_met},
        "adjunct_day_limits": limits_report,
        "adjunct_days_over_preferred": over_preferred,
        "adjunct_days_with_wide_gap": wide_gaps,
    }


def _check_teaching_days(dataset, rows, cfg, days, record: Record) -> dict[str, Any]:
    """FAC-05 and FAC-07: preferred slots come first, and no teacher comes in for too few classes.

    Both rules have one exception, for a teacher whose own week makes it unavoidable.
    That is worked out only for teachers who need the exception.
    """
    policy = cfg["committee_policy"]
    profiles = cfg.get("teacher_profiles") or {}
    pmeta = {int(p["idx"]): p for p in cfg["periods"] if int(p["idx"]) not in cfg["excluded_periods"]}
    periods = sorted(pmeta)
    least = policy.faculty_min_classes_per_day or 1
    proven = cfg.get("proven_preferred_overflow") or {}
    week: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r.get("period") is None:
            continue
        for t in _teachers_of(r):
            week[t][str(r["day"])].append(int(r["period"]))

    problem: cpm.Problem | None = None

    def unavoidable(teacher: str) -> TeacherNeed:
        nonlocal problem
        if problem is None:
            problem = cpm.build_problem(dataset, cfg)
        return teacher_need(problem, teacher) if teacher in problem.teachers else TeacherNeed()

    exempt: list[dict[str, Any]] = []
    overflow: list[dict[str, Any]] = []
    split = 0
    for t, by_day in sorted(week.items()):
        short = {
            day: len(ps) for day, ps in sorted(by_day.items())
            if len(ps) + pc.counted_booked_periods(t, day, periods, pmeta, cfg) < least
        }
        if short and len(short) <= unavoidable(t).short_days:
            exempt.append({"teacher": t, "days": sorted(short), "min_required": least})
        else:
            for day, n in short.items():
                record("faculty_daily_min_violations", {"teacher": t, "day": day, "classes": n, "min_required": least})

        preferred = cpm.preferred_first(profiles.get(t) or {}, days, periods, pmeta)
        outside = [
            f"{day} {p}" for day, ps in sorted(by_day.items()) for p in sorted(ps)
            if day not in days or (days.index(day), p) not in preferred
        ] if preferred else []
        if outside:
            allowed = unavoidable(t).outside + int(proven.get(t) or 0)
            detail = {"teacher": t, "classes_outside": len(outside), "must_overflow": allowed, "slots": outside}
            if len(outside) > allowed:
                record("preferred_slot_violations", detail)
            else:
                overflow.append(detail)

        if str((profiles.get(t) or {}).get("employment_type") or "").strip().lower() == "adjunct":
            teaches = [day in by_day for day in days]
            split += sum(not a and b for a, b in zip(teaches, [*teaches[1:], teaches[0]])) > 1
    return {
        "short_teaching_days_allowed": exempt,
        "preferred_slot_overflow": overflow,
        "adjuncts_with_split_days_off": split,
    }


def _check_section_gaps(rows, cfg, topology, record: Record) -> None:
    """SEC-11 and SEC-09: empty slots a day, and a two-class day in the last two slots."""
    policy = cfg["committee_policy"]
    grid = topology.regular_pidx
    used: dict[tuple[str, str, str], set[int]] = defaultdict(set)
    for r in rows:
        if r.get("is_service") or r.get("period") is None:
            continue
        for batch, section in pc.atomic_groups(r["batch"], r["section"]):
            used[batch, section, str(r["day"])].add(int(r["period"]))
    for (batch, section, day), periods in sorted(used.items()):
        label = f"{batch}-{section}" if section else batch
        at = sorted(grid.index(p) for p in periods if p in grid)
        if policy.section_max_total_gaps is not None and at:
            empty = at[-1] - at[0] + 1 - len(at)
            if empty > policy.section_max_total_gaps:
                record(
                    "section_total_gap_violations",
                    {
                        "section": label, "day": day, "periods": sorted(periods), "empty_slots": empty,
                        "max_allowed": policy.section_max_total_gaps,
                    },
                )
        if (
            policy.has_committee_rules() and len(grid) > 2 and day.casefold() != "friday"
            and len(periods) == 2 and at == [len(grid) - 2, len(grid) - 1]
        ):
            record(
                "section_closing_pair_violations",
                {
                    "section": label, "day": day, "periods": sorted(periods),
                    "reason": "The only two classes of the day are in the last two slots",
                },
            )


def _check_sections(offerings, rows, cfg, days, topology, retake, record: Record) -> dict[str, Any]:
    policy = cfg["committee_policy"]
    week: dict[cpm.Group, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for r in rows:
        if r.get("is_service") or r.get("period") is None:
            continue
        for group in pc.atomic_groups(r["batch"], r["section"]):
            week[group][str(r["day"])] += 1
    over_target = []
    for (batch, section), by_day in sorted(week.items()):
        label = f"{batch}-{section}" if section else batch
        calendar = "trimester" if pc.is_trimester_section_cohort(batch, section, cfg) else "bi_semester"
        target = policy.day_target_for(calendar)
        if target is not None:
            if len(by_day) > target.max_days:
                record(
                    "section_weekly_day_violations",
                    {"section": label, "class_days": len(by_day), "max_days": target.max_days, "calendar": calendar},
                )
            elif len(by_day) > target.target_days:
                over_target.append({"section": label, "class_days": len(by_day), "target_days": target.target_days})
        if policy.never_single_class_day and (batch, section) not in retake:
            minimum = max(2, pc.effective_section_daily_bounds(cfg)[0])
            for day, n in sorted(by_day.items()):
                if n < minimum:
                    record(
                        "section_min_daily_violations",
                        {"section": label, "day": day, "classes": n, "min_required": minimum},
                    )
    return {"sections_over_day_target": over_target}


def _check_retake_blocks(offerings, by_course, cfg, retake, topology, days, record: Record) -> None:
    """SEC-04: a one-course (retake) section gets a pair, or a pair and one other day."""
    for o in offerings:
        groups = pc.atomic_groups(o["batch"], o["section"])
        count = int(o.get("required_sessions") or 0)
        if o.get("is_service") or not groups <= retake or count not in (2, 3):
            continue
        by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in by_course.get((str(o["cohort"]), str(o["code"])), ()):
            by_day[str(r["day"])].append(r)
        pairs = [rs for rs in by_day.values() if len(rs) == 2 and _back_to_back(rs, topology)]
        if len(pairs) != 1 or len(by_day) != count - 1:
            record(
                "section_min_daily_violations",
                {
                    "section": o["cohort"], "code": o["code"], "classes": count,
                    "reason": "A retake course needs two classes back to back"
                    + (" and the third on another day" if count == 3 else ""),
                },
            )


def _check_friday(rows, cfg, topology, retake, record: Record) -> None:
    """CAL-07: all classes before the saved Jummah slot or all after it, and not too many."""
    most, jummah, grid = cfg["committee_policy"].friday_max_classes, cfg.get("friday_jummah_period"), topology.regular_pidx
    used: dict[cpm.Group, set[int]] = defaultdict(set)
    for r in rows:
        if r.get("is_service") or r.get("period") is None or str(r["day"]) != "Friday":
            continue
        if int(r["period"]) in topology.online_pidx:
            continue
        for group in pc.atomic_groups(r["batch"], r["section"]):
            used[group].add(int(r["period"]))
    for (batch, section), periods in sorted(used.items()):
        reason = None
        if len(periods) > most and (batch, section) not in retake:
            reason = f"{len(periods)} classes on a Friday; the limit is {most}"
        elif jummah in grid:
            sides = {grid.index(p) < grid.index(jummah) for p in periods if p in grid and p != jummah}
            if len(sides) > 1:
                reason = f"Classes on both sides of the Jummah slot ({jummah})"
        if reason:
            record(
                "friday_layout_violations",
                {"section": f"{batch}-{section}" if section else batch, "periods": sorted(periods), "reason": reason},
            )


def _check_double_theory_labs(offerings, by_course, cfg, topology, record: Record) -> None:
    """CRS-07: one lab class beside the double theory class, the other on another day."""
    policy = cfg["committee_policy"]
    by_key = {(str(o["cohort"]), str(o["code"]).strip().upper()): o for o in offerings}
    for (cohort, code), lab in by_key.items():
        theory_code = pc.lab_theory_sibling_code(code)
        theory = by_key.get((cohort, theory_code)) if lab.get("is_lab") else None
        if theory is None or not pc.is_r13_consecutive_theory_offering(theory, cfg):
            continue
        if pc.lab_layout_of(theory, lab, policy) != "one_beside_one_other_day":
            continue
        theory_rows = by_course.get((cohort, str(theory["code"])), [])
        lab_rows = by_course.get((cohort, str(lab["code"])), [])
        beside = [
            r for r in lab_rows
            if any(t["day"] == r["day"] and int(t["period"]) in topology.neighbors.get(int(r["period"]), ()) for t in theory_rows)
        ]
        if not beside or len({r["day"] for r in lab_rows}) != len(lab_rows):
            record(
                "double_theory_lab_violations",
                {
                    "cohort": cohort, "code": code, "theory": theory["code"],
                    "theory_slots": [f"{r['day']} {r['period']}" for r in theory_rows],
                    "lab_slots": [f"{r['day']} {r['period']}" for r in lab_rows],
                },
            )


def _check_two_credit_labs(offerings, by_course, topology, days, policy, record: Record) -> None:
    """CRS-01: a 2-credit lab with three classes has one pair and one class on another day."""
    for o in offerings:
        credit = o.get("credit")
        if not o.get("is_lab") or credit is None or abs(float(credit) - 2.0) > 1e-6:
            continue
        if int(o.get("required_sessions") or 0) != 3:
            continue
        by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in by_course.get((str(o["cohort"]), str(o["code"])), ()):
            by_day[str(r["day"])].append(r)
        pairs = [rs for rs in by_day.values() if len(rs) == 2]
        ok = len(by_day) == 2 and len(pairs) == 1 and _back_to_back(
            pairs[0], topology, across_break=policy.allow_sessional_across_break
        )
        if not ok:
            record(
                "r12_sessional_pattern_violations",
                {
                    "cohort": o["cohort"], "code": o["code"],
                    "slots": [f"{r['day']} {r['period']}" for rs in by_day.values() for r in rs],
                    "reason": "Needs two classes back to back in one lab and the third on another day",
                },
            )
