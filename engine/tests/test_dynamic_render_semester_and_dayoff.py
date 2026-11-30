"""Regression tests for dynamic semester banners, break headers, and Day Off sheets."""

from __future__ import annotations

import io

import openpyxl
from conftest import build_workbook, make_config, make_row

import ingest
import parse_rendered
import render
import solver

DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]


def _solve_and_render(
    *,
    semester_label: str | None = None,
    periods: list[dict] | None = None,
):
    rows = [
        make_row(batch="70", section="A", code="CSE-1101", teacher="T1"),
        make_row(batch="70", section="A", code="CSE-1102", teacher="T2"),
        make_row(batch="69", section="B+C", code="CSE-2101", teacher="T1"),
    ]
    cfg_kw: dict = {"teachers": ["T1", "T2"]}
    if periods is not None:
        cfg_kw["periods"] = periods
    cfg = solver.load_config(override=make_config(**cfg_kw))
    ds = ingest.ingest_bytes(build_workbook(rows), weeks_in_term=cfg["weeks_in_term"])
    res = solver.solve(ds, cfg, time_limit_s=8)
    data = render.render_bytes(
        res["rows"],
        ds["cohorts"],
        cfg,
        semester_label=semester_label,
    )
    return res, ds, openpyxl.load_workbook(io.BytesIO(data), data_only=False)


def test_explicit_semester_banner_on_all_seven_days_and_no_summer_2025():
    _res, _ds, wb = _solve_and_render(semester_label="Fall-2026")

    for day in DAYS:
        ws = wb[day]
        banner = ws.cell(row=1, column=1).value
        assert isinstance(banner, str), f"{day} A1 is missing banner"
        assert "Leading University" in banner
        assert "Department of Computer Science & Engineering" in banner
        assert "Class Routine, Fall-2026" in banner

    for name in wb.sheetnames:
        ws = wb[name]
        for r in range(1, (ws.max_row or 0) + 1):
            for c in range(1, (ws.max_column or 0) + 1):
                val = ws.cell(r, c).value
                if val is not None:
                    assert "Summer-2025" not in str(val), f"Stale Summer-2025 in {name}!R{r}C{c}"


def test_break_column_header_uses_midday_gap_not_morning_passing_gap():
    passing_gap_periods = [
        {"idx": 1, "label": "08:50-10:05", "start": "08:50", "end": "10:05", "col": "D"},
        {"idx": 2, "label": "10:10-11:25", "start": "10:10", "end": "11:25", "col": "E"},
        {"idx": 3, "label": "11:25-12:45", "start": "11:25", "end": "12:45", "col": "F"},
        {"idx": 4, "label": "12:50-14:05", "start": "12:50", "end": "14:05", "col": "H"},
        {"idx": 5, "label": "14:05-15:20", "start": "14:05", "end": "15:20", "col": "I"},
        {"idx": 6, "label": "15:20-16:35", "start": "15:20", "end": "16:35", "col": "J"},
        {"idx": 7, "label": "19:00-20:20", "start": "19:00", "end": "20:20", "col": "K"},
    ]
    _res, _ds, wb = _solve_and_render(
        semester_label="Spring-2026",
        periods=passing_gap_periods,
    )

    for day in DAYS:
        ws = wb[day]
        for c in range(1, 13):
            v = ws.cell(row=2, column=c).value
            assert v != "10:05-10:10AM", f"{day} leaked stale 10:05-10:10AM"
        assert ws.cell(row=2, column=7).value == "12:45-12:50PM", f"{day} break header mismatch"


def test_p4_break_renders_in_column_h_and_round_trips_with_global_index():
    p4_periods = [
        {"idx": 1, "label": "08:50-10:05", "start": "08:50", "end": "10:05", "col": "D"},
        {"idx": 2, "label": "10:10-11:25", "start": "10:10", "end": "11:25", "col": "E"},
        {"idx": 3, "label": "11:30-12:45", "start": "11:30", "end": "12:45", "col": "F"},
        {"idx": 4, "label": "12:50-14:05", "start": "12:50", "end": "14:05", "col": "G"},
        {"idx": 5, "label": "14:30-15:45", "start": "14:30", "end": "15:45", "col": "I"},
        {"idx": 6, "label": "15:50-17:05", "start": "15:50", "end": "17:05", "col": "J"},
        {"idx": 7, "label": "17:10-18:25", "start": "17:10", "end": "18:25", "col": "K"},
    ]
    cfg = solver.load_config(
        override=make_config(
            teachers=("T1",),
            periods=p4_periods,
            break_after_period=4,
            break_col="H",
        )
    )
    cohorts = ["70-A", "69-A", "68-A", "67-A", "66-A"]
    rows = [
        {
            "day": "Sunday",
            "batch": cohort.split("-")[0],
            "section": "A",
            "period": 1,
            "subject_code": "CSE-1101",
            "teacher_code": "T1",
            "teacher_codes": ["T1"],
            "room": "R-101",
            "time_start": "08:50:00",
            "time_end": "10:05:00",
        }
        for cohort in cohorts
    ]
    wb = openpyxl.load_workbook(
        io.BytesIO(render.render_bytes(rows, cohorts, cfg, semester_label="Fall-2026"))
    )

    ws = wb["Sunday"]
    assert ws["H2"].value == "2:05-2:30PM"
    assert ws["G2"].value == "12:50-2:05PM"
    assert ws["I2"].value == "2:30-3:45PM"
    assert "".join(
        str(ws.cell(row=row, column=8).value or "") for row in range(3, 8)
    ) == "BREAK"

    buf = io.BytesIO()
    wb.save(buf)
    parsed = parse_rendered.parse_rendered_workbook(buf.getvalue())
    assert parsed["detected_break"]["after_period_index"] == 4
    assert parsed["detected_break"]["col_letter"] == "H"


