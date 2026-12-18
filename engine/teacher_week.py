"""What one teacher's week needs on its own, with every other teacher ignored.

Three rules are settled here. Two have an exception that must be proven, never assumed:

* preferred slots are a must, unless the classes cannot all fit in them (FAC-05);
* a teaching day has a minimum number of classes, unless that is impossible (FAC-07).

The third, two days off in a row (FAC-13), has no exception.

Each teacher's own classes are solved exactly here. Other teachers, sections and
rooms are left out, so whatever this calls necessary is necessary in the full
routine too. Solver and validator use the same answer. When the small search does
not finish, only the part already proven counts.
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

from ortools.sat.python import cp_model

import committee_problem as cpm

#: Deterministic, so the solver and the validator always reach the same answer.
SEARCH_BUDGET = 2.0


@dataclass(frozen=True)
class TeacherNeed:
    possible: bool = True
    outside: int = 0  # classes that cannot fit in the preferred slots
    short_days: int = 0  # teaching days that cannot reach the minimum


def teacher_need(problem: "cpm.Problem", acronym: str) -> TeacherNeed:
    """Fewest classes outside the preferred slots, then fewest short teaching days."""
    if acronym not in problem.needs:
        problem.needs[acronym] = week_need(problem, problem.teachers[acronym])
    return problem.needs[acronym]


def week_need(problem: "cpm.Problem", rule: "cpm.TeacherRule") -> TeacherNeed:
    items = [item for item in problem.items if rule.acronym in item.teachers]
    model = cp_model.CpModel()
    at: dict[tuple[int, int, int], Any] = {}
    for item in items:
        for slots in (item.slots, item.online_slots):
            for di, periods in slots.items():
                for p in periods:
                    at[item.index, di, p] = model.NewBoolVar("")

    for item in items:
        _weekly_shape(model, problem, item, at)
    here = {item.index for item in items}
    for link in problem.links:
        if link.kind == "beside" and link.lab in here and link.theory in here:
            lab, theory = problem.items[link.lab], problem.items[link.theory]
            short, long = (lab, theory) if lab.count <= theory.count else (theory, lab)
            if short.pattern == cpm.SPREAD:
                for di in range(len(problem.days)):
                    model.Add(_on_day(at, short, di) <= _on_day(at, long, di))
        elif link.kind == "one_beside_pair" and link.lab in here and link.theory in here:
            for di in range(len(problem.days)):
                model.Add(2 * _on_day(at, problem.items[link.lab], di) >= _on_day(at, problem.items[link.theory], di))

    days_used: dict[int, Any] = {}
    short_days = []
    for di in range(len(problem.days)):
        busy = {
            p: sum(at[i.index, di, p] for i in items if (i.index, di, p) in at)
            for p in problem.pidx
            if any((i.index, di, p) in at for i in items)
        }
        if not busy:
            continue
        for terms in busy.values():
            model.Add(terms <= 1)
        total, on = sum(busy.values()), model.NewBoolVar("")
        booked = rule.booked.get(di, 0)
        most = len(busy) if rule.daily_max is None else min(len(busy), max(0, rule.daily_max - booked))
        model.Add(total <= most * on)
        model.Add(total >= on)
        days_used[di] = on
        if rule.daily_min > 1:
            short = model.NewBoolVar("")
            model.Add(total + booked >= rule.daily_min * on - rule.daily_min * short)
            short_days.append(short)
        if rule.two_consecutive:
            model.Add(total >= 2 * on)
        if rule.max_gap is not None and not rule.two_consecutive:
            _gap(model, [busy.get(p, 0) for p in problem.topology.regular_pidx], rule.max_gap)
    model.Add(sum(days_used.values()) <= rule.max_days)
    two_days_off_in_a_row(model, rule.off_pairs, days_used)

    fewest_outside = 0
    if rule.preferred:
        # Counted from the slots inside, where one class a slot gives the bound at once.
        outside = rule.load - sum(var for (_i, di, p), var in at.items() if (di, p) in rule.preferred)
        status, fewest_outside = _least(model, outside)
        if status == cp_model.INFEASIBLE:
            return TeacherNeed(possible=False)
        model.Add(outside <= fewest_outside)
    status, fewest_short = _least(model, sum(short_days))
    if status == cp_model.INFEASIBLE:
        # With a proven overflow this cannot happen; without one the week itself does not fit.
        return TeacherNeed(possible=bool(rule.preferred), outside=fewest_outside)
    return TeacherNeed(outside=fewest_outside, short_days=fewest_short)


def two_days_off_in_a_row(model: cp_model.CpModel, pairs: tuple[tuple[int, ...], ...], teaches: dict[int, Any]) -> None:
    """Keep both days of at least one pair free (FAC-13). `teaches` holds 0/1 per day; a missing day is free."""
    if not pairs:
        return
    chosen = []
    for pair in pairs:
        free = model.NewBoolVar("")
        for di in pair:
            model.Add(teaches.get(di, 0) + free <= 1)
        chosen.append(free)
    model.AddBoolOr(chosen)


def _least(model: cp_model.CpModel, amount: Any) -> tuple[int, int]:
    """The proven smallest value of `amount`; after a timeout, the part proven so far."""
    solver = cp_model.CpSolver()
    solver.parameters.num_workers = 1
    solver.parameters.max_deterministic_time = SEARCH_BUDGET
    solver.parameters.linearization_level = 2
    if not isinstance(amount, int):
        model.Minimize(amount)
    status = solver.Solve(model)
    if isinstance(amount, int) or status == cp_model.INFEASIBLE:
        return status, 0
    return status, max(0, math.ceil(solver.BestObjectiveBound() - 1e-6))


def _on_day(at: dict[tuple[int, int, int], Any], item: "cpm.Item", di: int) -> Any:
    return sum(
        at[item.index, di, p] for p in (*item.slots.get(di, ()), *item.online_slots.get(di, ()))
    )


def _weekly_shape(model, problem: "cpm.Problem", item: "cpm.Item", at) -> None:
    D = range(len(problem.days))
    model.Add(sum(_on_day(at, item, di) for di in D) == item.count)
    pairs: dict[int, list[tuple[int, int, Any]]] = defaultdict(list)
    if item.pattern in (cpm.PAIR, cpm.TWO_PLUS_ONE):
        for di in D:
            options = list(problem.topology.non_break_adj_pairs.get(di, []))
            if item.break_crossing_ok:
                options += problem.topology.break_adj_pairs.get(di, [])
            for a, b in options:
                if (item.index, di, a) in at and (item.index, di, b) in at:
                    chosen = model.NewBoolVar("")
                    model.AddImplication(chosen, at[item.index, di, a])
                    model.AddImplication(chosen, at[item.index, di, b])
                    pairs[di].append((a, b, chosen))
        if item.pattern_required:
            model.Add(sum(chosen for options in pairs.values() for *_ab, chosen in options) == 1)
    for di in D:
        on_day = _on_day(at, item, di)
        if isinstance(on_day, int):
            continue
        if item.pattern in (cpm.PAIR, cpm.TWO_PLUS_ONE):
            model.Add(on_day <= 1 + sum(chosen for *_ab, chosen in pairs[di]))
        else:
            model.Add(on_day <= item.max_per_day)


def _gap(model, row: list[Any], longest: int) -> None:
    for i, first in enumerate(row):
        for j in range(i + longest + 2, len(row)):
            if isinstance(first, int) or isinstance(row[j], int):
                continue
            for k in range(i + 1, j - longest):
                model.Add(first + row[j] - sum(row[k : k + longest + 1]) <= 1)
