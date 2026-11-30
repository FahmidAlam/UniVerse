"""Faculty-course eligibility and pending-faculty assignment."""

from __future__ import annotations

from conftest import build_workbook, make_config, make_row

import ingest
import solver


def elig(*entries):
    """`("EBH", "CSE-1101", 1)` -> the config shape the Flutter app sends."""
    return [{"acronym": a, "course_code": c, "eligible": True, "priority": p}
            for a, c, p in entries]


def run(rows, eligibility=None, time_limit=10.0):
    raw = make_config(teachers=("AAA", "BBB", "CCC"))
    if eligibility is not None:
        raw["eligibility"] = eligibility
    cfg = solver.load_config(override=raw)
    ds = ingest.ingest_bytes(build_workbook(rows),
                             weeks_in_term=cfg["weeks_in_term"])
    return cfg, solver.solve(
        ds, cfg, time_limit_s=time_limit, return_outcomes=True
    )


# ── normalization ────────────────────────────────────────────────────────

def test_eligibility_is_read_case_insensitively():
    cfg = solver.load_config(override=make_config(
        eligibility=elig(("ebh", "cse-1101", 1))))
    e = cfg["eligibility"]
    assert e["eligible"] == {"EBH": {"CSE-1101"}}
    assert e["priority"][("EBH", "CSE-1101")] == 1
    assert e["declared"] == {"EBH"}


def test_an_ineligible_row_is_recorded_but_grants_nothing():
    cfg = solver.load_config(override=make_config(eligibility=[
        {"acronym": "AAA", "course_code": "CSE-1101", "eligible": False},
    ]))
    e = cfg["eligibility"]
    assert e["eligible"].get("AAA", set()) == set()
    # Still declared: the admin HAS configured this teacher, so they can fail.
    assert "AAA" in e["declared"]


def test_malformed_rows_are_ignored_rather_than_crashing():
    cfg = solver.load_config(override=make_config(eligibility=[
        {"acronym": "", "course_code": "CSE-1101"},
        {"acronym": "AAA"},
        "not a dict",
        {"acronym": "AAA", "course_code": "CSE-1101", "priority": "high"},
    ]))
    e = cfg["eligibility"]
    assert e["eligible"] == {"AAA": {"CSE-1101"}}
    assert ("AAA", "CSE-1101") not in e["priority"]


# ── the gate ─────────────────────────────────────────────────────────────

def test_an_unconfigured_teacher_is_never_reported():
    """Unconfigured means unknown, not unqualified. Switching the feature on
    with an empty table must not fail every offering at once."""
    cfg, res = run([make_row(code="CSE-1101", teacher="AAA")], eligibility=[])
    assert res["validation"]["ineligible_assignments"] == 0
    assert res["validation"]["ok"] is True


def test_a_configured_teacher_teaching_a_listed_course_passes():
    cfg, res = run([make_row(code="CSE-1101", teacher="AAA")],
                   eligibility=elig(("AAA", "CSE-1101", 1)))
    assert res["validation"]["ineligible_assignments"] == 0
    assert res["validation"]["ok"] is True


def test_a_configured_teacher_teaching_an_unlisted_course_fails():
    cfg, res = run([make_row(code="CSE-2205", teacher="AAA")],
                   eligibility=elig(("AAA", "CSE-1101", 1),
                                    ("AAA", "CSE-1102", 2)))
    assert res["outcome"] == "INPUT_ERROR"
    assert res["conflicts"][0]["code"] == "course_teacher_assignment_blocked"
    assert "not Allowed to teach" in res["conflicts"][0]["message"]


def test_the_failure_names_the_teacher_course_cohort_and_what_they_may_teach():
    cfg, res = run([make_row(code="CSE-2205", teacher="AAA")],
                   eligibility=elig(("AAA", "CSE-1101", 1)))
    conflict = res["conflicts"][0]
    assert conflict["entity_id"] == "AAA"
    assert "CSE-2205" in conflict["message"]
    assert "66-A" in conflict["message"]


def test_only_the_configured_teacher_is_judged():
    """AAA is configured and off-list; BBB is not configured at all."""
    cfg, res = run(
        [make_row(code="CSE-2205", teacher="AAA"),
         make_row(code="CSE-3301", teacher="BBB")],
        eligibility=elig(("AAA", "CSE-1101", 1)))
    conflicts = res["conflicts"]
    assert {item["entity_id"] for item in conflicts} == {"AAA"}


def test_a_co_teacher_is_judged_too():
    """Every fixed co-teacher must be allowed for the course."""
    rows = [make_row(code="CSE-2111", teacher="AAA", classes=14),
            make_row(code="CSE-2111", teacher="BBB", classes=14)]
    cfg, res = run(rows, eligibility=elig(("AAA", "CSE-2111", 1),
                                          ("BBB", "CSE-9999", 1)))
    assert res["outcome"] == "INPUT_ERROR"
    assert {item["entity_id"] for item in res["conflicts"]} == {"BBB"}


def test_pending_faculty_is_assigned_from_the_course_allowlist():
    _, res = run(
        [make_row(code="CSE-2205", teacher="TBA")],
        eligibility=elig(("BBB", "CSE-2205", 1)),
    )
    assert res["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert {r["teacher_code"] for r in res["rows"]} == {"BBB"}
    assert res["validation"]["pending_faculty_assignments"] == 0
    assert res["validation"]["teacher_assignment_mismatches"] == 0


def test_pending_faculty_prefers_lower_priority_rank():
    _, res = run(
        [make_row(code="CSE-2205", teacher="TBA")],
        eligibility=elig(("AAA", "CSE-2205", 1), ("BBB", "CSE-2205", 2)),
    )
    assert {r["teacher_code"] for r in res["rows"]} == {"AAA"}


def test_explicit_block_wins_over_an_allowed_row():
    entries = elig(("AAA", "CSE-2205", 1))
    entries.append({
        "acronym": "AAA",
        "course_code": "CSE-2205",
        "eligible": False,
    })
    _, res = run(
        [make_row(code="CSE-2205", teacher="TBA")],
        eligibility=entries,
    )
    assert res["outcome"] == "INPUT_ERROR"
    assert "No active configured Allowed faculty" in res["error"]
