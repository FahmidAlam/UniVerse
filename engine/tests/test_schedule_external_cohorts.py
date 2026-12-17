"""SEC-06: classes our teachers take for other departments.

Off (default): they get no day, slot or room. On: they are scheduled, but only in
rooms set aside for other departments, never in ours.
"""

from __future__ import annotations

import copy
import io

import openpyxl
import pytest

import committee_term as term
import ingest
import main
import policy_constraints
import readiness
import render
import solver
from conftest import build_workbook, make_config, make_row, period

#: PA teaches a Civil section, PE a Business section and an EEE lab.
FOR_OTHERS = [
    make_row("CE", "WD+WE", "GED-2121", teacher="PA", dept="GED"),
    make_row("BuA", "", "GED-1122", teacher="PE", dept="GED"),
    make_row("EEE", "WD", "CSE-1272", credit=1.5, teacher="PE"),
]


def legacy_config(*, on: bool, rooms: tuple[str, ...] = ()) -> dict:
    """No committee rules, so the older full model solves it."""
    raw = make_config(
        teachers=["T1", "T2"],
        days=["Sunday", "Monday"],
        periods=[period(1, "08:50", "10:05", "D"), period(2, "10:10", "11:25", "E")],
    )
    raw["rooms"] = [
        {"name": "R101", "is_lab": False, "capacity": 50},
        {"name": "ACL-1", "is_lab": True, "capacity": 40},
        *({"name": n, "is_lab": "LAB" in n, "room_pool_role": "other"} for n in rooms),
    ]
    raw.setdefault("settings", {})["schedule_external_cohorts"] = on
    return raw


def legacy_workbook() -> bytes:
    return build_workbook([
        make_row("66", "A", "CSE-1101", teacher="T1", weekly=1),
        make_row("66", "B", "CSE-1103", teacher="T2", weekly=1),
        make_row("ARCH", "A", "CSE-1105", teacher="T1", weekly=1),
        make_row("EEE", "1", "CSE-1102", credit=1.5, teacher="T2"),
    ])


def committee_config(*, on: bool, rooms: tuple[str, ...] = ()) -> dict:
    raw = term.raw_config(settings={"schedule_external_cohorts": on})
    raw["rooms"] = [
        *raw["rooms"],
        *({"name": n, "is_lab": "LAB" in n, "room_pool_role": "other", "calendar_pool": "all"} for n in rooms),
    ]
    return raw


CASES = {
    "full model": (legacy_config, legacy_workbook()),
    "committee solver": (committee_config, term.workbook(extra=FOR_OTHERS)),
}


def run(case: str, **options):
    make, data = CASES[case]
    raw = make(**options)
    cfg = solver._normalize_config(copy.deepcopy(raw))
    dataset = main.normalize_generation_distribution(data, cfg)
    return cfg, dataset, solver.solve(dataset, cfg, time_limit_s=15.0, return_outcomes=True)


@pytest.mark.parametrize("case", CASES)
def test_off_leaves_them_out_completely(case):
    cfg, dataset, result = run(case, on=False)
    outside = {o["cohort"] for o in dataset["offerings"] if o["is_service"]}
    assert outside

    assert result["outcome"] in ("OPTIMAL", "FEASIBLE")
    assert result["validation"]["ok"] is True
    assert result["service_rows"] == []
    assert {r["batch"] for r in result["rows"]}.isdisjoint({"ARCH", "EEE", "CE", "BuA"})
    # Every class of our own is still there.
    counted = policy_constraints.apply_policy_to_dataset(dataset, cfg)["offerings"]
    ours = sum(o["required_sessions"] for o in counted if not o["is_service"])
    assert len(result["rows"]) == ours


@pytest.mark.parametrize("case", CASES)
def test_off_never_uses_a_room_set_aside_for_them(case):
    _, _, result = run(case, on=False, rooms=("OUT-1", "OUT-LAB"))
    assert {"OUT-1", "OUT-LAB"}.isdisjoint({r["room"] for r in result["rows"]})


