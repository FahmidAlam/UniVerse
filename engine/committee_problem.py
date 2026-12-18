"""Turn a normalized distribution + configuration into one scheduling problem.

`committee_solver` works on whole courses ("items") instead of single classes.
Everything the solver needs to know about an item, a teacher, a section or a
room is resolved here once, from the same helpers the validator uses, so the
day plan, the day solves, the repair step and the final checks can never
disagree about what a rule means.

No semester value lives in this file. Batches, days, rooms, limits and breaks
all arrive through `cfg`.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

import policy_constraints as pc
from room_policy import (
    classify_lab_kind,
    is_cse_course,
    is_cse_theory_overflow_eligible,
    parse_room_pool_override,
)

PENDING_TOKENS = {"", "TBA", "FACULTY-PENDING", "PENDING", "NONE", "NULL"}

SPREAD = "spread"  # at most one class of the course a day
PAIR = "pair"  # two back-to-back classes in one room
TWO_PLUS_ONE = "two_plus_one"  # a back-to-back pair, the third class on another day
FREE = "free"  # the configuration allows several classes a day

#: A joint section of unknown size gets the gallery while these classes fill at most
#: this share of the gallery's week, so teachers still have slots to choose from.
JOINT_GALLERY_SHARE = 2 / 3

#: Rank used for a section whose avoided day has no explicit order: released last.
AVOID_LAST = 99

Slot = tuple[int, int]
Group = tuple[str, str]


@dataclass
class Item:
    """One course of one section (or joint section)."""

    index: int
    oid: int
    code: str
    title: str
    cohort: str
    batch: str
    section: str
    count: int
    pattern: str
    pattern_required: bool
    is_lab: bool
    is_service: bool
    teachers: tuple[str, ...]
    groups: tuple[Group, ...]
    rooms: tuple[str, ...]
    room_label: str
    slots: dict[int, tuple[int, ...]]
    online_slots: dict[int, tuple[int, ...]]
    online_rank: int = 1
    avoid: dict[int, int] = field(default_factory=dict)
    break_crossing_ok: bool = False
    students: int | None = None

    @property
    def max_per_day(self) -> int:
        if self.pattern == FREE:
            return self.count
        return 1 if self.pattern == SPREAD else min(2, self.count)

    @property
    def label(self) -> str:
        return f"{self.code} ({self.cohort})"


@dataclass
class TeacherRule:
    acronym: str
    employment_type: str
    load: int
    daily_max: int | None
    daily_target: int | None
    max_days: int
    target_days: int | None
    max_gap: int | None
    preferred_gap: int | None
    two_consecutive: bool
    half_day: bool
    course_count: int | None
    day_limit: int | None
    light_load: bool
    daily_min: int = 1
    #: Booked periods per day that count toward the daily minimum and maximum (FAC-07).
    booked: dict[int, int] = field(default_factory=dict)
    #: Slots that must be filled before any other (FAC-05); empty when the rule does not apply.
    preferred: frozenset[Slot] = frozenset()
    guest: bool = False
    #: The days of each pair that would do as two days off in a row (FAC-13); empty when nothing is required.
    off_pairs: tuple[tuple[int, ...], ...] = ()

    def most_on(self, di: int) -> int | None:
        """Most classes on a day, after the booked periods that count."""
        return None if self.daily_max is None else max(0, self.daily_max - self.booked.get(di, 0))


@dataclass
class SectionRule:
    group: Group
    items: tuple[int, ...]
    load: int
    single_course: bool
    minimum: int
    target_max: int | None
    hard_max: int | None
    max_gap: int
    max_total_gap: int | None
    target_days: int | None
    max_days: int
    days_off: frozenset[int]
    weekend: frozenset[int] | None
    needs_weekend: bool
    in_spread: bool

    @property
    def label(self) -> str:
        return f"{self.group[0]}-{self.group[1]}" if self.group[1] else self.group[0]


@dataclass(frozen=True)
class Link:
    """A lab that must sit beside its theory class (CRS-04 / CRS-07)."""

    lab: int
    theory: int
    kind: str  # "beside" | "one_beside_pair"


@dataclass
class Problem:
    dataset: dict[str, Any]
    cfg: dict[str, Any]
    days: list[str]
    pidx: list[int]
    daytime: list[int]
    online: list[int]
    pmeta: dict[int, dict[str, Any]]
    topology: pc.GridTopology
    items: list[Item]
    teachers: dict[str, TeacherRule]
    sections: dict[Group, SectionRule]
    links: list[Link]
    room_open: dict[str, dict[int, frozenset[int]]]
    friday: int | None
    #: Friday slots before and after the Jummah slot; None when a section may use both sides.
    friday_sides: tuple[tuple[int, ...], tuple[int, ...]] | None
    #: The last two daytime slots, which may not be a section's only two classes (SEC-09).
    closing_pair: tuple[int, int] | None
    friday_preferred: int
    friday_max: int
    batch_spread: int | None
    scatter_penalty: bool  # keep an adjunct's days off together (FAC-12)
    avoid_ranks: list[int]
    # Students of other departments: no section rules, but never two classes at once.
    guest_groups: dict[Group, tuple[int, ...]] = field(default_factory=dict)
    joint_in_gallery: set[int] = field(default_factory=set)
    needs: dict[str, Any] = field(default_factory=dict)  # filled by `teacher_week`

    @property
    def total_classes(self) -> int:
        return sum(item.count for item in self.items)

    def closing_pair_on(self, di: int) -> tuple[int, int] | None:
        """SEC-09 covers every day but Friday, which has its own arrangement rule."""
        return None if self.days[di].strip().casefold() == "friday" else self.closing_pair

    def slots_for_section(self, di: int) -> int:
        """Most slots one section can use on this day, given the Friday arrangement."""
        if di == self.friday and self.friday_sides is not None:
            return max(len(side) for side in self.friday_sides)
        return len(self.topology.day_teachable_pidx.get(di, []))

    def item_by_oid(self) -> dict[int, Item]:
        return {item.oid: item for item in self.items}


def fixed_teachers(offering: dict[str, Any]) -> list[str]:
    return [
        str(t).strip().upper()
        for t in (offering.get("teachers") or [])
        if str(t).strip().upper() not in PENDING_TOKENS
    ]


def joint_classes_for_gallery(offerings: list[dict[str, Any]], cfg: dict[str, Any], gallery_slots: int) -> set[int]:
    """Joint theory of unknown size that should use the gallery (RM-08).

    Two sections together can need more seats than a normal classroom has. With a
    recorded student count the seats decide instead. Empty when the gallery could
    not take these classes comfortably; they then only prefer it.
    """
    if cfg.get("joint_rooms_free") or not cfg.get("match_room_sizes"):
        return set()
    joint = [
        o
        for o in offerings
        if "+" in str(o.get("section") or "")
        and o.get("students") is None
        and not o.get("is_lab")
        and not o.get("fixed_rooms")
        and parse_room_pool_override(o.get("room_pool_override")) is None
        and not o.get("is_service")
        and not pc.requested_rooms(o, cfg)
        and not pc.is_trimester_section_cohort(o.get("batch"), o.get("section"), cfg)
    ]
    needed = sum(int(o["required_sessions"]) for o in joint)
    return {int(o["oid"]) for o in joint} if needed <= gallery_slots * JOINT_GALLERY_SHARE else set()


def eligible_rooms(
    offering: dict[str, Any], cfg: dict[str, Any], physics_codes: set[str], *, gallery_only: bool = False
) -> tuple[list[str], str]:
    """Every room the course may use, best choice first, and a label for messages.

    Order matters: normal classrooms come before tri-semester rooms, and CSE labs
    come last for theory, so labs stay free for lab classes.
    """
    if offering.get("is_service"):
        rooms, label = pc.offering_room_pool(offering, cfg, physics_codes)
    elif offering.get("fixed_rooms"):
        rooms, label = pc.active_fixed_rooms(offering, cfg), "fixed"
    else:
        code = str(offering.get("code") or "").strip().upper()
        dept = offering.get("course_dept")
        override = parse_room_pool_override(offering.get("room_pool_override"))
        pools = pc.resolved_room_pools_detailed(cfg)
        tri = pc.tri_semester_room_pools(cfg)
        in_tri = pc.is_trimester_section_cohort(offering.get("batch"), offering.get("section"), cfg)
        shared_labs = [r for r in pools["cse_lab"] if r not in set(tri["cse_lab"])]
        if offering.get("is_lab"):
            kind = classify_lab_kind(
                code,
                dept,
                physics_lab_course_codes=physics_codes,
                is_physics_lab=bool(offering.get("is_physics_lab")),
                room_pool_override=override,
            )
            if kind == "physics":
                rooms, label = list(pools["physics_lab"]), "Physics lab"
            elif kind == "ecl":
                rooms, label = list(pools["ecl_lab"]), "ECL lab"
            elif in_tri and tri["cse_lab"]:
                rooms, label = list(tri["cse_lab"]), "tri-semester lab"
            else:
                rooms, label = shared_labs + list(tri["cse_lab"]), "CSE lab"
        elif override == "gallery" or gallery_only:
            rooms, label = list(pools["gallery"]), "gallery"
        else:
            spill = pc.effective_allow_theory_in_cse_labs(cfg) and is_cse_theory_overflow_eligible(
                code, dept, is_lab=False, room_pool_override=override
            )
            joint = "+" in str(offering.get("section") or "")
            if in_tri and tri["theory"]:
                rooms = list(tri["gallery"] + tri["general"] if joint else tri["general"] + tri["gallery"])
                label = "tri-semester classroom"
                if spill:
                    rooms += tri["cse_lab"]
            else:
                tri_rooms = set(tri["theory"])
                general = [r for r in pools["general"] if r not in tri_rooms]
                gallery = [r for r in pools["gallery"] if r not in tri_rooms]
                rooms = (gallery + general if joint else general + gallery) + list(tri["theory"])
                label = "classroom"
                if spill:
                    rooms += shared_labs + list(tri["cse_lab"])
    rooms = pc.rooms_left_for_class(rooms, offering, cfg)
    students = offering.get("students")
    return [r for r in dict.fromkeys(rooms) if pc.room_fits_students(r, students, cfg)], label


def single_course_groups(offerings: list[dict[str, Any]]) -> set[Group]:
    """Sections that take only one course, i.e. retake sections (SEC-04)."""
    courses: dict[Group, set[str]] = defaultdict(set)
    for o in offerings:
        if o.get("is_service"):
            continue
        for group in pc.atomic_groups(o["batch"], o["section"]):
            courses[group].add(str(o["code"]))
    return {group for group, codes in courses.items() if len(codes) == 1}


def course_pattern(
    offering: dict[str, Any],
    cfg: dict[str, Any],
    retake_groups: set[Group],
    two_class_adjuncts: set[str],
) -> tuple[str, bool]:
    """`(pattern, required)` for the weekly shape of one course."""
    policy = cfg.get("committee_policy")
    count = int(offering.get("required_sessions") or 0)
    credit = offering.get("credit")
    is_lab = bool(offering.get("is_lab"))
    if pc.is_r13_consecutive_theory_offering(offering, cfg) and count == 2:
        return PAIR, True
    never_single = bool(policy is not None and policy.never_single_class_day)
    groups = pc.atomic_groups(offering["batch"], offering["section"])
    if never_single and not offering.get("is_service") and groups <= retake_groups and count in (2, 3):
        return (PAIR, True) if count == 2 else (TWO_PLUS_ONE, True)
    if count == 2 and any(t in two_class_adjuncts for t in fixed_teachers(offering)):
        return PAIR, True
    if policy is not None and is_lab and count == 3 and credit is not None and abs(float(credit) - 2.0) < 1e-6:
        return TWO_PLUS_ONE, policy.two_credit_lab_pair_required
    if count <= 1:
        return SPREAD, True
    code = str(offering.get("code") or "").strip().upper()
    three_credit_spread = (
        policy is not None
        and policy.three_credit_theory_spread
        and not is_lab
        and not offering.get("is_service")
        and is_cse_course(code, offering.get("course_dept"))
        and credit is not None
        and abs(float(credit) - 3.0) < 1e-6
    )
    same_day_allowed = cfg.get("allow_same_day_sessions") or code in (cfg.get("same_day_exempt_courses") or set())
    return (FREE, False) if same_day_allowed and not three_credit_spread else (SPREAD, True)


def two_class_adjuncts(offerings: list[dict[str, Any]], cfg: dict[str, Any]) -> set[str]:
    """Adjuncts with exactly two classes a week, who teach them back to back (FAC-10)."""
    policy = cfg.get("committee_policy")
    if policy is None or not policy.adjunct_two_classes_consecutive:
        return set()
    load: dict[str, int] = defaultdict(int)
    for o in offerings:
        for t in fixed_teachers(o):
            load[t] += int(o.get("required_sessions") or 0)
    profiles = cfg.get("teacher_profiles") or {}
    return {
        t for t, n in load.items()
        if n == 2 and str((profiles.get(t) or {}).get("employment_type") or "").lower() == "adjunct"
    }


def build_problem(
    dataset: dict[str, Any],
    cfg: dict[str, Any],
) -> Problem:
    """Resolve the whole problem. An offering without a teacher stays pending."""
    days = list(cfg["days"])
    periods = sorted(
        (p for p in cfg["periods"] if int(p["idx"]) not in cfg["excluded_periods"]),
        key=lambda p: pc.to_minutes(str(p["start"])),
    )
    pmeta = {int(p["idx"]): p for p in periods}
    pidx = [int(p["idx"]) for p in periods]
    online_set = {int(p) for p in (cfg.get("online_periods") or [])} & set(pidx)
    blocked = cfg.get("blocked_periods") or {}
    topology = pc.build_grid_topology(
        days=days,
        periods=periods,
        online_periods=online_set,
        blocked_periods=blocked,
        break_after_period=cfg.get("break_after_period"),
    )
    policy = cfg.get("committee_policy")
    physics_codes = pc.effective_physics_codes(cfg)
    offerings = [dict(o) for o in dataset.get("offerings", []) if int(o.get("required_sessions") or 0) > 0]
    all_rooms = list(dict.fromkeys([*cfg["theory_rooms"], *cfg["lab_rooms"], *(cfg.get("other_rooms") or ())]))
    room_open = {
        room: {
            di: frozenset(
                p
                for p in pidx
                if p not in blocked.get(day, set()) and pc.room_is_open_at(room, day, p, pmeta, cfg)
            )
            for di, day in enumerate(days)
        }
        for room in all_rooms
    }

    retake = single_course_groups(offerings)
    pair_adjuncts = two_class_adjuncts(offerings, cfg)
    sections_catalog = cfg.get("sections_catalog") or {}
    off_days = cfg.get("off_days") or {}
    day_index = {day: di for di, day in enumerate(days)}
    online_prefixes = policy.online_first_prefixes if policy is not None else ()

    def teacher_slots(offering: dict[str, Any], teachers: list[str]) -> set[Slot]:
        session = {
            "batch": offering.get("batch"),
            "section": offering.get("section"),
            "code": offering.get("code"),
            "is_lab": offering.get("is_lab"),
            "is_service": offering.get("is_service"),
            "teachers": teachers,
            "teacher": teachers[0] if teachers else None,
        }
        return {
            (di, p)
            for di, day in enumerate(days)
            if not any(day in off_days.get(t, set()) for t in teachers)
            for p in pidx
            if p not in blocked.get(day, set())
            and not (offering.get("is_lab") and p in online_set)
            and pc.session_slot_allowed_by_teachers_and_rooms(
                session, offering, day, p, pmeta, cfg, physics_codes, teachers_only=True
            )
        }

    shared_gallery = set(pc.resolved_room_pools_detailed(cfg)["gallery"]) - set(pc.tri_semester_room_pools(cfg)["theory"])
    joint_in_gallery = joint_classes_for_gallery(
        offerings, cfg, sum(len(ps - online_set) for r in shared_gallery for ps in room_open.get(r, {}).values())
    )

    items: list[Item] = []
    for o in offerings:
        oid = int(o["oid"])
        rooms, room_label = eligible_rooms(o, cfg, physics_codes, gallery_only=oid in joint_in_gallery)
        teachers = tuple(fixed_teachers(o))
        allowed = teacher_slots(o, list(teachers))
        allowed = {(di, p) for di, p in allowed if any(p in room_open[r][di] for r in rooms)}
        groups = () if o.get("is_service") else tuple(sorted(pc.atomic_groups(o["batch"], o["section"])))
        closed = {di for group in groups for di in required_days_off(group, cfg, days)}
        allowed = {(di, p) for di, p in allowed if di not in closed}
        avoid: dict[int, int] = {}
        for group in groups:
            meta = sections_catalog.get((group[0].strip(), group[1].strip().upper())) or {}
            rank = meta.get("avoid_day_rank")
            for day in meta.get("avoid_days") or ():
                di = day_index.get(str(day).strip())
                if di is not None:
                    value = int(rank) if rank not in (None, "") else AVOID_LAST
                    avoid[di] = max(avoid.get(di, 0), value)
        pattern, required = course_pattern(o, cfg, retake, pair_adjuncts)
        by_day: dict[int, list[int]] = defaultdict(list)
        by_day_online: dict[int, list[int]] = defaultdict(list)
        for di, p in sorted(allowed, key=lambda s: (s[0], pidx.index(s[1]))):
            (by_day_online if p in online_set else by_day)[di].append(p)
        items.append(
            Item(
                index=len(items),
                oid=oid,
                code=str(o["code"]).strip().upper(),
                title=str(o.get("title") or ""),
                cohort=str(o["cohort"]),
                batch=str(o["batch"]),
                section=str(o["section"] or ""),
                count=int(o["required_sessions"]),
                pattern=pattern,
                pattern_required=required,
                is_lab=bool(o.get("is_lab")),
                is_service=bool(o.get("is_service")),
                teachers=teachers,
                groups=groups,
                rooms=tuple(rooms),
                room_label=room_label,
                slots={di: tuple(ps) for di, ps in by_day.items()},
                online_slots={} if o.get("is_service") or pattern == PAIR else {di: tuple(ps) for di, ps in by_day_online.items()},
                online_rank=0 if any(str(o["code"]).upper().startswith(pre) for pre in online_prefixes) else 1,
                avoid=avoid,
                break_crossing_ok=bool(o.get("is_lab") and policy is not None and policy.allow_sessional_across_break),
                students=o.get("students"),
            )
        )

    teachers = _teacher_rules(
        items, offerings, cfg, days, pidx, pmeta, pair_adjuncts, dataset.get("other_department_offerings") or []
    )
    sections = _section_rules(items, cfg, days, topology, retake)
    links = _links(items, offerings, cfg)
    friday = day_index.get("Friday") if policy is not None and policy.friday_layout else None
    regular = topology.regular_pidx
    return Problem(
        dataset=dataset,
        cfg=cfg,
        days=days,
        pidx=pidx,
        daytime=[p for p in pidx if p not in online_set],
        online=[p for p in pidx if p in online_set],
        pmeta=pmeta,
        topology=topology,
        items=items,
        teachers=teachers,
        sections=sections,
        links=links,
        room_open=room_open,
        friday=friday,
        friday_sides=jummah_sides(cfg, topology, friday) if friday is not None else None,
        closing_pair=(regular[-2], regular[-1])
        if policy is not None and policy.has_committee_rules() and len(regular) > 2
        else None,
        friday_preferred=policy.friday_preferred_max_classes if policy is not None else len(pidx),
        friday_max=policy.friday_max_classes if policy is not None else len(pidx),
        batch_spread=policy.batch_max_off_day_spread if policy is not None and len(days) == 7 else None,
        scatter_penalty=bool(policy is not None and policy.adjunct_prefer_consecutive_off_days),
        avoid_ranks=sorted({rank for item in items for rank in item.avoid.values()}),
        guest_groups=_guest_groups(items),
        joint_in_gallery=joint_in_gallery,
    )


def _guest_groups(items: list[Item]) -> dict[Group, tuple[int, ...]]:
    by_group: dict[Group, list[int]] = defaultdict(list)
    for item in items:
        if item.is_service:
            for group in pc.atomic_groups(item.batch, item.section):
                by_group[group].append(item.index)
    return {group: tuple(members) for group, members in sorted(by_group.items()) if len(members) > 1}


def jummah_sides(
    cfg: dict[str, Any], topology: pc.GridTopology, di: int
) -> tuple[tuple[int, ...], tuple[int, ...]] | None:
    """Open Friday slots before and after the saved Jummah slot (CAL-07).

    The lunch break plays no part: moving Jummah moves the boundary. Without a
    Jummah slot there is nothing to stay on one side of.
    """
    jummah, grid = cfg.get("friday_jummah_period"), topology.regular_pidx
    if jummah not in grid:
        return None
    at, open_slots = grid.index(jummah), topology.day_teachable_pidx.get(di, [])
    return (
        tuple(p for p in open_slots if grid.index(p) < at),
        tuple(p for p in open_slots if grid.index(p) > at),
    )


def required_days_off(group: Group, cfg: dict[str, Any], days: list[str]) -> set[int]:
    """Days on which this section never has class (SEC-10)."""
    meta = (cfg.get("sections_catalog") or {}).get((group[0].strip(), group[1].strip().upper())) or {}
    wanted = {str(d).strip() for d in meta.get("required_off_days") or ()}
    return {di for di, day in enumerate(days) if day in wanted}


def preferred_first(
    profile: dict[str, Any], days: list[str], pidx: list[int], pmeta: dict[int, dict[str, Any]]
) -> frozenset[Slot]:
    """The slots this teacher's classes must fill before any other (FAC-05)."""
    if profile.get("preferred_slots_mode") != "first":
        return frozenset()
    windows = profile.get("preferred_slots") or ()
    return frozenset(
        (di, p) for di, day in enumerate(days) for p in pidx
        if any(pc.slot_within_window(w, day, p, pmeta.get(p)) for w in windows)
    )


