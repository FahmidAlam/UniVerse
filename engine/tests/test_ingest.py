"""Normalization rules: raw distribution rows -> academic offerings.

These pin the two behaviours the engine used to get wrong — one row is not one
course, and one course is not automatically two weekly classes.
"""

from __future__ import annotations

from conftest import build_workbook, make_row

import ingest
import pytest


def norm(rows):
    return ingest.ingest_bytes(build_workbook(rows))


def offering(ds, cohort, code):
    for o in ds["offerings"]:
        if o["cohort"] == cohort and o["code"] == code:
            return o
    raise AssertionError(f"{code} missing for {cohort}; "
                         f"got {[(o['cohort'], o['code']) for o in ds['offerings']]}")


# ── team teaching ────────────────────────────────────────────────────────

def test_split_teacher_rows_collapse_into_one_offering():
    """The defect that inflated the Summer-2025 routine by 36 classes: two
    rows, 14 classes each, is ONE course meeting twice — not four times."""
    ds = norm([
        make_row(code="CSE-2111", teacher="AAA"),
        make_row(code="CSE-2111", teacher="BBB"),
    ])
    assert len(ds["offerings"]) == 1
    o = offering(ds, "66-A", "CSE-2111")
    assert o["required_sessions"] == 2
    assert len(ds["sessions"]) == 2


def test_first_row_owns_the_printed_slot_and_co_teachers_are_kept():
    ds = norm([
        make_row(code="CSE-2111", teacher="AAA"),
        make_row(code="CSE-2111", teacher="BBB"),
    ])
    o = offering(ds, "66-A", "CSE-2111")
    assert o["teachers"] == ["AAA", "BBB"]
    assert all(s["teacher"] == "AAA" for s in ds["sessions"])
    assert all(s["teachers"] == ["AAA", "BBB"] for s in ds["sessions"])
    assert ds["meta"]["shared_offerings"] == 1
    assert any("shared by AAA, BBB" in w for w in ds["warnings"])


def test_same_course_in_different_cohorts_stays_separate():
    ds = norm([
        make_row(section="A", code="CSE-1101"),
        make_row(section="B", code="CSE-1101"),
    ])
    assert len(ds["offerings"]) == 2
    assert {o["cohort"] for o in ds["offerings"]} == {"66-A", "66-B"}


# ── nothing is dropped silently ──────────────────────────────────────────

def test_every_exclusion_is_typed_and_traceable():
    ds = norm([
        make_row(code="CSE-1101"),
        make_row(code="CSE-3240", teacher=None),     # project: no teacher
        make_row(batch=None, code="ACM-1000"),       # not a cohort offering
    ])
    assert len(ds["offerings"]) == 2
    reasons = {e["reason"] for e in ds["excluded"]}
    assert reasons == {ingest.EXCLUDE_NO_BATCH}
    assert ds['meta']['pending_faculty_offerings']==1
    assert ds['offerings'][1]['teachers']==[]
    for e in ds["excluded"]:
        assert e["row"] >= ingest.DATA_START
        assert e["detail"]
    assert ds["meta"]["excluded"] == 1


def test_blank_spacer_rows_are_not_reported_as_exclusions():
    rows = [make_row(code="CSE-1101"),
            {**make_row(batch=None, section=None, code=None, teacher=None, credit=None), "title": None},
            make_row(code="CSE-1151")]
    ds = norm(rows)
    assert len(ds["offerings"]) == 2
    assert ds["excluded"] == []


