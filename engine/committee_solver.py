"""Day-by-day solver for the committee policy.

A full university week is too large for one search on a small server, so the
work is split into short steps:

1. **Day plan**: decide how many classes of each course fall on each day, with
   every weekly rule (days off, day limits, weekends, avoided days) and the room
   capacity of each day.
2. **Day solves**: place each day's classes into exact slots and rooms.
3. **Repair**: if a day cannot work, reopen only that day and one or two others.
4. **Polish**: use the time left to make each day more compact.

After every step the state can be saved. `solve_committee(..., resume_state=...)`
continues from the last finished step, so a restart never repeats finished work.

Rooms are decided together with slots. Rooms that are identical for a day (same
opening times, same courses allowed) form a *room class*. Counting classes per
room class with Hall's condition is exact for single classes, and back-to-back
classes pick their class explicitly, so a valid room always exists afterwards.

Only a search that covers every rule and ends with INFEASIBLE is reported as
impossible. Running out of time is always reported as running out of time.
"""

from __future__ import annotations

import gc
import itertools
import math
import random
import time
from collections import defaultdict
from dataclasses import dataclass, field, replace
from typing import Any, Callable

from ortools.graph.python import linear_sum_assignment
from ortools.sat.python import cp_model

import committee_problem as cpm
import policy_constraints as pc
from committee_problem import FREE, PAIR, TWO_PLUS_ONE, Item, Problem
from teacher_week import teacher_need, two_days_off_in_a_row, week_need

STATE_VERSION = 2

#: Step limits on one full-speed core. `_Clock` stretches them on slower hosts.
PLAN_STEP_S = 25.0
#: Share of the time limit for keeping more preferences in a new plan.
PLAN_SHARE = 0.2
DAY_STEP_S = 6.0
#: A day that is not placed quickly gets a fresh start instead of a longer search.
DAY_STARTS = 2
MEND_STEP_S = 10.0
JOINT_STEP_S = 60.0
IMPROVE_STEP_S = 6.0
POLISH_STEP_S = 20.0
#: Attempts before a preference is loosened, a plan is replaced, or improving stops.
PLANS_PER_LEVEL = 4
MENDS_PER_PLAN = 30
IDLE_IMPROVEMENTS = 8
#: Give up on naming the conflicting rules after this long.
EXPLAIN_STEP_S = 20.0
#: Most Hall conditions written per slot; beyond it explicit flows are used.
MAX_HALL_SETS = 160

W_HOLE = 35
W_BLOCKED_HOLE = 10
W_NOT_EDGE = 20
W_SPAN = 400
W_OVER_TARGET = 1500
W_ADJUNCT_GAP = 30
W_HALF_DAY = 25
W_LAB_OVERFLOW = 12
W_LATE = 1
W_DAILY_OVER = 150
W_PAIR_MISSED = 300
W_EXTRA_TEACHING_DAY = 40
W_SCATTERED_DAYS_OFF = 60
W_OVER_DAY_TARGET = 300
W_AVOIDED_DAY = 500
W_FRIDAY_CROWDED = 4000
W_FRIDAY_THIRD_PLUS = 60


class _Clock:
    """Wall-clock budget plus the host's real speed.

    A shared 0.1-core host needs ten times the wall time for the same search, so
    step limits are stretched by the measured wall/CPU ratio.
    """

    def __init__(self, limit_s: float, workers: int) -> None:
        self.start = time.monotonic()
        self.cpu_start = time.process_time()
        self.limit_s = float(limit_s)
        self.workers = max(1, workers)

    def elapsed(self) -> float:
        return time.monotonic() - self.start

    def remaining(self) -> float:
        return max(0.0, self.limit_s - self.elapsed())

    def slowdown(self) -> float:
        wall = self.elapsed()
        if wall < 5.0:
            return 1.0
        speed = (time.process_time() - self.cpu_start) / wall
        return min(20.0, max(1.0, 0.9 / max(speed, 0.02)))

    def step(self, base_s: float) -> float:
        return max(0.05, min(self.remaining(), base_s * self.slowdown()))


@dataclass
class _Plan:
    """Classes of each item per day; `online` counts the evening ones."""

    daytime: dict[tuple[int, int], int]
    online: dict[tuple[int, int], int]
    #: Classes of a teacher inside their preferred slots, per day (FAC-05).
    inside: dict[tuple[str, int], int] = field(default_factory=dict)

    def on_day(self, index: int, di: int) -> tuple[int, int]:
        return self.daytime.get((index, di), 0), self.online.get((index, di), 0)


@dataclass(frozen=True)
class _Level:
    """How strictly preferences are held while searching for a first routine."""

    name: str
    avoid_up_to: int  # ranks above this stay forbidden
    use_targets: bool
    hard_rules_only: bool = False
    full_friday: bool = False  # more Friday classes than preferred


Placement = tuple[int, int, str]  # item index, period, room


@dataclass
class _RoomClass:
    rooms: list[str]
    open_periods: frozenset[int]
    items: frozenset[int]


def _levels(problem: Problem) -> list[_Level]:
    ranks = problem.avoid_ranks
    out = [_Level("all preferences kept", 0, True), _Level("targets relaxed to their limits", 0, False)]
    out += [_Level(f"avoided days opened up to priority {rank}", rank, False) for rank in ranks]
    if problem.friday is not None and problem.friday_preferred < problem.friday_max:
        out.append(
            _Level(f"a few Fridays with up to {problem.friday_max} classes", cpm.AVOID_LAST, False, full_friday=True)
        )
    out.append(_Level("hard rules only", cpm.AVOID_LAST, False, hard_rules_only=True, full_friday=True))
    return out


def _configure(
    solver: cp_model.CpSolver, limit_s: float, seed: int, runtime: dict[str, int], *, improve_only: bool = False
) -> None:
    params = solver.parameters
    params.max_time_in_seconds = max(0.05, float(limit_s))
    params.random_seed = seed % (2**31 - 1)
    params.num_workers = runtime["num_search_workers"]
    params.linearization_level = 0 if runtime["num_search_workers"] == 1 else runtime["linearization_level"]
    if runtime["max_memory_in_mb"] > 0:
        params.max_memory_in_mb = runtime["max_memory_in_mb"]
    if runtime["num_search_workers"] == 1:
        # One thread rotates through the whole portfolio instead of betting on one strategy.
        params.interleave_search = True
    if improve_only:
        # Find any plan, then repair it piece by piece. Much faster, but it seldom proves anything.
        params.use_lns_only = True


def room_classes(problem: Problem, di: int, *, exact_rooms: bool = False) -> list[_RoomClass]:
    """Group the rooms that are interchangeable on day `di`."""
    users: dict[str, set[int]] = defaultdict(set)
    for item in problem.items:
        if item.slots.get(di) or item.online_slots.get(di):
            for room in item.rooms:
                users[room].add(item.index)
    grouped: dict[Any, _RoomClass] = {}
    for room, opens in problem.room_open.items():
        if not opens[di] or not users.get(room):
            continue
        key: Any = (opens[di], frozenset(users[room]))
        if exact_rooms:
            key = (*key, room)
        if key not in grouped:
            grouped[key] = _RoomClass([], opens[di], frozenset(users[room]))
        grouped[key].rooms.append(room)
    return list(grouped.values())


def _hall_sets(kinds: list[frozenset[int]]) -> list[frozenset[int]] | None:
    """Unions of eligible-class sets that can be tight, or None when there are too many."""
    unions: set[frozenset[int]] = set(kinds)
    frontier = list(unions)
    while frontier:
        current = frontier.pop()
        for kind in kinds:
            joined = current | kind
            # Disjoint sets add nothing beyond their own conditions.
            if current & kind and joined not in unions:
                unions.add(joined)
                frontier.append(joined)
                if len(unions) > MAX_HALL_SETS:
                    return None
    return sorted(unions, key=lambda s: (len(s), sorted(s)))


def _capacity_rows(
    model: cp_model.CpModel,
    demand: dict[frozenset[int], list[Any]],
    capacity: dict[int, Any],
    upper: int,
) -> None:
    """`demand[classes]` must fit into `capacity[class]` with any split across classes."""
    kinds = [k for k, terms in demand.items() if terms]
    if not kinds:
        return
    hall = _hall_sets(kinds)
    if hall is not None:
        for union in hall:
            terms = [t for kind in kinds if kind <= union for t in demand[kind]]
            model.Add(sum(terms) <= sum(capacity[c] for c in union))
        return
    used: dict[int, list[Any]] = defaultdict(list)
    for kind in kinds:
        split = {c: model.NewIntVar(0, upper, "") for c in kind}
        model.Add(sum(split.values()) == sum(demand[kind]))
        for c, var in split.items():
            used[c].append(var)
    for c, terms in used.items():
        model.Add(sum(terms) <= capacity[c])


# ── Small exact checks that make the day plan realistic ─────────────────────


class _DayShapes:
    """Which class combinations one section (or teacher) can really have on a day.

    The day plan only counts classes. These checks look at the actual slots of
    one section or one teacher, alone, so impossible combinations (for example
    two courses whose teachers are free in the same single slot) are ruled out
    before any day is solved. Everything ruled out here is truly impossible.
    """

    def __init__(self, problem: Problem) -> None:
        self.problem = problem
        topo = problem.topology
        self.bit = {p: 1 << k for k, p in enumerate(problem.daytime)}
        self.next_to = {
            p: sum(self.bit[q] for q in topo.neighbors.get(p, ()) if q in self.bit) for p in problem.daytime
        }
        self.beside: dict[int, list[cpm.Link]] = defaultdict(list)
        for link in problem.links:
            self.beside[link.lab].append(link)
            self.beside[link.theory].append(link)
        self._fits: dict[Any, bool] = {}
        self._masks: dict[Any, dict[int, list[int]]] = {}

    def layouts(self, rule: cpm.SectionRule, di: int) -> dict[int, list[int]]:
        """Allowed sets of busy slots for a section, grouped by number of classes."""
        friday = self.problem.friday == di
        closing = self.problem.closing_pair_on(di)
        grid = tuple(self.problem.topology.day_grid_pidx[di])
        key = (grid, rule.max_gap, rule.max_total_gap, rule.hard_max, friday, closing, rule.single_course)
        if key in self._masks:
            return self._masks[key]
        sides = [set(side) for side in self.problem.friday_sides or ()] if friday else []
        out: dict[int, list[int]] = defaultdict(list)
        for raw in range(1, 1 << len(grid)):
            used = [k for k in range(len(grid)) if raw >> k & 1]
            if friday and not rule.single_course and len(used) > self.problem.friday_max:
                continue
            if rule.hard_max is not None and (len(used) > rule.hard_max or used[-1] - used[0] >= rule.hard_max):
                continue
            if any(b - a - 1 > rule.max_gap for a, b in zip(used, used[1:])):
                continue
            if rule.max_total_gap is not None and used[-1] - used[0] + 1 - len(used) > rule.max_total_gap:
                continue
            busy = {grid[k] for k in used}
            if sides and not any(busy <= side for side in sides):
                continue
            if closing and busy == set(closing):
                continue
            out[len(used)].append(sum(self.bit[p] for p in busy))
        self._masks[key] = out
        return out

    def possible(self, rule: cpm.SectionRule, di: int, counts: dict[int, int]) -> bool:
        """Can exactly these classes of one section share the day?"""
        items = self.problem.items
        order = sorted(counts, key=lambda i: (len(items[i].slots.get(di, ())), i))
        position = {i: k for k, i in enumerate(order)}
        shape = []
        for i in order:
            item = items[i]
            links = tuple(
                (position[link.lab], position[link.theory], link.kind)
                for link in self.beside.get(i, ())
                if link.lab in position and link.theory in position
            )
            shape.append(
                (
                    sum(self.bit[p] for p in item.slots.get(di, ())),
                    counts[i],
                    item.pattern in (PAIR, TWO_PLUS_ONE) and counts[i] == 2,
                    item.break_crossing_ok,
                    links,
                )
            )
        layouts = self.layouts(rule, di)
        key = (
            tuple(shape), self.problem.friday == di, self.problem.closing_pair_on(di),
            rule.max_gap, rule.max_total_gap, rule.hard_max, rule.single_course,
        )
        if key not in self._fits:
            total = sum(counts.values())
            self._fits[key] = any(self._place(di, shape, 0, mask, []) for mask in layouts.get(total, ()))
        return self._fits[key]

    def _place(self, di: int, shape: list[tuple], k: int, free: int, placed: list[int]) -> bool:
        if k == len(shape):
            return not free and self._links_hold(shape, placed)
        slots, count, pair, crossing, _links = shape[k]
        open_now = [p for p, b in self.bit.items() if slots & free & b]
        if count == 1:
            options = [self.bit[p] for p in open_now]
        elif pair:
            topo = self.problem.topology
            pairs = list(topo.non_break_adj_pairs.get(di, []))
            if crossing:
                pairs += topo.break_adj_pairs.get(di, [])
            options = [self.bit[a] | self.bit[b] for a, b in pairs if a in open_now and b in open_now]
        else:
            options = [
                sum(self.bit[p] for p in chosen) for chosen in itertools.combinations(open_now, count)
            ]
        for option in options:
            placed.append(option)
            if self._place(di, shape, k + 1, free & ~option, placed):
                return True
            placed.pop()
        return False

    def _links_hold(self, shape: list[tuple], placed: list[int]) -> bool:
        for lab, theory, kind in {link for entry in shape for link in entry[4]}:
            if kind == "one_beside_pair":
                short, long, need_all = lab, theory, False
                if shape[theory][1] != 2:
                    continue
            else:
                short, long = (lab, theory) if shape[lab][1] <= shape[theory][1] else (theory, lab)
                need_all = not shape[short][2]
            near = [p for p, b in self.bit.items() if placed[short] & b and self.next_to[p] & placed[long]]
            needed = bin(placed[short]).count("1") if need_all else 1
            if len(near) < needed:
                return False
        return True

    def teacher_counts(self, rule: cpm.TeacherRule, open_periods: set[int]) -> set[int] | None:
        """Class counts a teacher can have on a day, or None when every count works."""
        if rule.max_gap is None and not rule.two_consecutive:
            return None
        grid = [p for p in self.problem.topology.regular_pidx]
        usable = [k for k, p in enumerate(grid) if p in open_periods]
        found = {0}
        for size in range(1, len(usable) + 1):
            for used in itertools.combinations(usable, size):
                if rule.two_consecutive:
                    if size != 2 or not self.next_to[grid[used[0]]] & self.bit[grid[used[1]]]:
                        continue
                elif any(b - a - 1 > rule.max_gap for a, b in zip(used, used[1:])):
                    continue
                found.add(size)
                break
        return None if found == set(range(len(usable) + 1)) else found


