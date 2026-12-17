"""The Ready check: every problem named before solving, and no false alarms."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

import committee_term as term
import main
import policy_constraints as pc
import readiness
import solver
from conftest import make_row

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def ready(config=None, book=None, filename="Spring 2027.xlsx"):
    config = config or term.raw_config()
    return readiness.check(
        term.dataset(book),
        solver._normalize_config(config),
        faculty_rows=config["faculty"],
        filename=filename,
    )


def codes(result, group):
    return {row["code"] for row in result[group]}


def test_a_good_distribution_is_ready_and_the_solver_agrees():
    result = ready()
    assert result["ready"] is True and result["blockers"] == []
    assert result["totals"]["classes"] == 41
    assert term.solve()["outcome"] == "FEASIBLE"


def test_capacity_is_counted_from_the_rooms_and_the_booked_slots():
    before = {c["kind"]: c for c in ready()["capacity"]}
    cfg = term.solver._normalize_config(term.raw_config())
    rows = term.solver.policy_constraints.apply_policy_to_dataset(term.dataset(), cfg)["offerings"]
    labs = sum(o["required_sessions"] for o in rows if o["is_lab"])
    assert before["theory"]["needed"] == sum(o["required_sessions"] for o in rows) - labs
    assert before["cse_lab"]["needed"] + before["ecl_lab"]["needed"] == labs
    # CSE-2222 has a fixed room, so it counts against ECL-1 and not the computer labs.
    assert before["ecl_lab"]["needed"] == 2

    config = term.raw_config()
    for room in config["rooms"]:
        if room["name"] == "R-101":
            room["booked_slots"] = term.slots({"Sunday": [1, 2, 3]})
        if room["name"] == "R-102":
            room["unavailable_days"] = ["Monday"]
    after = {c["kind"]: c for c in ready(config)["capacity"]}
    monday = len([p for p in term.PERIODS if p["idx"] != 8])
    assert before["theory"]["available"] - after["theory"]["available"] == 3 + monday


def test_capacity_says_whose_classes_need_the_slots():
    result = ready()
    offerings = term.dataset()["offerings"]
    tri = {"theory": 0, "lab": 0}
    for o in offerings:
        if str(o["batch"]) == "62":
            tri["lab" if o["is_lab"] else "theory"] += o["required_sessions"]
    assert tri["theory"] > 0
    capacity = {c["kind"]: c for c in result["capacity"]}
    for row in capacity.values():
        assert sum(row["by_calendar"].values()) == row["needed"]
        assert row["by_calendar"]["other"] == 0
    assert capacity["theory"]["by_calendar"]["tri"] == tri["theory"]
    assert sum(c["by_calendar"]["tri"] for c in result["capacity"]) == sum(tri.values())
    assert result["totals"]["other_department_classes"] == 0


# ── Outdated data ───────────────────────────────────────────────────────────


def test_a_distribution_of_another_semester_is_flagged():
    result = ready(filename="Distribution Fall 2026.xlsx")
    (warning,) = [w for w in result["warnings"] if w["code"] == "semester_mismatch"]
    assert "Fall 2026" in warning["message"] and "Spring 2027" in warning["message"]
    assert result["ready"] is True, "the person decides"


@pytest.mark.parametrize("name", ["Main_Distribution_Spring_2027.xlsx", "spring-2027.xlsx", "distribution.xlsx"])
def test_the_same_or_an_unknown_semester_is_not_flagged(name):
    assert "semester_mismatch" not in codes(ready(filename=name), "warnings")


def test_a_teacher_missing_from_the_faculty_list_is_named():
    config = term.raw_config()
    config["faculty"] = [f for f in config["faculty"] if f["acronym"] != "PF"]
    (warning,) = [w for w in ready(config)["warnings"] if w["code"] == "teacher_not_in_faculty_list"]
    assert warning["entity_id"] == "PF" and "not published" in warning["message"]


def test_types_that_were_never_confirmed_are_listed_once():
    config = term.edit_faculty(term.raw_config(), "PE", employment_type_confirmed=False)
    config["faculty"].append({"acronym": "IDLE", "employment_type_confirmed": False})
    (warning,) = [w for w in ready(config)["warnings"] if w["code"] == "teacher_type_unconfirmed"]
    assert warning["teachers"] == ["PE"], "only teachers of this distribution matter"


def test_missing_seat_numbers_are_only_mentioned_when_rooms_are_matched_to_students():
    assert "seats_not_checked" not in codes(ready(), "notes")
    config = term.raw_config()
    config["settings"]["match_room_sizes"] = True
    result = ready(config)
    assert "seats_not_checked" in codes(result, "notes") and result["ready"] is True


# ── Impossible input ────────────────────────────────────────────────────────


def test_an_overloaded_teacher_is_named_before_solving():
    result = ready(term.edit_faculty(term.raw_config(), "PE", max_classes_per_day=1))
    assert result["ready"] is False
    assert any("PE has 9 classes" in b["message"] for b in result["blockers"])


def test_one_missing_room_type_is_one_problem():
    config = term.raw_config()
    config["rooms"] = [r for r in config["rooms"] if r["name"] in ("ECL-1", "R-101", "R-102")]
    labs = [b for b in ready(config)["blockers"] if b["code"] == "no_room_for_course"]
    assert len(labs) == 1
    assert "courses need a" in labs[0]["message"] and "none is active" in labs[0]["message"]
    # Their teachers are not blamed for it.
    assert codes(ready(config), "blockers") == {"no_room_for_course"}


def test_every_message_belongs_to_a_registered_rule():
    import rule_registry

    config = term.raw_config()
    config["faculty"] = [f for f in config["faculty"] if f["acronym"] != "PF"]
    result = ready(config, filename="Fall 2026.xlsx")
    known = {r.id for r in rule_registry.RULES}
    for row in result["blockers"] + result["warnings"] + result["notes"]:
        assert row["rule_id"] in known, row
        assert row["message"].strip()


# ── Endpoint ────────────────────────────────────────────────────────────────


@pytest.fixture
def client(monkeypatch):
    for name in ("SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ENGINE_AUTH_MODE", "optional")
    main.PARSE_RATE_LIMITER.reset()
    return TestClient(main.app)


def post(client, book=None, config=None, name="Spring 2027.xlsx"):
    return client.post(
        "/api/timetable/check",
        files={"file": (name, book or term.workbook(), XLSX)},
        data={"config": config if isinstance(config, str) else json.dumps(config or term.raw_config())},
    )


def test_check_endpoint(client):
    body = post(client).json()
    assert body["ready"] is True and body["totals"]["classes"] == 41


def test_check_endpoint_rejects_bad_input(client):
    assert post(client, config="{").status_code == 400
    assert post(client, config="[]").status_code == 400
    assert post(client, book=b"not a workbook").status_code in (400, 415, 422)


def test_check_endpoint_needs_an_admin(client, monkeypatch):
    monkeypatch.setenv("ENGINE_AUTH_MODE", "enforced")
    assert post(client).status_code == 401


def test_generate_stops_on_the_same_blockers(client):
    """Ready and the solver can never disagree about a blocker."""
    config = term.edit_faculty(term.raw_config(), "PE", max_classes_per_day=1)
    checked = {(b["code"], b["entity_id"]) for b in ready(config)["blockers"]}
    solved = {(c["code"], c["entity_id"]) for c in term.solve(config)["conflicts"]}
    assert solved and solved <= checked


def test_open_courses_take_teachers_from_the_distribution():
    book = term.workbook(extra=[make_row("81", "A", "CSE-1119", teacher="TBA")])
    result = ready(None, book)
    assert pc.PENDING_TEACHER_NAMES
    assert all(b["entity_id"] != "TBA" for b in result["blockers"])


def test_check_endpoint_reads_the_faculty_list_the_web_sends(client):
    """The web page calls the list "teachers"; unconfirmed types must still be found."""
    config = term.edit_faculty(term.raw_config(), "PE", employment_type_confirmed=False)
    config["teachers"] = config.pop("faculty")
    assert "teacher_type_unconfirmed" in {w["code"] for w in post(client, config=config).json()["warnings"]}