def weekly_day_cap(cfg: dict[str, Any], days: list[str]) -> int | None:
    """Most days any teacher may teach in a week, or None when the rule is off (FAC-09)."""
    policy = cfg.get("committee_policy")
    if policy is None or policy.faculty_min_days_off is None:
        return None
    return min(len(days), max(1, 7 - policy.faculty_min_days_off))


def keeps_days_off_together(employment_type: str, policy: Any) -> bool:
    """Full-time and contractual teachers get two days off in a row (FAC-13)."""
    return bool(
        policy is not None and policy.faculty_consecutive_off_days and employment_type in ("permanent", "contractual")
    )


def days_off_pairs(days: list[str]) -> tuple[tuple[int, ...], ...]:
    """Every two neighbouring days of the repeating week, as indexes of the days that have classes.

    Saturday and Sunday are neighbours. A day without any classes is always off, so it
    is left out of its pairs; when two such days meet, nothing is left to require.
    """
    index = {day: di for di, day in enumerate(days)}
    pairs = tuple(
        tuple(index[day] for day in (today, tomorrow) if day in index)
        for today, tomorrow in zip(pc.domain.WEEK_DAYS, [*pc.domain.WEEK_DAYS[1:], pc.domain.WEEK_DAYS[0]])
    )
    return () if () in pairs else pairs