def test_student_and_teacher_day_off_sheets_rebuilt_from_current_run():
    res, ds, wb = _solve_and_render(semester_label="Fall-2026")

    # Student Day Off
    ws_stu = wb["Student Day Off"]
    assert "Fall-2026" in str(ws_stu.cell(row=2, column=2).value)
    stu_cohorts = []
    r = 5
    while ws_stu.cell(row=r, column=2).value is not None:
        batch = str(ws_stu.cell(row=r, column=2).value)
        sec = ws_stu.cell(row=r, column=3).value
        cohort_key = f"{batch}-{sec}" if sec else batch
        stu_cohorts.append(cohort_key)

        expected_active_days = {
            row["day"]
            for row in res["rows"]
            if (f"{row['batch']}-{row['section']}" if row.get("section") else str(row["batch"]))
            == cohort_key
        }
        flags = [ws_stu.cell(row=r, column=4 + idx).value for idx in range(len(DAYS))]
        for idx, day in enumerate(DAYS):
            assert flags[idx] is (day in expected_active_days)
        off_summary = ws_stu.cell(row=r, column=11).value
        assert isinstance(off_summary, str) and f"({7 - len(expected_active_days)})" in off_summary
        r += 1

    assert stu_cohorts == ds["cohorts"]
    assert "58-B+C" not in stu_cohorts

    # Teacher Day Off
    ws_tea = wb["Teacher Day Off"]
    assert "Fall-2026" in str(ws_tea.cell(row=2, column=2).value)
    teachers_seen = []
    r = 5
    while ws_tea.cell(row=r, column=2).value is not None:
        t = str(ws_tea.cell(row=r, column=2).value)
        teachers_seen.append(t)
        expected_teach_days = {row["day"] for row in res["rows"] if row.get("teacher_code") == t}
        for idx, day in enumerate(DAYS):
            assert ws_tea.cell(row=r, column=3 + idx).value is (day not in expected_teach_days)
        off_count = ws_tea.cell(row=r, column=10).value
        off_names = ws_tea.cell(row=r, column=11).value
        assert off_count == 7 - len(expected_teach_days)
        assert isinstance(off_names, str) and len(off_names) > 0
        r += 1

    assert teachers_seen == ["T1", "T2"]
    assert "MKJ" not in teachers_seen


def test_teacher_day_off_includes_scheduled_coteachers_absent_from_config():
    wb = openpyxl.Workbook()
    rows = [
        {
            "day": "Sunday",
            "teacher_code": "ABM/SRS",
            "teacher_codes": ["ABM", "SRS"],
        }
    ]
    config = {
        "teachers": [
            {"acronym": "CFG", "is_active": True},
            {"acronym": "INACTIVE", "is_active": False},
        ]
    }

    render._rebuild_teacher_day_off_sheet(wb, rows, config, "Fall-2026")

    ws = wb["Teacher Day Off"]
    teacher_rows = {}
    row_no = 5
    while ws.cell(row=row_no, column=2).value is not None:
        teacher_rows[ws.cell(row=row_no, column=2).value] = row_no
        row_no += 1
    assert set(teacher_rows) == {"ABM", "CFG", "SRS"}

    for teacher in ("ABM", "SRS"):
        row_no = teacher_rows[teacher]
        flags = [ws.cell(row=row_no, column=3 + idx).value for idx in range(7)]
        assert flags == [False, True, True, True, True, True, True]
        assert ws.cell(row=row_no, column=10).value == 6
        assert ws.cell(row=row_no, column=11).value == "Mon, Tue, Wed, Thu, Fri, Sat"

    cfg_row = teacher_rows["CFG"]
    assert all(ws.cell(row=cfg_row, column=3 + idx).value is True for idx in range(7))
    assert ws.cell(row=cfg_row, column=10).value == 7
    assert ws.cell(row=cfg_row, column=11).value == "Sun, Mon, Tue, Wed, Thu, Fri, Sat"


def test_resolve_semester_label_auto_detect_and_fallback():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Course Distribution"
    ws["A1"] = "Leading University"
    ws["A2"] = "Course Distribution — Spring 2027"
    buf = io.BytesIO()
    wb.save(buf)

    assert render.resolve_semester_label(None, distribution_workbook=buf.getvalue()) == "Spring-2027"
    assert render.resolve_semester_label("  fall 2028  ", distribution_workbook=buf.getvalue()) == "Fall-2028"
    assert render.resolve_semester_label(None, filename="Main_Distribution_Summer26.xlsx") == "Summer-2026"
    assert render.resolve_semester_label(None, distribution_workbook=None, filename="unknown.xlsx") == "Current Semester"