# ── Step 1: day plan ─────────────────────────────────────────────────────────


def _day_plan(
    problem: Problem,
    level: _Level,
    *,
    seed: int,
    limit_s: float,
    runtime: dict[str, int],
    allow_online: bool,
    online_total: int | None = None,
    minimize_online: bool = False,
    optimize: bool = True,
    hint: _Plan | None = None,
    skip_rules: frozenset[str] = frozenset(),
    shapes: _DayShapes | None = None,
    half_days: frozenset[int] | None = None,
    kept_days: frozenset[int] = frozenset(),
    overflow: dict[str, int] | None = None,
    minimize_overflow: bool = False,
    fewest_released: bool = False,
    improve_only: bool = False,
    release_cap: float | None = None,
) -> tuple[int, _Plan | None, float | None]:
    """Solve the weekly distribution of classes over days. Every rule here is necessary.

    `fewest_released` looks only at the preferences a looser level may give up, so an
    objective of 0 means that all of them are kept. `release_cap` never gives up more.
    """
    model = cp_model.CpModel()
    D = range(len(problem.days))
    y: dict[tuple[int, int], Any] = {}
    online: dict[tuple[int, int], Any] = {}
    block: dict[tuple[int, int], Any] = {}
    penalties: list[Any] = []
    releases: list[Any] = []  # preferences given up at a looser level
    classes_by_day = {di: room_classes(problem, di) for di in D}

    for item in problem.items:
        total: list[Any] = []
        for di in D:
            periods = item.slots.get(di, ())
            most = min(item.max_per_day, len(periods))
            if item.avoid.get(di, 0) > level.avoid_up_to and "avoid" not in skip_rules:
                most = 0
            if item.pattern == PAIR and item.count == 2:
                ok = most == 2 and _pair_starts(problem, item, di, classes_by_day[di])
                b = model.NewBoolVar("") if ok else 0
                block[item.index, di] = b
                y[item.index, di] = 2 * b
            else:
                if item.pattern == TWO_PLUS_ONE:
                    ok = most == 2 and _pair_starts(problem, item, di, classes_by_day[di])
                    if not ok:
                        most = min(most, 1)
                    b = model.NewBoolVar("") if ok else 0
                    block[item.index, di] = b
                var = model.NewIntVar(0, most, "") if most else 0
                y[item.index, di] = var
                if item.pattern == TWO_PLUS_ONE and most == 2:
                    model.Add(var == 2).OnlyEnforceIf(b)
                    model.Add(var <= 1).OnlyEnforceIf(b.Not())
            total.append(y[item.index, di])
            can_online = allow_online and not item.is_lab and item.online_slots.get(di)
            online[item.index, di] = model.NewBoolVar("") if can_online else 0
            if can_online:
                total.append(online[item.index, di])
                if item.pattern != FREE:
                    model.Add(y[item.index, di] + online[item.index, di] <= item.max_per_day)
        model.Add(sum(total) == item.count)
        if item.pattern == TWO_PLUS_ONE:
            blocks = sum(block[item.index, di] for di in D)
            if item.pattern_required and "pairs" not in skip_rules:
                model.Add(blocks == 1)
            else:
                model.Add(blocks <= 1)
                penalties.append(W_PAIR_MISSED * (1 - blocks))

    # Rooms: the day's classes must fit the open room hours of the rooms allowed.
    if "rooms" not in skip_rules:
        for di in D:
            classes = classes_by_day[di]
            for source, periods in ((y, problem.daytime), (online, problem.online)):
                capacity = {
                    c: len(rc.rooms) * len(rc.open_periods & set(periods)) for c, rc in enumerate(classes)
                }
                demand: dict[frozenset[int], list[Any]] = defaultdict(list)
                for item in problem.items:
                    term = source[item.index, di]
                    if isinstance(term, int):
                        continue
                    kind = frozenset(c for c, rc in enumerate(classes) if item.index in rc.items)
                    demand[kind].append(term)
                _capacity_rows(model, demand, capacity, 400)

    if not skip_rules & {"rooms", "friday", "lab_beside", "shapes"}:
        for di in D:
            if half_days is None or di in half_days:
                _split_in_halves(model, problem, di, y, block, classes_by_day[di])
    if not skip_rules & {"rooms", "shapes"}:
        for di in D:
            _first_and_last_slots(model, problem, di, y, classes_by_day[di])

    # Teachers.
    online_on = any(not isinstance(v, int) for v in online.values())
    teacher_terms: dict[tuple[str, int], list[Any]] = defaultdict(list)
    teacher_open: dict[tuple[str, int], set[int]] = defaultdict(set)
    for item in problem.items:
        for di in D:
            count = y[item.index, di] + online[item.index, di]
            periods = {*item.slots.get(di, ()), *item.online_slots.get(di, ())}
            for t in item.teachers:
                teacher_terms[t, di].append(count)
                teacher_open[t, di] |= periods
    for t, rule in problem.teachers.items():
        active = []
        on_day: dict[int, Any] = {}
        short_days = []
        for di in D:
            terms = [v for v in teacher_terms.get((t, di), []) if not isinstance(v, int) or v]
            if not terms:
                continue
            cap = len(teacher_open[t, di])
            most = rule.most_on(di)
            if most is not None and "teacher_daily" not in skip_rules:
                cap = min(cap, most)
            on = model.NewBoolVar("")
            model.Add(sum(terms) <= cap * on)
            model.Add(sum(terms) >= on)
            active.append(on)
            on_day[di] = on
            booked = rule.booked.get(di, 0)
            if rule.daily_min - booked > 1 and "teacher_min" not in skip_rules:
                short_days.append(_daily_minimum(model, sum(terms), on, rule.daily_min - booked))
            if shapes is not None and not online_on and "teacher_daily" not in skip_rules:
                works = shapes.teacher_counts(rule, teacher_open[t, di])
                if works is not None:
                    model.AddLinearExpressionInDomain(sum(terms), cp_model.Domain.FromValues(sorted(works)))
            if rule.daily_target is not None and cap + booked > rule.daily_target:
                over = model.NewIntVar(0, cap + booked, "")
                model.Add(over >= sum(terms) + booked * on - rule.daily_target)
                penalties.append(W_DAILY_OVER // 5 * over)
            if rule.two_consecutive and "adjunct_pair" not in skip_rules:
                model.Add(sum(terms) >= 2 * on)
        if active and "teacher_days" not in skip_rules:
            model.Add(sum(active) <= rule.max_days)
        if "days_off_pair" not in skip_rules:
            two_days_off_in_a_row(model, rule.off_pairs, on_day)
        if short_days:
            model.Add(sum(short_days) <= teacher_need(problem, t).short_days)
        if problem.scatter_penalty and rule.employment_type == "adjunct" and on_day:
            penalties.append(W_SCATTERED_DAYS_OFF * _blocks_of_days_off(model, [on_day.get(di, 0) for di in D]))
        if active and rule.target_days is not None and rule.target_days < rule.max_days:
            extra = model.NewIntVar(0, len(problem.days), "")
            model.Add(extra >= sum(active) - rule.target_days)
            penalties.append(W_EXTRA_TEACHING_DAY * extra)

    inside, extra_outside = _inside_preferred(
        model, problem, y, overflow, kept_days, hint, free_overflow=minimize_overflow
    )

    # Sections.
    section_active: dict[tuple[cpm.Group, int], Any] = {}
    for group, rule in problem.sections.items():
        for di in D:
            dt = [y[i, di] for i in rule.items if not isinstance(y[i, di], int) or y[i, di]]
            on_terms = [online[i, di] for i in rule.items if not isinstance(online[i, di], int)]
            if not dt and not on_terms:
                section_active[group, di] = 0
                continue
            active = model.NewBoolVar("")
            section_active[group, di] = active
            ceiling = len(problem.topology.day_teachable_pidx.get(di, []))
            if "friday" not in skip_rules:
                ceiling = min(ceiling, problem.slots_for_section(di))
            if rule.hard_max is not None:
                ceiling = min(ceiling, rule.hard_max)
            if level.use_targets and rule.target_max is not None:
                ceiling = min(ceiling, rule.target_max)
            most = ceiling + (len(problem.online) if on_terms else 0)
            if rule.hard_max is not None:
                most = min(most, rule.hard_max)
            if di == problem.friday and "friday" not in skip_rules:
                friday_cap = problem.friday_max if level.full_friday else problem.friday_preferred
                ceiling, most = min(ceiling, friday_cap), min(most, friday_cap)
                _friday_size(model, problem, sum(dt) + sum(on_terms), most, penalties, releases)
            model.Add(sum(dt) <= ceiling * active)
            model.Add(sum(dt) + sum(on_terms) <= most * active)
            model.Add(sum(dt) + sum(on_terms) >= active)
            if rule.minimum > 1 and "section_min" not in skip_rules:
                if on_terms:
                    day_on = model.NewBoolVar("")
                    model.Add(sum(dt) <= ceiling * day_on)
                    model.Add(sum(dt) >= rule.minimum * day_on)
                else:
                    model.Add(sum(dt) >= rule.minimum * active)
            if rule.target_max is not None and ceiling > rule.target_max:
                over = model.NewIntVar(0, ceiling, "")
                model.Add(over >= sum(dt) - rule.target_max)
                releases.append(W_OVER_TARGET * over)
            if shapes is not None and not on_terms and not skip_rules & SHAPE_RULES:
                _rule_out_impossible_days(model, problem, shapes, rule, di, y, ceiling)
        week = [section_active[group, di] for di in D]
        _section_week(model, problem, rule, week, level, releases, skip_rules)

    for members in problem.guest_groups.values():
        for di in D:
            terms = [y[i, di] for i in members if not isinstance(y[i, di], int)]
            open_periods = {p for i in members for p in problem.items[i].slots.get(di, ())}
            if len(terms) > 1:
                model.Add(sum(terms) <= len(open_periods))

    _batch_fairness(model, problem, {g: [section_active[g, di] for di in D] for g in problem.sections}, skip_rules)

    # Labs beside their theory.
    if "lab_beside" not in skip_rules:
        for link in problem.links:
            lab, theory = problem.items[link.lab], problem.items[link.theory]
            for di in D:
                ly, ty = y[lab.index, di], y[theory.index, di]
                if link.kind == "one_beside_pair":
                    if not isinstance(block[theory.index, di], int):
                        model.Add(ly >= block[theory.index, di])
                    continue
                short, long = (ly, ty) if lab.count <= theory.count else (ty, ly)
                cap = min(lab, theory, key=lambda it: it.count).max_per_day
                if not isinstance(short, int):
                    model.Add(short <= cap * long)
                if lab.count == theory.count and lab.max_per_day == theory.max_per_day == 1:
                    model.Add(ly == ty)

    # Days to avoid, in the committee's order, and the Friday load.
    friday_weight = pc.effective_friday_penalty_weight(problem.cfg)
    for item in problem.items:
        for di in D:
            count = y[item.index, di]
            if isinstance(count, int):
                continue
            rank = item.avoid.get(di)
            if rank is not None and level.avoid_up_to >= rank:
                releases.append(W_AVOIDED_DAY * min(rank, 10) * count)
            if friday_weight and problem.days[di].strip().casefold() == "friday":
                penalties.append(max(1, friday_weight // 5) * count)

    online_terms = [v for v in online.values() if not isinstance(v, int)]
    if online_terms:
        if online_total is not None:
            model.Add(sum(online_terms) == online_total)
        if minimize_online:
            # Fewest online classes first; among equals, the configured courses go first.
            weight = len(online_terms) + 1
            objective = [
                (weight + problem.items[i].online_rank) * v
                for (i, _d), v in online.items()
                if not isinstance(v, int)
            ]
            model.Minimize(sum(objective))
            optimize = False
        elif online_total is not None:
            penalties += [
                50 * problem.items[i].online_rank * v for (i, _d), v in online.items() if not isinstance(v, int)
            ]
    if minimize_overflow:
        model.Minimize(sum(extra_outside.values()))
        optimize = False
    if release_cap is not None and releases:
        model.Add(sum(releases) <= math.ceil(release_cap))
    if not fewest_released:
        penalties += releases
    if optimize and (penalties or fewest_released):
        model.Minimize(sum(releases if fewest_released else penalties))
    if hint is not None and kept_days:
        for source, kept in ((y, hint.daytime), (online, hint.online)):
            for (i, di), var in source.items():
                if di in kept_days and not isinstance(var, int):
                    model.Add(var == kept.get((i, di), 0))
    if hint is not None and optimize:
        for (i, di), var in block.items():
            if not isinstance(var, int):
                model.AddHint(var, int(hint.daytime.get((i, di), 0) == 2))
        for (i, di), var in y.items():
            double_only = problem.items[i].pattern == PAIR and problem.items[i].count == 2
            if not isinstance(var, int) and not double_only:
                model.AddHint(var, hint.daytime.get((i, di), 0))
        for (i, di), var in online.items():
            if not isinstance(var, int):
                model.AddHint(var, hint.online.get((i, di), 0))
        improve_only = _complete_hint(model, limit_s, seed, runtime)

    solver = cp_model.CpSolver()
    _configure(solver, limit_s, seed, runtime, improve_only=improve_only)
    watcher = _StopAfter(limit_s * 0.35) if optimize else None
    status = solver.Solve(model, watcher) if watcher else solver.Solve(model)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return status, None, None
    value = lambda v: v if isinstance(v, int) else int(solver.Value(v))  # noqa: E731
    plan = _Plan(
        daytime={k: n for k, v in y.items() if (n := value(v))},
        online={k: n for k, v in online.items() if (n := value(v))},
        inside={k: n for k, v in inside.items() if (n := value(v))},
    )
    if minimize_overflow and overflow is not None:
        overflow.update({t: n for t, v in extra_outside.items() if (n := value(v))})
    return status, plan, solver.ObjectiveValue() if model.HasObjective() else None


#: Skipping one of these also skips the exact day shapes, which contain it.
SHAPE_RULES = frozenset({"shapes", "section_min", "friday", "lab_beside", "pairs"})


def _daily_minimum(model: cp_model.CpModel, classes: Any, on: Any, least: int) -> Any:
    """At least `least` classes when the teacher teaches; the returned variable marks a short day."""
    short = model.NewBoolVar("")
    model.Add(classes >= least * on - (least - 1) * short)
    return short


def _blocks_of_days_off(model: cp_model.CpModel, week: list[Any]) -> Any:
    """Separate runs of free days in a repeating week, minus the one that is always there (FAC-12)."""
    starts = []
    for today, tomorrow in zip(week, [*week[1:], week[0]]):
        if isinstance(tomorrow, int) and not tomorrow:
            continue
        begins = model.NewBoolVar("")
        model.Add(begins >= tomorrow - today)
        starts.append(begins)
    return sum(starts) - 1


def _inside_preferred(
    model: cp_model.CpModel,
    problem: Problem,
    y: dict[tuple[int, int], Any],
    overflow: dict[str, int] | None,
    kept_days: frozenset[int],
    hint: _Plan | None,
    *,
    free_overflow: bool,
) -> tuple[dict[tuple[str, int], Any], dict[str, Any]]:
    """FAC-05: fill preferred slots first; only classes proven not to fit go elsewhere.

    Returns the classes inside per teacher and day, and the overflow beyond what
    the teacher's own week already makes necessary.
    """
    inside: dict[tuple[str, int], Any] = {}
    extra: dict[str, Any] = {}
    for t, rule in problem.teachers.items():
        if not rule.preferred:
            continue
        for di in range(len(problem.days)):
            green = {p for d, p in rule.preferred if d == di}
            usable: set[int] = set()
            parts: list[Any] = []
            for item in problem.items:
                if t not in item.teachers or isinstance(y[item.index, di], int):
                    continue
                count, slots = y[item.index, di], set(item.slots.get(di, ()))
                if not slots & green:
                    continue
                usable |= slots & green
                if slots <= green:
                    parts.append(count)
                    continue
                part = model.NewIntVar(0, min(item.max_per_day, len(slots & green)), "")
                model.Add(part <= count)
                parts.append(part)
            if not parts:
                continue
            total = model.NewIntVar(0, len(usable), "")
            model.Add(total == sum(parts))
            inside[t, di] = total
            if di in kept_days and hint is not None:
                model.Add(total == hint.inside.get((t, di), 0))
        allowed = teacher_need(problem, t).outside + (overflow or {}).get(t, 0)
        if free_overflow:
            extra[t] = model.NewIntVar(0, rule.load, "")
            allowed = allowed + extra[t]
        model.Add(sum(v for (name, _di), v in inside.items() if name == t) >= rule.load - allowed)
    return inside, extra


def _first_and_last_slots(
    model: cp_model.CpModel,
    problem: Problem,
    di: int,
    y: dict[tuple[int, int], Any],
    classes: list[_RoomClass],
) -> None:
    """A nearly full day needs enough sections to fill both its first and last slots.

    The longest allowed day of a section is shorter than the timetable day, so no
    section can use both ends. When rooms are almost all needed, that decides
    whether the day can work at all.
    """
    grid = problem.topology.day_grid_pidx[di]
    by_group: dict[cpm.Group, list[int]] = defaultdict(list)
    for item in problem.items:
        if item.groups and not isinstance(y[item.index, di], int):
            by_group[item.groups[0]].append(item.index)
    spans = {g: problem.sections[g].hard_max for g in by_group}
    longest = max((s for s in spans.values() if s is not None), default=None)
    if longest is None or any(s is None for s in spans.values()):
        return
    spill = len(grid) - longest
    if spill <= 0 or 2 * spill > len(grid):
        return
    ends = {*grid[:spill], *grid[-spill:]}
    kind = {
        i: frozenset(c for c, rc in enumerate(classes) if i in rc.items) for idx in by_group.values() for i in idx
    }
    demand: dict[frozenset[int], list[Any]] = defaultdict(list)
    for indexes in by_group.values():
        at_ends = []
        for k in sorted({kind[i] for i in indexes}, key=sorted):
            count = sum(y[i, di] for i in indexes if kind[i] == k)
            part = model.NewBoolVar("") if spill == 1 else model.NewIntVar(0, spill, "")
            model.Add(part <= count)
            at_ends.append(part)
            demand[k].append(count - part)
        if len(at_ends) > 1:
            model.Add(sum(at_ends) <= spill)
    middle = set(grid) - ends
    capacity = {c: len(rc.rooms) * len(rc.open_periods & middle) for c, rc in enumerate(classes)}
    _capacity_rows(model, demand, capacity, 400)


def _split_in_halves(
    model: cp_model.CpModel,
    problem: Problem,
    di: int,
    y: dict[tuple[int, int], Any],
    block: dict[tuple[int, int], Any],
    classes: list[_RoomClass],
) -> None:
    """Split the day's counts in two, so each half has rooms and teachers.

    The split is at the break, and on a Friday at the Jummah slot, where a section
    also keeps all its classes on one side (CAL-07).

    Every row is implied by the exact day model; it only stops the plan from
    asking for, say, more morning classes than there are morning room slots.
    """
    topo = problem.topology
    before, after = set(topo.pre_break_pidx.get(di, ())), set(topo.post_break_pidx.get(di, ()))
    one_side = problem.friday == di and problem.friday_sides is not None and all(problem.friday_sides)
    if one_side:
        before, after = (set(side) for side in problem.friday_sides)
    if not before or not after:
        return
    morning: dict[int, Any] = {}
    for item in problem.items:
        count = y[item.index, di]
        if isinstance(count, int):
            continue
        slots = set(item.slots.get(di, ()))
        early, late = len(slots & before), len(slots & after)
        if not late:
            morning[item.index] = count
        elif not early:
            morning[item.index] = 0
        else:
            part = model.NewIntVar(0, min(item.max_per_day, early), "")
            model.Add(part <= count)
            model.Add(count - part <= late)
            morning[item.index] = part
            pair = block.get((item.index, di), 0)
            if not isinstance(pair, int) and not item.break_crossing_ok:
                early_pair = model.NewBoolVar("")
                model.Add(part == 2 * early_pair).OnlyEnforceIf(pair)

    for half, take in ((before, lambda i: morning[i]), (after, lambda i: y[i, di] - morning[i])):
        demand: dict[frozenset[int], list[Any]] = defaultdict(list)
        teaching: dict[str, list[int]] = defaultdict(list)
        for i in morning:
            item = problem.items[i]
            for t in item.teachers:
                teaching[t].append(i)
            demand[frozenset(c for c, rc in enumerate(classes) if i in rc.items)].append(take(i))
        capacity = {c: len(rc.rooms) * len(rc.open_periods & half) for c, rc in enumerate(classes)}
        _capacity_rows(model, demand, capacity, 400)
        for indexes in teaching.values():
            if len(indexes) > 1:
                open_slots = {p for i in indexes for p in problem.items[i].slots.get(di, ())} & half
                model.Add(sum(take(i) for i in indexes) <= len(open_slots))

    for link in problem.links:
        if link.kind != "beside" or link.lab not in morning or link.theory not in morning:
            continue
        lab, theory = problem.items[link.lab], problem.items[link.theory]
        short, long = (lab, theory) if lab.count <= theory.count else (theory, lab)
        if short.max_per_day == 1:
            for take in (lambda i: morning[i], lambda i: y[i, di] - morning[i]):
                model.Add(take(short.index) <= take(long.index))

    for rule in problem.sections.values():
        mine = [i for i in rule.items if i in morning]
        if not mine:
            continue
        early_sum = sum(morning[i] for i in mine)
        late_sum = sum(y[i, di] - morning[i] for i in mine)
        if one_side:
            early = model.NewBoolVar("")
            model.Add(early_sum <= len(before) * early)
            model.Add(late_sum <= len(after) * (1 - early))
        else:
            model.Add(early_sum <= len(before))
            model.Add(late_sum <= len(after))


def _rule_out_impossible_days(
    model: cp_model.CpModel,
    problem: Problem,
    shapes: _DayShapes,
    rule: cpm.SectionRule,
    di: int,
    y: dict[tuple[int, int], Any],
    ceiling: int,
) -> None:
    """Forbid class combinations that cannot be arranged in the section's real slots."""
    indexes = [i for i in rule.items if not isinstance(y[i, di], int)]
    choices = [
        (0, 2) if problem.items[i].pattern == PAIR and problem.items[i].count == 2
        else range(min(problem.items[i].max_per_day, len(problem.items[i].slots.get(di, ()))) + 1)
        for i in indexes
    ]
    present = set(indexes)
    linked = [
        (link, problem.items[link.lab], problem.items[link.theory])
        for link in problem.links
        if link.lab in present or link.theory in present
        if rule.group in problem.items[link.lab].groups
    ]
    forbidden = []
    for combo in itertools.product(*choices):
        total = sum(combo)
        if total < max(1, rule.minimum) or total > ceiling:
            continue
        counts = {i: n for i, n in zip(indexes, combo) if n}
        skip = False
        for link, lab, theory in linked:
            ln, tn = counts.get(link.lab, 0), counts.get(link.theory, 0)
            if link.kind == "one_beside_pair":
                skip |= tn == 2 and not ln
            else:
                skip |= bool(ln and not tn) if lab.count <= theory.count else bool(tn and not ln)
        if skip:
            continue  # already excluded by the lab rows
        if not shapes.possible(rule, di, counts):
            forbidden.append(combo)
    if forbidden:
        model.AddForbiddenAssignments([y[i, di] for i in indexes], forbidden)


class _StopAfter(cp_model.CpSolverSolutionCallback):
    """Stop improving once the objective has not moved for `patience_s` seconds."""

    def __init__(self, patience_s: float) -> None:
        super().__init__()
        self.patience_s = patience_s
        self.first: float | None = None
        self.last = time.monotonic()
        self.best: float | None = None

    def on_solution_callback(self) -> None:
        now = time.monotonic()
        if self.first is None:
            self.first = now
        if self.best is None or self.ObjectiveValue() < self.best - 1e-6:
            if self.best is not None and now - self.first > self.patience_s:
                self.StopSearch()
            self.best, self.last = self.ObjectiveValue(), now


def _pair_starts(
    problem: Problem, item: Item, di: int, classes: list[_RoomClass]
) -> list[tuple[int, int, list[int]]]:
    """`(first, second, room classes)` for every back-to-back start open to the item."""
    open_periods = set(item.slots.get(di, ()))
    pairs = list(problem.topology.non_break_adj_pairs.get(di, []))
    if item.break_crossing_ok:
        pairs += problem.topology.break_adj_pairs.get(di, [])
    out = []
    for a, b in pairs:
        if a not in open_periods or b not in open_periods:
            continue
        usable = [
            c for c, rc in enumerate(classes) if item.index in rc.items and {a, b} <= rc.open_periods
        ]
        if usable:
            out.append((a, b, usable))
    return out


def _section_week(
    model: cp_model.CpModel,
    problem: Problem,
    rule: cpm.SectionRule,
    week: list[Any],
    level: _Level,
    penalties: list[Any],
    skip_rules: frozenset[str] = frozenset(),
) -> None:
    """Weekend, override and day-count rules over `week` (variables or 0/1 constants)."""
    total = sum(week)
    if "section_days" not in skip_rules:
        most = rule.max_days
        if level.use_targets and rule.target_days is not None:
            most = min(most, rule.target_days)
        if most < len(week):
            model.Add(total <= most)
        if rule.target_days is not None and rule.target_days < most:
            extra = model.NewIntVar(0, len(week), "")
            model.Add(extra >= total - rule.target_days)
            penalties.append(W_OVER_DAY_TARGET * extra)
    if "weekend" in skip_rules:
        return
    if rule.weekend is not None:
        for di in rule.weekend:
            model.Add(week[di] == 0)
    elif rule.needs_weekend:
        starts = [model.NewBoolVar("") for _ in range(7)]
        model.AddExactlyOne(starts)
        for k, start in enumerate(starts):
            model.Add(week[k] + start <= 1)
            model.Add(week[(k + 1) % 7] + start <= 1)


def _batch_fairness(
    model: cp_model.CpModel,
    problem: Problem,
    weeks: dict[cpm.Group, list[Any]],
    skip_rules: frozenset[str] = frozenset(),
) -> None:
    if problem.batch_spread is None or "fairness" in skip_rules:
        return
    by_batch: dict[str, list[cpm.Group]] = defaultdict(list)
    for group, rule in problem.sections.items():
        if rule.in_spread:
            by_batch[group[0]].append(group)
    for groups in by_batch.values():
        if len(groups) < 2:
            continue
        low = model.NewIntVar(0, 7, "")
        for group in groups:
            model.Add(sum(weeks[group]) >= low)
            model.Add(sum(weeks[group]) <= low + problem.batch_spread)


# ── Steps 2–4: exact slots and rooms ─────────────────────────────────────────


@dataclass
class _SlotResult:
    status: int
    placements: dict[int, list[Placement]] | None = None
    objective: float | None = None


def _complete_hint(model: cp_model.CpModel, limit_s: float, seed: int, runtime: dict[str, int]) -> bool:
    """Extend a hint for the main variables to every variable, so improving starts at once."""
    solver = cp_model.CpSolver()
    _configure(solver, limit_s, seed, runtime)
    solver.parameters.fix_variables_to_their_hinted_value = True
    if solver.Solve(model) not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return False
    values = list(solver.ResponseProto().solution)
    model.ClearHints()
    for index, value in enumerate(values):
        model.AddHint(model.GetIntVarFromProtoIndex(index), value)
    return True


def _solve_slots(
    problem: Problem,
    free_days: list[int],
    fixed: dict[int, list[Placement]],
    *,
    level: _Level,
    limit_s: float,
    seed: int,
    runtime: dict[str, int],
    plan: _Plan | None = None,
    online_total: int = 0,
    overflow: dict[str, int] | None = None,
    hint: dict[int, list[Placement]] | None = None,
    polish: bool = False,
    exact_rooms: bool = False,
    shapes: _DayShapes | None = None,
) -> _SlotResult:
    """Place every class of `free_days`.

    With `plan`, each item's daily count is taken from the plan (one day at a
    time). Without it, the free days are solved together and may exchange
    classes, while `fixed` days stay exactly as they are.
    """
    topo = problem.topology
    model = cp_model.CpModel()
    u: dict[tuple[int, int, int], Any] = {}
    starts: dict[tuple[int, int, int], dict[int, Any]] = {}
    classes_by_day = {di: room_classes(problem, di, exact_rooms=exact_rooms) for di in free_days}
    penalties: list[Any] = []
    feasible = True

    fixed_count: dict[int, int] = defaultdict(int)
    fixed_blocks: dict[int, int] = defaultdict(int)
    fixed_online = 0
    for di, placements in fixed.items():
        day_count: dict[int, int] = defaultdict(int)
        for i, p, _room in placements:
            fixed_count[i] += 1
            day_count[i] += 1
            fixed_online += p in problem.online
        for i, n in day_count.items():
            fixed_blocks[i] += n == 2 and problem.items[i].pattern in (PAIR, TWO_PLUS_ONE)

    for item in problem.items:
        week: list[Any] = []
        blocks: list[Any] = []
        for di in free_days:
            want, want_online = plan.on_day(item.index, di) if plan is not None else (None, None)
            if want == 0 and want_online == 0:
                continue
            daytime = item.slots.get(di, ())
            if plan is None and item.avoid.get(di, 0) > level.avoid_up_to:
                daytime = ()
            if want == 0:
                daytime = ()
            evening = item.online_slots.get(di, ()) if problem.online and want_online != 0 else ()
            day_vars = []
            for p in daytime:
                u[item.index, di, p] = model.NewBoolVar("")
                day_vars.append(u[item.index, di, p])
            evening_vars = []
            for p in evening:
                u[item.index, di, p] = model.NewBoolVar("")
                evening_vars.append(u[item.index, di, p])
            count = sum(day_vars)
            if want is not None:
                if want and not day_vars or want_online and not evening_vars:
                    feasible = False
                    break
                if day_vars:
                    model.Add(count == want)
                if evening_vars:
                    model.Add(sum(evening_vars) == want_online)
            elif day_vars or evening_vars:
                model.Add(count + sum(evening_vars) <= item.max_per_day)
            week += day_vars + evening_vars
            if item.pattern in (PAIR, TWO_PLUS_ONE) and item.count >= 2 and day_vars and want != 1:
                options = _pair_starts(problem, item, di, classes_by_day[di]) if daytime else []
                cover: dict[int, list[Any]] = defaultdict(list)
                day_starts = []
                for a, b, usable in options:
                    if (item.index, di, a) not in u or (item.index, di, b) not in u:
                        continue
                    chosen = {c: model.NewBoolVar("") for c in (usable or [-1])}
                    starts[item.index, di, a] = chosen
                    for var in chosen.values():
                        day_starts.append(var)
                        cover[a].append(var)
                        cover[b].append(var)
                day_block = sum(day_starts)
                if day_starts:
                    model.Add(day_block <= 1)
                blocks.append(day_block)
                if item.pattern == PAIR and item.count == 2:
                    for p in daytime:
                        model.Add(u[item.index, di, p] == sum(cover[p]))
                else:
                    for p in daytime:
                        model.Add(u[item.index, di, p] >= sum(cover[p]))
                    model.Add(count <= 1 + day_block)
                    model.Add(count >= 2 * day_block)
        if not feasible:
            break
        if plan is None:
            model.Add(sum(week) == item.count - fixed_count[item.index])
            if item.pattern == TWO_PLUS_ONE:
                done = fixed_blocks[item.index]
                if item.pattern_required:
                    model.Add(sum(blocks) == 1 - done)
                elif not done:
                    model.Add(sum(blocks) <= 1)
                    penalties.append(W_PAIR_MISSED * (1 - sum(blocks)))
                else:
                    model.Add(sum(blocks) == 0)
    if not feasible:
        return _SlotResult(cp_model.INFEASIBLE)

    if plan is None and problem.online:
        evening_all = [v for (_i, _d, p), v in u.items() if p in problem.online]
        model.Add(sum(evening_all) == online_total - fixed_online)

    by_slot: dict[tuple[int, int], list[int]] = defaultdict(list)
    for i, di, p in u:
        by_slot[di, p].append(i)

    # Rooms, exactly: pairs take one class for both slots, singles share what is left.
    for di in free_days:
        classes = classes_by_day[di]
        pair_use: dict[tuple[int, int], list[Any]] = defaultdict(list)
        covered: dict[tuple[int, int], list[Any]] = defaultdict(list)
        for (i, d, a), chosen in starts.items():
            if d != di:
                continue
            b = next(q for x, q, _ in _pair_starts(problem, problem.items[i], di, classes) if x == a)
            for c, var in chosen.items():
                for p in (a, b):
                    covered[i, p].append(var)
                    if c >= 0:
                        pair_use[c, p].append(var)
        for p in problem.pidx:
            demand: dict[frozenset[int], list[Any]] = defaultdict(list)
            for i in by_slot.get((di, p), ()):
                item = problem.items[i]
                kind = frozenset(
                    c for c, rc in enumerate(classes) if i in rc.items and p in rc.open_periods
                )
                demand[kind].append(u[i, di, p] - sum(covered.get((i, p), [])))
            capacity = {}
            for c, rc in enumerate(classes):
                room_count = len(rc.rooms) if p in rc.open_periods else 0
                used = pair_use.get((c, p), [])
                capacity[c] = room_count - sum(used)
                if used:
                    model.Add(sum(used) <= room_count)
            _capacity_rows(model, demand, capacity, 60)
            if polish and p not in problem.online:
                _prefer_classrooms(model, problem, di, p, by_slot, u, penalties)

    _teacher_rows(model, problem, free_days, fixed, u, plan, overflow or {}, penalties, polish)
    _section_rows(model, problem, shapes or _DayShapes(problem), free_days, fixed, u, plan, level, penalties, polish)
    _link_rows(model, problem, free_days, u, starts)
    if polish:
        _slot_preferences(problem, u, penalties)

    if hint:
        for (i, di, p), var in u.items():
            model.AddHint(var, 1 if any(x[0] == i and x[1] == p for x in hint.get(di, ())) else 0)
    if polish and penalties:
        model.Minimize(sum(penalties))

    solver = cp_model.CpSolver()
    ready = polish and bool(hint) and _complete_hint(model, limit_s, seed, runtime)
    _configure(solver, limit_s, seed, runtime, improve_only=ready)
    status = solver.Solve(model)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return _SlotResult(status)

    placements: dict[int, list[Placement]] = {}
    for di in free_days:
        placed = [(i, p) for (i, d, p), var in u.items() if d == di and solver.Value(var)]
        pair_class = {
            (i, a): c
            for (i, d, a), chosen in starts.items()
            if d == di
            for c, var in chosen.items()
            if solver.Value(var)
        }
        placements[di] = _name_rooms(problem, di, classes_by_day[di], placed, pair_class)
    return _SlotResult(status, placements, solver.ObjectiveValue() if model.HasObjective() else None)


def _prefer_classrooms(model, problem, di, p, by_slot, u, penalties) -> None:
    """Keep theory in classrooms while any is free (RM-06)."""
    labs = set(problem.cfg["cse_lab_rooms"])
    theory = [
        u[i, di, p]
        for i in by_slot.get((di, p), ())
        if not problem.items[i].is_lab and set(problem.items[i].rooms) & labs
    ]
    if not theory:
        return
    classrooms = sum(
        1 for r in problem.cfg["theory_rooms"] if p in problem.room_open.get(r, {}).get(di, ())
    )
    strict = [
        u[i, di, p]
        for i in by_slot.get((di, p), ())
        if not problem.items[i].is_lab
        and not problem.items[i].is_service
        and not set(problem.items[i].rooms) & labs
    ]
    over = model.NewIntVar(0, len(labs), "")
    model.Add(over >= sum(theory) + sum(strict) - classrooms)
    penalties.append(W_LAB_OVERFLOW * over)


def _window_gap(model, occ: list[Any], longest_gap: int) -> None:
    """Forbid more than `longest_gap` empty slots between two used ones."""
    empty = longest_gap + 1
    n = len(occ)
    for i in range(n):
        if isinstance(occ[i], int) and not occ[i]:
            continue
        for j in range(i + empty + 1, n):
            if isinstance(occ[j], int) and not occ[j]:
                continue
            for k in range(i + 1, j - empty + 1):
                model.Add(occ[i] + occ[j] - sum(occ[k : k + empty]) <= 1)


def _teacher_rows(model, problem, free_days, fixed, u, plan, overflow, penalties, polish) -> None:
    taught: dict[str, list[int]] = defaultdict(list)
    for item in problem.items:
        for t in item.teachers:
            taught[t].append(item.index)
    fixed_load: dict[str, dict[int, int]] = defaultdict(lambda: defaultdict(int))
    fixed_inside: dict[str, int] = defaultdict(int)
    for di, placements in fixed.items():
        for i, p, _room in placements:
            for t in problem.items[i].teachers:
                fixed_load[t][di] += 1
                fixed_inside[t] += (di, p) in problem.teachers[t].preferred

    for t, indexes in taught.items():
        rule = problem.teachers[t]
        active_vars = []
        teaches: dict[int, Any] = dict.fromkeys(fixed_load[t], 1)
        short_days = []
        if rule.preferred:
            inside = {
                di: sum(u[i, di, p] for i in indexes for p in problem.pidx if (i, di, p) in u and (di, p) in rule.preferred)
                for di in free_days
            }
            if plan is None:
                outside = teacher_need(problem, t).outside + overflow.get(t, 0)
                model.Add(sum(inside.values()) >= rule.load - outside - fixed_inside[t])
            else:
                for di, count in inside.items():
                    if plan.inside.get((t, di)):
                        model.Add(count >= plan.inside[t, di])
        for di in free_days:
            occ: dict[int, Any] = {}
            for p in problem.pidx:
                terms = [u[i, di, p] for i in indexes if (i, di, p) in u]
                occ[p] = sum(terms)
                if len(terms) > 1:
                    model.Add(sum(terms) <= 1)
            day_terms = [u[i, di, p] for i in indexes for p in problem.pidx if (i, di, p) in u]
            if not day_terms:
                continue
            total = sum(day_terms)
            cap = len({p for i in indexes for p in problem.pidx if (i, di, p) in u})
            if rule.daily_max is not None:
                cap = min(cap, rule.most_on(di))
            if plan is None:
                on = model.NewBoolVar("")
                model.Add(total <= cap * on)
                model.Add(total >= on)
                active_vars.append(on)
                teaches[di] = on
                if rule.two_consecutive:
                    model.Add(total >= 2 * on)
                least = rule.daily_min - rule.booked.get(di, 0)
                if least > 1:
                    short_days.append(_daily_minimum(model, total, on, least))
            else:
                model.Add(total <= cap)
            grid = [occ[p] for p in problem.topology.regular_pidx]
            if rule.two_consecutive:
                # Back to back, on one side of the break.
                for ai, a in enumerate(problem.pidx):
                    for b in problem.pidx[ai + 1 :]:
                        if b in problem.topology.neighbors.get(a, ()):
                            continue
                        if not isinstance(occ[a], int) and not isinstance(occ[b], int):
                            model.Add(occ[a] + occ[b] <= 1)
            elif rule.max_gap is not None and rule.load > 1:
                _window_gap(model, grid, rule.max_gap)
            if not polish:
                continue
            if rule.preferred_gap is not None and rule.max_gap is not None and rule.max_gap > rule.preferred_gap:
                size = rule.preferred_gap + 1
                for i in range(len(grid) - size - 1):
                    ends = grid[i], grid[i + size + 1]
                    if any(isinstance(e, int) for e in ends):
                        continue
                    long_gap = model.NewBoolVar("")
                    model.Add(long_gap >= ends[0] + ends[1] - sum(grid[i + 1 : i + size + 1]) - 1)
                    penalties.append(W_ADJUNCT_GAP * long_gap)
            if rule.half_day:
                pre = [occ[p] for p in problem.topology.pre_break_pidx.get(di, []) if not isinstance(occ[p], int)]
                post = [occ[p] for p in problem.topology.post_break_pidx.get(di, []) if not isinstance(occ[p], int)]
                if pre and post:
                    split, morning, afternoon = (model.NewBoolVar("") for _ in range(3))
                    model.Add(sum(pre) <= len(pre) * morning)
                    model.Add(sum(post) <= len(post) * afternoon)
                    model.Add(split >= morning + afternoon - 1)
                    penalties.append(W_HALF_DAY * split)
        if plan is None and active_vars:
            model.Add(sum(active_vars) <= rule.max_days - len(fixed_load[t]))
            two_days_off_in_a_row(model, rule.off_pairs, teaches)
        if short_days:
            already = sum(n + rule.booked.get(di, 0) < rule.daily_min for di, n in fixed_load[t].items())
            model.Add(sum(short_days) <= max(0, teacher_need(problem, t).short_days - already))


def _choose_layout(model, shapes: _DayShapes, rule, di: int, occ: dict[int, Any], planned: int | None) -> None:
    """Pick one allowed set of busy slots for the section's day, with exactly the planned number of classes."""
    by_size = shapes.layouts(rule, di)
    masks = by_size.get(planned, []) if planned else [m for group in by_size.values() for m in group]
    closed = sum(shapes.bit[p] for p in shapes.bit if isinstance(occ[p], int))
    picks = [(mask, model.NewBoolVar("")) for mask in masks if not mask & closed]
    if not planned:
        picks.append((0, model.NewBoolVar("")))
    model.AddExactlyOne([var for _mask, var in picks])
    for p, bit in shapes.bit.items():
        if not isinstance(occ[p], int):
            model.Add(occ[p] == sum(var for mask, var in picks if mask & bit))


def _section_rows(model, problem, shapes, free_days, fixed, u, plan, level, penalties, polish) -> None:
    topo = problem.topology
    weeks: dict[cpm.Group, list[Any]] = {}
    fixed_active: dict[cpm.Group, set[int]] = defaultdict(set)
    for di, placements in fixed.items():
        for i, _p, _room in placements:
            for group in problem.items[i].groups:
                fixed_active[group].add(di)

    for members in problem.guest_groups.values():
        for di in free_days:
            for p in problem.pidx:
                model.AddAtMostOne([u[i, di, p] for i in members if (i, di, p) in u])

    for group, rule in problem.sections.items():
        week: list[Any] = [int(di in fixed_active[group]) for di in range(len(problem.days))]
        for di in free_days:
            occ: dict[int, Any] = {}
            for p in problem.pidx:
                terms = [u[i, di, p] for i in rule.items if (i, di, p) in u]
                occ[p] = sum(terms)
                if len(terms) > 1:
                    model.Add(sum(terms) <= 1)
            used = [v for v in occ.values() if not isinstance(v, int)]
            if not used:
                week[di] = 0
                continue
            grid = topo.day_grid_pidx[di]
            daytime = sum(occ[p] for p in grid)
            open_count = sum(1 for p in grid if not isinstance(occ[p], int))
            everything = sum(occ.values())
            if plan is None:
                active = model.NewBoolVar("")
                week[di] = active
                cap = len(used) if rule.hard_max is None else min(len(used), rule.hard_max)
                model.Add(everything <= cap * active)
                model.Add(everything >= active)
                if rule.minimum > 1 and open_count:
                    if len(used) > open_count:
                        day_on = model.NewBoolVar("")
                        model.Add(daytime <= open_count * day_on)
                        model.Add(daytime >= rule.minimum * day_on)
                    else:
                        model.Add(daytime >= rule.minimum * active)
                if rule.target_max is not None and open_count > rule.target_max:
                    over = model.NewIntVar(0, open_count, "")
                    model.Add(over >= daytime - rule.target_max)
                    penalties.append(W_OVER_TARGET * over)
            elif rule.hard_max is not None and len(used) > rule.hard_max:
                model.Add(everything <= rule.hard_max)
            # Exactly one allowed arrangement of busy slots: SEC-03, SEC-04, SEC-09, SEC-11 and CAL-07.
            planned = None if plan is None else sum(plan.daytime.get((i, di), 0) for i in rule.items)
            _choose_layout(model, shapes, rule, di, occ, planned)
            row = [occ[p] for p in grid]
            if problem.friday == di and plan is None:
                cap = problem.friday_max if level.full_friday else problem.friday_preferred
                if not rule.single_course:
                    model.Add(everything <= cap)
                _friday_size(model, problem, everything, cap, penalties)
            if polish:
                _section_compactness(model, rule, row, daytime, open_count, penalties)
        weeks[group] = week
        if plan is None:
            _section_week(model, problem, rule, week, level, penalties)
    if plan is None:
        _batch_fairness(model, problem, weeks)


def _friday_size(model, problem, total, cap: int, penalties, releases=None) -> None:
    """CAL-07: two or three Friday classes are best, then four; five is the last resort."""
    if cap > problem.friday_preferred:
        crowded = model.NewBoolVar("")
        model.Add(total <= problem.friday_preferred + (cap - problem.friday_preferred) * crowded)
        (penalties if releases is None else releases).append(W_FRIDAY_CROWDED * crowded)
    if cap > 3:
        long_day = model.NewIntVar(0, cap - 3, "")
        model.Add(long_day >= total - 3)
        penalties.append(W_FRIDAY_THIRD_PLUS * long_day)


def _section_compactness(model, rule, row, daytime, open_count, penalties) -> None:
    for size in range(1, rule.max_gap + 1):
        for i in range(len(row) - size - 1):
            first, last, middle = row[i], row[i + size + 1], row[i + 1 : i + size + 1]
            if isinstance(first, int) or isinstance(last, int):
                continue
            hole = model.NewBoolVar("")
            model.Add(hole >= first + last - sum(middle) - 1)
            blocked = all(isinstance(m, int) for m in middle)
            penalties.append((W_BLOCKED_HOLE if blocked else W_HOLE * size) * hole)
    edges = [e for e in (row[0], row[-1]) if not isinstance(e, int)]
    if edges and len(row) >= 3:
        floating = model.NewBoolVar("")
        model.Add(daytime <= open_count * (sum(edges) + floating))
        penalties.append(W_NOT_EDGE * floating)
    if rule.target_max is not None:
        ends = [
            (row[i], row[j])
            for i in range(len(row))
            for j in range(i + rule.target_max, len(row))
            if not isinstance(row[i], int) and not isinstance(row[j], int)
        ]
        if ends:
            wide = model.NewBoolVar("")
            for a, b in ends:
                model.Add(wide >= a + b - 1)
            penalties.append(W_SPAN * wide)


def _link_rows(model, problem, free_days, u, starts) -> None:
    neighbors = problem.topology.neighbors
    for link in problem.links:
        lab, theory = problem.items[link.lab], problem.items[link.theory]
        for di in free_days:
            if link.kind == "one_beside_pair":
                for a in problem.daytime:
                    chosen = starts.get((theory.index, di, a))
                    if not chosen:
                        continue
                    b = next(q for q in neighbors[a] if problem.daytime.index(q) == problem.daytime.index(a) + 1)
                    beside = [
                        u[lab.index, di, q]
                        for q in {*neighbors.get(a, ()), *neighbors.get(b, ())} - {a, b}
                        if (lab.index, di, q) in u
                    ]
                    model.Add(sum(chosen.values()) <= sum(beside))
                continue
            short, long = (lab, theory) if lab.count <= theory.count else (theory, lab)
            if short.pattern == PAIR:
                for a in problem.daytime:
                    chosen = starts.get((short.index, di, a))
                    if not chosen:
                        continue
                    b = next(
                        q for q in problem.daytime[problem.daytime.index(a) + 1 :][:1]
                    )
                    beside = [
                        u[long.index, di, q]
                        for q in {*neighbors.get(a, ()), *neighbors.get(b, ())} - {a, b}
                        if (long.index, di, q) in u
                    ]
                    model.Add(sum(chosen.values()) <= sum(beside))
                continue
            for p in problem.daytime:
                if (short.index, di, p) in u:
                    model.Add(
                        u[short.index, di, p]
                        <= sum(u[long.index, di, q] for q in neighbors.get(p, ()) if (long.index, di, q) in u)
                    )


def _slot_preferences(problem, u, penalties) -> None:
    """Soft choices of single slots: late slot, preferred and avoided slots (FAC-05)."""
    profiles = problem.cfg.get("teacher_profiles") or {}
    policy = problem.cfg.get("committee_policy")
    weight = policy.faculty_preference_weight if policy is not None else 20
    last = problem.daytime[-1]
    cost: dict[tuple[str, int, int], int] = {}
    for (i, di, p), var in u.items():
        total = W_LATE if p == last else 0
        for t in problem.items[i].teachers:
            key = (t, di, p)
            if key not in cost:
                profile = profiles.get(t) or {}
                day, meta = problem.days[di], problem.pmeta[p]
                soft = str(profile.get("preferred_slots_mode") or "soft") == "soft"
                matched = [
                    int(w.get("priority") or 1) if isinstance(w, dict) else int(getattr(w, "priority", None) or 1)
                    for w in profile.get("preferred_slots") or ()
                    if pc.slot_within_window(w, day, p, meta)
                ]
                value = 0
                if profile.get("preferred_slots") and not matched and soft:
                    value += weight
                elif matched and min(matched) > 1:
                    value += min(weight // 2, (min(matched) - 1) * max(1, weight // 5))
                if any(pc.slot_within_window(w, day, p, meta) for w in profile.get("avoided_slots") or ()):
                    value += weight
                cost[key] = value
            total += cost[key]
        if total:
            penalties.append(total * var)


def _name_rooms(
    problem: Problem,
    di: int,
    classes: list[_RoomClass],
    placed: list[tuple[int, int]],
    pair_class: dict[tuple[int, int], int],
) -> list[Placement]:
    """Give every class a named room: back-to-back classes first, then one slot at a time."""
    busy: dict[int, set[str]] = defaultdict(set)
    out: list[Placement] = []
    waiting = set(placed)
    for (i, a), c in sorted(pair_class.items(), key=lambda kv: (problem.pidx.index(kv[0][1]), kv[0][0])):
        b = problem.daytime[problem.daytime.index(a) + 1]
        if c < 0:
            continue
        options = [r for r in classes[c].rooms if r not in busy[a] and r not in busy[b]]
        room = min(options, key=lambda r: problem.items[i].rooms.index(r))
        for p in (a, b):
            busy[p].add(room)
            out.append((i, p, room))
            waiting.discard((i, p))
    by_period: dict[int, list[int]] = defaultdict(list)
    for i, p in sorted(waiting):
        by_period[p].append(i)
    for p, indexes in by_period.items():
        rooms = [r for r, opens in problem.room_open.items() if p in opens[di] and r not in busy[p]]
        chosen = _match_rooms(problem, indexes, rooms)
        for i in indexes:
            out.append((i, p, chosen[i]))
    return sorted(out, key=lambda x: (problem.pidx.index(x[1]), x[0]))


def _match_rooms(problem: Problem, indexes: list[int], rooms: list[str]) -> dict[int, str]:
    """Cheapest complete matching of one slot's classes to its free rooms."""
    column = {r: k for k, r in enumerate(rooms)}
    size = len(indexes) + len(rooms)
    assignment = linear_sum_assignment.SimpleLinearSumAssignment()
    for row, i in enumerate(indexes):
        for cost, room in enumerate(problem.items[i].rooms):
            if room in column:
                assignment.add_arc_with_cost(row, column[room], cost + 1)
    for row in range(len(indexes), size):
        for col in range(size):
            assignment.add_arc_with_cost(row, col, 0)
    for row in range(len(indexes)):
        for col in range(len(rooms), size):
            assignment.add_arc_with_cost(row, col, 100_000)
    if assignment.solve() != assignment.OPTIMAL:
        return {i: "TBA" for i in indexes}
    out = {}
    for row, i in enumerate(indexes):
        col = assignment.right_mate(row)
        out[i] = rooms[col] if col < len(rooms) else "TBA"
    return out


# ── Orchestration ────────────────────────────────────────────────────────────


@dataclass
class _State:
    """Everything needed to continue after a restart. Plain JSON in both directions."""

    seed: int = 1
    round: int = 0
    level: int = 0
    online_total: int | None = None
    #: Classes proven to need a slot outside the preferred ones because of other rules.
    overflow: dict[str, int] | None = None
    #: What the plan gives up, and whether that was proven to be the least possible.
    release_cost: float | None = None
    fewest_proven: bool = False
    plan: _Plan | None = None
    days: dict[int, list[Placement]] = field(default_factory=dict)
    failed: set[int] = field(default_factory=set)
    repairs: int = 0
    plans_tried: int = 0
    improved: bool = False
    polished: set[int] = field(default_factory=set)
    stage: str = "day_plan"
    solve_s: float = 0.0

    def to_json(self, problem: Problem) -> dict[str, Any]:
        oid = lambda i: problem.items[i].oid  # noqa: E731
        return {
            "version": STATE_VERSION,
            "seed": self.seed,
            "round": self.round,
            "level": self.level,
            "online_total": self.online_total,
            "overflow": self.overflow,
            "release_cost": self.release_cost,
            "fewest_proven": self.fewest_proven,
            "plan": None if self.plan is None else {
                "daytime": [[oid(i), d, n] for (i, d), n in sorted(self.plan.daytime.items())],
                "online": [[oid(i), d, n] for (i, d), n in sorted(self.plan.online.items())],
                "inside": [[t, d, n] for (t, d), n in sorted(self.plan.inside.items())],
            },
            "days": {
                str(d): [[oid(i), p, room] for i, p, room in placements] for d, placements in self.days.items()
            },
            "failed": sorted(self.failed),
            "repairs": self.repairs,
            "plans_tried": self.plans_tried,
            "improved": self.improved,
            "polished": sorted(self.polished),
            "stage": self.stage,
            "solve_s": round(self.solve_s, 1),
        }

    @classmethod
    def from_json(cls, data: dict[str, Any], problem: Problem) -> "_State":
        index = {item.oid: item.index for item in problem.items}
        plan = data.get("plan")
        return cls(
            seed=int(data["seed"]),
            round=int(data["round"]),
            level=int(data["level"]),
            online_total=data.get("online_total"),
            overflow=data.get("overflow"),
            release_cost=data.get("release_cost"),
            fewest_proven=bool(data.get("fewest_proven")),
            plan=None if plan is None else _Plan(
                daytime={(index[int(o)], int(d)): int(n) for o, d, n in plan["daytime"]},
                online={(index[int(o)], int(d)): int(n) for o, d, n in plan["online"]},
                inside={(str(t), int(d)): int(n) for t, d, n in plan["inside"]},
            ),
            days={
                int(d): [(index[int(o)], int(p), str(room)) for o, p, room in placements]
                for d, placements in (data.get("days") or {}).items()
            },
            failed={int(d) for d in data.get("failed") or []},
            repairs=int(data.get("repairs") or 0),
            plans_tried=int(data.get("plans_tried") or 0),
            improved=bool(data.get("improved")),
            polished={int(d) for d in data.get("polished") or []},
            stage=str(data.get("stage") or "day_plan"),
            solve_s=float(data.get("solve_s") or 0.0),
        )


def valid_resume_state(data: Any) -> bool:
    return isinstance(data, dict) and data.get("version") == STATE_VERSION and "seed" in data and "level" in data


class _Run:
    """One solve, from a fresh start or a saved state."""

    def __init__(self, dataset, cfg, *, time_limit_s, runtime, progress, checkpoint, resume_state, seed) -> None:
        self.dataset, self.cfg = dataset, cfg
        self.runtime = runtime
        self.progress = progress
        self.checkpoint = checkpoint
        self.clock = _Clock(time_limit_s, runtime["num_search_workers"])
        resume = resume_state if valid_resume_state(resume_state) else None
        self.problem = cpm.build_problem(dataset, cfg)
        try:
            self.state = _State.from_json(resume, self.problem) if resume else _State(seed=seed)
        except (KeyError, ValueError, TypeError):
            # A state written for other input is useless; starting over is the only safe answer.
            self.state = _State(seed=seed)
        self.resumed = resume is not None and bool(self.state.plan or self.state.days)
        self.base_solve_s = self.state.solve_s
        self.levels = _levels(self.problem)
        self.shapes = _DayShapes(self.problem)
        self.status = cp_model.UNKNOWN
        self.proven_infeasible = False

    # -- reporting ----------------------------------------------------------

    def report(self, fraction: float, phase: str, label: str) -> None:
        # Finished models sit in reference cycles; freeing them here keeps a long
        # run near the memory of its largest step instead of growing all the time.
        gc.collect()
        total = len(self.problem.days)
        self.progress(
            round(min(0.95, fraction), 3),
            {
                "phase": phase,
                "label": label,
                "days_done": len(self.state.days),
                "days_total": total,
                "failed_days": [self.problem.days[d] for d in sorted(self.state.failed)],
                "repair_attempts": self.state.repairs,
                "online_current": self.state.online_total or 0,
            },
        )

    def save(self, stage: str) -> None:
        self.state.stage = stage
        self.state.solve_s = self.base_solve_s + self.clock.elapsed()
        if self.checkpoint is not None:
            self.checkpoint(self.state.to_json(self.problem))

    def next_seed(self) -> int:
        return self.state.seed * 1009 + self.state.round * 101 + self.state.repairs * 7 + 1

    # -- steps --------------------------------------------------------------

    def plan_once(self, level: _Level, base_s: float, **options: Any) -> tuple[int, _Plan | None, float | None]:
        return _day_plan(
            self.problem,
            level,
            seed=self.next_seed(),
            limit_s=self.clock.step(base_s),
            runtime=self.runtime,
            allow_online=bool(self.state.online_total),
            online_total=self.state.online_total or None,
            shapes=self.shapes,
            overflow=self.state.overflow,
            **options,
        )

    def place_day(self, di: int, plan: _Plan) -> list[Placement] | None:
        seed = self.next_seed()
        for start in range(DAY_STARTS):
            if self.clock.remaining() <= 0.2:
                return None
            result = _solve_slots(
                self.problem,
                [di],
                {},
                level=self.level,
                limit_s=self.clock.step(DAY_STEP_S),
                seed=seed + start * 7919,
                runtime=self.runtime,
                plan=plan,
                shapes=self.shapes,
            )
            if result.placements is not None:
                return result.placements[di]
            if result.status == cp_model.INFEASIBLE:
                return None
        return None

    @property
    def level(self) -> _Level:
        """The strictest level the current plan fits, or a looser one after plans kept failing."""
        needed = max(self.given_up(self.state.plan), default=0) if self.state.plan is not None else 0
        return self.levels[min(max(self.state.level, needed), len(self.levels) - 1)]

    def given_up(self, plan: _Plan) -> dict[int, int]:
        """Preferences this plan gives up: level index to the number of classes or days concerned."""
        problem, out = self.problem, defaultdict(int)
        for (i, di), n in plan.daytime.items():
            rank = problem.items[i].avoid.get(di)
            if n and rank is not None:
                out[next(k for k, lv in enumerate(self.levels) if lv.avoid_up_to >= rank)] += n
        for rule in problem.sections.values():
            days: dict[int, int] = defaultdict(int)
            for source in (plan.daytime, plan.online):
                for (i, di), n in source.items():
                    if i in rule.items and n:
                        days[di] += n
            over = sum(max(0, n - rule.target_max) for n in days.values()) if rule.target_max is not None else 0
            if rule.target_days is not None:
                over += max(0, len(days) - rule.target_days)
            if over:
                out[1] += over
            if problem.friday is not None and days[problem.friday] > problem.friday_preferred and not rule.single_course:
                out[next(k for k, lv in enumerate(self.levels) if lv.full_friday)] += 1
        return dict(out)

    def make_plan(self) -> bool:
        """Find a day plan that gives up as few preferences as possible, in the committee's order."""
        state = self.state
        while self.clock.remaining() > 0.5:
            self.report(0.05, "day_plan", "Planning which classes run on which day")
            status, plan, cost = self.plan_once(
                self.levels[-1],
                PLAN_STEP_S,
                fewest_released=True,
                # Every second attempt uses the full search, which can prove that nothing fits.
                improve_only=state.round % 2 == 0,
            )
            state.plans_tried += 1
            if plan is not None:
                self._keep_preferences(plan, cost, status)
                return True
            if status == cp_model.INFEASIBLE:
                # Look for classes that provably cannot keep to their preferred slots,
                # then for classes that need to go online.
                found = self._prove_overflow() if state.overflow is None else False
                if found is False and self._may_go_online():
                    found = self._prove_online_need()
                if found is False:
                    self.status, self.proven_infeasible = status, True
                    return False
                if found:
                    state.plans_tried = 0
                    continue
            state.round += 1
        return False

    def _keep_preferences(self, plan: _Plan, cost: float, status: int) -> None:
        """Keep improving the plan while it still gives up a preference."""
        state, stop = self.state, self.clock.elapsed() + PLAN_SHARE * self.clock.limit_s
        while cost and status != cp_model.OPTIMAL and self.clock.elapsed() < stop:
            self.report(0.08, "day_plan", "Keeping more of the preferences")
            state.round += 1
            status, better, value = self.plan_once(
                self.levels[-1], PLAN_STEP_S, fewest_released=True, hint=plan, release_cap=cost
            )
            if better is None or value is None:
                break
            if value >= cost and status != cp_model.OPTIMAL:
                break
            plan, cost = better, value
        state.plan, state.release_cost, state.fewest_proven = plan, cost, status == cp_model.OPTIMAL

    def _next_level(self) -> None:
        self.state.plans_tried = 0
        self.state.level = min(self.state.level + 1, len(self.levels) - 1)

    def released(self) -> list[dict[str, Any]]:
        """Preferences the finished routine does not keep."""
        return [
            {"preference": self.levels[k].name, "count": n, "proven": self.state.fewest_proven}
            for k, n in sorted(self.given_up(self._plan_from_days()).items())
        ]

    def _may_go_online(self) -> bool:
        return bool(
            self.problem.online and self.cfg.get("allow_online_periods") and self.state.online_total is None
        )

    def _prove_overflow(self) -> bool | None:
        """Fewest classes other hard rules push out of preferred slots. None means not decided in time."""
        if not any(rule.preferred for rule in self.problem.teachers.values()):
            return False
        self.report(0.06, "preferred_slots", "Proving which classes cannot fit in preferred slots")
        found: dict[str, int] = {}
        status, _plan, _ = _day_plan(
            self.problem,
            self.levels[-1],
            seed=self.next_seed(),
            limit_s=self.clock.step(PLAN_STEP_S * 4),
            runtime=self.runtime,
            allow_online=bool(self.state.online_total),
            online_total=self.state.online_total or None,
            shapes=self.shapes,
            overflow=found,
            minimize_overflow=True,
        )
        if status == cp_model.INFEASIBLE:
            return False
        if status != cp_model.OPTIMAL:
            return None
        self.state.overflow = found
        return bool(found)

    def _prove_online_need(self) -> bool | None:
        """Online is allowed and on-campus rooms are proven short: find the exact minimum.

        None means it was not decided in time, which proves nothing.
        """
        self.report(0.06, "online_need", "Proving how many classes cannot fit in any room")
        status, plan, _ = _day_plan(
            self.problem,
            self.levels[-1],
            seed=self.next_seed(),
            limit_s=self.clock.step(PLAN_STEP_S * 4),
            runtime=self.runtime,
            allow_online=True,
            minimize_online=True,
            shapes=self.shapes,
        )
        if status == cp_model.INFEASIBLE:
            return False
        if status != cp_model.OPTIMAL or plan is None:
            return None
        self.state.online_total = sum(plan.online.values())
        return self.state.online_total > 0

    def solve_days(self) -> None:
        """Place each planned day on its own; failures are collected for mending."""
        problem, state = self.problem, self.state
        order = sorted(
            range(len(problem.days)),
            key=lambda d: -sum(n for (_i, di), n in state.plan.daytime.items() if di == d),
        )
        for di in order:
            if di in state.days or di in state.failed or self.clock.remaining() <= 0.2:
                continue
            done = len(state.days)
            self.report(
                0.12 + 0.4 * done / max(1, len(order)),
                "day_solve",
                f"Placing {problem.days[di]} ({done} of {len(order)} days finished)",
            )
            placed = self.place_day(di, state.plan)
            if placed is None:
                state.failed.add(di)
            else:
                state.days[di] = placed
            self.save("day_solve")

    def mend(self) -> None:
        """Re-plan the failed days with a few finished ones; all other days stay as they are."""
        problem, state = self.problem, self.state
        total = len(problem.days)
        extra = 1
        while state.failed and state.repairs < MENDS_PER_PLAN and self.clock.remaining() > 0.5:
            rng = random.Random(self.next_seed())
            good = sorted(set(range(total)) - state.failed)
            extra = min(extra, len(good))
            free = sorted(state.failed | set(rng.sample(good, extra)))
            names = ", ".join(problem.days[d] for d in free)
            self.report(0.55, "repair", f"Re-planning {names} (attempt {state.repairs + 1})")
            kept = frozenset(range(total)) - set(free)
            _status, plan, _ = self.plan_once(
                self.level,
                MEND_STEP_S,
                optimize=False,
                hint=state.plan,
                kept_days=kept,
                # Mending gives up nothing more, until whole plans keep failing.
                release_cap=state.release_cost if state.level == 0 else None,
            )
            state.repairs += 1
            if plan is None:
                if len(free) == total:
                    return
                extra += 1
                continue
            extra = 1 + (state.repairs % 4 == 0)
            placed = {d: self.place_day(d, plan) for d in free}
            failed = {d for d in free if placed[d] is None}
            if len(failed) <= len(state.failed):
                state.plan = plan
                for d in free:
                    state.days.pop(d, None)
                state.days.update({d: p for d, p in placed.items() if p is not None})
                state.failed = failed
                self.save("repair")

    def solve_together(self) -> None:
        """Last resort for stubborn days: exact slots and rooms of several days at once."""
        problem, state = self.problem, self.state
        good = sorted(state.days)
        rng = random.Random(self.next_seed())
        free = sorted(state.failed | set(rng.sample(good, min(len(good), 1))))
        self.report(0.6, "repair", f"Solving {', '.join(problem.days[d] for d in free)} together")
        result = _solve_slots(
            problem,
            free,
            {d: p for d, p in state.days.items() if d not in free},
            level=self.level,
            limit_s=self.clock.step(JOINT_STEP_S),
            seed=self.next_seed(),
            runtime=self.runtime,
            online_total=state.online_total or 0,
            overflow=state.overflow,
            shapes=self.shapes,
        )
        if result.placements is not None:
            state.days.update(result.placements)
            state.failed.clear()
            state.plan = self._plan_from_days()
            self.save("repair")

    def _plan_from_days(self) -> _Plan:
        daytime: dict[tuple[int, int], int] = defaultdict(int)
        online: dict[tuple[int, int], int] = defaultdict(int)
        inside: dict[tuple[str, int], int] = defaultdict(int)
        for di, placements in self.state.days.items():
            for i, p, _room in placements:
                (online if p in self.problem.online else daytime)[i, di] += 1
                for t in self.problem.items[i].teachers:
                    if (di, p) in self.problem.teachers[t].preferred:
                        inside[t, di] += 1
        return _Plan(dict(daytime), dict(online), dict(inside))

    def improve(self) -> None:
        """Reopen a few days at a time and keep every change that serves the preferences better."""
        problem, state = self.problem, self.state
        everything = frozenset(range(len(problem.days)))
        reserve = min(0.35 * self.clock.limit_s, len(everything) * self.clock.step(POLISH_STEP_S))
        _status, _same, best = self.plan_once(self.level, MEND_STEP_S, hint=state.plan, kept_days=everything)
        idle = 0
        while best and idle < IDLE_IMPROVEMENTS and self.clock.remaining() > reserve + 1.0:
            rng = random.Random(self.next_seed())
            free = sorted(rng.sample(sorted(everything), min(len(everything), 2 + idle % 3)))
            names = ", ".join(problem.days[d] for d in free)
            self.report(0.65 + 0.015 * idle, "improve", f"Looking for a better spread over {names}")
            state.repairs += 1
            _status, plan, value = self.plan_once(
                self.level, IMPROVE_STEP_S, hint=state.plan, kept_days=everything - set(free)
            )
            idle += 1
            if plan is None or value is None or value > best - 0.5:
                continue
            placed = {d: self.place_day(d, plan) for d in free}
            if any(p is None for p in placed.values()):
                continue
            state.plan, best, idle = plan, value, 0
            state.days.update(placed)
            self.save("improve")
        state.improved = True
        self.save("improve")

    def polish(self) -> None:
        """Spend the time left on compact, convenient days. Never loses a valid day."""
        problem, state = self.problem, self.state
        for di in range(len(problem.days)):
            if di in state.polished or di not in state.days or self.clock.remaining() < 2.0:
                continue
            done = len(state.polished)
            self.report(0.8 + 0.12 * done / 7, "polish", f"Making {problem.days[di]} more compact")
            share = self.clock.remaining() / max(1, len(problem.days) - done)
            result = _solve_slots(
                problem,
                [di],
                {},
                level=self.levels[-1],
                limit_s=min(share, self.clock.step(POLISH_STEP_S)),
                seed=self.next_seed(),
                runtime=self.runtime,
                plan=self._plan_from_days(),
                hint={di: state.days[di]},
                polish=True,
                shapes=self.shapes,
            )
            if result.placements is not None:
                state.days[di] = result.placements[di]
            state.polished.add(di)
            self.save("polish")

    def run(self) -> bool:
        state = self.state
        while self.clock.remaining() > 0.2:
            if state.plan is None:
                if not self.make_plan():
                    return False
                self.save("day_solve")
            self.solve_days()
            if len(state.days) + len(state.failed) < len(self.problem.days):
                return False
            self.mend()
            if state.failed and self.clock.remaining() > 1.0:
                self.solve_together()
            if not state.failed:
                self.status = cp_model.FEASIBLE
                if not state.improved:
                    self.improve()
                self.polish()
                return True
            if self.clock.remaining() <= 0.5:
                return False
            # This plan keeps failing: draw a different one.
            state.round += 1
            state.repairs = 0
            state.plan = None
            state.days.clear()
            state.failed.clear()
            if state.plans_tried >= PLANS_PER_LEVEL:
                self._next_level()
            self.save("day_plan")
        return False


RULE_GROUPS: tuple[tuple[str, str, str], ...] = (
    ("shapes", "SEC-11", "the limits on gaps and on the last two slots in a section's day"),
    ("rooms", "RM-02", "the rooms available for each type of class"),
    ("teacher_days", "FAC-09", "the weekly teaching-day limits of teachers"),
    ("days_off_pair", "FAC-13", "two days off in a row for full-time and contractual teachers"),
    ("teacher_daily", "FAC-07", "the daily class limit of teachers"),
    ("teacher_min", "FAC-07", "the fewest classes a teacher has on a teaching day"),
    ("adjunct_pair", "FAC-10", "adjunct classes back to back"),
    ("section_min", "SEC-04", "no single-class day for a section"),
    ("section_days", "SEC-07", "the weekly class days of each batch type"),
    ("friday", "CAL-07", "the limit of Friday classes for a section"),
    ("weekend", "SEC-01", "two days off in a row for every section"),
    ("fairness", "SEC-02", "equal days off inside a batch"),
    ("lab_beside", "CRS-04", "labs beside their theory class"),
    ("pairs", "CRS-01", "two lab classes back to back for 2-credit labs"),
)


def explain(problem: Problem, runtime: dict[str, int], allow_online: bool, limit_s: float) -> list[dict[str, Any]]:
    """Name what makes the input impossible: first single causes, then rule groups."""
    conflicts = direct_conflicts(problem)
    if conflicts:
        return conflicts
    level = _Level("hard rules only", cpm.AVOID_LAST, False, True, True)
    deadline = time.monotonic() + limit_s
    shapes = _DayShapes(problem)
    anywhere = {t: rule.load for t, rule in problem.teachers.items()}  # preferred slots never make it impossible
    found: set[str] = set()
    for key, rule_id, text in RULE_GROUPS:
        left = deadline - time.monotonic()
        if left <= 0.5:
            break
        if "shapes" in found and key in SHAPE_RULES:
            continue  # leaving these out leaves the day shapes out too, so it would prove nothing new
        status, plan, _ = _day_plan(
            problem,
            level,
            seed=1,
            limit_s=min(left, EXPLAIN_STEP_S),
            runtime=runtime,
            allow_online=allow_online,
            optimize=False,
            skip_rules=frozenset({key}),
            shapes=shapes,
            overflow=anywhere,
        )
        if plan is not None:
            found.add(key)
            conflicts.append(
                pc.make_conflict(
                    rule_id=rule_id,
                    code="committee_rule_combination",
                    entity_type="policy",
                    entity_id=key,
                    message=(
                        f"The rules cannot all be met together. Relaxing {text} ({rule_id}) "
                        "is enough to make a routine possible."
                    ),
                    proven=True,
                )
            )
    return conflicts


def direct_conflicts(problem: Problem) -> list[dict[str, Any]]:
    """Cheap, certain reasons why no routine can exist. Also used by the Ready check."""
    out: list[dict[str, Any]] = []
    cfg = problem.cfg
    #: One missing room type is one problem, however many courses need it.
    without_room: dict[tuple[str, bool], list[Any]] = {}
    roomless_teachers: set[str] = set()

    for item in problem.items:
        offering_rooms = item.rooms
        if not offering_rooms:
            roomless_teachers.update(item.teachers)
            if item.is_service:
                continue  # `check_presolve_inputs` reports the missing room (SEC-06).
            source = next(o for o in problem.dataset["offerings"] if int(o["oid"]) == item.oid)
            if source.get("fixed_rooms") and not pc.active_fixed_rooms(source, cfg):
                out.append(
                    pc.make_conflict(
                        rule_id="RM-09",
                        code="fixed_room_unavailable",
                        entity_type="course",
                        entity_id=item.code,
                        message=(
                            f"{item.label} must use {', '.join(source['fixed_rooms'])}, but that room is not "
                            "active this semester or is too small."
                        ),
                        proven=True,
                    )
                )
            elif (narrowed := _narrowed_to_nothing(item, source, cfg)) is not None:
                out.append(narrowed)
            else:
                without_room.setdefault((item.room_label or "room", bool(item.students)), []).append(item)
            continue
        usable = sum(min(item.max_per_day, len(ps)) for ps in item.slots.values())
        if usable < item.count and not item.online_slots:
            who = ", ".join(item.teachers) or "a teacher who is not assigned yet"
            out.append(
                pc.make_conflict(
                    rule_id="FAC-05",
                    code="too_few_slots_for_course",
                    entity_type="course",
                    entity_id=item.code,
                    message=(
                        f"{item.label} needs {item.count} classes a week, but {who} can teach it in only "
                        f"{usable}. Open more slots, change the teacher, or lower the class count."
                    ),
                    proven=True,
                    context={"teachers": list(item.teachers), "section": item.cohort},
                )
            )

    for (label, seats_matter), items in without_room.items():
        names = sorted({i.label for i in items})
        listed = ", ".join(names[:5]) + (f" and {len(names) - 5} more" if len(names) > 5 else "")
        seats = max((i.students or 0) for i in items)
        out.append(
            pc.make_conflict(
                rule_id="RM-08" if seats_matter else "RM-02",
                code="no_room_for_course",
                entity_type="room",
                entity_id=items[0].code if len(names) == 1 else label,
                message=(
                    f"{names[0]} needs" if len(names) == 1 else f"{len(names)} courses need"
                )
                + f" a {label}"
                + (f" with {'up to ' if len(names) > 1 else ''}{seats} seats" if seats_matter else "")
                + ", and none is active"
                + ("." if len(names) == 1 else f": {listed}."),
                proven=True,
            )
        )

    for t, rule in problem.teachers.items():
        if t in roomless_teachers:
            continue  # The missing room is the reason, and it is reported above.
        capacity = []
        open_slots = 0
        for di in range(len(problem.days)):
            periods = {
                p
                for item in problem.items
                if t in item.teachers
                for p in (*item.slots.get(di, ()), *item.online_slots.get(di, ()))
            }
            open_slots += len(periods)
            most = rule.most_on(di)
            capacity.append(len(periods) if most is None else min(len(periods), most))
        best = sum(sorted(capacity, reverse=True)[: rule.max_days])
        own_slots_only = rule.guest or (
            (cfg.get("teacher_profiles") or {}).get(t) or {}
        ).get("preferred_slots_mode") == "strict"
        if rule.load > open_slots and own_slots_only:
            out.append(
                pc.make_conflict(
                    rule_id="FAC-02" if rule.guest else "FAC-05",
                    code="own_slots_too_few",
                    entity_type="faculty",
                    entity_id=t,
                    message=(
                        f"{t} needs {rule.load} classes a week, has {open_slots} slots, and is never placed outside them. "
                        "Add slots on the Faculty page or give some classes to another teacher."
                    ),
                    proven=True,
                    context={"load": rule.load, "capacity": open_slots},
                )
            )
        elif rule.load > best:
            limit = (
                f"{rule.course_count} section assignments allow {rule.day_limit} days"
                if rule.day_limit is not None and rule.day_limit == rule.max_days
                else f"at most {rule.max_days} teaching days a week"
            )
            out.append(
                pc.make_conflict(
                    rule_id="FAC-03" if rule.day_limit == rule.max_days and rule.day_limit is not None else "FAC-09",
                    code="teacher_week_over_capacity",
                    entity_type="faculty",
                    entity_id=t,
                    message=(
                        f"{t} has {rule.load} classes a week, but only {best} can fit ({limit}, "
                        f"up to {rule.daily_max or 'any number of'} classes a day, inside the open slots)."
                    ),
                    proven=True,
                    context={"load": rule.load, "capacity": best, "max_days": rule.max_days},
                )
            )
        elif not teacher_need(problem, t).possible and _only_the_pair_is_impossible(problem, rule):
            out.append(
                pc.make_conflict(
                    rule_id="FAC-13",
                    code="no_days_off_in_a_row",
                    entity_type="faculty",
                    entity_id=t,
                    message=(
                        f"{t}'s {rule.load} classes leave no two days off in a row, even with everyone else left out. "
                        f"Change the days off or booked slots of {t} on the Faculty page, or give away some classes."
                    ),
                    proven=True,
                    context={"load": rule.load, "max_days": rule.max_days},
                )
            )
        elif not teacher_need(problem, t).possible:
            out.append(
                pc.make_conflict(
                    rule_id="FAC-09",
                    code="teacher_week_over_capacity",
                    entity_type="faculty",
                    entity_id=t,
                    message=(
                        f"{t}'s {rule.load} classes cannot be arranged in one week, even with everyone else left out. "
                        f"Open more slots for {t}, or change the days off, the daily limit or the courses."
                    ),
                    proven=True,
                    context={"load": rule.load, "max_days": rule.max_days},
                )
            )

    if not roomless_teachers:
        out += _crowded_sections(problem)
    if not cfg.get("allow_online_periods"):
        out += room_shortages(problem)
    return out


def _only_the_pair_is_impossible(problem: Problem, rule: cpm.TeacherRule) -> bool:
    return bool(rule.off_pairs) and week_need(problem, replace(rule, off_pairs=())).possible


def _narrowed_to_nothing(item: Item, source: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any] | None:
    """The conflict when a course has rooms, but batch or teacher settings rule out all of them."""
    physics = pc.effective_physics_codes(cfg)
    kind = "lab" if item.is_lab else "theory"
    anyone = {**cfg, "teacher_profiles": {}}
    open_to_all = {
        **anyone,
        "room_metadata": {
            room: {k: v for k, v in meta.items() if not k.startswith("excluded_batches")}
            for room, meta in (cfg.get("room_metadata") or {}).items()
        },
    }
    normal, label = cpm.eligible_rooms(source, open_to_all, physics)
    if not normal:
        return None
    for_batch = cpm.eligible_rooms(source, anyone, physics)[0]
    if not for_batch:
        return pc.make_conflict(
            rule_id="RM-10",
            code="no_room_for_batch",
            entity_type="course",
            entity_id=item.label,
            message=(
                f"{item.label} can use only {', '.join(normal)} ({label}), but "
                f"{'that room is' if len(normal) == 1 else 'those rooms are'} closed to batch {item.batch} for {kind} "
                "classes. Open one of them on the Rooms page."
            ),
            proven=True,
        )
    asked = pc.requested_rooms(source, cfg)
    wishes = " and ".join(f"{t} asked for {', '.join(rooms)}" for t, rooms in asked.items())
    return pc.make_conflict(
        rule_id="RM-11",
        code="teacher_room_unavailable",
        entity_type="course",
        entity_id=item.label,
        message=(
            f"No room suits {item.label}: {wishes} for {kind} classes, but this class can use only "
            f"{', '.join(for_batch)} ({label}). Change the teacher's rooms on the Faculty page, or the room settings."
        ),
        proven=True,
        context={"teachers": sorted(asked), "section": item.cohort},
    )


def _crowded_sections(problem: Problem) -> list[dict[str, Any]]:
    """Sections with more classes than their best days can hold (SEC-07, CAL-07)."""
    out = []
    for rule in problem.sections.values():
        room_for = []
        for di in range(len(problem.days)):
            items = [problem.items[i] for i in rule.items]
            periods = {p for i in items for p in (*i.slots.get(di, ()), *i.online_slots.get(di, ()))}
            off = rule.weekend is not None and di in rule.weekend
            most = 0 if off else len(periods) if rule.hard_max is None else min(len(periods), rule.hard_max)
            usable = most
            if di == problem.friday:
                online = periods & set(problem.online)
                sides = problem.friday_sides or (tuple(problem.daytime),)
                usable = min(most, problem.friday_max, max(len(online | (periods & set(side))) for side in sides))
            room_for.append((usable, most))
        best = sum(sorted((m for m, _ in room_for), reverse=True)[: rule.max_days])
        if rule.load <= best:
            continue
        without_limit = sum(sorted((m for _, m in room_for), reverse=True)[: rule.max_days])
        friday = rule.load <= without_limit
        out.append(
            pc.make_conflict(
                rule_id="CAL-07" if friday else "SEC-07",
                code="friday_class_limit" if friday else "section_week_over_capacity",
                entity_type="section",
                entity_id=rule.label,
                message=(
                    f"{rule.label} has {rule.load} classes a week, but its open days can hold only {best}"
                    + (
                        f" with at most {min(problem.friday_max, problem.slots_for_section(problem.friday))} on a Friday."
                        if friday else "."
                    )
                    + (
                        f" {', '.join(problem.days[di] for di in sorted(rule.days_off))} must stay free."
                        if rule.days_off else ""
                    )
                    + " Open another day or slot for this section, or move a class to another section."
                ),
                proven=True,
                context={"load": rule.load, "capacity": best, "max_days": rule.max_days},
            )
        )
    return out


def room_shortages(problem: Problem) -> list[dict[str, Any]]:
    """Room types whose weekly demand is larger than their open hours."""
    demand: dict[frozenset[str], int] = defaultdict(int)
    labels: dict[frozenset[str], set[str]] = defaultdict(set)
    asked: dict[frozenset[str], dict[str, int]] = defaultdict(lambda: defaultdict(int))
    offerings = {int(o["oid"]): o for o in problem.dataset["offerings"]}
    for item in problem.items:
        if item.rooms:
            demand[frozenset(item.rooms)] += item.count
            labels[frozenset(item.rooms)].add(item.room_label)
            for t in pc.requested_rooms(offerings[item.oid], problem.cfg):
                asked[frozenset(item.rooms)][t] += item.count
    hours = {
        room: sum(len(opens & set(problem.daytime)) for opens in by_day.values())
        for room, by_day in problem.room_open.items()
    }
    out = []
    for rooms in sorted(set(demand), key=len):
        need = sum(n for other, n in demand.items() if other <= rooms)
        have = sum(hours[r] for r in rooms)
        wishes: dict[str, int] = defaultdict(int)
        for other, by_teacher in asked.items():
            if other <= rooms:
                for t, n in by_teacher.items():
                    wishes[t] += n
        names = ", ".join(sorted(rooms))
        if need > have and wishes:
            out.append(
                pc.make_conflict(
                    rule_id="RM-11",
                    code="teacher_room_shortage",
                    entity_type="room",
                    entity_id=names,
                    message=(
                        f"{names} {'is' if len(rooms) == 1 else 'are'} needed for {need} classes a week but "
                        f"{'has' if len(rooms) == 1 else 'have'} {have} open slots. Requested by "
                        + ", ".join(f"{t} ({n} classes)" for t, n in sorted(wishes.items()))
                        + ". Give some of them another room on the Faculty page."
                    ),
                    proven=True,
                    context={"needed": need, "available": have, "teachers": sorted(wishes)},
                )
            )
        elif need > have:
            label = " / ".join(sorted(labels[rooms]))
            out.append(
                pc.make_conflict(
                    rule_id="RM-02",
                    code="weekly_room_shortage",
                    entity_type="room",
                    entity_id=", ".join(sorted(rooms)),
                    message=(
                        f"{need} {label} classes a week need a room, but {', '.join(sorted(rooms))} "
                        f"have only {have} open slots. {need - have} cannot be placed."
                    ),
                    proven=True,
                    context={"needed": need, "available": have},
                )
            )
    return out


def solve_committee(
    dataset: dict[str, Any],
    cfg: dict[str, Any],
    *,
    time_limit_s: float,
    runtime: dict[str, int],
    progress: Callable[..., None] = lambda *_: None,
    checkpoint: Callable[[dict[str, Any]], None] | None = None,
    resume_state: dict[str, Any] | None = None,
    seed: int = 1,
) -> dict[str, Any]:
    """Solve and return placements plus honest outcome details.

    Returns `{"placements": [(oid, day_index, period, room)], "teachers": {oid: code},
    "status", "proven_infeasible", "conflicts", "solve_s", "state", "problem"}`;
    `placements` is None when no complete routine was found.
    """
    run = _Run(
        dataset,
        cfg,
        time_limit_s=time_limit_s,
        runtime=runtime,
        progress=progress,
        checkpoint=checkpoint,
        resume_state=resume_state,
        seed=seed,
    )
    conflicts = direct_conflicts(run.problem)
    result: dict[str, Any] = {
        "placements": None,
        "teachers": {},
        "status": cp_model.INFEASIBLE if conflicts else cp_model.UNKNOWN,
        "proven_infeasible": bool(conflicts),
        "conflicts": conflicts,
        "problem": run.problem,
        "resumed": run.resumed,
    }
    if not conflicts:
        solved = run.run()
        result["problem"] = run.problem
        result["status"] = run.status
        result["proven_infeasible"] = run.proven_infeasible
        if solved:
            result["placements"] = [
                (run.problem.items[i].oid, di, p, room)
                for di, placements in sorted(run.state.days.items())
                for i, p, room in placements
            ]
        elif run.proven_infeasible:
            result["conflicts"] = explain(
                run.problem, runtime, bool(cfg.get("allow_online_periods")), max(10.0, EXPLAIN_STEP_S * 3)
            )
    result["solve_s"] = run.base_solve_s + run.clock.elapsed()
    result["state"] = run.state.to_json(run.problem)
    result["preferred_overflow"] = dict(run.state.overflow or {})
    result["released"] = run.released() if result["placements"] is not None else []
    result["failed_days"] = [run.problem.days[d] for d in sorted(run.state.failed)]
    gc.collect()
    if result["proven_infeasible"] and run.problem.joint_in_gallery:
        # Keeping joint sections in the gallery is our choice, not a rule: never call that impossible.
        return solve_committee(
            dataset,
            {**cfg, "joint_rooms_free": True},
            time_limit_s=max(1.0, time_limit_s - result["solve_s"]),
            runtime=runtime,
            progress=progress,
            checkpoint=checkpoint,
            seed=seed,
        )
    return result
