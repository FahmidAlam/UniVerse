"""Course Assignments: the distribution alone decides who teaches which section.

Adjunct limits count section assignments (CRS-05, CRS-06, FAC-03).
"""

from __future__ import annotations

import pytest

import domain
import ingest
import policy_constraints as pc
import solver
from conftest import build_workbook, make_config, make_row


def run(rows):
    cfg = solver.load_config(override=make_config(teachers=("AAA", "BBB", "CCC")))
    data = ingest.ingest_bytes(build_workbook(rows))
    return solver.solve(data, cfg, time_limit_s=10, return_outcomes=True)


def test_the_assigned_teacher_is_used():
    result = run([make_row(code="CSE-1101", teacher="AAA")])
    assert result["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert {r["teacher_code"] for r in result["rows"]} == {"AAA"}
    assert result["validation"]["ok"] is True


def test_a_section_without_a_teacher_stays_pending():
    result = run([make_row(code="CSE-1101", teacher="TBA")])
    assert result["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert {r["teacher_code"] for r in result["rows"]} == {None}
    assert result["validation"]["pending_faculty_assignments"] > 0


def test_course_codes_are_canonicalized_in_the_catalog_and_overrides():
    cfg = solver.load_config(
        override=make_config(
            courses=[{"code": "CSE 515", "title": "Project", "is_active": True}],
            course_room_overrides={"CSE- 3111": "theory"},
        )
    )
    assert "CSE-515" in cfg["courses_catalog"]
    assert cfg["course_room_overrides"] == {"CSE-3111": "theory"}


# ── Adjunct day limits count section assignments ────────────────────────────


def offering(code, section, *, batch="62", teachers=("ADJ",), sessions=2):
    return {
        "code": code, "batch": batch, "section": section, "cohort": f"{batch}-{section}",
        "teachers": list(teachers), "required_sessions": sessions,
    }


def count(*offerings, teacher="ADJ"):
    return len(pc.section_assignments(teacher, list(offerings)))


def test_one_course_in_three_sections_is_three_assignments():
    assert count(*(offering("CSE-4325", s) for s in "ABC")) == 3


def test_the_number_of_weekly_classes_does_not_matter():
    once = [offering("CSE-4325", s, sessions=1) for s in "AB"]
    often = [offering("CSE-4325", s, sessions=5) for s in "AB"]
    assert count(*once) == count(*often) == 2


def test_a_repeated_row_is_one_assignment():
    assert count(offering("CSE-4325", "A"), offering("cse-4325", "a")) == 1


def test_two_courses_in_one_section_are_two_assignments():
    assert count(offering("CSE-4325", "A"), offering("CSE-4326", "A")) == 2


def test_the_same_section_letter_in_two_batches_is_two_assignments():
    assert count(offering("CSE-4325", "A"), offering("CSE-4325", "A", batch="63")) == 2


def test_a_joint_row_is_one_class_group():
    assert count(offering("CSE-4325", "B+C")) == 1


def test_each_co_teacher_has_the_assignment_and_nobody_else():
    shared = offering("CSE-4325", "A", teachers=("ADJ", "CCC"))
    assert count(shared) == count(shared, teacher="ccc") == 1
    assert count(shared, teacher="BBB") == 0


@pytest.mark.parametrize(("assignments", "days"), [(0, None), (1, None), (2, 2), (3, 3), (4, 4), (5, 5), (9, 5)])
def test_the_thresholds_are_unchanged(assignments, days):
    assert domain.AdjunctDayLimitPolicy().days_for(assignments) == days


def test_a_stored_counting_method_is_ignored():
    stored = {"two_courses": 2, "course_count_method": "semester_classes", "classes_per_course": 28}
    policy = domain.AdjunctDayLimitPolicy.from_dict(stored)
    assert "course_count_method" not in policy.to_dict()
    assert policy.days_for(2) == 2