def load_elsewhere(offerings: list[dict[str, Any]]) -> dict[str, int]:
    """Weekly classes per teacher that this routine leaves out (SEC-06).

    They are still work, so they count when deciding whether a load is light.
    """
    load: dict[str, int] = defaultdict(int)
    for o in offerings:
        for t in fixed_teachers(o):
            load[t] += int(o.get("required_sessions") or 0)
    return load


def _teacher_rules(
    items: list[Item],
    offerings: list[dict[str, Any]],
    cfg: dict[str, Any],
    days: list[str],
    pidx: list[int],
    pmeta: dict[int, dict[str, Any]],
    pair_adjuncts: set[str],
    taught_elsewhere: list[dict[str, Any]],
) -> dict[str, TeacherRule]:
    policy = cfg.get("committee_policy")
    profiles = cfg.get("teacher_profiles") or {}
    hard_daily = pc.effective_max_faculty_classes_per_day(cfg)
    target_daily = pc.effective_faculty_target_max_classes_per_day(cfg)
    load: dict[str, int] = defaultdict(int)
    for item in items:
        for t in item.teachers:
            load[t] += item.count
    elsewhere = load_elsewhere(taught_elsewhere)
    everyone_cap = weekly_day_cap(cfg, days)
    rules: dict[str, TeacherRule] = {}
    for t in sorted(load):
        profile = profiles.get(t) or {}
        emp = str(profile.get("employment_type") or "permanent").strip().lower()
        own_daily = profile.get("max_classes_per_day")
        daily_max = min((v for v in (hard_daily, own_daily) if v is not None), default=None)
        declared = {d for d in (profile.get("off_days") or ()) if d in days}
        max_days = len(days) - len(declared)
        target_days = None
        if everyone_cap is not None:
            max_days = min(max_days, everyone_cap)
        elif (
            policy is not None
            and policy.auto_resolve_undeclared_off_days
            and emp == "permanent"
            and len(declared) < 2
            and len(days) >= 5
        ):
            max_days = min(max_days, len(days) - 2)

        course_count = day_limit = None
        if emp == "adjunct" and policy is not None:
            course_count = len(pc.section_assignments(t, offerings))
            limits = policy.adjunct_day_limits
            if limits is not None:
                day_limit = limits.days_for(course_count)
                if day_limit is not None and limits.mode == "hard":
                    max_days = min(max_days, day_limit)
                elif day_limit is not None:
                    target_days = day_limit

        gaps = []
        preferred_gap = None
        if emp == "adjunct" and policy is not None and policy.adjunct_max_gap is not None:
            gaps.append(policy.adjunct_max_gap)
            preferred_gap = policy.adjunct_preferred_gap
        if profile.get("is_sust_adjunct"):
            gaps.append(policy.sust_adjunct_max_gap if policy is not None else 2)
        light = bool(
            policy is not None
            and policy.light_load_extra_day_off
            and emp in ("permanent", "contractual")
            and 0 < load[t]
            and load[t] + elsewhere[t] <= policy.light_load_max_classes
        )
        if light:
            extra = max(1, (everyone_cap or len(days) - 2) - 1)
            target_days = min(target_days, extra) if target_days is not None else extra
        rules[t] = TeacherRule(
            acronym=t,
            employment_type=emp,
            load=load[t],
            daily_max=daily_max,
            daily_target=min((v for v in (target_daily, daily_max) if v is not None), default=None),
            max_days=max(0, max_days),
            target_days=target_days,
            max_gap=min(gaps) if gaps else None,
            preferred_gap=preferred_gap,
            two_consecutive=t in pair_adjuncts,
            half_day=bool(
                profile.get("is_sust_adjunct") and (policy is None or policy.sust_adjunct_single_half_day)
            ),
            course_count=course_count,
            day_limit=day_limit,
            light_load=light,
            daily_min=(policy.faculty_min_classes_per_day or 1) if policy is not None else 1,
            booked={
                di: n for di, day in enumerate(days) if (n := pc.counted_booked_periods(t, day, pidx, pmeta, cfg))
            },
            preferred=preferred_first(profile, days, pidx, pmeta),
            guest=pc.is_guest(profile),
            off_pairs=days_off_pairs(days) if keeps_days_off_together(emp, policy) else (),
        )
    return rules


