"""Classes per week come from the credit table in Settings and the Courses page.

The workbook's No. Of Classes, Class Duration and Class/Week columns hold Excel
formulas the committee does not use. `conftest` fills them with nonsense.
"""

from __future__ import annotations

import pytest
from conftest import build_workbook, make_config, make_row

import ingest
import policy_constraints as pc
import solver


def counts(rows, courses=None, **settings):
    cfg = solver.load_config(override={**make_config(**settings), "courses": courses or []})
    dataset = ingest.ingest_bytes(build_workbook(rows), classes_per_week=cfg["classes_per_week"])
    dataset = pc.apply_policy_to_dataset(dataset, cfg)
    assert len(dataset["sessions"]) == sum(o["required_sessions"] for o in dataset["offerings"])
    return {o["code"]: o["required_sessions"] for o in dataset["offerings"]}


ROWS = [
    make_row(code="CSE-1101", credit=3.0),
    make_row(code="CSE-4267", title="Machine Learning", credit=2.0),
    make_row(code="CSE-4116", credit=2.0),
    make_row(code="CSE-1102", credit=1.5),
    make_row(code="CSE-1202", credit=1.0),
]


def test_the_committee_table_is_the_default():
    assert counts(ROWS) == {"CSE-1101": 2, "CSE-4267": 1, "CSE-4116": 3, "CSE-1102": 2, "CSE-1202": 1}


def test_settings_can_change_the_table():
    table = {"theory": {"3": 3, "2": 1}, "lab": {"2": 2, "1.5": 2, "1.0": 1}}
    assert counts(ROWS, classes_per_week=table) == {
        "CSE-1101": 3, "CSE-4267": 1, "CSE-4116": 2, "CSE-1102": 2, "CSE-1202": 1,
    }


def test_a_course_can_have_its_own_number():
    courses = [
        {"code": "CSE-4267", "title": "ML", "class_type": "theory", "credit": 2.0, "theory_slot_mode": "consecutive_pair"},
        {"code": "CSE-1101", "title": "X", "class_type": "theory", "credit": 3.0, "default_weekly_sessions": 1},
    ]
    got = counts(ROWS, courses)
    assert (got["CSE-4267"], got["CSE-1101"]) == (2, 1)


def test_the_courses_page_decides_title_credit_and_department():
    cfg = solver.load_config(override={**make_config(), "courses": [
        {"code": "CSE-1101", "title": "Right Title", "class_type": "lab", "credit": 1.5, "dept_code": "EEE"}]})
    dataset = ingest.ingest_bytes(build_workbook([make_row(code="CSE-1101", title="Wrong", credit=3.0)]))
    (o,) = pc.apply_policy_to_dataset(dataset, cfg)["offerings"]
    assert (o["title"], o["credit"], o["course_dept"], o["is_lab"], o["required_sessions"]) == (
        "Right Title", 1.5, "EEE", True, 2)


def test_an_unknown_credit_is_said_out_loud():
    dataset = ingest.ingest_bytes(build_workbook([make_row(credit=4.0)]))
    assert dataset["offerings"][0]["required_sessions"] == ingest.DEFAULT_SESSIONS_PER_WEEK
    assert any("Courses page" in w for w in dataset["warnings"])


@pytest.mark.parametrize("bad", [
    {"theory": {"3": 0}}, {"theory": {"3": 9}}, {"theory": {"x": 2}}, {"theory": {"3": True}}, {"other": {}}, [1],
])
def test_a_broken_table_is_refused(bad):
    with pytest.raises(ValueError, match="Classes per week"):
        ingest.parse_classes_per_week(bad)


def test_special_courses_never_reach_the_solver():
    cfg = solver.load_config(override={**make_config(), "courses": [
        {"code": "ACM-1000", "title": "ACM", "class_type": "theory", "credit": 3.0, "is_special": True}]})
    rows = [make_row(), make_row(code="ACM-1000", teacher="EMT"),
            make_row(batch=None, section=None, code="ACM-2000", teacher="EMT"),
            make_row(batch=None, section=None, code=None, title="No code yet")]
    dataset = pc.apply_policy_to_dataset(ingest.ingest_bytes(build_workbook(rows)), cfg)
    assert [o["code"] for o in dataset["offerings"]] == ["CSE-1101"]
    assert {s["code"] for s in dataset["sessions"]} == {"CSE-1101"}
    assert [(e["row"], e["reason"]) for e in dataset["excluded"]] == [
        (8, ingest.EXCLUDE_NO_BATCH), (9, ingest.EXCLUDE_NO_CODE), (7, ingest.EXCLUDE_SPECIAL)]


def test_teachers_to_be_appointed_are_separate_adjuncts():
    cfg = solver.load_config(override=make_config(teachers=["AAA"]))
    rows = [make_row(teacher="N1"), make_row(section="B", teacher="N2"), make_row(section="C", teacher="NI")]
    pc.apply_policy_to_dataset(ingest.ingest_bytes(build_workbook(rows)), cfg)
    assert {t: p["employment_type"] for t, p in cfg["teacher_profiles"].items() if t != "AAA"} == {
        "N1": "adjunct", "N2": "adjunct"}
    assert pc.is_to_be_appointed("N1") and not pc.is_to_be_appointed("NI")


def test_room_sizes_count_only_when_switched_on():
    def rooms_for(**settings):
        config = make_config(n_theory=2, **settings)
        for room in config["rooms"]:
            room["capacity"] = 40 if room["name"] == "R-101" else 90
        cfg = solver.load_config(override=config)
        data = pc.apply_policy_to_dataset(ingest.ingest_bytes(build_workbook([make_row(students=60)])), cfg)
        return [r for r in ("R-101", "R-102") if pc.room_fits_students(r, data["offerings"][0]["students"], cfg)]

    assert rooms_for() == ["R-101", "R-102"]
    assert rooms_for(match_room_sizes=True) == ["R-102"]
