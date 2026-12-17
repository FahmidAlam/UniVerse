"""Red-row filtering, classes per week from credits, and the teacher and room
limits of the Spring 2027 committee documents.
"""

from __future__ import annotations

import io
import sys
from pathlib import Path

import openpyxl
from openpyxl.styles import Font, PatternFill
import pytest

ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ENGINE_DIR.parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

import domain  # noqa: E402
import ingest  # noqa: E402
import policy_constraints  # noqa: E402
import solver  # noqa: E402
from conftest import build_workbook, make_row  # noqa: E402

SPRING_2027_WORKBOOK = (
    REPO_ROOT / "workbook" / "new" / "Main_Distribution_Spring_2027_updated.xlsx"
)


SPRING_2027_PERIODS = [{'idx': 1, 'label': '08:50-10:05', 'start': '08:50', 'end': '10:05', 'col': 'D'},
 {'idx': 2, 'label': '10:10-11:25', 'start': '10:10', 'end': '11:25', 'col': 'E'},
 {'idx': 3, 'label': '11:30-12:45', 'start': '11:30', 'end': '12:45', 'col': 'F'},
 {'idx': 4, 'label': '12:50-14:05', 'start': '12:50', 'end': '14:05', 'col': 'H'},
 {'idx': 5, 'label': '14:30-15:45', 'start': '14:30', 'end': '15:45', 'col': 'I'},
 {'idx': 6, 'label': '15:50-17:05', 'start': '15:50', 'end': '17:05', 'col': 'J'},
 {'idx': 7, 'label': '17:10-18:25', 'start': '17:10', 'end': '18:25', 'col': 'K'},
 {'idx': 8, 'label': '19:00-20:20', 'start': '19:00', 'end': '20:20', 'col': 'L'}]

TEACHER_LIMITS = {'MKH': {'dept': 'CSE',
         'employment_type': 'adjunct',
         'is_sust_adjunct': True,
         'off_days': [],
         'preferred_slots': [{'day': 'Tuesday', 'period_idx': 2},
                             {'day': 'Tuesday', 'period_idx': 3},
                             {'day': 'Saturday', 'period_idx': 2},
                             {'day': 'Saturday', 'period_idx': 3}],
         'preferred_slots_mode': 'strict'},
 'SAB': {'dept': 'CSE',
         'employment_type': 'permanent',
         'off_days': ['Friday', 'Saturday'],
         'avoided_slots': [{'day': 'Sunday', 'period_idx': 1},
                           {'day': 'Monday', 'period_idx': 1},
                           {'day': 'Tuesday', 'period_idx': 1},
                           {'day': 'Wednesday', 'period_idx': 1},
                           {'day': 'Thursday', 'period_idx': 1}]},
 'MRI': {'dept': 'EEE',
         'employment_type': 'permanent',
         'off_days': ['Thursday', 'Friday'],
         'external_blocked_slots': [{'day': 'Monday', 'period_idx': 2},
                                    {'day': 'Tuesday', 'period_idx': 4},
                                    {'day': 'Tuesday', 'period_idx': 5},
                                    {'day': 'Tuesday', 'period_idx': 6},
                                    {'day': 'Wednesday', 'period_idx': 6},
                                    {'day': 'Saturday', 'period_idx': 3},
                                    {'day': 'Saturday', 'period_idx': 4},
                                    {'day': 'Saturday', 'period_idx': 5},
                                    {'day': 'Saturday', 'period_idx': 6}]},
 'ISH': {'dept': 'CSE',
         'employment_type': 'permanent',
         'off_days': ['Friday', 'Saturday'],
         'external_blocked_slots': [{'day': 'Sunday', 'period_idx': 5},
                                    {'day': 'Monday', 'period_idx': 1},
                                    {'day': 'Monday', 'period_idx': 3},
                                    {'day': 'Monday', 'period_idx': 4},
                                    {'day': 'Monday', 'period_idx': 7},
                                    {'day': 'Wednesday', 'period_idx': 4},
                                    {'day': 'Thursday', 'period_idx': 3},
                                    {'day': 'Thursday', 'period_idx': 4}]}}


