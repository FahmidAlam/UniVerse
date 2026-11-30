from __future__ import annotations

from conftest import build_workbook, make_config, make_row

import ingest
import solver


def _solve(rows, eligibility, teachers=("AAA", "BBB", "CCC")):
    raw = make_config(teachers=teachers)
    raw["eligibility"] = eligibility
    cfg = solver.load_config(override=raw)
    dataset = ingest.ingest_bytes(
        build_workbook(rows), weeks_in_term=cfg["weeks_in_term"]
    )
    return solver.solve(
        dataset, cfg, time_limit_s=10, return_outcomes=True
    )


def _allowed(acronym: str, code: str = "CSE-1101", **extra):
    return {
        "acronym": acronym,
        "course_code": code,
        "eligible": True,
        "priority": 1,
        **extra,
    }


def test_required_section_rule_selects_the_required_allowed_teacher():
    result = _solve(
        [make_row(section="A", teacher="TBA")],
        [
            _allowed("AAA"),
            _allowed(
                "BBB",
                section_constraint_mode="required",
                preferred_sections=["66-A"],
            ),
        ],
    )

    assert result["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert {row["teacher_code"] for row in result["rows"]} == {"BBB"}


def test_preferred_section_rule_is_a_nonblocking_assignment_preference():
    result = _solve(
        [make_row(section="A", teacher="TBA")],
        [
            _allowed("AAA"),
            _allowed(
                "BBB",
                section_constraint_mode="preferred",
                preferred_sections=["66-B"],
            ),
        ],
    )

    assert result["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert {row["teacher_code"] for row in result["rows"]} == {"AAA"}


def test_two_required_faculty_for_the_same_offering_fail_before_solving():
    result = _solve(
        [make_row(section="A", teacher="TBA")],
        [
            _allowed(
                "AAA",
                section_constraint_mode="required",
                preferred_sections=["66-A"],
            ),
            _allowed(
                "BBB",
                section_constraint_mode="required",
                preferred_sections=["66-A"],
            ),
        ],
    )

    assert result["outcome"] == "INPUT_ERROR"
    assert "More than one teacher is marked Must Teach" in result["error"]


def test_blocked_faculty_cannot_be_required_for_a_section():
    result = _solve(
        [make_row(section="A", teacher="TBA")],
        [
            _allowed(
                "AAA",
                section_constraint_mode="required",
                preferred_sections=["66-A"],
            ),
            {
                "acronym": "AAA",
                "course_code": "CSE-1101",
                "eligible": False,
            },
        ],
    )

    assert result["outcome"] == "INPUT_ERROR"
    assert "is blocked from CSE-1101" in result["error"]


def test_dynamically_assigned_teacher_respects_off_days():
    raw = make_config(
        teachers=("AAA", "BBB"),
        off_days={"AAA": ["Sunday"]},
        eligibility=[_allowed("AAA")],
    )
    cfg = solver.load_config(override=raw)
    dataset = ingest.ingest_bytes(
        build_workbook([make_row(teacher="TBA")]),
        weeks_in_term=cfg["weeks_in_term"],
    )

    result = solver.solve(dataset, cfg, time_limit_s=10, return_outcomes=True)

    assert result["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert result["rows"]
    assert all(row["day"] != "Sunday" for row in result["rows"])


def test_course_allowlist_conflicts_include_teacher_course_and_each_section():
    sections = ["D", "E", "F", "G", "H", "J"]
    result = _solve(
        [
            make_row(section=section, code="CSE-1151", teacher="FBM", classes=14)
            for section in sections
        ],
        [_allowed("STA", code="CSE-1151")],
        teachers=("STA", "FBM"),
    )

    conflicts = result["conflicts"]
    assert len(conflicts) == len(sections)
    assert all(item["conflict_kind"] == "not_in_allowlist" for item in conflicts)
    assert all(item["teacher"] == "FBM" for item in conflicts)
    assert all(item["course_code"] == "CSE-1151" for item in conflicts)
    assert {item["section"] for item in conflicts} == {
        f"66-{section}" for section in sections
    }
