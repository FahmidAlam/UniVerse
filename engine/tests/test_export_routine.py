"""The routine as it is now, exported without solving."""

from __future__ import annotations

import io

import openpyxl
import pytest
from fastapi.testclient import TestClient

import committee_term as term
import main


@pytest.fixture()
def client(monkeypatch):
    for name in ("SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ENGINE_AUTH_MODE", "optional")
    main.PARSE_RATE_LIMITER.reset()
    return TestClient(main.app)


def row(**changes):
    return {"batch": "81", "section": "A", "day": "Monday", "period": 1, "subject_code": "CSE-1111",
            "teacher_code": "PA", "teacher_codes": ["PA"], "room": "R-101", **changes}


def export(client, rows, config=None):
    return client.post("/api/timetable/export", json={"rows": rows, "config": config or term.raw_config()})


def grid(response, day="Monday"):
    assert response.status_code == 200, response.text
    sheet = openpyxl.load_workbook(io.BytesIO(response.content))[day]
    return [[c.value for c in r] for r in sheet.iter_rows()]


def test_names_times_and_special_courses_follow_the_input(client):
    config = term.raw_config()
    config["settings"]["periods"] = [
        {**p, "start": "08:30", "end": "09:30", "label": "08:30-09:30"} if p["idx"] == 1 else p for p in term.PERIODS]
    response = export(client, [
        row(teacher_code="NEW", teacher_codes=["NEW"]),
        row(period=2, section="B", subject_code="CSE-1113"),
        row(batch="Special", section="ACM-2000", subject_code="ACM-2000", teacher_code="EMT", teacher_codes=["EMT"], period=7),
    ], config)
    cells = grid(response)
    flat = [str(v) for r in cells for v in r if v is not None]
    assert "CSE-1111 NEW R-101" in flat
    assert any("8:30" in v and "9:30" in v for v in flat)
    (special,) = [r for r in cells if "ACM-2000 EMT R-101" in r]
    assert "Special" in special and "ACM-2000" in special
    order = [r[1] for r in cells if any("R-101" in str(v) for v in r)]
    assert str(order[-1]) == "Special"
    assert "Spring_2027" in response.headers["content-disposition"]


@pytest.mark.parametrize("rows", [
    [], "x", [row(period=99)], [row(period=True)], [row(day="Someday")], [row(batch="")],
    [row(subject_code="=HYPERLINK(1)")], [5],
])
def test_bad_rows_are_refused(client, rows):
    assert export(client, rows).status_code == 400


def test_size_login_and_rate_limits(client, monkeypatch):
    assert export(client, [row(room="x" * (main.MAX_EXPORT_BODY_BYTES + 1))]).status_code == 413
    monkeypatch.setenv("ENGINE_AUTH_MODE", "enforced")
    assert export(client, [row()]).status_code in (401, 503)
    monkeypatch.setenv("ENGINE_AUTH_MODE", "optional")
    main.PARSE_RATE_LIMITER.reset()
    codes = {export(client, []).status_code for _ in range(60)}
    assert 429 in codes
