"""Rules added after the first Spring 2027 routine, each from setting to final check.

Empty slots a day, the last two slots, fewest classes a day, preferred slots and
guests, required days off, and rooms kept for or away from a batch or a teacher.
"""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import committee_problem as cpm
import committee_solver
import committee_term as term
import domain
import main
import readiness
import routine_check
import rule_registry
import solver
from test_committee_rules import solved, week

ENGINE = Path(solver.__file__).parent


@pytest.fixture(autouse=True)
def single_worker(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SOLVER_NUM_WORKERS", "1")


def day_rows(periods, day="Monday"):
    """One section and one teacher each with exactly these classes on one day."""
    return [
        {
            "batch": "81", "section": "A", "subject_code": f"CSE-90{n}", "teacher_code": "PB", "teachers": ["PB"],
            "day": day, "period": p, "time_start": term.PERIODS[p - 1]["start"], "time_end": term.PERIODS[p - 1]["end"],
            "room": "R-101", "is_lab": False, "is_service": False,
        }
        for n, p in enumerate(periods)
    ]


def found(rows, config=None):
    return {r["key"] for r in routine_check.check_rows(rows, solver._normalize_config(config or term.raw_config()))["rules"]}


# ── Empty slots and the last two slots ──────────────────────────────────────


@pytest.mark.parametrize(
    ("periods", "total", "in_a_row"),
    [
        ((1, 3), False, False),
        ((4, 5), False, False),  # the midday break is not an empty slot
        ((1, 2, 3), False, False),
        ((1, 4), True, True),
        ((1, 3, 5), True, False),  # two empty slots, never two in a row
        ((2, 4, 5, 7), True, False),
        ((5, 7), False, False),
    ],
)
def test_empty_slots_are_counted_two_ways(periods, total, in_a_row):
    keys = found(day_rows(periods))
    assert ("section_total_gap_violations" in keys) is total
    assert ("r3_section_gap_violations" in keys) is in_a_row


def test_the_total_is_a_setting_of_its_own():
    assert "section_total_gap_violations" not in found(day_rows((1, 3, 5)), term.raw_config({"section_max_total_gaps": 2}))
    assert "section_total_gap_violations" in found(day_rows((1, 3)), term.raw_config({"section_max_total_gaps": 0}))


@pytest.mark.parametrize(
    ("periods", "day", "banned"),
    [
        ((6, 7), "Monday", True),
        ((5, 7), "Monday", False),
        ((5, 6), "Monday", False),
        ((5, 6, 7), "Monday", False),
        ((6, 7), "Friday", False),
    ],
)
def test_two_classes_are_never_only_in_the_last_two_slots(periods, day, banned):
    assert ("section_closing_pair_violations" in found(day_rows(periods, day))) is banned


def test_the_last_two_slots_follow_the_timetable():
    config = term.raw_config(settings={"periods": term.PERIODS[:6] + term.PERIODS[7:]})
    assert "section_closing_pair_violations" in found(day_rows((5, 6)), config)
    assert "section_closing_pair_violations" not in found(day_rows((4, 6)), config)


def test_a_six_slot_week_can_be_solved():
    config = term.raw_config({"daily_slot_count": 6}, settings={"periods": term.PERIODS[:6] + term.PERIODS[7:]})
    rows = term.all_rows(solved(config, limit=20.0))
    for batch, section in (("81", "A"), ("81", "B"), ("80", "A"), ("62", "A")):
        days = week(rows, batch=batch, section=section)
        assert all(ps != [5, 6] for day, ps in days.items() if day != "Friday")


# ── Fewest classes on a teaching day, and booked slots ──────────────────────


def test_one_class_on_a_day_is_caught_unless_it_is_all_there_is():
    two_days = day_rows((2, 3)) + day_rows((2,), "Tuesday")
    for n, r in enumerate(two_days):
        r["subject_code"] = f"CSE-91{n}"
    # Three separate classes fit on one day, so the lone Tuesday class was avoidable.
    assert "faculty_daily_min_violations" in found(two_days)
    assert "faculty_daily_min_violations" not in found(two_days, term.raw_config({"faculty_min_classes_per_day": 1}))
    assert "faculty_daily_min_violations" not in found(day_rows((2,)))


@pytest.mark.parametrize("counted", [False, True])
def test_booked_slots_count_only_when_switched_on(counted):
    """PB has Sunday 1 and 2 booked: five classes more pass the maximum only when those count."""
    policy = {"count_booked_in_daily_load": counted}
    sunday = day_rows((3, 4, 5, 6), "Sunday")
    assert ("faculty_daily_cap_violations" in found(sunday, term.raw_config(policy))) is counted
    single = day_rows((3,), "Sunday") + day_rows((3, 4), "Tuesday")
    for n, r in enumerate(single):
        r["subject_code"] = f"CSE-92{n}"
    assert ("faculty_daily_min_violations" in found(single, term.raw_config(policy))) is not counted
    # Never a class inside a booked slot, either way.
    assert "r4_external_block_violations" in found(day_rows((1, 2), "Sunday"), term.raw_config(policy))


# ── Preferred slots and guests ──────────────────────────────────────────────


def preferring(acronym, day_slots, **changes):
    return term.edit_faculty(term.raw_config(), acronym, preferred_slots=term.slots(day_slots), **changes)


def test_classes_that_fit_stay_in_the_preferred_slots():
    wanted = {"Monday": [1, 2, 3, 4], "Tuesday": [1, 2, 3, 4], "Wednesday": [1, 2, 3, 4]}
    result = solved(preferring("PD", wanted))
    for day, periods in week(term.all_rows(result), teacher_code="PD").items():
        assert set(periods) <= set(wanted[day])
    assert "PD" not in {o["teacher"] for o in result["soft_metrics"]["preferred_slot_overflow"]}


@pytest.mark.parametrize("marked", [{"employment_type": "guest"}, {"is_sust_adjunct": True, "employment_type": "adjunct"}])
@pytest.mark.parametrize("name", ["PD", "ZZ"])
def test_a_guest_never_leaves_their_own_slots(marked, name):
    """Whoever it is: the guest mark decides, not the name."""
    book = term.build_workbook([{**r, "teacher": name if r["teacher"] == "PD" else r["teacher"]} for r in term.rows()])
    tight = term.slots({"Monday": [1, 2], "Tuesday": [1, 2, 3]})
    config = term.raw_config()
    config["faculty"] = [f for f in config["faculty"] if f["acronym"] != "PD"]
    config["faculty"].append({"acronym": name, "preferred_slots": tight, **marked})
    result = term.solve(config, book)
    assert result["outcome"] in ("INFEASIBLE", "INPUT_ERROR")
    conflict = next(c for c in result["conflicts"] if c["code"] == "own_slots_too_few")
    assert conflict["entity_id"] == name and "6 classes" in conflict["message"] and "5 slots" in conflict["message"]


def test_the_same_teacher_may_overflow_without_the_guest_mark():
    result = solved(preferring("PD", {"Monday": [1, 2], "Tuesday": [1, 2, 3]}, employment_type="contractual"))
    (overflow,) = result["soft_metrics"]["preferred_slot_overflow"]
    assert overflow["classes_outside"] == overflow["must_overflow"] == 1


def test_only_these_slots_binds_anyone():
    result = term.solve(preferring("PD", {"Monday": [1, 2], "Tuesday": [1, 2, 3]}, preferred_slots_mode="strict"))
    assert "own_slots_too_few" in {c["code"] for c in result["conflicts"]}


def test_running_out_of_time_never_allows_an_overflow(monkeypatch):
    """Without a finished proof the preferred slots stay a must."""
    import teacher_week

    cfg = solver._normalize_config(preferring("PD", {"Monday": [1, 2, 3, 4], "Tuesday": [1, 2, 3, 4], "Wednesday": [1, 2, 3, 4]}))
    data = solver.policy_constraints.apply_policy_to_dataset(term.dataset(), cfg)
    monkeypatch.setattr(teacher_week, "SEARCH_BUDGET", 1e-9)
    assert teacher_week.teacher_need(cpm.build_problem(data, cfg), "PD").outside == 0


# ── Days a section must have off ────────────────────────────────────────────


def with_required_off(batch, section, days, **changes):
    return [
        {**s, "avoid_days": [], "required_off_days": days} if (s["batch"], s["section"]) == (batch, section) else s
        for s in term.raw_config(**changes)["sections"]
    ]


def test_a_required_day_off_is_never_given_up():
    config = term.raw_config(sections=with_required_off("81", "A", ["Sunday"]))
    rows = term.all_rows(solved(config))
    assert "Sunday" not in week(rows, batch="81", section="A")
    assert "section_required_day_off_violations" in found(day_rows((1, 2), "Sunday"), config)


def test_required_days_off_that_leave_no_room_are_named():
    result = term.solve(term.raw_config(sections=with_required_off("81", "A", term.DAYS[:6])))
    assert result["outcome"] != "FEASIBLE"
    assert any("81-A" in c["message"] for c in result["conflicts"])


# ── Rooms ───────────────────────────────────────────────────────────────────


def with_room(name, **changes):
    return [{**r, **changes} if r["name"] == name else r for r in term.raw_config()["rooms"]]


def test_a_batch_stays_out_of_a_closed_room():
    config = term.raw_config(rooms=with_room("ACL-1", excluded_batches_lab=["81"], excluded_batches_theory=["81"]))
    config["rooms"] = [{**r, "calendar_pool": "all"} for r in config["rooms"]]
    rows = term.all_rows(solved(config))
    assert not [r for r in rows if r["batch"] == "81" and r["room"] == "ACL-1"]
    bad = [{**r, "room": "ACL-1"} if r["subject_code"] == "CSE-1112" else r for r in rows]
    assert "batch_room_violations" in found(bad, config)


def test_theory_and_labs_are_closed_separately():
    rows = day_rows((1, 2))
    for r in rows:
        r["room"] = "ACL-1"
    assert "batch_room_violations" not in found(rows, term.raw_config(rooms=with_room("ACL-1", excluded_batches_lab=["81"])))
    assert "batch_room_violations" in found(rows, term.raw_config(rooms=with_room("ACL-1", excluded_batches_theory=["81"])))


def test_a_batch_without_any_room_is_named():
    rooms = [{**r, "excluded_batches_lab": ["81"]} if r["room_pool_role"] == "cse_lab" else r for r in term.raw_config()["rooms"]]
    result = term.solve(term.raw_config(rooms=rooms))
    assert "no_room_for_batch" in {c["code"] for c in result["conflicts"]}


def test_a_teacher_gets_only_the_requested_rooms():
    config = term.edit_faculty(term.raw_config(), "PB", required_rooms_theory=["R-102"], required_rooms_lab=["ACL-1"])
    rows = term.all_rows(solved(config))
    mine = [r for r in rows if r["teacher_code"] == "PB"]
    assert mine and {r["room"] for r in mine} == {"ACL-1" if r["is_lab"] else "R-102" for r in mine}
    other = [{**r, "room": "R-101"} if r["teacher_code"] == "PB" and not r["is_lab"] else r for r in rows]
    assert "teacher_room_violations" in found(other, config)


def test_a_shared_class_needs_a_room_both_teachers_asked_for():
    book = term.build_workbook([
        {**r, "teacher": "PA,PB"} if (r["code"], r["section"]) == ("CSE-1111", "A") else r for r in term.rows()
    ])
    config = term.edit_faculty(term.raw_config(), "PA", required_rooms_theory=["R-101"])
    config = term.edit_faculty(config, "PB", required_rooms_theory=["R-102"])
    data = term.dataset(book)
    if not any(len(o["teachers"]) > 1 for o in data["offerings"]):
        for o in data["offerings"]:
            if (o["code"], o["section"]) == ("CSE-1111", "A"):
                o["teachers"] = ["PA", "PB"]
    cfg = solver._normalize_config(config)
    problem = cpm.build_problem(solver.policy_constraints.apply_policy_to_dataset(data, cfg), cfg)
    assert "teacher_room_unavailable" in {c["code"] for c in committee_solver.direct_conflicts(problem)}


def test_a_requested_room_outside_the_fixed_rooms_is_named():
    config = term.edit_faculty(term.raw_config(), "PE", required_rooms_lab=["ACL-1"])
    result = term.solve(config)
    conflict = next(c for c in result["conflicts"] if c["code"] == "teacher_room_unavailable")
    assert "PE" in conflict["message"] and "CSE-2222" in conflict["message"]


def test_too_many_classes_for_one_requested_room_is_named():
    config = term.raw_config(rooms=with_room("R-102", unavailable_days=term.DAYS[1:]))
    config = term.edit_faculty(config, "PB", required_rooms_theory=["R-102"])
    codes = {c["code"] for c in term.solve(config)["conflicts"]}
    assert codes & {"teacher_room_shortage", "too_few_slots_for_course", "teacher_week_over_capacity"}


def test_the_ready_check_names_a_requested_room_that_is_gone():
    cfg = solver._normalize_config(term.edit_faculty(term.raw_config(), "PB", required_rooms_theory=["R-102", "OLD-9"]))
    report = readiness.check(term.dataset(), cfg)
    (warning,) = [w for w in report["warnings"] if w["code"] == "teacher_room_unknown"]
    assert "PB" in warning["message"] and "OLD-9" in warning["message"] and "R-102" not in warning["message"]


# ── Nothing changes until it is set; old settings still load ────────────────


def test_empty_settings_leave_the_problem_as_it_was():
    def problem(config):
        cfg = solver._normalize_config(config)
        data = solver.policy_constraints.apply_policy_to_dataset(term.dataset(), cfg)
        return cpm.build_problem(data, cfg)

    plain = term.raw_config()
    empty = term.raw_config(
        rooms=[{**r, "excluded_batches_theory": [], "excluded_batches_lab": []} for r in plain["rooms"]],
        sections=[{**s, "required_off_days": []} for s in plain["sections"]],
        faculty=[{**f, "required_rooms_theory": [], "required_rooms_lab": []} for f in plain["faculty"]],
    )
    a, b = problem(plain), problem(empty)
    assert a.items == b.items and a.teachers == b.teachers and a.sections == b.sections


OLD_KEYS = {
    "adjunct_day_bands": {"two_courses_max_days": 1, "three_courses_max_days": 1},
    "strict_adjunct_day_bands": True,
    "low_credit_cse_theory_consecutive": True,
    "guest_pending_availability_mode": "strict_whitelist",
}


def test_an_old_saved_policy_loads_and_its_old_keys_do_nothing():
    old = domain.CommitteePolicySnapshot.from_dict({**term.ALL_RULES, **OLD_KEYS})
    assert old == domain.CommitteePolicySnapshot.from_dict(term.ALL_RULES)
    assert domain.unknown_policy_keys({**term.ALL_RULES, **OLD_KEYS}) == ["name", "snapshot_id"]


def test_a_misspelt_rule_is_reported_before_generating():
    cfg = solver._normalize_config(term.raw_config({"section_max_total_gap": 1}))
    report = readiness.check(term.dataset(), cfg)
    assert any("section_max_total_gap" in w["message"] for w in report["warnings"] if w["code"] == "unknown_rule_setting")


def test_retired_settings_and_teacher_names_are_gone_from_the_engine():
    """D2: a rule has one meaning. No old copy, and no rule for a named person."""
    for path in ENGINE.glob("*.py"):
        text = path.read_text(encoding="utf-8")
        if path.name != "domain.py":
            assert not [k for k in ("adjunct_day_bands", "low_credit_cse_theory_consecutive") if k in text], path.name
        assert not re.search(r"""["'](PRB|SDR|MKH|AKM)["']""", text), path.name


def test_preferring_days_off_in_a_row_never_stops_a_routine():
    result = solved(term.raw_config({"adjunct_prefer_consecutive_off_days": True}))
    assert "adjuncts_with_split_days_off" in result["soft_metrics"]


# ── One verdict, wherever the routine comes from ────────────────────────────


# ── Two days off in a row for full-time and contractual teachers ────────────

PAIRS = [set(p) for p in zip(term.DAYS, [*term.DAYS[1:], term.DAYS[0]])]


def rests(rows, acronym):
    off = set(term.DAYS) - set(week(rows, teacher_code=acronym))
    return any(pair <= off for pair in PAIRS)


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_full_time_and_contractual_teachers_rest_two_days_in_a_row(seed):
    rows = term.all_rows(solved(term.raw_config(), seed=seed))
    assert [t for t in ("PA", "PB", "PC", "PD", "PE", "PF") if not rests(rows, t)] == []


def spread(days, acronym="PB"):
    return [{**r, "teacher_code": acronym, "teachers": [acronym]} for day in days for r in day_rows((1, 2), day)]


@pytest.mark.parametrize(
    ("days", "acronym", "split"),
    [
        (("Monday", "Wednesday", "Friday", "Saturday"), "PB", True),  # full-time
        (("Monday", "Wednesday", "Friday", "Saturday"), "PC", True),  # contractual
        (("Monday", "Wednesday", "Friday", "Saturday"), "ADA", False),  # adjuncts are not covered
        (("Monday", "Wednesday", "Friday"), "PB", False),  # Saturday and Sunday are next to each other
        (("Sunday", "Monday", "Tuesday", "Wednesday", "Saturday"), "PB", False),
    ],
)
def test_split_days_off_are_caught_in_any_routine(days, acronym, split):
    key = "faculty_consecutive_days_off_violations"
    assert (key in found(spread(days, acronym))) is split
    assert key not in found(spread(days, acronym), term.raw_config({"faculty_consecutive_off_days": False}))


@pytest.mark.parametrize(("employment_type", "named"), [("permanent", True), ("contractual", True), ("adjunct", False)])
def test_days_off_in_a_row_that_cannot_be_kept_are_named(employment_type, named):
    # Six classes and exactly six open slots, on four days that leave no two free days together.
    config = term.edit_faculty(
        term.raw_config({"faculty_min_classes_per_day": 1}), "PB", employment_type=employment_type,
        preferred_slots_mode="strict",
        preferred_slots=term.slots({"Monday": [1, 2], "Wednesday": [1, 2], "Friday": [1], "Saturday": [1]}),
        external_blocked_slots=[],
    )
    cfg = solver._normalize_config(config)
    problem = cpm.build_problem(solver.policy_constraints.apply_policy_to_dataset(term.dataset(), cfg), cfg)
    assert problem.teachers["PB"].load == 6
    conflicts = [c for c in committee_solver.direct_conflicts(problem) if c["code"] == "no_days_off_in_a_row"]
    assert [c["entity_id"] for c in conflicts] == (["PB"] if named else [])


def test_the_days_off_shown_are_the_pair():
    rows = spread(("Sunday", "Monday", "Wednesday", "Saturday"))
    result = term.judge(rows)
    shown = json.dumps(result, default=str)
    assert '"Thursday", "Friday"' in shown


@pytest.fixture(scope="module")
def finished():
    result = term.solve()
    assert result["validation"]["ok"], result["validation"]["policy_violations"]
    return term.all_rows(result)


def test_a_finished_routine_passes_the_same_check(finished):
    cfg = solver._normalize_config(term.raw_config())
    bare = [
        {k: r[k] for k in ("batch", "section", "subject_code", "room", "day", "period")} | {"teacher_codes": r["teachers"]}
        for r in copy.deepcopy(finished)
    ]
    report = routine_check.check_rows(bare, cfg)
    assert report["ok"] and report["unchecked_classes"] == 0, report["rules"]
    bare[0]["day"], bare[0]["period"] = "Friday", 4
    assert json.dumps(routine_check.check_rows(bare, cfg))


# ── From the request to the file ────────────────────────────────────────────


@pytest.fixture()
def jobs(monkeypatch):
    """Run one generation the way `/generate` does, with a canned solver answer."""
    for name in ("SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ENGINE_AUTH_MODE", "optional")
    files = []
    monkeypatch.setattr(main.job_store, "save_workbook", lambda job, data, **_: files.append(job) or f"x/{job}.xlsx")

    def run(config, solved_as=None):
        if solved_as is not None:
            monkeypatch.setattr(main.solver, "solve", lambda *a, **k: copy.deepcopy(solved_as))
        main.job_store.create_job("gate", input_fingerprint="abc")
        main._run_job("gate", term.workbook(), config, 5.0)
        return main.job_store.get_job("gate"), files

    return run


def test_a_routine_that_breaks_a_hard_rule_gets_no_file(jobs):
    good = term.solve()
    job, files = jobs(term.raw_config(), good)
    assert job["state"] == "done" and files == ["gate"]

    files.clear()
    bad = copy.deepcopy(good)
    bad["validation"]["ok"] = False
    bad["validation"]["policy_violations"]["section_total_gap_violations"] = 2
    job, files = jobs(term.raw_config(), bad)
    assert (job["state"], job["outcome"], files) == ("failed", "RULE_CHECK_FAILED", [])
    assert "SEC-11" in job["error"]


def test_without_settings_nothing_is_generated(jobs):
    job, files = jobs(None)
    assert job["state"] == "failed" and files == []
    assert "No settings were sent" in job["error"]


def test_an_edited_routine_can_be_checked_over_http(finished, jobs):
    main.PARSE_RATE_LIMITER.reset()
    client = TestClient(main.app)
    rows = [
        {k: r[k] for k in ("batch", "section", "subject_code", "room", "day", "period")} | {"teacher_codes": r["teachers"]}
        for r in finished
    ]

    def check(rows, config):
        return client.post("/api/timetable/check-routine", json={"rows": rows, "config": config})

    good = check(rows, term.raw_config()).json()
    assert good["checked"] and good["ok"], good["rules"]

    config = term.raw_config()
    config["policy_snapshot"]["section_max_total_gaps"] = 1
    edited = [{**row, "section": "A", "batch": "81", "day": "Monday", "subject_code": f"CSE-90{n}", "period": p,
               "room": "R-101", "teacher_codes": ["PB"]} for n, (row, p) in enumerate(zip(rows, (1, 3, 5)))]
    report = check(edited, config).json()
    (rule,) = [r for r in report["rules"] if r["rule_id"] == "SEC-11"]
    assert rule["blocking"] and not report["ok"]
    assert "81-A" in rule["details"][0]["message"]
    assert check(rows, None).status_code == 400


#: Rules that touch each other, and what the changed one must still say.
AGREED = {
    "CAL-07": ("all before", "or all after", "never on both sides"),
    "SEC-03": ("SEC-11",),
    "SEC-04": ("SEC-09",),
    "SEC-09": ("CAL-07",),
    "SEC-11": ("SEC-03", "break is not"),
    "FAC-05": ("proven not to fit", "never because time ran out", "Guests"),
    "FAC-07": ("impossible is exempt", "Booked slots count"),
    "FAC-12": ("never blocks",),
    "FAC-13": ("Days chosen on the Faculty page are kept", "Adjuncts and guests are not covered"),
}


def test_rules_that_touch_each_other_do_not_contradict():
    for rule_id, words in AGREED.items():
        summary = " ".join(rule_registry.get_rule(rule_id).summary.split())
        for word in words:
            assert word in summary, (rule_id, word, summary)