@pytest.mark.parametrize("case", CASES)
def test_on_uses_only_their_own_rooms(case):
    cfg, dataset, result = run(case, on=True, rooms=("OUT-1", "OUT-LAB"))
    assert result["validation"]["ok"] is True, result["validation"]
    wanted = sum(o["required_sessions"] for o in dataset["offerings"] if o["is_service"])
    assert len(result["service_rows"]) == wanted
    for row in result["service_rows"]:
        assert row["room"] == ("OUT-LAB" if row["is_lab"] else "OUT-1")
    assert {"OUT-1", "OUT-LAB"}.isdisjoint({r["room"] for r in result["rows"]})
    # The teacher is never in two places.
    taken = [(r["teacher_code"], r["day"], r["period"]) for r in result["rows"] + result["service_rows"]]
    assert len(taken) == len(set(taken))


@pytest.mark.parametrize("case", CASES)
def test_on_without_rooms_of_their_own_stops_and_says_what_to_do(case):
    _, _, result = run(case, on=True)
    (conflict,) = [c for c in result["conflicts"] if c["code"] == "other_department_no_room"]
    assert conflict["rule_id"] == "SEC-06"
    assert "a classroom and a lab" in conflict["message"]
    assert "Manage Rooms" in conflict["message"]
    assert not result.get("rows")


def test_on_with_too_few_room_hours_names_the_shortage():
    raw = legacy_config(on=True, rooms=("OUT-1", "OUT-LAB"))
    raw["rooms"][2]["available_slots"] = [{"day": "Sunday", "period_idx": 1}]
    data = build_workbook([
        make_row("66", "A", "CSE-1101", teacher="T1", weekly=1),
        make_row("ARCH", "A", "CSE-1105", teacher="T1", weekly=1),
        make_row("CE", "A", "CSE-1107", teacher="T2", weekly=1),
    ])
    cfg = solver._normalize_config(raw)
    result = solver.solve(main.normalize_generation_distribution(data, cfg), cfg, time_limit_s=5, return_outcomes=True)
    assert "other_department_room_shortage" in {c["code"] for c in result["conflicts"]}


def test_the_final_check_catches_a_shared_room():
    cfg, dataset, result = run("full model", on=True, rooms=("OUT-1", "OUT-LAB"))
    dataset = policy_constraints.set_aside_other_departments(dataset, cfg)
    pmeta = {int(p["idx"]): p for p in cfg["periods"]}

    def violations(rows):
        report = solver._validate(dataset, cfg, rows, cfg["days"], pmeta)
        return report["ok"], report["policy_violations"].get("other_department_room_violations", 0)

    good = result["rows"] + result["service_rows"]
    assert violations(good) == (True, 0)
    theirs_in_ours = [{**r, "room": "R101"} if r["batch"] == "ARCH" else r for r in good]
    assert violations(theirs_in_ours) == (False, 1)
    ours_in_theirs = [{**r, "room": "OUT-1"} if r["section"] == "B" else r for r in good]
    assert violations(ours_in_theirs)[1] == 1


def test_a_fixed_room_of_ours_is_not_used_for_them():
    cfg = solver._normalize_config(committee_config(on=True, rooms=("OUT-1", "OUT-2")))
    theirs = {"is_service": True, "is_lab": False, "fixed_rooms": ["R-101"]}
    assert policy_constraints.other_department_rooms(theirs, cfg) == ["OUT-1", "OUT-2"]
    theirs["fixed_rooms"] = ["OUT-2"]
    assert policy_constraints.other_department_rooms(theirs, cfg) == ["OUT-2"]


def test_the_ready_check_says_who_is_left_out_and_never_counts_them():
    _, data = CASES["committee solver"]
    plain = readiness.check(term.dataset(), solver._normalize_config(term.raw_config()))
    cfg = solver._normalize_config(committee_config(on=False))
    result = readiness.check(main.normalize_generation_distribution(data, cfg), cfg)
    assert result["ready"] is True
    (note,) = [n for n in result["notes"] if n["code"] == "other_department_classes_left_out"]
    assert note["classes_by_teacher"] == {"PA": 2, "PE": 4}
    assert "BuA, CE, EEE" in note["message"] and "booked slots" in note["message"]
    assert result["totals"]["other_department_classes"] == 6
    assert result["capacity"] == plain["capacity"]
    assert result["totals"]["classes"] == plain["totals"]["classes"]