def _policy_cfg(**overrides) -> dict:
    policy_kwargs = {
        "low_credit_cse_theory_consecutive": False,
        "guest_pending_availability_mode": "open_until_declared",
        "friday_jummah_period": 4,
        "friday_no_p4": True,
    }
    policy_kwargs.update(overrides.pop("policy_overrides", {}))
    policy = domain.CommitteePolicySnapshot(**policy_kwargs)
    rooms_override = overrides.pop("rooms", None)
    teachers_override = overrides.pop("teachers", None)
    periods_override = overrides.pop("periods", SPRING_2027_PERIODS)
    raw_cfg = {
        "days": [
            "Sunday",
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
        ],
        "rooms": rooms_override
        if rooms_override is not None
        else [
            {"name": "RAB-302", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "is_active": True},
            {"name": "ACL-1", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "is_active": True},
            {"name": "ECL-1", "is_lab": True, "is_gallery": False, "room_pool_role": "ecl_lab", "is_active": True},
        ],
        "teachers": teachers_override
        if teachers_override is not None
        else [
            {"acronym": "EBH", "off_days": ["Thursday", "Friday"], "employment_type": "permanent", "is_active": True},
            {"acronym": "SAB", "off_days": ["Friday", "Saturday"], "employment_type": "permanent", "is_active": True},
            {"acronym": "AFZ", "off_days": ["Friday", "Saturday"], "employment_type": "permanent", "is_active": True},
            {"acronym": "MJR", "off_days": ["Friday", "Saturday"], "employment_type": "permanent", "is_active": True},
            {"acronym": "JIM", "off_days": ["Friday", "Saturday"], "employment_type": "permanent", "is_active": True},
            {"acronym": "MRI", "off_days": ["Thursday", "Friday"], "employment_type": "permanent", "is_active": True},
        ],
        "courses": [
            {"code": "CSE-4267", "title": "Machine Learning", "credit": 2.0, "class_type": "theory",
             "theory_slot_mode": "consecutive_pair", "default_weekly_sessions": 2, "is_active": True},
        ],
        "settings": {
            "semester_label": "Spring 2027",
            "periods": periods_override,
            "friday_no_p4": True,
            "friday_jummah_period": 4,
            "blocked_periods": {"Friday": [4]},
            "low_credit_cse_theory_consecutive": policy.low_credit_cse_theory_consecutive,
            "guest_pending_availability_mode": policy.guest_pending_availability_mode,
        },
        "policy_snapshot": policy.to_dict(),
    }
    cfg = solver.load_config(override=raw_cfg)
    cfg.update(overrides)
    return cfg


