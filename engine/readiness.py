"""The Ready check: everything that would stop or weaken a routine, before solving.

Runs the same checks the solver runs first, on the same input, so "ready" here
means the solver starts. Changes nothing.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

import committee_problem as cpm
import committee_solver
import policy_constraints as pc
import render
from room_policy import room_key

CAPACITY_LABELS = {
    "theory": "Theory classes",
    "cse_lab": "Computer labs",
    "ecl_lab": "Electronics lab",
    "physics_lab": "Physics lab",
    "other_departments": "Other departments' rooms",
}


def check(
    dataset: dict[str, Any],
    cfg: dict[str, Any],
    *,
    faculty_rows: list[dict[str, Any]] | None = None,
    distribution_workbook: bytes | None = None,
    filename: str | None = None,
) -> dict[str, Any]:
    """Blockers stop the solver. Warnings need a look. Notes are for information."""
    dataset = pc.set_aside_other_departments(pc.apply_policy_to_dataset(dataset, cfg), cfg)
    days = cfg["days"]
    periods = [p for p in cfg["periods"] if int(p["idx"]) not in cfg["excluded_periods"]]
    pmeta = {int(p["idx"]): p for p in periods}
    blockers = pc.check_presolve_inputs(dataset, cfg, days, periods, pmeta)

    capacity: list[dict[str, Any]] = []
    left_out = dataset.get("other_department_offerings") or []
    totals = {
        "courses": 0,
        "classes": 0,
        "teachers": 0,
        # Our teachers' classes for other departments that this routine leaves out (SEC-06).
        "other_department_classes": sum(int(o.get("required_sessions") or 0) for o in left_out),
    }
    problem: cpm.Problem | None = None
    if periods:
        problem = cpm.build_problem(dataset, cfg)
        if problem.joint_in_gallery and committee_solver.direct_conflicts(problem):
            problem = cpm.build_problem(dataset, {**cfg, "joint_rooms_free": True})
        known = {(c["code"], c["entity_id"]) for c in blockers}
        blockers += [
            c for c in committee_solver.direct_conflicts(problem) if (c["code"], c["entity_id"]) not in known
        ]
        capacity = capacity_summary(problem)
        totals |= {
            "courses": len(problem.items),
            "classes": problem.total_classes,
            "teachers": len(problem.teachers),
        }

    warnings = [
        *_semester_mismatch(cfg, distribution_workbook, filename),
        *_unknown_teachers(dataset, cfg),
        *_unknown_courses(dataset, cfg),
        *_unconfirmed_types(dataset, faculty_rows or []),
        *_crowded_labs(dataset),
        *_unknown_requested_rooms(dataset, cfg),
        *_unknown_rules(cfg),
    ]
    notes = [
        *_left_out(left_out), *_to_be_appointed(dataset, cfg), *_seats(dataset, cfg),
        *(_allowed_exceptions(problem) if problem is not None else ()),
    ]
    return {
        "ready": not blockers,
        "blockers": blockers,
        "warnings": warnings,
        "notes": notes,
        "capacity": capacity,
        "totals": totals,
    }


def capacity_summary(problem: cpm.Problem) -> list[dict[str, Any]]:
    """Weekly class slots needed and available, separately for theory and each lab type (RM-02)."""
    cfg = problem.cfg
    groups = {
        "theory": list(cfg["theory_rooms"]),
        "cse_lab": list(cfg.get("cse_lab_rooms") or ()),
        "ecl_lab": list(cfg.get("ecl_lab_rooms") or ()),
        "physics_lab": list(cfg.get("physics_lab_rooms") or ()),
        # Only counted when their classes are scheduled at all.
        "other_departments": list(cfg.get("other_rooms") or ()) if cfg.get("schedule_external_cohorts") else [],
    }
    home = {room: kind for kind, rooms in groups.items() for room in rooms}
    needed: dict[str, int] = defaultdict(int)
    by_calendar: dict[str, dict[str, int]] = defaultdict(lambda: {"bi": 0, "tri": 0, "other": 0})
    borrow_ok = 0
    for item in problem.items:
        if not item.rooms:
            continue
        kind = "other_departments" if item.is_service else "theory" if not item.is_lab else home.get(item.rooms[0], "cse_lab")
        needed[kind] += item.count
        by_calendar[kind][_calendar_of(item, cfg)] += item.count
        if kind == "theory" and set(item.rooms) & set(groups["cse_lab"]):
            borrow_ok += item.count
    out = []
    for kind, rooms in groups.items():
        hours = {r: sum(len(open_) for open_ in problem.room_open.get(r, {}).values()) for r in rooms}
        if not rooms and not needed[kind]:
            continue
        available = sum(hours.values())
        out.append(
            {
                "kind": kind,
                "label": CAPACITY_LABELS[kind],
                "needed": needed[kind],
                "by_calendar": dict(by_calendar[kind]),
                "available": available,
                "spare": available - needed[kind],
                "rooms": [{"name": r, "slots": hours[r]} for r in rooms],
                # Theory that may use a computer lab when the classrooms are full.
                "may_use_labs": borrow_ok if kind == "theory" else 0,
            }
        )
    return out


def _calendar_of(item: cpm.Item, cfg: dict[str, Any]) -> str:
    """Whose class it is: bi-semester, tri-semester, or another department's."""
    if item.is_service:
        return "other"
    return "tri" if pc.is_trimester_section_cohort(item.batch, item.section, cfg) else "bi"