def test_the_ready_check_counts_their_rooms_separately_when_on():
    _, data = CASES["committee solver"]
    cfg = solver._normalize_config(committee_config(on=True, rooms=("OUT-1", "OUT-LAB")))
    result = readiness.check(main.normalize_generation_distribution(data, cfg), cfg)
    assert result["ready"] is True, result["blockers"]
    rows = {c["kind"]: c for c in result["capacity"]}
    assert rows["other_departments"]["needed"] == 6
    assert {r["name"] for r in rows["other_departments"]["rooms"]} == {"OUT-1", "OUT-LAB"}
    assert all(rows[k]["by_calendar"]["other"] == 0 for k in rows if k != "other_departments")
    assert result["totals"]["other_department_classes"] == 0


def test_classes_elsewhere_still_count_as_work_for_the_extra_day_off():
    """PE has 9 classes here, which is light. With the 4 elsewhere it no longer is."""
    import committee_problem as cpm

    raw = term.raw_config(policy={"light_load_max_classes": 9})
    _, data = CASES["committee solver"]

    def light(file_bytes) -> bool:
        cfg = solver._normalize_config(copy.deepcopy(raw))
        dataset = policy_constraints.apply_policy_to_dataset(ingest.ingest_bytes(file_bytes), cfg)
        dataset = policy_constraints.set_aside_other_departments(dataset, cfg)
        rule = cpm.build_problem(dataset, cfg).teachers["PE"]
        assert rule.load == 9
        return rule.light_load

    assert light(term.workbook()) is True
    assert light(data) is False


def test_retake_and_masters_groups_are_ours_and_never_left_out():
    data = build_workbook([
        make_row("Retake-DLD", "A", "CSE-1271", teacher="T1"),
        make_row("M.Sc", "A", "CSE-5101", teacher="T1"),
        make_row("ARCH", "A", "CSE-1105", teacher="T1"),
    ])
    service = {o["batch"]: o["is_service"] for o in ingest.ingest_bytes(data)["offerings"]}
    assert service == {"Retake-DLD": False, "M.Sc": False, "ARCH": True}


def test_the_switch_reaches_the_distribution_reader():
    """A retake group without a section is only scheduled when the switch is on."""
    data = build_workbook([
        make_row("ARCH", "A", "CSE-1105", teacher="T1", weekly=1),
        make_row("Retake-DLD", "", "CSE-1271", teacher="T1", weekly=1),
    ])
    off = main.normalize_generation_distribution(
        data, solver.load_config(override={"settings": {"schedule_external_cohorts": False}})
    )
    assert off["cohorts"] == [] and len(off["excluded"]) == 1
    on = main.normalize_generation_distribution(
        data, solver.load_config(override={"settings": {"schedule_external_cohorts": True}})
    )
    assert on["excluded"] == [] and on["cohorts"] == ["Retake-DLD"]
    assert {o["batch"]: o["is_service"] for o in on["offerings"]} == {"ARCH": True, "Retake-DLD": False}


def test_the_workbook_prints_them_only_when_scheduled():
    def printed(**options) -> set:
        cfg, dataset, result = run("full model", **options)
        data = render.render_bytes(result["rows"], dataset["cohorts"], cfg, service_rows=result["service_rows"])
        sheet = openpyxl.load_workbook(io.BytesIO(data))["Sunday"]
        return {sheet.cell(row=r, column=2).value for r in range(render.DATA_FIRST_ROW, render.DATA_FIRST_ROW + 4)}

    assert "ARCH" not in printed(on=False)
    assert {"ARCH", "EEE"} <= printed(on=True, rooms=("OUT-1", "OUT-LAB"))