def _styled_workbook_bytes(rows_with_styles: list[tuple[dict, dict | None]]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = ingest.SHEET
    headers = [
        "Batch",
        "Section",
        "Course Code",
        "Course Title",
        "Credit",
        "Prerequisite",
        "Conducting Dept",
        "No. Of Students",
        "Teacher",
        "No. Of Classes",
        "Class Duration",
        "Class/Week",
        "Exclude",
    ]
    for col, h in enumerate(headers, 1):
        ws.cell(ingest.HEADER_ROW, col, h)

    for idx, (row, style_spec) in enumerate(rows_with_styles):
        r = ingest.DATA_START + idx
        vals = [
            row.get("batch"),
            row.get("section"),
            row.get("code"),
            row.get("title"),
            row.get("credit"),
            row.get("prereq"),
            row.get("dept"),
            row.get("students"),
            row.get("teacher"),
            row.get("classes"),
            row.get("duration", 1.5),
            row.get("per_week"),
            row.get("exclude"),
        ]
        for col, val in enumerate(vals, 1):
            ws.cell(r, col, val)

        if style_spec:
            fill_rgb = style_spec.get("fill_rgb")
            fill_cols = style_spec.get("fill_cols", list(range(1, 10)))
            if fill_rgb:
                fill = PatternFill(start_color=fill_rgb, end_color=fill_rgb, fill_type="solid")
                for col in fill_cols:
                    ws.cell(r, col).fill = fill
            font_rgb = style_spec.get("font_rgb")
            font_cols = style_spec.get("font_cols", [3])
            strike = bool(style_spec.get("strike", False))
            if font_rgb or strike:
                font = Font(color=font_rgb, strike=strike)
                for col in font_cols:
                    ws.cell(r, col).font = font

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_red_marked_font_strike_and_explicit_exclude_rows_are_skipped_while_keeping_valid_colors():
    wb_bytes = _styled_workbook_bytes(
        [
            # Regular gray CSE row -> KEEP
            (
                make_row(batch="66", section="A", code="CSE-2101", title="Algorithms", credit=3.0, dept="CSE", teacher="EBH"),
                {"fill_rgb": "FFEFEFEF", "fill_cols": [1, 2, 3, 4]},
            ),
            # Yellow GED row -> KEEP
            (
                make_row(batch="70", section="A", code="GED-1131", title="Basic English", credit=3.0, dept="ENG", teacher="AO"),
                {"fill_rgb": "FFFFFF00", "fill_cols": [3, 4]},
            ),
            # Blue EEE/PHY row -> KEEP
            (
                make_row(batch="69", section="A", code="EEE-1222", title="Electrical Circuits Lab", credit=1.0, dept="EEE", teacher="MRI"),
                {"fill_rgb": "FF6D9EEB", "fill_cols": [3, 4]},
            ),
            # Full-row red Other-Department row -> SKIP
            (
                make_row(batch="EEE", section="WD", code="CSE-1271", title="Computer Programming I", credit=2.0, dept="CSE", teacher="EMT"),
                {"fill_rgb": "FFFF0000", "fill_cols": list(range(1, 10))},
            ),
            # Excel "Bad" rose-red highlight on Batch + Code -> SKIP
            (
                make_row(batch="CE", section="WD+WE", code="GED-2121", title="Computer Programming", credit=3.0, dept="CSE", teacher="NAC"),
                {"fill_rgb": "FFFFC7CE", "fill_cols": [1, 2, 3, 4]},
            ),
            # Red font on Course Code -> SKIP
            (
                make_row(batch="66", section="B", code="CSE-9991", title="Dropped Red Font Course", credit=3.0, dept="CSE", teacher="DROPPED1"),
                {"font_rgb": "FFCC0000", "font_cols": [3]},
            ),
            # Strikethrough on Course Code -> SKIP
            (
                make_row(batch="66", section="C", code="CSE-9992", title="Struck Course", credit=3.0, dept="CSE", teacher="DROPPED2"),
                {"strike": True, "font_cols": [3]},
            ),
            # Explicit Exclude column marker -> SKIP
            (
                {**make_row(batch="66", section="D", code="CSE-9993", title="Explicit Exclude", credit=3.0, dept="CSE", teacher="DROPPED3"), "exclude": "Exclude"},
                None,
            ),
        ]
    )

    ds = ingest.ingest_bytes(wb_bytes)
    kept_codes = {o["code"] for o in ds["offerings"]}
    assert kept_codes == {"CSE-2101", "GED-1131", "EEE-1222"}
    assert "EMT" not in ds["teachers_used"]
    assert "DROPPED1" not in ds["teachers_used"]
    assert "DROPPED2" not in ds["teachers_used"]
    assert "DROPPED3" not in ds["teachers_used"]

    red_excluded = [e for e in ds["excluded"] if e["reason"] == ingest.EXCLUDE_RED_MARKED]
    assert len(red_excluded) == 5
    assert {e["code"] for e in red_excluded} == {
        "CSE-1271",
        "GED-2121",
        "CSE-9991",
        "CSE-9992",
        "CSE-9993",
    }


def test_credit_to_weekly_class_rule_overrides_wrong_workbook_class_per_week():
    wb_bytes = build_workbook(
        [
            # 3.0 cr theory with wrong Class/Week=3 (and blank No. Of Classes) -> MUST become 2/wk
            make_row(batch="66", section="A", code="CSE-2101", title="Data Structures", credit=3.0, dept="CSE", teacher="EBH"),
            # 3.0 cr GED theory with wrong Class/Week=3 -> MUST become 2/wk
            make_row(batch="66", section="A", code="GED-1116", title="Sustainable Development", credit=3.0, dept="GED", teacher="SAB"),
            # 2.0 cr theory (non-ML) with wrong Class/Week=3, NoC=19 -> MUST become 1/wk in 1-slot mode
            make_row(batch="70", section="A", code="CSE-1101", title="Introduction to Computers", credit=2.0, dept="CSE", teacher="AFZ"),
            # 2.0 cr theory Machine Learning (ML) with wrong Class/Week=3, NoC=19 -> MUST become 2 consecutive/wk
            make_row(batch="62", section="A", code="CSE-4267", title="Machine Learning", credit=2.0, dept="CSE", teacher="MJR"),
            # 1.5 cr lab with wrong Class/Week=3, NoC=38 -> MUST become 2/wk
            make_row(batch="66", section="A", code="CSE-2102", title="Data Structures Sessional", credit=1.5, dept="CSE", teacher="EBH"),
            # 2.0 cr lab with wrong Class/Week=2, NoC=28 -> MUST become 3/wk
            make_row(batch="63", section="A", code="CSE-4116", title="Web Technologies", credit=2.0, dept="CSE", teacher="JIM"),
            # 1.0 cr lab with wrong Class/Week=3, NoC=19 -> MUST become 1/wk
            make_row(batch="69", section="A", code="EEE-1222", title="Electrical Circuits Lab", credit=1.0, dept="EEE", teacher="MRI"),
        ]
    )
    cfg = _policy_cfg()
    raw_ds = policy_constraints.apply_policy_to_dataset(ingest.ingest_bytes(wb_bytes), cfg)
    by_code = {o["code"]: o for o in raw_ds["offerings"]}

    assert by_code["CSE-2101"]["required_sessions"] == 2
    assert by_code["GED-1116"]["required_sessions"] == 2
    assert by_code["GED-1116"]["is_lab"] is False
    assert by_code["CSE-1101"]["required_sessions"] == 1
    assert by_code["CSE-4267"]["required_sessions"] == 2
    assert policy_constraints.is_r13_consecutive_theory_offering(by_code["CSE-4267"], cfg) is True
    assert policy_constraints.is_r13_consecutive_theory_offering(by_code["CSE-1101"], cfg) is False
    assert by_code["CSE-2102"]["required_sessions"] == 2
    assert by_code["CSE-4116"]["required_sessions"] == 3
    assert by_code["EEE-1222"]["required_sessions"] == 1


@pytest.mark.skipif(
    not SPRING_2027_WORKBOOK.exists(),
    reason="Spring 2027 workbook not present in workspace",
)
def test_real_spring_2027_workbook_rows_and_credit_rules():
    ds = policy_constraints.apply_policy_to_dataset(
        ingest.ingest_path(str(SPRING_2027_WORKBOOK)), _policy_cfg())

    # This workbook marks nothing red; its two ACM rows have no batch, so they cannot be placed
    reasons = [e["reason"] for e in ds["excluded"]]
    assert reasons.count(ingest.EXCLUDE_RED_MARKED) == 0
    assert reasons.count("no_batch") == 2

    # All 23 non-timetabled Project/Thesis rows (CSE-3240, CSE-4140, CSE-4240) are strictly excluded
    proj_excluded = [
        e for e in ds["excluded"] if e["reason"] == ingest.EXCLUDE_NON_TIMETABLED_PROJECT
    ]
    assert len(proj_excluded) == 23
    assert {e["code"] for e in proj_excluded} == {"CSE-3240", "CSE-4140", "CSE-4240"}
    assert ds["meta"]["pending_faculty_offerings"] == 0
    assert ds["meta"]["offerings"] == 482
    assert ds["meta"]["sessions"] == 921
    assert len(ds["sessions"]) == 921

    # Classes for other departments are kept apart (SEC-06)
    assert "EMT" not in ds["teachers_used"]
    service = [o for o in ds["offerings"] if o["is_service"]]
    assert len(service) == 8
    assert {o["batch"] for o in service} == {"BuA", "CE", "EEE", "ENG", "THM"}
    codes = {o["code"] for o in ds["offerings"]}
    assert codes.isdisjoint({"CSE-3240", "CSE-4140", "CSE-4240"})
    assert {"CSE-1101", "CSE-4116", "CSE-4267", "EEE-1222", "PHY-1272", "GED-1131"}.issubset(codes)

    # Committee credit rules beat Spring 2027's broken Class/Week=3 formula across every offering
    for o in ds["offerings"]:
        cr = o["credit"]
        if cr is None:
            continue
        if o["is_lab"]:
            if abs(cr - 1.0) < 1e-6:
                assert o["required_sessions"] == 1, o
            elif abs(cr - 1.5) < 1e-6:
                assert o["required_sessions"] == 2, o
            elif abs(cr - 2.0) < 1e-6:
                assert o["required_sessions"] == 3, o
        else:
            if abs(cr - 3.0) < 1e-6:
                assert o["required_sessions"] == 2, o
            elif abs(cr - 2.0) < 1e-6:
                if o["code"] == "CSE-4267":
                    assert o["required_sessions"] == 2, o
                elif o["code"] in ("CSE-1101", "CSE-4261"):
                    assert o["required_sessions"] == 1, o


def test_spring_2027_pdf_constraints_align_with_credit_rules_in_cpsat_solve():
    wb_bytes = build_workbook(
        [
            make_row(batch="62", section="A", code="CSE-4267", title="Machine Learning", credit=2.0, dept="CSE", teacher="MKH"),
            make_row(batch="70", section="A", code="CSE-1101", title="Introduction to Computers", credit=2.0, dept="CSE", teacher="SAB"),
            make_row(batch="69", section="A", code="EEE-1222", title="Electrical Circuits Lab", credit=1.0, dept="EEE", teacher="MRI"),
            make_row(batch="66", section="A", code="CSE-2101", title="Data Structures", credit=3.0, dept="CSE", teacher="ISH"),
        ]
    )
    periods = SPRING_2027_PERIODS
    cfg = _policy_cfg(
        periods=periods,
        rooms=[
            {"name": "RAB-302", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "is_active": True},
            {"name": "RAB-111 (LL)", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "unavailable_days": ["Friday", "Saturday"], "is_active": True},
            {"name": "RKB-106", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "booked_slots": [{"day": "Monday", "period_idx": 2}], "is_active": True},
            {"name": "ACL-1", "is_lab": True, "is_gallery": False, "room_pool_role": "cse_lab", "is_active": True},
            {"name": "ECL-1", "is_lab": True, "is_gallery": False, "room_pool_role": "ecl_lab", "is_active": True},
        ],
        teachers=[
            {
                "acronym": acro,
                "is_active": True,
                **TEACHER_LIMITS[acro],
            }
            for acro in ("MKH", "SAB", "MRI", "ISH")
        ],
    )
    ds = ingest.ingest_bytes(wb_bytes)
    res = solver.solve(ds, cfg, time_limit_s=15)
    assert res["validation"]["ok"] is True

    by_code: dict[str, list[dict]] = {}
    for row in res["rows"]:
        by_code.setdefault(row["subject_code"], []).append(row)

    # Exact committee credit-to-weekly counts
    assert len(by_code["CSE-4267"]) == 2
    assert len(by_code["CSE-1101"]) == 1
    assert len(by_code["EEE-1222"]) == 1
    assert len(by_code["CSE-2101"]) == 2

    # ML placed on same day in consecutive slots inside MKH strict window (Tue 2-3 or Sat 2-3)
    ml_days = {r["day"] for r in by_code["CSE-4267"]}
    ml_periods = sorted(r["period"] for r in by_code["CSE-4267"])
    assert len(ml_days) == 1 and next(iter(ml_days)) in {"Tuesday", "Saturday"}
    assert ml_periods == [2, 3]

    # EEE-1222 placed in ECL-1 and respects MRI OFF days (Thu/Fri) & booked slots
    eee_row = by_code["EEE-1222"][0]
    assert eee_row["room"] == "ECL-1"
    assert eee_row["day"] not in {"Thursday", "Friday"}

    # RAB-111 (LL) never placed on Friday/Saturday; RKB-106 never on Monday P2
    for r in res["rows"]:
        if r["room"] == "RAB-111 (LL)":
            assert r["day"] not in {"Friday", "Saturday"}
        if r["room"] == "RKB-106":
            assert not (r["day"] == "Monday" and r["period"] == 2)


def test_online_slot_is_strictly_last_resort_zero_when_daytime_fits_and_exact_minimum_when_needed():
    # Case A: 2 daytime periods on 1 day (Sunday) with 1 room -> 2 slots available for 2 sessions.
    # Even with Online P8 enabled, solver MUST place 0 classes in Online P8.
    periods_with_online = [
        {"idx": 1, "label": "08:50-10:05", "start": "08:50", "end": "10:05", "col": "D"},
        {"idx": 2, "label": "10:10-11:25", "start": "10:10", "end": "11:25", "col": "E"},
        {"idx": 8, "label": "19:00-20:20", "start": "19:00", "end": "20:20", "col": "L"},
    ]
    base_raw = {
        "days": ["Sunday"],
        "rooms": [
            {"name": "RAB-302", "is_lab": False, "is_gallery": False, "room_pool_role": "general", "is_active": True},
        ],
        "teachers": [
            {"acronym": "T1", "off_days": [], "employment_type": "adjunct", "is_active": True},
            {"acronym": "T2", "off_days": [], "employment_type": "adjunct", "is_active": True},
            {"acronym": "T3", "off_days": [], "employment_type": "adjunct", "is_active": True},
        ],
        "settings": {
            "semester_label": "Spring 2027",
            "periods": periods_with_online,
            "online_periods": [8],
            "allow_online_periods": True,

            "friday_no_p4": False,
            "weights": {"different_days": 8, "compactness": 3, "spread": 2, "late_slot": 1, "friday_penalty": 45},
        },
    }
    cfg = solver.load_config(override=base_raw)

    # 2 sessions fit in 2 daytime slots (P1, P2) -> MUST use 0 online slots
    wb_fits = build_workbook(
        [
            make_row(batch="66", section="A", code="CSE-1101", title="Intro", credit=2.0, dept="CSE", teacher="T1"),
            make_row(batch="67", section="A", code="CSE-1103", title="Discrete", credit=2.0, dept="CSE", teacher="T2"),
        ]
    )
    ds_fits = ingest.ingest_bytes(wb_fits)
    res_fits = solver.solve(ds_fits, cfg, time_limit_s=10)
    assert res_fits["validation"]["ok"] is True
    assert res_fits["stats"]["online_sessions"] == 0
    assert all(int(r["period"]) != 8 for r in res_fits["rows"])

    # 3 sessions in 1 room with only 2 daytime slots -> physically requires EXACTLY 1 online slot (not 2 or 3!)
    wb_overflow = build_workbook(
        [
            make_row(batch="66", section="A", code="CSE-1101", title="Intro", credit=2.0, dept="CSE", teacher="T1"),
            make_row(batch="67", section="A", code="CSE-1103", title="Discrete", credit=2.0, dept="CSE", teacher="T2"),
            make_row(batch="68", section="A", code="CSE-1105", title="Logic", credit=2.0, dept="CSE", teacher="T3"),
        ]
    )
    ds_overflow = ingest.ingest_bytes(wb_overflow)
    res_overflow = solver.solve(ds_overflow, cfg, time_limit_s=10)
    assert res_overflow["validation"]["ok"] is True
    assert res_overflow["stats"]["online_sessions"] == 1
    assert sum(1 for r in res_overflow["rows"] if int(r["period"]) == 8) == 1