def _section_rules(
    items: list[Item],
    cfg: dict[str, Any],
    days: list[str],
    topology: pc.GridTopology,
    retake: set[Group],
) -> dict[Group, SectionRule]:
    policy = cfg.get("committee_policy")
    minimum, target_max, hard_max = pc.effective_section_daily_bounds(cfg)
    max_gap = pc.effective_max_section_internal_gap(cfg)
    never_single = bool(policy is not None and policy.never_single_class_day)
    if never_single:
        minimum = max(2, minimum)
    overrides: dict[Group, tuple[str, str]] = {}
    if policy is not None:
        for ov in policy.section_weekend_overrides:
            overrides[(ov.batch.strip(), ov.section.strip().upper())] = ov.weekend_days
        for sec in cfg.get("raw_section_overrides") or []:
            raw = sec.get("weekend_override_days") or sec.get("weekend_days") if isinstance(sec, dict) else None
            if raw and sec.get("is_active", True) and pc.domain.is_valid_consecutive_weekend(raw):
                key = (str(sec.get("batch") or "").strip(), str(sec.get("section") or "").strip().upper())
                overrides.setdefault(key, (str(raw[0]).strip(), str(raw[1]).strip()))

    by_group: dict[Group, list[int]] = defaultdict(list)
    for item in items:
        for group in item.groups:
            by_group[group].append(item.index)
    rules: dict[Group, SectionRule] = {}
    for group, indexes in sorted(by_group.items()):
        load = sum(items[i].count for i in indexes)
        single = never_single and group in retake
        calendar = "trimester" if pc.is_trimester_section_cohort(group[0], group[1], cfg) else "bi_semester"
        target = policy.day_target_for(calendar) if policy is not None else None
        seven = policy is not None and len(days) == 7 and bool(group[1])
        weekend = overrides.get((group[0].strip(), group[1].strip().upper())) if seven else None
        section_min = 0 if single else minimum
        if section_min > 1 and not never_single and not _minimum_attainable(items, indexes, cfg, topology):
            section_min = 0
        rules[group] = SectionRule(
            group=group,
            items=tuple(indexes),
            load=load,
            single_course=single,
            minimum=section_min,
            target_max=target_max,
            hard_max=hard_max,
            max_gap=max_gap,
            max_total_gap=policy.section_max_total_gaps if policy is not None else None,
            days_off=frozenset(required_days_off(group, cfg, days)),
            target_days=target.target_days if target is not None else None,
            max_days=min(len(days), target.max_days if target is not None else len(days)),
            weekend=frozenset(days.index(d) for d in weekend if d in days) if weekend else None,
            needs_weekend=seven,
            in_spread=seven and not single,
        )
    return rules


