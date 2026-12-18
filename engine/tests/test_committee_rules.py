"""The Spring 2027 committee rules, each from setting to routine to final check."""

from __future__ import annotations

import copy
import itertools
from collections import defaultdict

import pytest

import committee_term as term
from conftest import make_row

DAYTIME = [1, 2, 3, 4, 5, 6, 7]


@pytest.fixture(autouse=True)
def single_worker(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SOLVER_NUM_WORKERS", "1")


@pytest.fixture(scope="module")
def base():
    result = term.solve()
    assert result["outcome"] == "FEASIBLE", result.get("error")
    return result


def week(rows, **match):
    out = defaultdict(list)
    for r in rows:
        if all(str(r[k]) == str(v) for k, v in match.items()):
            out[r["day"]].append(int(r["period"]))
    return {d: sorted(ps) for d, ps in out.items()}


def solved(config, file_bytes=None, **kwargs):
    result = term.solve(config, file_bytes, **kwargs)
    assert result["outcome"] == "FEASIBLE", result.get("error")
    assert result["validation"]["ok"], (result["validation"]["policy_violations"], result["validation"]["details"])
    return result


# ── The whole rule set together ─────────────────────────────────────────────


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_every_rule_holds_at_once(seed):
    result = solved(term.raw_config(), seed=seed)
    rows = term.all_rows(result)
    assert len(rows) == 41
    assert all(r["room"] not in (None, "", "TBA") for r in rows)
    assert all(int(r["period"]) in DAYTIME for r in rows)

    for teacher in {r["teacher_code"] for r in rows}:
        assert len(week(rows, teacher_code=teacher)) <= 5
    assert "Sunday" not in week(rows, teacher_code="PB") or min(week(rows, teacher_code="PB")["Sunday"]) > 2
    assert max(len(ps) for ps in week(rows, teacher_code="PC").values()) <= 3

    # Five preferred slots for six classes: the slots are full and only one class goes elsewhere.
    (overflow,) = result["soft_metrics"]["preferred_slot_overflow"]
    assert overflow["teacher"] == "PD" and overflow["classes_outside"] == overflow["must_overflow"]

    # Nobody comes in for a single class, and no section waits through two empty slots.
    # PF has a double class and two classes that must be on separate days, so one short day cannot be avoided.
    (exempt,) = result["soft_metrics"]["short_teaching_days_allowed"]
    assert exempt["teacher"] == "PF" and len(exempt["days"]) == 1
    for teacher in {r["teacher_code"] for r in rows} - {"PF"}:
        assert all(len(ps) >= 2 for ps in week(rows, teacher_code=teacher).values())
    for batch, section in (("81", "A"), ("81", "B"), ("80", "A"), ("62", "A")):
        for day, ps in week(rows, batch=batch, section=section).items():
            assert ps[-1] - ps[0] + 1 - len(ps) <= 1
            assert ps != [6, 7] or day == "Friday"
            assert day != "Friday" or ps[-1] < 4 or ps[0] > 4

    # Adjuncts: two courses on two days at most; two classes back to back before or after the break.
    assert len(week(rows, teacher_code="ADA")) <= 2
    ((a, b),) = week(rows, teacher_code="ADB").values()
    assert b == a + 1 and not (a <= 4 < b)

    # Sections: never one class, except the retake course, which gets one double class.
    for batch, section in (("81", "A"), ("81", "B"), ("80", "A"), ("62", "A")):
        assert all(len(ps) >= 2 for ps in week(rows, batch=batch, section=section).values())
    ((a, b),) = week(rows, batch="99").values()
    assert b == a + 1
    assert len(week(rows, batch="62")) <= 4
    assert "Friday" not in week(rows, batch="81", section="B")

    # The double theory class, with one lab class beside it and the other on another day.
    ((day, (a, b)),) = week(rows, subject_code="CSE-4267").items()
    lab = week(rows, subject_code="CSE-4268")
    assert len(lab) == 2 and b == a + 1
    assert lab[day][0] in (a - 1, b + 1)

    # 2-credit lab: a pair in one lab and one class on another day.
    pattern = week(rows, subject_code="CSE-4116")
    assert sorted(len(ps) for ps in pattern.values()) == [1, 2]
    pair_day = next(d for d, ps in pattern.items() if len(ps) == 2)
    assert len({r["room"] for r in rows if r["subject_code"] == "CSE-4116" and r["day"] == pair_day}) == 1
    assert {r["room"] for r in rows if r["subject_code"] == "CSE-2222"} == {"ECL-1"}


# ── The final check catches a routine changed by hand ───────────────────────


def move(rows, pick, **to):
    rows = copy.deepcopy(rows)
    target = next(r for r in rows if pick(r))
    target.update(to)
    if "period" in to:
        p = next(p for p in term.PERIODS if p["idx"] == to["period"])
        target.update(time_start=p["start"], time_end=p["end"])
    return rows


def violations(rows, config=None):
    report = term.judge(rows, config)
    assert report["ok"] is False
    return report["policy_violations"]


def test_hand_made_changes_are_caught(base):
    rows = term.all_rows(base)
    assert term.judge(rows)["ok"] is True

    fixed = move(rows, lambda r: r["subject_code"] == "CSE-2222", room="ACL-1")
    assert violations(fixed)["fixed_room_violations"] == 1

    online = move(rows, lambda r: r["subject_code"] == "GED-1115", period=8)
    assert violations(online)["online_session_violations"] == 1

    apart = move(rows, lambda r: r["teacher_code"] == "ADB", day="Saturday")
    found = violations(apart)
    assert found["adjunct_compactness_violations"] == 1

    retake = move(rows, lambda r: r["batch"] == "99", day="Thursday")
    assert violations(retake)["section_min_daily_violations"] >= 1

    beside = [r for r in rows if r["subject_code"] == "CSE-4268"]
    same_day = copy.deepcopy(rows)
    for r in same_day:
        if r["subject_code"] == "CSE-4268":
            r["day"] = beside[0]["day"]
    assert violations(same_day)["double_theory_lab_violations"] == 1

    split = [r for r in copy.deepcopy(rows) if r["subject_code"] == "CSE-4116"]
    days = itertools.cycle(["Sunday", "Tuesday", "Thursday"])
    spread = [r for r in copy.deepcopy(rows) if r["subject_code"] != "CSE-4116"]
    spread += [{**r, "day": next(days)} for r in split]
    assert violations(spread)["r12_sessional_pattern_violations"] >= 1


def test_six_teaching_days_and_day_limits_are_caught(base):
    rows = copy.deepcopy(term.all_rows(base))
    for r, day in zip([r for r in rows if r["teacher_code"] == "PE"], term.DAYS):
        r["day"] = day
    assert violations(rows)["faculty_weekly_days_off_violations"] == 1

    rows = copy.deepcopy(term.all_rows(base))
    for r, day in zip([r for r in rows if r["teacher_code"] == "ADA"], term.DAYS):
        r["day"] = day
    assert violations(rows)["r6_adjunct_band_violations"] == 1

    rows = copy.deepcopy(term.all_rows(base))
    for r, day in zip([r for r in rows if r["batch"] == "62"], term.DAYS):
        r["day"] = day
    assert violations(rows)["section_weekly_day_violations"] == 1


def test_six_friday_classes_are_caught(base):
    rows = copy.deepcopy(term.all_rows(base))
    for r, p in zip([r for r in rows if (r["batch"], r["section"]) == ("81", "A")], (1, 2, 3, 5, 6, 7)):
        r.update(day="Friday", period=p)
    assert violations(rows)["friday_layout_violations"] == 1


@pytest.mark.parametrize(
    ("jummah", "periods", "split"),
    [
        (4, (5, 6), False),  # all after Jummah is fine, for two classes too
        (4, (5, 6, 7), False),
        (4, (1, 2, 3), False),
        (4, (3, 5), True),
        (5, (3, 4, 6), True),
        (5, (3, 4), False),
        (3, (2, 4), True),
        (3, (4, 5), False),  # on both sides of the midday break, on one side of Jummah
        (6, (3, 4, 5), False),
        (None, (3, 5), False),
    ],
)
def test_friday_classes_stay_on_one_side_of_the_saved_jummah_slot(base, jummah, periods, split):
    rows = [r for r in copy.deepcopy(term.all_rows(base)) if r["day"] != "Friday"]
    friday = [r for r in rows if (r["batch"], r["section"]) == ("81", "A")][: len(periods)]
    for r, p in zip(friday, periods):
        r.update(day="Friday", period=p)
    config = term.raw_config(settings={"friday_jummah_period": jummah})
    found = term.judge(rows, config)["policy_violations"]
    assert found.get("friday_layout_violations", 0) == int(split)


# ── Each setting changes the routine ────────────────────────────────────────


def test_a_rule_that_is_off_is_not_enforced(base):
    """The same routine is judged by the settings, not by anything built in."""
    rows = move(term.all_rows(base), lambda r: r["teacher_code"] == "ADB", day="Saturday")
    relaxed = term.raw_config(policy={"adjunct_two_classes_consecutive": False, "adjunct_max_gap": None})
    assert "adjunct_compactness_violations" not in term.judge(rows, relaxed)["policy_violations"]


def test_days_to_avoid_follow_the_setting():
    sections = [{**s, "avoid_days": ["Sunday", "Monday"]} for s in term.raw_config()["sections"]]
    # Preferred slots are a must and a day to avoid is a wish, so keep the two apart here.
    config = term.edit_faculty(term.raw_config(sections=sections), "PD", preferred_slots=[])
    rows = term.all_rows(solved(config))
    busy = {r["day"] for r in rows if r["batch"] in ("81", "80", "62")}
    assert not busy & {"Sunday", "Monday"}


def test_avoided_days_are_given_up_in_order():
    """Two weekdays hold 18 of the 20 classes, so the section with order 1 gives up Friday."""
    full = {"R-101": [7], "ACL-1": [1, 5, 6, 7]}
    sections = [
        {"batch": "81", "section": "A", "avoid_days": ["Friday"], "avoid_day_rank": 2},
        {"batch": "81", "section": "B", "avoid_days": ["Friday"], "avoid_day_rank": 1},
    ]
    rows = [r for r in term.rows() if r["batch"] == "81"]
    config = term.raw_config(
        days=["Wednesday", "Thursday", "Friday"],
        policy={"faculty_min_days_off": 0, "section_day_targets": {}, "light_load_extra_day_off": False},
        sections=sections,
        rooms=[
            {**r, "booked_slots": term.slots({d: full[r["name"]] for d in ("Wednesday", "Thursday")})}
            for r in term.raw_config()["rooms"]
            if r["name"] in full
        ],
        faculty=[{"acronym": t} for t in ("PA", "PB", "PC", "ADA")],
    )
    book = term.build_workbook(rows)
    result = solved(config, book, limit=20.0)
    used = {d["section"]: d["classes"] for d in result["soft_metrics"]["avoided_day_classes"]}
    assert used.get("81-B", 0) > 0
    assert used.get("81-B", 0) >= used.get("81-A", 0)


@pytest.mark.parametrize("policy, course, expected", [
    ("one_beside_one_other_day", "off", 0),
    ("off", "one_beside_one_other_day", 1),
    ("one_beside_one_other_day", "inherit", 1),
])
def test_a_double_theory_course_can_choose_its_own_lab_layout(base, policy, course, expected):
    """The admin sets it on the theory course, and it wins over the policy."""
    rows = copy.deepcopy(term.all_rows(base))
    day = next(r["day"] for r in rows if r["subject_code"] == "CSE-4268")
    for r in rows:
        if r["subject_code"] == "CSE-4268":
            r["day"] = day
    config = term.raw_config({"double_theory_lab_layout": policy})
    for row in config["courses"]:
        if row["code"] == "CSE-4267":
            row["lab_layout"] = course
    assert term.judge(rows, config)["policy_violations"].get("double_theory_lab_violations", 0) == expected


def test_weekly_class_count_is_a_course_setting():
    config = term.raw_config()
    config["courses"].append({"code": "CSE-1117", "title": "x", "class_type": "theory", "default_weekly_sessions": 3})
    rows = term.all_rows(solved(config))
    assert len([r for r in rows if r["subject_code"] == "CSE-1117" and r["section"] == "A"]) == 3


def test_fixed_room_is_optional():
    config = term.raw_config()
    config["courses"] = [c for c in config["courses"] if c["code"] != "CSE-2222"]
    rows = term.all_rows(solved(config))
    assert all(r["room"].startswith("ACL") for r in rows if r["subject_code"] == "CSE-2222")


def test_green_slots_can_bind_the_whole_week():
    config = term.edit_faculty(
        term.raw_config(),
        "PD",
        preferred_slots_mode="strict",
        preferred_slots=term.slots({"Monday": [1, 2, 3], "Tuesday": [1, 2, 3], "Wednesday": [1, 2, 3]}),
    )
    rows = term.all_rows(solved(config))
    assert set(week(rows, teacher_code="PD")) <= {"Monday", "Tuesday", "Wednesday"}


def test_next_semester_needs_only_settings():
    """Other batches, calendars, rooms and break position, with no code change."""
    rows = [
        {**r, "batch": {"81": "90", "80": "89", "62": "71", "99": "55"}[r["batch"]]} for r in term.rows()
    ]
    rename = {"81": "90", "80": "89", "62": "71"}
    config = term.raw_config(
        sections=[{**s, "batch": rename[s["batch"]]} for s in term.raw_config()["sections"]],
        rooms=[{**r, "name": f"NEW-{r['name']}"} for r in term.raw_config()["rooms"]],
        courses=[
            {"code": "CSE-2222", "title": "x", "class_type": "lab", "fixed_rooms": ["NEW-ECL-1"]},
            {"code": "CSE-4267", "title": "ML", "class_type": "theory", "credit": 2.0, "theory_slot_mode": "consecutive_pair"},
        ],
        settings={"break_after_period": 3, "friday_jummah_period": 3, "semester_label": "Summer 2027"},
    )
    out = term.all_rows(solved(config, term.build_workbook(rows)))
    ((a, b),) = week(out, teacher_code="ADB").values()
    assert not (a <= 3 < b)
    assert {r["room"] for r in out if r["subject_code"] == "CSE-2222"} == {"NEW-ECL-1"}


# ── Retake sections, guests of other departments, joint sections ────────────


def test_retake_section_with_three_classes():
    book = term.workbook(extra=[make_row("99", "R", "CSE-2101", teacher="PF")], drop={"CSE-2101"})
    config = term.raw_config()
    config["courses"] = [c for c in config["courses"] if c["code"] != "CSE-2101"] + [
        {"code": "CSE-2101", "title": "Data Structures", "credit": 3.0, "class_type": "theory", "default_weekly_sessions": 3}
    ]
    pattern = week(term.all_rows(solved(config, book)), batch="99")
    assert sorted(len(ps) for ps in pattern.values()) == [1, 2]


def test_students_of_another_department_are_never_double_booked():
    extra = [
        make_row("CE", "WD", "GED-5001", teacher="X1", dept="CE"),
        make_row("CE", "WD", "GED-5002", teacher="X2", dept="CE"),
        make_row("CE", "WD", "GED-5003", teacher="X3", dept="CE"),
    ]
    config = term.raw_config()
    config["faculty"] += [{"acronym": t, "employment_type": "contractual"} for t in ("X1", "X2", "X3")]
    config["rooms"] += [{"name": n, "is_lab": False, "room_pool_role": "other"} for n in ("CE-1", "CE-2")]
    config["schedule_external_cohorts"] = True
    result = solved(config, term.workbook(extra))
    used = [(r["day"], r["period"]) for r in term.all_rows(result) if r["batch"] == "CE"]
    assert len(used) == len(set(used)) == 6


def test_a_joint_row_speaks_for_both_sections():
    config = term.raw_config()
    config["sections"].append({"batch": "70", "section": "F+G", "calendar_system": "trimester", "student_count": 80})
    catalog = term.solver._normalize_config(config)["sections_catalog"]
    assert catalog["70", "F"]["calendar_system"] == catalog["70", "G"]["calendar_system"] == "trimester"
    assert catalog["70", "F+G"]["student_count"] == 80 and catalog["70", "F"]["student_count"] is None


# ── Online classes ──────────────────────────────────────────────────────────


def crowded_config(online: bool):
    """Two weekdays and two rooms: some theory cannot fit on campus."""
    return term.raw_config(
        days=["Sunday", "Monday", "Tuesday"],
        policy={
            "allow_online_slot": online,
            "faculty_min_days_off": 0,
            "section_day_targets": {},
            "light_load_extra_day_off": False,
            "never_single_class_day": False,
            "adjunct_day_limits": None,
            "adjunct_max_gap": None,
            "allow_theory_in_cse_labs": False,
        },
        rooms=[
            {"name": "R-101", "is_lab": False, "room_pool_role": "general", "unavailable_days": ["Tuesday"],
             "booked_slots": term.slots({"Sunday": [5, 6, 7], "Monday": [5, 6, 7]})},
        ],
        sections=[],
        courses=[],
        faculty=[{"acronym": t} for t in ("PA", "PB", "PC", "PD", "PE")],
        settings={"allow_online_periods": online, "allow_theory_in_cse_labs": False},
    )


CROWDED = [
    make_row("81", "A", "CSE-1111", teacher="PA"),
    make_row("81", "A", "CSE-1113", teacher="PB"),
    make_row("81", "A", "GED-1115", teacher="PC", dept="GED"),
    make_row("81", "A", "CSE-1117", teacher="PD"),
    make_row("81", "A", "CSE-1119", teacher="PE"),
]


def test_online_stays_off_unless_switched_on():
    result = term.solve(crowded_config(False), term.build_workbook(CROWDED))
    assert result["outcome"] == "INFEASIBLE" and result["proven_infeasible"] is True
    (shortage,) = [c for c in result["conflicts"] if c["code"] == "weekly_room_shortage"]
    assert "10" in shortage["message"] and "8" in shortage["message"]


def test_online_takes_only_the_classes_that_cannot_fit_general_courses_first():
    result = term.solve(crowded_config(True), term.build_workbook(CROWDED), limit=25.0)
    assert result["outcome"] == "FEASIBLE", result.get("error")
    online = [r for r in term.all_rows(result) if int(r["period"]) == 8]
    assert len(online) == 2
    assert {r["subject_code"] for r in online} == {"GED-1115"}
    assert not any(r["is_lab"] for r in online)


# ── Impossible input names its reason ───────────────────────────────────────


@pytest.mark.parametrize(
    ("change", "code", "words"),
    [
        (
            lambda c: term.edit_faculty(c, "PD", employment_type="contractual", off_days=term.DAYS[:6]),
            "too_few_slots_for_course",
            "PD",
        ),
        (
            lambda c: term.edit_faculty(c, "PE", max_classes_per_day=1),
            "teacher_week_over_capacity",
            "PE has 9 classes",
        ),
        (
            lambda c: {**c, "rooms": [r for r in c["rooms"] if r["name"] != "ECL-1"]},
            "fixed_room_unavailable",
            "ECL-1",
        ),
    ],
)
def test_impossible_settings_name_the_reason(change, code, words):
    result = term.solve(change(term.raw_config()))
    assert result["proven_infeasible"] is True
    messages = [c["message"] for c in result["conflicts"] if c["code"] == code]
    assert messages and any(words in m for m in messages), result["conflicts"]


def test_running_out_of_time_is_not_called_impossible():
    result = term.solve(limit=0.01)
    assert result["outcome"] == "TIME_LIMIT_EXHAUSTED"
    assert result["proven_infeasible"] is False
    assert "does not mean" in result["error"]


# ── Rooms and seats ─────────────────────────────────────────────────────────


def seated_config(capacities: dict[str, int | None], students: dict[str, int]):
    config = term.raw_config()
    config["settings"]["match_room_sizes"] = True
    config["rooms"] = [{**r, "capacity": capacities.get(r["name"], capacities.get("*"))} for r in config["rooms"]]
    config["sections"] = [
        {**s, "student_count": students.get(f"{s['batch']}-{s['section']}", students.get("*"))} for s in config["sections"]
    ]
    return config


def assert_named_rooms_without_clashes(result, config):
    rows = term.all_rows(result)
    used = [(r["room"], r["day"], r["period"]) for r in rows]
    assert len(used) == len(set(used)) and all(room != "TBA" for room, _, _ in used)
    seats = {r["name"]: r.get("capacity") for r in config["rooms"]}
    count = {(s["batch"], s["section"]): s.get("student_count") for s in config["sections"]}
    for r in rows:
        size, need = seats[r["room"]], count.get((r["batch"], r["section"]))
        assert size is None or need is None or size >= need, r


@pytest.mark.parametrize(
    ("capacities", "students"),
    [
        ({}, {}),
        ({"*": 60}, {"*": 45}),
        ({"*": 40, "R-101": 70, "ACL-1": 70, "ECL-1": 70}, {"*": 40, "81-A": 65, "80-A": 65}),
        ({"*": 40, "R-102": 70, "ACL-1": 70, "ECL-1": 70}, {"81-B": 65, "80-A": 65}),
    ],
    ids=["no numbers", "all large", "one large room for two large sections", "double class needs the large room"],
)
def test_seats(capacities, students):
    config = seated_config(capacities, students)
    assert_named_rooms_without_clashes(solved(config, limit=20.0), config)


def test_a_section_larger_than_every_room_is_named():
    config = seated_config({"*": 40}, {"81-A": 90})
    result = term.solve(config)
    assert result["proven_infeasible"] is True
    assert any(c["code"] == "no_room_for_course" and "90 seats" in c["message"] for c in result["conflicts"])


def joint_row(code="CSE-5101", **extra):
    return term.make_row("77", "A+B", code, teacher="PF", **extra)


def joint_config(gallery=True, seats=None, **students):
    config = term.raw_config()
    config["settings"]["match_room_sizes"] = True
    if gallery:
        config["rooms"].append({"name": "HALL", "is_gallery": True, "room_pool_role": "gallery", "calendar_pool": "all"})
    for room in config["rooms"]:
        room["capacity"] = None if seats is None else 100 if room["name"] == "HALL" else seats
    config["sections"] += [
        {"batch": "77", "section": s, "calendar_system": "bi_semester", "student_count": n} for s, n in students.items()
    ]
    return config


def rooms_of(result, code):
    return {r["room"] for r in term.all_rows(result) if r["subject_code"] == code}


def test_joint_theory_of_unknown_size_uses_the_gallery():
    file_bytes = term.workbook([joint_row(), joint_row("CSE-5103")])
    result = term.solve(joint_config(), file_bytes, limit=20.0)
    assert result["validation"]["ok"], result["validation"]
    assert rooms_of(result, "CSE-5101") | rooms_of(result, "CSE-5103") == {"HALL"}


def test_joint_theory_still_runs_when_the_gallery_cannot_take_it():
    file_bytes = term.workbook([joint_row()])
    config = joint_config()
    hall = next(r for r in config["rooms"] if r["name"] == "HALL")
    # Open in three slots, when the teacher is busy: the gallery is a wish, so this is not "impossible".
    hall["available_slots"] = term.slots({"Monday": [1, 2, 3]})
    term.edit_faculty(config, "PF", external_blocked_slots=term.slots({"Monday": [1, 2, 3]}))
    result = term.solve(config, file_bytes, limit=20.0)
    assert result["validation"]["ok"], result["conflicts"]
    assert rooms_of(result, "CSE-5101") and "HALL" not in rooms_of(result, "CSE-5101")


def test_joint_section_follows_its_student_count():
    file_bytes = term.workbook([joint_row()])
    small = cpm_rooms(joint_config(seats=44, A=20, B=22), file_bytes)
    large = cpm_rooms(joint_config(seats=44, A=28, B=30), file_bytes)
    assert "R-101" in small and large == ["HALL"]


def cpm_rooms(config, file_bytes, code="CSE-5101"):
    cfg = term.solver._normalize_config(config)
    data = term.solver.policy_constraints.apply_policy_to_dataset(term.dataset(file_bytes), cfg)
    problem = term.solver.committee_problem.build_problem(data, cfg)
    return list(next(i.rooms for i in problem.items if i.code == code))


def test_a_joint_lab_larger_than_every_lab_is_placed_and_reported():
    import readiness

    file_bytes = term.workbook([joint_row("CSE-5102", credit=1.5)])
    config = joint_config(seats=44, A=28, B=30)
    cfg = term.solver._normalize_config(config)
    ready = readiness.check(term.dataset(file_bytes), cfg)
    warning = next(w for w in ready["warnings"] if w["code"] == "lab_group_over_seats")
    assert "CSE-5102" in warning["message"] and "58 students" in warning["message"]
    result = term.solve(config, file_bytes, limit=20.0)
    assert result["validation"]["ok"], result["validation"]
    assert rooms_of(result, "CSE-5102") <= {"ACL-1", "ACL-2"}


# ── Friday: 4 classes at most, 5 only when nothing else works, 6 never ──────


def friday_only(classes: int, jummah: int = 6) -> dict:
    rows = [make_row("81", "A", f"CSE-11{n}1", credit=2.0, teacher=f"F{n}") for n in range(classes)]
    config = term.raw_config(
        days=["Friday"],
        faculty=[{"acronym": f"F{n}", "employment_type": "permanent"} for n in range(classes)],
        sections=[{"batch": "81", "section": "A", "calendar_system": "bi_semester"}],
        settings={"friday_jummah_period": jummah},
    )
    return term.solve(config, term.build_workbook(rows), limit=20.0)


@pytest.mark.parametrize("classes", [4, 5])
def test_a_section_may_have_five_friday_classes_when_nothing_else_works(classes):
    result = friday_only(classes)
    assert result["validation"]["ok"], result["conflicts"]
    assert len(term.all_rows(result)) == classes


def test_six_friday_classes_stop_with_the_reason():
    result = friday_only(6)
    assert result["proven_infeasible"] is True
    (reason,) = [c for c in result["conflicts"] if c["code"] == "friday_class_limit"]
    assert "81-A has 6 classes" in reason["message"] and "at most 5 on a Friday" in reason["message"]


def test_a_friday_holds_only_what_fits_on_one_side_of_jummah():
    result = friday_only(4, jummah=4)
    (reason,) = [c for c in result["conflicts"] if c["code"] == "friday_class_limit"]
    assert "at most 3 on a Friday" in reason["message"]