def test_course_codes_normalize_hidden_rows_skip_and_blank_sections_are_excluded():
    import io
    import openpyxl

    rows = [
        make_row(code="CSE- 3111", weekly=1),
        make_row(section="B", code="CSE- 3112", weekly=1),
        make_row(section="C", code="CSE 515", weekly=1),
        make_row(code="CSE-3111", weekly=1),
        make_row(section="", code="CSE-9999", weekly=1),
        make_row(batch="M.Sc-6+7", section="", code="PHY-2171", weekly=1),
        make_row(batch="Retake-DLD", section="", code="CSE-1271", weekly=1),
        make_row(section="B", code="CSE-3112", weekly=1),
    ]
    wb = openpyxl.load_workbook(io.BytesIO(build_workbook(rows)), data_only=True)
    ws = wb["Course Distribution"]
    ws.row_dimensions[9].hidden = True
    ws.row_dimensions[13].height = 0

    ds = ingest.ingest_workbook(wb)
    assert {o["code"] for o in ds["offerings"]} == {
        "CSE-3111",
        "CSE-3112",
        "CSE-515",
    }
    assert len(ds["offerings"]) == 3
    assert ds["meta"]["rows"] == 3
    assert {
        (item["code"], item["reason"])
        for item in ds["excluded"]
    } == {
        ("CSE-9999", ingest.EXCLUDE_NO_SECTION),
        ("PHY-2171", ingest.EXCLUDE_NO_SECTION),
        ("CSE-1271", ingest.EXCLUDE_NO_SECTION),
    }


# ── classification ───────────────────────────────────────────────────────

def test_even_final_digit_marks_a_lab():
    ds = norm([make_row(code="CSE-1101", credit=3), make_row(code="CSE-1102", credit=1.5)])
    assert offering(ds, "66-A", "CSE-1101")["is_lab"] is False
    assert offering(ds, "66-A", "CSE-1102")["is_lab"] is True


def test_project_titles_do_not_use_the_even_digit_lab_fallback():
    ds = norm([
        make_row(code="CSE-2202", title="Project I", credit=2.0),
        make_row(code="CSE-2204", title="Capstone Lab", credit=2.0),
    ])
    assert offering(ds, "66-A", "CSE-2202")["is_lab"] is False
    assert offering(ds, "66-A", "CSE-2204")["is_lab"] is True


def test_service_offerings_are_flagged_and_excluded_from_cohorts():
    ds = norm([make_row(code="CSE-1101"),
               make_row(batch="BuA", section="GED A", code="GED-1122")])
    assert offering(ds, "BuA-GED A", "GED-1122")["is_service"] is True
    assert ds["cohorts"] == ["66-A"]
    assert ds["meta"]["service_sessions"] == 2


def test_cohorts_render_newest_batch_first():
    ds = norm([make_row(batch="64", section="B"), make_row(batch="66", section="A"),
               make_row(batch="64", section="A")])
    assert ds["cohorts"] == ["66-A", "64-A", "64-B"]


# ── the parser is bound to header text, not column order ─────────────────

def test_columns_may_be_reordered(monkeypatch):
    import conftest
    shuffled = ["Course Code", "Batch", "Teacher", "Section", "No. Of Classes",
                "Course Title", "Credit", "Prerequisite",
                "Conducting Department", "No. Of Students", "Class Duration",
                "Class/Week"]
    monkeypatch.setattr(conftest, "HEADERS", shuffled)

    import io
    import openpyxl
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Course Distribution"
    for c, h in enumerate(shuffled, start=1):
        ws.cell(row=5, column=c, value=h)
    ws.cell(row=6, column=1, value="CSE-1101")
    ws.cell(row=6, column=2, value="66")
    ws.cell(row=6, column=3, value="AAA")
    ws.cell(row=6, column=4, value="A")
    ws.cell(row=6, column=5, value=38)
    ws.cell(row=6, column=7, value=3.0)
    buf = io.BytesIO()
    wb.save(buf)

    ds = ingest.ingest_bytes(buf.getvalue())
    o = offering(ds, "66-A", "CSE-1101")
    assert o["teachers"] == ["AAA"]
    assert (o["credit"], o["required_sessions"]) == (3.0, 2)


def test_missing_required_column_fails_loudly():
    import io
    import openpyxl
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Course Distribution"
    for c, h in enumerate(["Batch", "Section", "Course Title"], start=1):
        ws.cell(row=5, column=c, value=h)
    buf = io.BytesIO()
    wb.save(buf)
    with pytest.raises(ValueError, match="Course Code"):
        ingest.ingest_bytes(buf.getvalue())


def test_wrong_sheet_name_fails_loudly():
    import io
    import openpyxl
    wb = openpyxl.Workbook()
    wb.active.title = "Sheet1"
    buf = io.BytesIO()
    wb.save(buf)
    with pytest.raises(ValueError, match="Course Distribution"):
        ingest.ingest_bytes(buf.getvalue())
