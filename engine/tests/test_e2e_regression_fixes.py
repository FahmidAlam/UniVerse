"""End-to-end regression tests for engine ingest, dual-clock solve->render->parse,
course/faculty/eligibility propagation, zero-height rows, and FastAPI guards.
"""

from __future__ import annotations

import io
import json
import zipfile

from conftest import build_workbook, make_config, make_row, period
from fastapi.testclient import TestClient
import openpyxl

import ingest
import main
import parse_rendered
import render
import solver


def _zip_text(text: str) -> str:
    return (
        '<t xml:space="preserve">'
        + text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        + "</t>"
    )


def _inline_cell(ref: str, value: str) -> str:
    return f'<c r="{ref}" t="inlineStr"><is>{_zip_text(value)}</is></c>'


def _single_sheet_xlsx(sheet_name: str, rows_xml: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            "</Types>",
        )
        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            "</Relationships>",
        )
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            f'<sheets><sheet name="{sheet_name}" sheetId="1" r:id="rId1"/></sheets>'
            "</workbook>",
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            "</Relationships>",
        )
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f"<sheetData>{rows_xml}</sheetData>"
            "</worksheet>",
        )
    return buf.getvalue()


def test_ingest_splits_slash_coteachers_and_treats_tba_as_pending():
    wb_bytes = build_workbook([
        make_row(batch="66", section="B + C", code="CSE-2101", teacher="MFR / FK", classes=28),
        make_row(batch="66", section="A", code="CSE-2103", teacher="TBA", classes=28),
        make_row(batch="66", section="A", code="CSE-2105", teacher="Faculty-Pending", classes=28),
    ])

    ds = ingest.ingest_bytes(wb_bytes, weeks_in_term=14)
    by_code = {o["code"]: o for o in ds["offerings"]}

    co_taught = by_code["CSE-2101"]
    assert co_taught["section"] == "B+C"
    assert co_taught["cohort"] == "66-B+C"
    assert co_taught["teachers"] == ["MFR", "FK"]
    co_sessions = [s for s in ds["sessions"] if s["code"] == "CSE-2101"]
    assert all(s["teacher"] == "MFR" for s in co_sessions)
    assert all(s["teachers"] == ["MFR", "FK"] for s in co_sessions)
    assert ds["meta"]["shared_offerings"] == 1
    assert any("shared by MFR, FK" in w for w in ds["warnings"])

    assert by_code["CSE-2103"]["teachers"] == []
    assert by_code["CSE-2105"]["teachers"] == []
    assert ds["meta"]["pending_faculty_offerings"] == 2

    # Solve and ensure both co-teachers MFR and FK are held free (neither double-booked)
    # and both appear on Teacher Day Off
    cfg = solver.load_config(
        override=make_config(
            teachers=["MFR", "FK", "AAA"],
            off_days={"MFR": ["Friday", "Saturday"], "FK": ["Friday", "Saturday"], "AAA": ["Friday", "Saturday"]},
        )
    )
    res = solver.solve(ds, cfg, time_limit_s=10)
    assert res["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert res["validation"]["ok"] is True

    wb = openpyxl.load_workbook(
        io.BytesIO(render.render_bytes(res["rows"], ds["cohorts"], cfg, semester_label="Reg-Check 2026"))
    )
    tdo_ws = wb["Teacher Day Off"]
    tdo_names = {
        str(tdo_ws.cell(row=r, column=2).value).strip()
        for r in range(5, (tdo_ws.max_row or 5) + 1)
        if tdo_ws.cell(row=r, column=2).value
    }
    assert {"MFR", "FK"}.issubset(tdo_names)


def test_parse_rendered_skips_zero_height_hidden_rows():
    rows_xml = (
        f'<row r="1">{_inline_cell("A1", "Class Routine, Fall-2026")}</row>'
        f'<row r="5">{_inline_cell("B5", "Batch")}{_inline_cell("C5", "Section")}'
        f'{_inline_cell("D5", "09:00-10:00AM")}</row>'
        f'<row r="7" ht="0">{_inline_cell("B7", "66")}'
        f'{_inline_cell("C7", "A")}{_inline_cell("D7", "CSE-1101 AAA R-101")}</row>'
        f'<row r="8">{_inline_cell("B8", "66")}'
        f'{_inline_cell("C8", "A")}{_inline_cell("D8", "CSE-1103 BBB R-102")}</row>'
    )
    wb_bytes = _single_sheet_xlsx("Sunday", rows_xml)
    parsed = parse_rendered.parse_rendered_workbook(wb_bytes)
    codes = [r["subject_code"] for r in parsed["rows"] + parsed["service_rows"]]
    assert codes == ["CSE-1103"]


def test_dual_clock_e2e_summer_75m_and_fall_60m_round_trip():
    rows_data = [
        make_row(batch="66", section="A", code="CSE-1101", teacher="T1", classes=28),
        make_row(batch="66", section="A", code="CSE-1102", teacher="T2", classes=28),
        make_row(batch="66", section="B", code="CSE-1103", teacher="T3", classes=28),
        make_row(batch="66", section="B", code="CSE-1104", teacher="T4", classes=28),
    ]
    wb_input = build_workbook(rows_data)
    ds = ingest.ingest_bytes(wb_input, weeks_in_term=14)

    # Profile A: Summer 75-min (3 before break, break_col G, Friday Jummah P4)
    summer_cfg = solver.load_config(
        override=make_config(
            teachers=["T1", "T2", "T3", "T4"],
            off_days={"T1": ["Saturday", "Wednesday"], "T2": ["Saturday", "Thursday"]},
            days=["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
            periods=[
                period(1, "08:50", "10:05", "D"),
                period(2, "10:10", "11:25", "E"),
                period(3, "11:30", "12:45", "F"),
                period(4, "13:10", "14:25", "H"),
                period(5, "14:30", "15:45", "I"),
                period(6, "15:50", "17:05", "J"),
            ],
            break_after_period=3,
            break_col="G",
            friday_no_p4=True,
            friday_jummah_period=4,
            blocked_periods={"Friday": [4]},
        )
    )
    summer_res = solver.solve(ds, summer_cfg, time_limit_s=10)
    assert summer_res["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert summer_res["validation"]["ok"] is True
    assert not any(r["day"] == "Friday" and r["period"] == 4 for r in summer_res["rows"])

    summer_bytes = render.render_bytes(
        summer_res["rows"], ds["cohorts"], summer_cfg, semester_label="Summer 2026"
    )
    summer_wb = openpyxl.load_workbook(io.BytesIO(summer_bytes))
    assert "Summer-2026" in str(summer_wb["Sunday"]["A1"].value)
    assert str(summer_wb["Sunday"].cell(row=3, column=7).value or "") in {"B", "R", "E", "A", "K"}
    summer_parsed = parse_rendered.parse_rendered_workbook(summer_bytes, config=summer_cfg)
    assert summer_parsed["validation"]["ok"] is True
    assert len(summer_parsed["rows"]) == len(summer_res["rows"])

    # Profile B: Fall 60-min (4 before break, break_col H, Friday Jummah P5, teachable Fri P4)
    fall_cfg = solver.load_config(
        override=make_config(
            teachers=["T1", "T2", "T3", "T4"],
            off_days={"T1": ["Saturday", "Wednesday"], "T2": ["Saturday", "Thursday"]},
            days=["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
            periods=[
                period(1, "08:50", "09:50", "D"),
                period(2, "09:50", "10:50", "E"),
                period(3, "10:50", "11:50", "F"),
                period(4, "11:50", "12:50", "G"),
                period(5, "13:10", "14:10", "I"),
                period(6, "14:10", "15:10", "J"),
                period(7, "15:10", "16:10", "K"),
            ],
            break_after_period=4,
            break_col="H",
            friday_no_p4=False,
            friday_jummah_period=5,
            blocked_periods={"Friday": [5]},
        )
    )
    fall_res = solver.solve(ds, fall_cfg, time_limit_s=10)
    assert fall_res["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assert fall_res["validation"]["ok"] is True
    assert not any(r["day"] == "Friday" and r["period"] == 5 for r in fall_res["rows"])

    fall_bytes = render.render_bytes(
        fall_res["rows"], ds["cohorts"], fall_cfg, semester_label="Fall 2026"
    )
    fall_wb = openpyxl.load_workbook(io.BytesIO(fall_bytes))
    assert "Fall-2026" in str(fall_wb["Friday"]["A1"].value)
    assert str(fall_wb["Friday"].cell(row=3, column=8).value) in {"B", "R", "E", "A", "K"}
    assert fall_wb["Friday"].cell(row=3, column=9).value is None

    fall_parsed = parse_rendered.parse_rendered_workbook(fall_bytes, config=fall_cfg)
    assert fall_parsed["validation"]["ok"] is True
    assert fall_parsed["detected_jummah_period"] == 5
    assert fall_parsed["detected_break"]["col_letter"] == "H"
    assert len(fall_parsed["rows"]) == len(fall_res["rows"])


def test_eligibility_scoping_blocking_and_priority_and_room_pool_propagation():
    # Allowlist scoping: T1 allowlisted ONLY on CSE-1101 -> still free to teach unconfigured CSE-1103
    wb_scoped = build_workbook([
        make_row(batch="66", section="A", code="CSE-1101", teacher="T1", classes=28),
        make_row(batch="66", section="A", code="CSE-1103", teacher="T1", classes=28),
        make_row(batch="66", section="A", code="CSE-1105", teacher="TBA", classes=28),
    ])
    ds = ingest.ingest_bytes(wb_scoped, weeks_in_term=14)

    cfg = solver.load_config(
        override={
            **make_config(
                teachers=["T1", "T2", "T3"],
                off_days={"T1": ["Friday", "Saturday"], "T2": ["Friday", "Saturday"], "T3": ["Friday", "Saturday"]},
            ),
            "rooms": [
                {"name": "R-ACTIVE", "is_lab": False, "is_gallery": False, "room_pool_role": "general"},
                {"name": "PHYS-1", "is_lab": True, "is_gallery": False, "room_pool_role": "physics_lab"},
                {"name": "ACL-1", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab"},
            ],
            "eligibility": [
                {"acronym": "T1", "course_code": "CSE-1101", "eligible": True, "priority": 1},
                {"acronym": "T3", "course_code": "CSE-1105", "eligible": True, "priority": 1},
                {"acronym": "T2", "course_code": "CSE-1105", "eligible": True, "priority": 2},
            ],
        }
    )
    res = solver.solve(ds, cfg, time_limit_s=10)
    assert res["outcome"] in {"OPTIMAL", "FEASIBLE"}
    assigned_pending = {r["teacher_code"] for r in res["rows"] if r["subject_code"] == "CSE-1105"}
    # Priority #1 (T3) beats Priority #2 (T2)
    assert assigned_pending == {"T3"}
    assert all(r["room"] in {"R-ACTIVE", "PHYS-1", "ACL-1"} for r in res["rows"])

    # Blocking rule on fixed offering yields INPUT_ERROR with COURSE_ELIGIBILITY conflict
    blocked_cfg = solver.load_config(
        override={
            **make_config(teachers=["T1", "T2"]),
            "eligibility": [
                {"acronym": "T1", "course_code": "CSE-1101", "eligible": False},
            ],
        }
    )
    blocked_ds = ingest.ingest_bytes(
        build_workbook([make_row(batch="66", section="A", code="CSE-1101", teacher="T1", classes=28)]),
        weeks_in_term=14,
    )
    blocked_res = solver.solve(blocked_ds, blocked_cfg, time_limit_s=5, return_outcomes=True)
    assert blocked_res["outcome"] == "INPUT_ERROR"
    assert any(c["rule"] == "COURSE_ELIGIBILITY" for c in blocked_res["conflicts"])


def test_parse_rendered_endpoint_round_trip_and_policy_toggles():
    rows_xml = (
        f'<row r="1">{_inline_cell("A1", "Class Routine, Fall-2026")}</row>'
        f'<row r="5">{_inline_cell("B5", "Batch")}{_inline_cell("C5", "Section")}'
        f'{_inline_cell("D5", "08:50-09:50")}{_inline_cell("E5", "09:50-10:50")}</row>'
        f'<row r="7" ht="0">{_inline_cell("B7", "66")}{_inline_cell("C7", "A")}'
        f'{_inline_cell("D7", "CSE-9999 AAA R-999")}</row>'
        f'<row r="8">{_inline_cell("B8", "66")}{_inline_cell("C8", "A")}'
        f'{_inline_cell("D8", "CSE- 1101 T1 R-101")}</row>'
    )
    wb_bytes = _single_sheet_xlsx("Sunday", rows_xml)
    cfg = make_config(
        teachers=["T1"],
        off_days={"T1": ["Sunday", "Saturday"]},
    )

    client = TestClient(main.app)
    resp = client.post(
        "/api/timetable/parse-rendered-workbook",
        files={
            "file": (
                "Fall_2026.xlsx",
                wb_bytes,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        data={
            "config": json.dumps(cfg),
            "validation_policy": json.dumps({"check_teacher_off_days": True}),
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["rows"]) == 1
    assert body["rows"][0]["subject_code"] == "CSE-1101"
    assert body["validation"]["dayoff_violations"] == 1
    assert body["validation"]["ok"] is False