def _minimum_attainable(
    items: list[Item], indexes: list[int], cfg: dict[str, Any], topology: pc.GridTopology
) -> bool:
    modes = {PAIR: "r13", TWO_PLUS_ONE: "r12", FREE: "exempt", SPREAD: "single"}
    return pc.section_daily_minimum_is_attainable(
        [
            {
                "oid": items[i].oid,
                "cohort": items[i].cohort,
                "code": items[i].code,
                "count": items[i].count,
                "mode": modes[items[i].pattern],
                "slots": {(di, p) for di, ps in items[i].slots.items() for p in ps},
            }
            for i in indexes
        ],
        topology=topology,
        cfg=cfg,
    )


def _links(items: list[Item], offerings: list[dict[str, Any]], cfg: dict[str, Any]) -> list[Link]:
    if cfg.get("lab_adjacency", "hard") != "hard":
        return []
    policy = cfg.get("committee_policy")
    offering_of = {int(o["oid"]): o for o in offerings}
    by_code = {(item.cohort, item.code): item for item in items}
    links: list[Link] = []
    for item in items:
        # The number decides the pairing (even = lab of the odd theory before it),
        # exactly as the published sibling rule does.
        theory = by_code.get((item.cohort, pc.lab_theory_sibling_code(item.code)))
        if theory is None:
            continue
        if pc.is_r13_consecutive_theory_offering(offering_of[theory.oid], cfg):
            if pc.lab_layout_of(offering_of[theory.oid], offering_of[item.oid], policy) == "one_beside_one_other_day":
                links.append(Link(item.index, theory.index, "one_beside_pair"))
            continue
        links.append(Link(item.index, theory.index, "beside"))
    return links