def _left_out(offerings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """SEC-06: our teachers' classes for other departments, which this routine does not place."""
    if not offerings:
        return []
    by_teacher: dict[str, int] = defaultdict(int)
    for o in offerings:
        for teacher in pc.named_teachers(o):
            by_teacher[teacher] += int(o.get("required_sessions") or 0)
    classes = sum(int(o.get("required_sessions") or 0) for o in offerings)
    departments = sorted({str(o.get("batch") or "").strip() for o in offerings})
    return [
        pc.make_conflict(
            rule_id="SEC-06",
            code="other_department_classes_left_out",
            entity_type="faculty",
            entity_id=", ".join(sorted(by_teacher)) or "other departments",
            message=(
                f"{classes} classes a week are for other departments ({', '.join(departments)}), so this routine "
                "leaves them out. If their times are already fixed, add them as booked slots for the teacher."
            ),
            proven=True,
            severity="info",
            context={
                "teachers": sorted(by_teacher),
                "classes_by_teacher": dict(sorted(by_teacher.items())),
                "left_out_courses": sorted(f"{o['code']} ({o['cohort']})" for o in offerings),
            },
        )
    ]


def _semester_mismatch(cfg, workbook: bytes | None, filename: str | None) -> list[dict[str, Any]]:
    chosen = str(cfg.get("semester_label") or "").strip()
    found = render.resolve_semester_label(None, workbook, filename)
    if not chosen or found == render.UNKNOWN_SEMESTER or render.resolve_semester_label(chosen) == found:
        return []
    found = found.replace("-", " ")
    return [
        pc.make_conflict(
            rule_id="ING-01",
            code="semester_mismatch",
            entity_type="settings",
            entity_id=found,
            message=(
                f"This distribution is for {found}, but Timetable Settings says {chosen}. "
                "Upload the right file or change the semester in Settings."
            ),
            proven=False,
            severity="warning",
            context={"settings_semester": chosen, "file_semester": found},
        )
    ]


def _taught(dataset) -> dict[str, int]:
    load: dict[str, int] = defaultdict(int)
    for offering in dataset.get("offerings") or []:
        for teacher in pc.named_teachers(offering):
            load[teacher] += int(offering.get("required_sessions") or 0)
    return load


def _unknown_teachers(dataset, cfg) -> list[dict[str, Any]]:
    profiles = cfg.get("teacher_profiles") or {}
    if not profiles:
        return []
    return [
        pc.make_conflict(
            rule_id="FAC-09",
            code="teacher_not_in_faculty_list",
            entity_type="faculty",
            entity_id=teacher,
            message=(
                f"{teacher} has {classes} classes a week but is not on the active faculty list, "
                "so no day off, booked slot or type is known. The routine can be made, "
                "but not published until you add them."
            ),
            proven=False,
            severity="warning",
            context={"load": classes},
        )
        for teacher, classes in sorted(_taught(dataset).items())
        if teacher not in profiles
    ]


def _unconfirmed_types(dataset, faculty_rows) -> list[dict[str, Any]]:
    load = _taught(dataset)
    open_ = sorted(
        str(row["acronym"]).strip().upper()
        for row in faculty_rows
        if row.get("employment_type_confirmed") is False and str(row.get("acronym") or "").strip().upper() in load
    )
    if not open_:
        return []
    return [
        pc.make_conflict(
            rule_id="FAC-03",
            code="teacher_type_unconfirmed",
            entity_type="faculty",
            entity_id=", ".join(open_),
            message=(
                f"{len(open_)} teacher(s) were never confirmed as full-time, contractual or adjunct, so the "
                "full-time default is used. Adjunct day limits do not reach them until you confirm the type."
            ),
            proven=False,
            severity="warning",
            context={"teachers": open_},
        )
    ]


def _unknown_requested_rooms(dataset, cfg) -> list[dict[str, Any]]:
    """RM-11: a requested room that is switched off or no longer exists."""
    aliases = cfg.get("room_aliases") or {}
    active = {
        "required_rooms_theory": {room_key(r, aliases) for r in cfg["theory_rooms"]},
        "required_rooms_lab": {room_key(r, aliases) for r in cfg["lab_rooms"]},
    }
    active["required_rooms_theory"] |= active["required_rooms_lab"]
    profiles = cfg.get("teacher_profiles") or {}
    out = []
    for teacher in sorted(_taught(dataset)):
        profile = profiles.get(teacher) or {}
        gone = sorted({
            str(r) for field, rooms in active.items() for r in profile.get(field) or ()
            if room_key(str(r), aliases) not in rooms
        })
        if gone:
            out.append(pc.make_conflict(
                rule_id="RM-11",
                code="teacher_room_unknown",
                entity_type="faculty",
                entity_id=teacher,
                message=(
                    f"{teacher} asked for {', '.join(gone)}, which is not an active room. "
                    "Only the other requested rooms can be used. Correct it on the Faculty page."
                ),
                proven=True,
                severity="warning",
                context={"rooms": gone},
            ))
    return out


def _unknown_rules(cfg) -> list[dict[str, Any]]:
    """A saved rule name the engine does not know, so it would be ignored without a word."""
    unknown = cfg.get("unknown_policy_keys") or []
    if not unknown:
        return []
    return [
        pc.make_conflict(
            rule_id="GOV-02",
            code="unknown_rule_setting",
            entity_type="settings",
            entity_id=", ".join(unknown),
            message=f"The saved Committee Rules contain settings the engine does not know: {', '.join(unknown)}. They are ignored.",
            proven=True,
            severity="warning",
            context={"settings": unknown},
        )
    ]


def _allowed_exceptions(problem: cpm.Problem) -> list[dict[str, Any]]:
    """FAC-05 and FAC-07: exceptions already proven necessary for a teacher, whatever the routine looks like."""
    out = []
    for teacher, rule in sorted(problem.teachers.items()):
        need = problem.needs.get(teacher)
        if need is None or not need.possible:
            continue
        if need.outside:
            out.append(pc.make_conflict(
                rule_id="FAC-05",
                code="preferred_slots_overflow",
                entity_type="faculty",
                entity_id=teacher,
                message=(
                    f"{teacher} has {rule.load} classes a week and at most {rule.load - need.outside} fit in the "
                    f"preferred slots. Those are filled first and {need.outside} go to other slots."
                ),
                proven=True,
                severity="info",
                context={"load": rule.load, "outside": need.outside},
            ))
        if need.short_days:
            out.append(pc.make_conflict(
                rule_id="FAC-07",
                code="short_teaching_day_allowed",
                entity_type="faculty",
                entity_id=teacher,
                message=(
                    f"{teacher} cannot have {rule.daily_min} classes on every teaching day, so "
                    f"{need.short_days} day(s) with fewer are allowed."
                ),
                proven=True,
                severity="info",
                context={"short_days": need.short_days, "min_required": rule.daily_min},
            ))
    return out


def _seats(dataset, cfg) -> list[dict[str, Any]]:
    """RM-08: say plainly when seats should be checked but cannot be."""
    if not cfg.get("match_room_sizes"):
        return []
    sized = any(m.get("capacity") for m in (cfg.get("room_metadata") or {}).values())
    missing = sorted({str(o["cohort"]) for o in dataset.get("offerings") or [] if o.get("students") is None})
    if sized and not missing:
        return []
    what = "Room sizes are not set" if not sized else f"Student counts are missing for {len(missing)} section(s)"
    return [
        pc.make_conflict(
            rule_id="RM-08",
            code="seats_not_checked",
            entity_type="room",
            entity_id="seats",
            message=f"{what}, so seats are not checked for them. The routine can still be made.",
            proven=True,
            severity="info",
        )
    ]


def _crowded_labs(dataset) -> list[dict[str, Any]]:
    """RM-08: lab groups larger than every lab they may use."""
    crowded = [o for o in dataset.get("offerings") or [] if o.get("students_total")]
    if not crowded:
        return []
    listed = ", ".join(f"{o['code']} {o['cohort']} ({o['students_total']} students)" for o in crowded[:5])
    more = f" and {len(crowded) - 5} more" if len(crowded) > 5 else ""
    return [
        pc.make_conflict(
            rule_id="RM-08",
            code="lab_group_over_seats",
            entity_type="room",
            entity_id="labs",
            message=f"No lab has enough seats for {listed}{more}. They are placed in the largest lab available.",
            proven=True,
            severity="warning",
        )
    ]


def _to_be_appointed(dataset, cfg) -> list[dict[str, Any]]:
    """FAC-11: classes of teachers who still have to be appointed."""
    profiles = cfg.get("teacher_profiles") or {}
    open_ = {t: n for t, n in sorted(_taught(dataset).items()) if pc.is_to_be_appointed(t, profiles.get(t))}
    if not open_:
        return []
    listed = ", ".join(f"{t} ({n} classes a week)" for t, n in open_.items())
    return [
        pc.make_conflict(
            rule_id="FAC-11",
            code="teachers_to_be_appointed",
            entity_type="faculty",
            entity_id=", ".join(open_),
            message=(
                f"{len(open_)} teacher(s) still to be appointed: {listed}. Each is planned as a separate "
                "adjunct. Appoint someone on Course Assignments, before or after the routine is made."
            ),
            proven=True,
            severity="info",
            context={"teachers": list(open_)},
        )
    ]


def _unknown_courses(dataset, cfg) -> list[dict[str, Any]]:
    """Courses that are not on the Courses page, so nobody has checked their type or credit."""
    catalog = cfg.get("courses_catalog") or {}
    unknown = sorted({str(o["code"]) for o in dataset.get("offerings") or []} - set(catalog)) if catalog else []
    if not unknown:
        return []
    listed = ", ".join(unknown[:8]) + (f" and {len(unknown) - 8} more" if len(unknown) > 8 else "")
    return [
        pc.make_conflict(
            rule_id="ING-02",
            code="course_not_in_catalog",
            entity_type="course",
            entity_id=listed,
            message=(
                f"Not on the Courses page: {listed}. Their credit and type are taken from the file. "
                "Add them on the Courses page to set them yourself."
            ),
            proven=True,
            severity="warning",
            context={"courses": unknown},
        )
    ]
