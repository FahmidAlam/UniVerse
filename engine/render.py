
from __future__ import annotations

import io
import re
from pathlib import Path

import ingest
import openpyxl
from openpyxl.formatting.formatting import ConditionalFormattingList
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

TEMPLATE = Path(__file__).parent / "templates" / "CSE_Routine_TEMPLATE.xlsx"

DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
DAY_SHORT = {
    "Sunday": "Sun",
    "Monday": "Mon",
    "Tuesday": "Tue",
    "Wednesday": "Wed",
    "Thursday": "Thu",
    "Friday": "Fri",
    "Saturday": "Sat",
}
_SEMESTER_RE = re.compile(
    r"(?<![A-Za-z])(Spring|Summer|Fall|Autumn|Winter)[\s_-]*(20\d{2}|\d{2})(?![0-9A-Za-z])",
    re.IGNORECASE,
)
_EXPLICIT_SEASON_YEAR_RE = re.compile(
    r"^(Spring|Summer|Fall|Autumn|Winter)[\s_-]+(20\d{2})$",
    re.IGNORECASE,
)
_PLACEHOLDER_TEACHERS = {"", "TBA", "FACULTY-PENDING", "PENDING", "NONE", "NULL"}


def _normalize_semester_match(season: str, year_raw: str) -> str:
    year = f"20{year_raw}" if len(year_raw) == 2 else year_raw
    return f"{season.strip().capitalize()}-{year}"


#: Shown when neither the caller nor the file names a semester.
UNKNOWN_SEMESTER = "Current Semester"
#: Batch name of Special courses that were placed by hand (CRS-09). The section holds the course code.
SPECIAL_BATCH = "Special"


def resolve_semester_label(
    explicit_label: str | None = None,
    distribution_workbook: bytes | openpyxl.Workbook | None = None,
    filename: str | None = None,
) -> str:
    """Resolve semester/session label with 3-tier priority:

    1. Explicit non-empty caller/frontend label (trimmed & normalized).
    2. Auto-detected from top ~6 rows of uploaded distribution workbook or filename.
    3. Neutral fallback ``"Current Semester"`` (never hardcoded Summer-2025).
    """
    if isinstance(explicit_label, str) and explicit_label.strip():
        cleaned = re.sub(r"\s+", " ", explicit_label.strip())
        m = _EXPLICIT_SEASON_YEAR_RE.match(cleaned)
        if m:
            return _normalize_semester_match(m.group(1), m.group(2))
        return cleaned

    if distribution_workbook is not None:
        wb_dist: openpyxl.Workbook | None = None
        close_after = False
        try:
            if isinstance(distribution_workbook, (bytes, bytearray)):
                wb_dist = openpyxl.load_workbook(
                    io.BytesIO(distribution_workbook),
                    read_only=True,
                    data_only=True,
                )
                close_after = True
            elif isinstance(distribution_workbook, openpyxl.Workbook):
                wb_dist = distribution_workbook

            if wb_dist is not None:
                for sheet_name in wb_dist.sheetnames:
                    ws_dist = wb_dist[sheet_name]
                    for row in ws_dist.iter_rows(min_row=1, max_row=6, max_col=15, values_only=True):
                        for val in row:
                            if not isinstance(val, str):
                                continue
                            m = _SEMESTER_RE.search(val)
                            if m:
                                return _normalize_semester_match(m.group(1), m.group(2))
        except Exception:
            pass
        finally:
            if close_after and wb_dist is not None:
                try:
                    wb_dist.close()
                except Exception:
                    pass

    if isinstance(filename, str) and filename.strip():
        m = _SEMESTER_RE.search(filename)
        if m:
            return _normalize_semester_match(m.group(1), m.group(2))

    return UNKNOWN_SEMESTER
HEADER_ROW = 2
DATA_FIRST_ROW = 3
#: Bottom of the template's designed cohort block, and therefore the maximum
#: number of cohort rows a day sheet may hold (see `_cohort_capacity`). Rows
#: below the routine are erased and hidden, so nothing lives past the last
#: cohort — this is a capacity limit, not a content boundary.
DATA_LAST_ROW = 90
BREAK_COL = 7

#: Column-2 labels that mark the printed page furniture BELOW the cohort block
#: (bus timings, headcounts, teacher-on-duty). These must survive a render;
#: everything above them is cohort space and gets cleared.
_FURNITURE_LABELS = {"bus time", "student no.", "student no", "total"}
SESSION_COLS = [4, 5, 6, 8, 9, 10, 11]
GRID_COLS = [2, 3] + SESSION_COLS
_THIN = Side(style="thin", color="FF000000")
_THICK = Side(style="thick", color="FF000000")

_FONT_FAMILY = "Calibri"
_BANNER_FONT = Font(name=_FONT_FAMILY, size=12, bold=True, color="FF000000")
_HEADER_FONT = Font(name=_FONT_FAMILY, size=11, bold=True, color="FF000000")
_BODY_FONT = Font(name=_FONT_FAMILY, size=10, bold=False, color="FF000000")
_COHORT_FONT = Font(name=_FONT_FAMILY, size=10, bold=False, color="FF000000")
_SUMMARY_TITLE_FONT = Font(name=_FONT_FAMILY, size=13, bold=True, color="FF000000")
_SUMMARY_HEADER_FONT = Font(name=_FONT_FAMILY, size=11, bold=True, color="FF000000")
_SUMMARY_BODY_FONT = Font(name=_FONT_FAMILY, size=10, bold=False, color="FF000000")
_SUMMARY_WARN_FONT = Font(name=_FONT_FAMILY, size=10, bold=True, color="FF991B1B")
_CENTER = Alignment(horizontal="center", vertical="center", wrap_text=False)
_HEADER_ALIGN = Alignment(horizontal="center", vertical="center", wrap_text=True)
_LEFT_INDENT = Alignment(horizontal="left", vertical="center", indent=1)
_BLANK_FILL = PatternFill(fill_type=None)


def _break_column(config: dict) -> int:
    settings = config.get("settings") if isinstance(config.get("settings"), dict) else {}
    configured_col = config.get("break_col") or settings.get("break_col")
    if configured_col:
        col = openpyxl.utils.column_index_from_string(str(configured_col))
    else:
        after_period = config.get(
            "break_after_period", settings.get("break_after_period")
        )
        if after_period is not None:
            try:
                col = 4 + int(after_period)
            except (TypeError, ValueError):
                col = BREAK_COL
        else:
            periods = config.get("periods") or settings.get("periods") or []
            ordered = sorted(
                (p for p in periods if isinstance(p, dict) and p.get("col")),
                key=lambda p: int(p.get("idx", 0)),
            )
            col = BREAK_COL
            for previous, following in zip(ordered, ordered[1:]):
                previous_col = openpyxl.utils.column_index_from_string(
                    str(previous["col"])
                )
                following_col = openpyxl.utils.column_index_from_string(
                    str(following["col"])
                )
                if following_col - previous_col > 1:
                    col = previous_col + 1
                    break
    if col < 4:
        raise ValueError('Break column overlaps Batch/Section columns')
    return col


def _data_last_row(ws) -> int:
    """Last row of the cohort block on this sheet, found rather than assumed.

    The template ships more cohort rows than we ever write, and two of them
    carry hard-coded classes left over from the workbook it was cloned from:

        Friday row 59:  ACM  Junior   ACM-1000 *** GL
        Friday row 83:  ACM  Senior   ACM-2000 *** GL

    `DATA_LAST_ROW` used to be 82, so row 59 was cleared and row 83 was not.
    Every rendered Friday therefore printed a phantom `ACM-2000 *** GL` that
    the solver knew nothing about — which double-booked room GL, because the
    solver had already given that slot to a real class.

    Deriving the boundary from the sheet means no future stray row can leak,
    whatever the template picks up.
    """
    limit = ws.max_row or DATA_FIRST_ROW
    for r in range(DATA_FIRST_ROW, limit + 1):
        for c in (1, 2):
            v = ws.cell(row=r, column=c).value
            if isinstance(v, str) and v.strip().lower() in _FURNITURE_LABELS:
                return r - 1
    return min(limit, DATA_LAST_ROW)


def cohort_groups(cohorts: list[str]) -> list[dict]:
    """Group the render order into explicit batch blocks.

    Rendering needs to know where a batch ENDS so the heavy separator lands
    there and nowhere else. Deriving that from adjacent strings at the point of
    use is fragile; deriving it once, here, makes it data:

        [{"batch": "70", "cohorts": ["70-A", "70-B"], "first": 0, "last": 1},
         {"batch": "69", "cohorts": ["69-A"],         "first": 2, "last": 2}]

    Batch identity is whatever precedes the first "-", so this works for any
    numbering the distribution happens to use. `cohorts` is already in render
    order, so groups are contiguous by construction.
    """
    groups: list[dict] = []
    for i, c in enumerate(cohorts):
        batch = c.partition("-")[0]
        if groups and groups[-1]["batch"] == batch:
            groups[-1]["cohorts"].append(c)
            groups[-1]["last"] = i
        else:
            groups.append({"batch": batch, "cohorts": [c],
                           "first": i, "last": i})
    return groups


def _batch_cell(batch: str):
    """Write numeric batches as ints (66) not floats (66.0); keep text as-is."""
    try:
        return int(batch)
    except (TypeError, ValueError):
        return batch


def _keep_break_column_free(config: dict) -> dict:
    """Move the period columns when the saved ones sit on the break column.

    `break_after_period` decides where the break is; a column letter is only a
    layout detail, so a stale one must not cost a finished routine its export.
    """
    letter = openpyxl.utils.get_column_letter
    break_letter = letter(_break_column(config))
    settings = config.get("settings") if isinstance(config.get("settings"), dict) else {}
    after = config.get("break_after_period", settings.get("break_after_period"))
    periods = sorted(config["periods"], key=lambda p: int(p["idx"]))
    if after is None or all(str(p["col"]).upper() != break_letter for p in periods):
        return config
    at = sum(1 for p in periods if int(p["idx"]) <= int(after))
    if at == 0:
        return config
    moved = [{**p, "col": letter(4 + i + (i >= at))} for i, p in enumerate(periods)]
    return {**config, "periods": moved, "break_col": letter(4 + at)}


def _cohort_of(row: dict) -> str:
    return f"{row['batch']}-{row['section']}" if row["section"] else str(row["batch"])


def ordered_cohorts(rows: list[dict]) -> list[str]:
    """Grid rows for a routine that did not come straight from the solver.

    Our numbered batches first, then other departments, then Special courses.
    """
    ours = {_cohort_of(r) for r in rows if str(r["batch"]).isdigit()}
    others = {_cohort_of(r) for r in rows} - ours
    special = {c for c in others if c.startswith(f"{SPECIAL_BATCH}-")}
    return [*ingest._ordered_cohorts(ours), *sorted(others - special), *sorted(special)]


def render_bytes(rows: list[dict], cohorts: list[str], config: dict,
                 template_path: Path | None = None,
                 source_contract: dict | None = None,
                 semester_label: str | None = None,
                 service_rows: list[dict] | None = None) -> bytes:
    tpl = template_path or TEMPLATE
    if not Path(tpl).exists():
        raise FileNotFoundError(
            f"Template not found at {tpl}. Run tools/make_template.py once.")
    wb = openpyxl.load_workbook(tpl)
    resolved_semester = resolve_semester_label(
        semester_label or (config.get("semester_label") if isinstance(config, dict) else None)
    )

    if service_rows and config.get("schedule_external_cohorts"):
        # Other departments' classes were scheduled too (SEC-06), so print them after ours.
        cohorts = [*cohorts, *sorted({_cohort_of(r) for r in service_rows} - set(cohorts))]
        rows, service_rows = [*rows, *service_rows], None

    config = _keep_break_column_free(config)
    pcol = {int(p["idx"]): openpyxl.utils.column_index_from_string(p["col"])
            for p in config["periods"]}
    break_col = _break_column(config)
    if len(pcol) != len(config['periods']) or len(set(pcol.values())) != len(pcol):
        raise ValueError('Period identifiers and template columns must be unique')
    if any(col < 4 or col == break_col for col in pcol.values()):
        raise ValueError('Period column overlaps Batch/Section or the template break column')
    grid_cols = sorted((set(GRID_COLS) | set(pcol.values())) - {break_col})
    teaching_cols = sorted(set(pcol.values()))
    max_grid_col = max(grid_cols + [break_col, 11])
    # A later term may add a period beyond the original D:K grid. Clear every
    # configured column as well, otherwise the copied template can add classes
    # that were never scheduled by the solver.
    session_cols = set(SESSION_COLS) | set(pcol.values()) | {BREAK_COL, break_col}

    row_of = {c: DATA_FIRST_ROW + i for i, c in enumerate(cohorts)}

    has_tba = any(
        not r.get('teacher_code') or str(r.get('teacher_code')).strip().upper() in ('FACULTY-PENDING', 'PENDING', 'NONE', 'NULL')
        for r in rows
    )
    first_day = (config.get("days") or ["Sunday"])[0]
    if first_day not in wb.sheetnames:
        first_day = "Sunday"

    by_cohort: dict[str, list[dict]] = {}
    for r in rows:
        by_cohort.setdefault(_cohort_of(r), []).append(r)

    for day in DAYS:
        if day not in wb.sheetnames:
            continue
        ws = wb[day]

        # The block is exactly as tall as this term's cohort list. It used to
        # be sized by scanning the template for its page furniture, which is
        # NOT in the same place on every sheet: Tuesday and Wednesday carry a
        # stray "BUS TIME" row at 59 while every other day has it at 83+. That
        # capped those two sheets at 56 cohorts and would have silently
        # dropped the rest. Capacity is now checked and reported instead.
        last_data = DATA_FIRST_ROW + len(cohorts) - 1
        capacity = _cohort_capacity(ws)
        if len(cohorts) > capacity:
            raise RuntimeError(
                f"The {day} sheet of the routine template has room for "
                f"{capacity} cohorts but this term has {len(cohorts)}. "
                f"Its page furniture starts at row {capacity + DATA_FIRST_ROW}. "
                f"Move the furniture down in the template, or reduce the "
                f"number of sections.")

        _clear_break_merges(
            ws, config, max(last_data, DATA_LAST_ROW), max_grid_col=max_grid_col
        )
        _write_day_banner(ws, resolved_semester, max_col=max_grid_col)
        _write_period_headers(
            ws,
            day,
            config,
            grid_cols=grid_cols,
            session_cols=teaching_cols,
            max_grid_col=max_grid_col,
        )
        _normalize_live_formatting(ws, last_data, grid_cols=grid_cols)

        for rr in range(DATA_FIRST_ROW, last_data + 1):
            for cc in session_cols:
                _safe_clear(ws, rr, cc)

        groups = cohort_groups(cohorts)
        for rr in range(DATA_FIRST_ROW, last_data + 1):
            c = cohorts[rr - DATA_FIRST_ROW]
            batch, _, section = c.partition("-")
            ws.cell(row=rr, column=2, value=_batch_cell(batch))
            ws.cell(row=rr, column=3, value=section or None)
            ws.row_dimensions[rr].hidden = False

        _apply_cohort_borders(
            ws,
            groups,
            len(cohorts),
            last_data,
            grid_cols=grid_cols,
            session_cols=teaching_cols,
        )

        for cohort, sess in by_cohort.items():
            rr = row_of.get(cohort)
            if rr is None:
                continue
            for s in sess:
                if s["day"] != day:
                    continue
                col = pcol.get(int(s["period"]))
                if col is None or col == break_col:
                    continue
                teacher_label = s.get('teacher_code')
                if not teacher_label or str(teacher_label).strip().upper() in ('FACULTY-PENDING', 'PENDING', 'NONE', 'NULL'):
                    teacher_label = 'TBA'
                text = f"{s['subject_code']} {teacher_label} {s['room']}"
                already = ws.cell(row=rr, column=col).value
                ws.cell(row=rr, column=col, value=f"{already} / {text}" if already else text)

        if last_data >= DATA_FIRST_ROW:
            _rebuild_break_column(ws, day, last_data, last_data, config)

        _apply_day_column_widths(ws, teaching_cols=teaching_cols, break_col=break_col)
        _clear_below_routine(ws, last_data)

        # Place TBA explanatory legend below routine on the first day sheet (Sunday)
        if day == first_day and has_tba and last_data >= DATA_FIRST_ROW:
            legend_row = last_data + 2
            ws.row_dimensions[legend_row].hidden = False
            ws.row_dimensions[legend_row].height = 20
            cell = ws.cell(row=legend_row, column=2,
                           value="TBA = To Be Announced (Faculty not yet assigned).")
            cell.font = Font(name=_FONT_FAMILY, size=10, bold=True, color="FF000000")
            cell.alignment = Alignment(vertical="center", horizontal="left")

    student_cohorts = [c for c in cohorts if not c.startswith(f"{SPECIAL_BATCH}-")]
    _rebuild_student_day_off_sheet(wb, student_cohorts, rows, config, resolved_semester)
    _rebuild_teacher_day_off_sheet(
        wb,
        [*rows, *(service_rows or [])],
        config,
        resolved_semester,
    )
    _restyle_room_acronym_sheet(wb)
    _strip_legacy_scaffolding(wb)
    if source_contract is not None:
        source_hash = source_contract['source_sha256']
        revision = source_contract['revision']
        revision_id = source_contract.get('revision_id')
        identity = f'; revision_id={revision_id}' if revision_id else ''
        wb.properties.subject = (
            f'UniVerse source revision={revision}{identity}; sha256={source_hash}')

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _normalize_live_formatting(
    ws, data_last: int, grid_cols: list[int] | None = None
) -> None:
    """Force every cell of the live cohort block to clean uniform sans-serif styling.

    Template sheets carry leftover giant 60pt BREAK fonts in Column G, explicit
    red hand-annotation fonts, and Calibri/Times New Roman mixes. Explicitly
    resetting font, alignment, fill, and row height across every active grid
    column prevents any template bleed when `break_col` moves dynamically.
    """
    from copy import copy

    from openpyxl.cell.cell import MergedCell

    for rr in range(DATA_FIRST_ROW, data_last + 1):
        ws.row_dimensions[rr].height = 18.5
        for cc in grid_cols or GRID_COLS:
            cell = ws.cell(row=rr, column=cc)
            if isinstance(cell, MergedCell):
                continue
            cell.font = copy(_COHORT_FONT if cc in (2, 3) else _BODY_FONT)
            cell.alignment = copy(_CENTER)
            cell.fill = copy(_BLANK_FILL)


def _apply_day_column_widths(
    ws,
    *,
    teaching_cols: list[int],
    break_col: int,
) -> None:
    """Keep Batch/Section, active teaching period columns, and Break cleanly sized."""
    ws.column_dimensions["B"].width = 9.5
    ws.column_dimensions["C"].width = 12.0
    for col in teaching_cols:
        col_letter = openpyxl.utils.get_column_letter(col)
        ws.column_dimensions[col_letter].width = 29.0
    break_letter = openpyxl.utils.get_column_letter(break_col)
    ws.column_dimensions[break_letter].width = 16.0


def _cohort_capacity(ws) -> int:
    """How many cohort rows a day sheet may hold.

    A single documented limit, identical on every sheet. It is deliberately
    NOT measured from the template any more:

      * Deriving it from the page furniture made it sheet-dependent, because
        the furniture is not in the same place on every sheet — Tuesday and
        Wednesday carry a stray "BUS TIME" at row 59 against 83+ elsewhere.
        That silently capped those two days at 56 cohorts.
      * Deriving it from the styled row run gives ~704, since the template
        sets a row height far past its designed print area. A limit that can
        never fire is not a limit.

    `DATA_LAST_ROW` is the bottom of the template's designed cohort block, so
    this is the honest answer, uniform and predictable. A term that genuinely
    outgrows it should be a deliberate template change, not a silent stretch
    into unstyled rows.
    """
    return DATA_LAST_ROW - DATA_FIRST_ROW + 1


def _is_furniture_row(ws, row: int) -> bool:
    """A printed page-furniture row (bus timings, headcounts).

    The engine does not generate these and they describe a term that has
    ended, so they are removed like everything else under the routine. The
    predicate is kept because the tests assert they are gone.
    """
    for c in (1, 2):
        v = ws.cell(row=row, column=c).value
        if isinstance(v, str) and v.strip().lower() in _FURNITURE_LABELS:
            return True
    return False


def _clear_below_routine(ws, last_data: int) -> None:
    """Erase and hide every row below the routine.

    The template's tail is a museum of one finished term: a "TBA* = TO BE
    ANNOUNCED LATER" legend, a red banner bar, a per-day teacher-on-duty
    roster of real faculty acronyms, a green "66 Batch Section Distribution"
    student-ID table, leftover BREAK letters, and spare cohort rows. None of
    it is regenerated, so all of it used to ship inside every routine.

    Two earlier attempts were not enough. Clearing `.value` left the red bar
    and the green table as empty coloured rectangles, because a fill is not a
    value. Wiping only *below* the furniture missed Tuesday and Wednesday,
    whose templates carry a stray "BUS TIME" at row 59 — 24 rows above the
    real furniture — leaving a visible gap of empty rows in the middle of
    those two sheets and a stray "K" at row 67.

    So the rule is now total: every row under the routine is stripped of
    values, fills, borders, merges and font colour, and hidden. That includes
    the page furniture itself — the bus timings and headcounts are last
    term's numbers, the engine has no way to regenerate them, and they are
    not part of the routine. Whatever the template carries, and wherever it
    carries it, every day sheet now ends at the last cohort row.

    (To print bus times again, they would have to become configuration the
    admin maintains, like periods and rooms — not template residue.)
    """
    from copy import copy

    from openpyxl.cell.cell import MergedCell
    from openpyxl.styles import Border, Font, PatternFill

    blank_fill = PatternFill(fill_type=None)
    blank_border = Border()
    black = Font(color="FF000000").color
    limit = ws.max_row or last_data
    first = last_data + 1
    if first > limit:
        return

    for m in list(ws.merged_cells.ranges):
        if m.max_row >= first and m.min_row >= first:
            ws.unmerge_cells(str(m))

    width = max(ws.max_column or 15, 15)
    for r in range(first, limit + 1):
        ws.row_dimensions[r].hidden = True
        for c in range(1, width + 1):
            cell = ws.cell(row=r, column=c)
            if isinstance(cell, MergedCell):
                continue
            if cell.value is not None:
                cell.value = None
            if cell.fill.patternType is not None:
                cell.fill = blank_fill
            b = cell.border
            # A cleared side is `None`, not a Side carrying style=None.
            if any(s is not None and s.style
                   for s in (b.left, b.right, b.top, b.bottom)):
                cell.border = blank_border
            # Red hand-annotation fonts survive on these rows even with no
            # value. Invisible today, but the guarantee is worth keeping
            # absolute: nothing under the routine carries the old term's
            # styling.
            f = cell.font
            rgb = f.color.rgb if (f.color and f.color.type == "rgb") else None
            if isinstance(rgb, str) and rgb.upper() not in ("FF000000",
                                                            "00000000"):
                nf = copy(f)
                nf.color = black
                cell.font = nf


def _safe_clear(ws, row: int, col: int) -> None:
    """Set a cell to None unless it is a non-anchor cell of a merged range
    (writing those raises in openpyxl)."""
    from openpyxl.cell.cell import MergedCell
    cell = ws.cell(row=row, column=col)
    if isinstance(cell, MergedCell):
        return
    cell.value = None


def _strip_legacy_scaffolding(wb) -> None:
    """Strip every macro-era interactive artifact the source workbook carried
    over, so the generated routine is a plain, static spreadsheet (the new
    system no longer uses any of this scaffolding):

      - AutoFilters + their auto-generated `_FilterDatabase` defined names,
      - conditional-formatting rules,
      - structured Tables (e.g. 'Teacher Day Off'),
      - broken `#REF!` defined names (dead dynamic ranges the old dropdowns fed
        from).

    None of these affect the routine's visible content, styling, or layout.
    They also make lightweight/mobile xlsx viewers blank the whole sheet, which
    is why the day-sheets came up empty on a phone while the artifact-free
    sheets rendered fine. (The template has no VBA — it is a plain .xlsx, not a
    macro-enabled .xlsm — so there is no executable code to remove.)"""
    for ws in wb.worksheets:
        ws.auto_filter.ref = None
        ws.conditional_formatting = ConditionalFormattingList()
        for table_name in list(ws.tables.keys()):
            del ws.tables[table_name]

    for name in [n for n, dn in wb.defined_names.items()
                 if dn.value and "#REF!" in dn.value]:
        del wb.defined_names[name]


def _fmt_clock(hhmm: str) -> tuple[str, str]:
    """'13:10' -> ('1:10', 'PM'). Hours <= 12 keep two digits (08:50, 12:35);
    afternoon hours convert to 12-hour without a leading zero (13->1), matching
    the source workbook's hand-typed header style."""
    # Tolerate "HH:MM" and "HH:MM:SS" alike — config periods reach us from a
    # hand-edited DB table, and a stray seconds field used to abort the job
    # with "too many values to unpack (expected 2)".
    parts = hhmm.split(":")
    h, m = int(parts[0]), int(parts[1])
    ampm = "AM" if h < 12 else "PM"
    hh = f"{h:02d}" if h <= 12 else f"{h - 12}"
    return f"{hh}:{m:02d}", ampm


def _period_label(start: str, end: str) -> str:
    """Header label 'start-endAM/PM' (AM/PM taken from the end time)."""
    s, _ = _fmt_clock(start)
    e, ap = _fmt_clock(end)
    return f"{s}-{e}{ap}"


def _set_header_value(ws, row: int, col: int, text: str | None) -> None:
    """Set a header cell's text, preserving its style; skip merged interiors."""
    from openpyxl.cell.cell import MergedCell
    cell = ws.cell(row=row, column=col)
    if isinstance(cell, MergedCell):
        return
    cell.value = text


def _write_period_headers(
    ws,
    day: str,
    config: dict,
    *,
    grid_cols: list[int] | None = None,
    session_cols: list[int] | None = None,
    max_grid_col: int = 11,
) -> None:
    """Rewrite row 2's configured period labels and computed break with crisp uniform styling.

    Every active in-person teaching period column always renders its bold,
    centered clock header on every day (including Friday, where a Jummah-blocked
    slot displays its clock header cleanly with empty data cells below).
    """
    from copy import copy
    from openpyxl.cell.cell import MergedCell

    excluded = config.get("excluded_periods")
    if excluded is None:
        excluded = {7}
    break_col = _break_column(config)
    in_person = sorted(
        (p for p in config["periods"] if int(p["idx"]) not in excluded),
        key=lambda p: int(p["idx"]),
    )

    cols_to_clear = {BREAK_COL, break_col} | {
        openpyxl.utils.column_index_from_string(p["col"]) for p in config["periods"]
    }
    for col in cols_to_clear:
        _set_header_value(ws, HEADER_ROW, col, None)

    _set_header_value(ws, HEADER_ROW, 2, "Batch")
    _set_header_value(ws, HEADER_ROW, 3, "Section")

    for p in in_person:
        col = openpyxl.utils.column_index_from_string(p["col"])
        _set_header_value(ws, HEADER_ROW, col, _period_label(p["start"], p["end"]))

    before_break = [
        p for p in in_person
        if openpyxl.utils.column_index_from_string(p["col"]) < break_col
    ]
    after_break = [
        p for p in in_person
        if openpyxl.utils.column_index_from_string(p["col"]) > break_col
    ]
    if before_break and after_break:
        a = before_break[-1]
        b = after_break[0]
        if a["end"] != b["start"]:
            _set_header_value(
                ws, HEADER_ROW, break_col, _period_label(a["end"], b["start"])
            )
        else:
            _set_header_value(ws, HEADER_ROW, break_col, "Break")
    else:
        _set_header_value(ws, HEADER_ROW, break_col, "Break")

    columns = grid_cols or GRID_COLS
    sessions = session_cols or SESSION_COLS
    ws.row_dimensions[HEADER_ROW].height = 22.0
    ws.row_dimensions[HEADER_ROW].hidden = False
    for col in range(2, max_grid_col + 1):
        cell = ws.cell(row=HEADER_ROW, column=col)
        if isinstance(cell, MergedCell):
            continue
        cell.font = copy(_HEADER_FONT)
        cell.alignment = copy(_HEADER_ALIGN)
        cell.fill = copy(_BLANK_FILL)
        if col == break_col:
            left, right = _THIN, _THIN
        elif col in columns:
            left, right = _vertical_sides(col, columns, sessions)
        else:
            left, right = _THIN, _THIN
        cell.border = Border(left=left, right=right, top=_THICK, bottom=_THICK)


def _break_span(day: str, config: dict) -> int:
    """Break column occupies a single dedicated column across every day sheet."""
    return 1


def _clear_break_merges(
    ws,
    config: dict,
    data_last: int,
    *,
    max_grid_col: int = 12,
) -> None:
    """Drop every merge in the schedule grid (B..max_grid_col, header..data_last) before rendering.

    Unmerging the full grid up front ensures no template `G:H` Friday merge or
    Col `G` `BREAK` vertical merges ever survive when `break_col` moves dynamically.
    """
    break_col = _break_column(config)
    right_bound = max(max_grid_col, break_col + 1, 12)
    for m in list(ws.merged_cells.ranges):
        if (
            m.max_col >= 2
            and m.min_col <= right_bound
            and m.max_row >= HEADER_ROW
            and m.min_row <= data_last
        ):
            ws.unmerge_cells(str(m))


def _rebuild_break_column(ws, day: str, last_data: int,
                          data_last: int = DATA_LAST_ROW,
                          config: dict | None = None) -> None:
    """Render the vertical BREAK column cleanly in the active `break_col`."""
    from copy import copy

    from openpyxl.cell.cell import MergedCell
    break_col = _break_column(config or {})

    for m in list(ws.merged_cells.ranges):
        if (m.max_col >= break_col and m.min_col <= break_col
                and DATA_FIRST_ROW <= m.min_row <= data_last):
            ws.unmerge_cells(str(m))
    for r in range(DATA_FIRST_ROW, data_last + 1):
        cell = ws.cell(r, break_col)
        if not isinstance(cell, MergedCell):
            cell.value = None

    letters = "BREAK"
    size = max(1, (last_data - DATA_FIRST_ROW + 1) // len(letters))
    start = DATA_FIRST_ROW
    for i, ch in enumerate(letters):
        end = last_data if i == len(letters) - 1 else min(last_data, start + size - 1)
        if end > start:
            ws.merge_cells(
                start_row=start,
                start_column=break_col,
                end_row=end,
                end_column=break_col,
            )
        band_len = end - start + 1
        break_font = Font(
            name=_FONT_FAMILY,
            size=48 if band_len >= 4 else 24,
            bold=True,
            color="FF000000",
        )
        anchor = ws.cell(start, break_col)
        anchor.value = ch
        anchor.font = copy(break_font)
        anchor.alignment = copy(_CENTER)
        anchor.fill = copy(_BLANK_FILL)
        anchor.border = Border(
            left=_THIN,
            right=_THIN,
            top=_THICK if start == DATA_FIRST_ROW else None,
            bottom=_THICK if end == last_data else None,
        )
        for r in range(start + 1, end + 1):
            merged_cell = ws.cell(r, break_col)
            merged_cell.font = copy(break_font)
            merged_cell.alignment = copy(_CENTER)
            merged_cell.fill = copy(_BLANK_FILL)
            merged_cell.border = Border(
                left=_THIN,
                right=_THIN,
                top=None,
                bottom=_THICK if r == last_data else None,
            )
        start = end + 1
        if start > last_data:
            break


def _drop_data_row_merges(
    ws, row: int, grid_cols: list[int] | None = None
) -> None:
    """Unmerge any leftover single-row merge inside the data columns of an
    empty trailing row (e.g. a stale 'A+B' B:C merge), so it can be fully
    blanked. Multi-row merges (the vertical BREAK block) are left intact."""
    for mr in list(ws.merged_cells.ranges):
        if (mr.min_row == row == mr.max_row
                and mr.min_col >= 2 and mr.max_col <= max(grid_cols or GRID_COLS)):
            ws.unmerge_cells(str(mr))


def _vertical_sides(
    col: int,
    grid_cols: list[int] | None = None,
    session_cols: list[int] | None = None,
) -> tuple[Side | None, Side | None]:
    """The left and right border of one grid column.

    Verticals were previously inherited from the template, and the template is
    as ragged vertically as it was horizontally: measured across one rendered
    sheet, 50 of 55 rows carried the intended pattern and the other 5 did not
    — one row lost the table's right-hand edge completely, others drew the
    Batch/Section divider thin instead of heavy. Setting them explicitly, like
    the horizontals, means every row is identical by construction.

    The structure is heavy at the table's outer edges and where the cohort
    identity block (Batch, Section) meets the class grid; thin everywhere else.
    """
    columns = grid_cols or GRID_COLS
    sessions = session_cols or SESSION_COLS
    first_session = min(sessions)
    last_grid = max(columns)
    left = _THICK if col in (columns[0], first_session) else _THIN
    right = _THICK if col == last_grid else _THIN
    return left, right


def _apply_cohort_borders(ws, groups: list[dict], n_cohorts: int,
                          data_last: int,
                          grid_cols: list[int] | None = None,
                          session_cols: list[int] | None = None) -> None:
    """Establish the ENTIRE horizontal border state of the live cohort block.

    The heavy rule must fall only where a batch ends:

        70-A  70-B  70-C  ====   69-A  69-B  ====   68-A  ====

    The previous version set only each row's `bottom` and preserved `top`.
    That is why the boldness looked random: in Excel the line drawn between
    two rows is the union of the upper row's bottom AND the lower row's top,
    and this template carries stale THICK tops on rows 18, 27, 32, 34, 41, 46,
    52, 57 and 59 plus ragged per-column bottoms (row 26 is `##.##...#`).
    Those thick tops bled through mid-batch no matter what bottom we wrote.

    So both sides are now written for every row, and each row's top is set to
    exactly the separator chosen for the row above it. The two can no longer
    disagree, and nothing is inherited from the template.
    """
    from openpyxl.cell.cell import MergedCell

    last_of_batch = {g["last"] for g in groups}

    def sep(idx: int) -> Side | None:
        """The line drawn BELOW cohort index `idx`."""
        if idx >= n_cohorts - 1:
            return _THICK          # closes the table
        return _THICK if idx in last_of_batch else _THIN

    for rr in range(DATA_FIRST_ROW, data_last + 1):
        idx = rr - DATA_FIRST_ROW
        if idx < n_cohorts:
            bottom = sep(idx)
            top = _THICK if idx == 0 else sep(idx - 1)
        else:
            # Unused capacity: no separators at all, so a shorter routine
            # cannot leave the previous one's batch lines behind.
            bottom = top = None
        for col in grid_cols or GRID_COLS:
            cell = ws.cell(row=rr, column=col)
            if isinstance(cell, MergedCell):
                continue
            left, right = _vertical_sides(col, grid_cols, session_cols)
            cell.border = Border(left=left, right=right, top=top, bottom=bottom)


def _write_day_banner(ws, semester_label: str, *, max_col: int = 11) -> None:
    """Write the uniform 3-line institutional banner at row 1 (A1:max_col) on every day sheet."""
    from copy import copy
    from openpyxl.cell.cell import MergedCell

    end_col = max(11, max_col)
    for m in list(ws.merged_cells.ranges):
        if m.min_row <= 1 <= m.max_row:
            ws.unmerge_cells(str(m))
    for col in range(1, end_col + 1):
        cell = ws.cell(row=1, column=col)
        if not isinstance(cell, MergedCell):
            cell.value = None
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=end_col)
    banner = ws.cell(row=1, column=1)
    banner.value = (
        "Leading University\n"
        "Department of Computer Science & Engineering\n"
        f"Class Routine, {semester_label}"
    )
    banner.font = copy(_BANNER_FONT)
    banner.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    banner.fill = copy(_BLANK_FILL)
    ws.row_dimensions[1].height = 60.75
    ws.row_dimensions[1].hidden = False


def _clear_summary_sheet(ws, max_cols: int = 15) -> None:
    """Completely wipe template rows, merges, fills, borders, and tables on a summary sheet."""
    from copy import copy
    from openpyxl.cell.cell import MergedCell

    for m in list(ws.merged_cells.ranges):
        ws.unmerge_cells(str(m))
    blank_border = Border()
    limit = ws.max_row or 1
    width = max(ws.max_column or max_cols, max_cols)
    for r in range(1, limit + 1):
        ws.row_dimensions[r].hidden = False
        for c in range(1, width + 1):
            cell = ws.cell(row=r, column=c)
            if isinstance(cell, MergedCell):
                continue
            if cell.value is not None:
                cell.value = None
            if cell.fill.patternType is not None:
                cell.fill = copy(_BLANK_FILL)
            b = cell.border
            if any(s is not None and s.style for s in (b.left, b.right, b.top, b.bottom)):
                cell.border = blank_border
            cell.font = copy(_SUMMARY_BODY_FONT)


def _autofit_summary_columns(
    ws,
    *,
    header_row: int,
    last_row: int,
    min_col: int = 2,
    max_col: int = 11,
    min_widths: dict[int, float] | None = None,
    padding: int = 6,
) -> None:
    """Size every summary column dynamically from its header + rendered values."""
    mins = min_widths or {}
    for col in range(min_col, max_col + 1):
        max_len = 0
        for row_no in range(header_row, last_row + 1):
            val = ws.cell(row=row_no, column=col).value
            if val is None:
                continue
            text_len = max((len(line) for line in str(val).splitlines()), default=0)
            if text_len > max_len:
                max_len = text_len
        col_letter = openpyxl.utils.get_column_letter(col)
        ws.column_dimensions[col_letter].width = max(
            float(mins.get(col, 12)),
            float(max_len + padding),
        )


def _restyle_room_acronym_sheet(wb) -> None:
    """Normalize typography and column widths on 'Room Acronym' if present."""
    from copy import copy
    from openpyxl.cell.cell import MergedCell

    sheet_name = "Room Acronym"
    if sheet_name not in wb.sheetnames:
        return
    ws = wb[sheet_name]
    max_row = ws.max_row or 1
    max_col = min(ws.max_column or 6, 8)
    for r in range(1, max_row + 1):
        for c in range(1, max_col + 1):
            cell = ws.cell(row=r, column=c)
            if isinstance(cell, MergedCell) or cell.value is None:
                continue
            is_bold = bool(cell.font and cell.font.bold)
            size = 11 if (r <= 3 or is_bold) else 10
            cell.font = Font(
                name=_FONT_FAMILY,
                size=size,
                bold=is_bold or r <= 3,
                color="FF000000",
            )
            if cell.alignment is None or cell.alignment.vertical is None:
                cell.alignment = copy(_LEFT_INDENT)
    _autofit_summary_columns(
        ws,
        header_row=1,
        last_row=max_row,
        min_col=2,
        max_col=max(4, max_col),
        min_widths={2: 12, 3: 24, 4: 34},
        padding=6,
    )


def _rebuild_student_day_off_sheet(
    wb,
    cohorts: list[str],
    rows: list[dict],
    config: dict,
    semester_label: str,
) -> None:
    """Rebuild 'Student Day Off' dynamically from current run cohorts & solved rows."""
    from copy import copy

    sheet_name = "Student Day Off"
    ws = wb[sheet_name] if sheet_name in wb.sheetnames else wb.create_sheet(title=sheet_name)
    _clear_summary_sheet(ws)

    ws.merge_cells(start_row=2, start_column=2, end_row=2, end_column=11)
    title_cell = ws.cell(row=2, column=2, value=f"Student Class Days — {semester_label}")
    title_cell.font = copy(_SUMMARY_TITLE_FONT)
    title_cell.alignment = copy(_CENTER)
    ws.row_dimensions[2].height = 24

    headers = ["Batch", "Section", *DAYS, "Off Days"]
    header_fill = PatternFill(fill_type="solid", start_color="FFF1F5F9", end_color="FFF1F5F9")
    ws.row_dimensions[4].height = 20
    for idx, text in enumerate(headers):
        col = 2 + idx
        c = ws.cell(row=4, column=col, value=text)
        c.font = copy(_SUMMARY_HEADER_FONT)
        c.alignment = copy(_CENTER)
        c.fill = copy(header_fill)
        c.border = Border(left=_THIN, right=_THIN, top=_THICK, bottom=_THICK)

    days_by_cohort: dict[str, set[str]] = {}
    for r in rows:
        batch_str = str(r["batch"]).strip()
        sec_str = str(r.get("section") or "").strip()
        key = f"{batch_str}-{sec_str}" if sec_str else batch_str
        days_by_cohort.setdefault(key, set()).add(r["day"])
        # Propagate joint-section (e.g. "B+C") active days onto constituent atomic sections ("B", "C")
        if "+" in sec_str:
            for part in sec_str.split("+"):
                atom = part.strip()
                if atom:
                    days_by_cohort.setdefault(f"{batch_str}-{atom}", set()).add(r["day"])

    policy = config.get("committee_policy") if isinstance(config, dict) else None
    if isinstance(policy, dict):
        min_off_days = int(policy.get("student_min_off_days", 2) or 0)
    elif policy is not None:
        min_off_days = int(getattr(policy, "student_min_off_days", 2) or 0)
    else:
        min_off_days = 2
    warn_fill = PatternFill(fill_type="solid", start_color="FFFCE8E6", end_color="FFFCE8E6")
    groups = cohort_groups(cohorts)
    last_of_batch = {g["last"] for g in groups}

    for i, cohort in enumerate(cohorts):
        rr = 5 + i
        ws.row_dimensions[rr].height = 18.5
        batch, _, section = cohort.partition("-")
        bottom = _THICK if (i == len(cohorts) - 1 or i in last_of_batch) else _THIN
        row_border = Border(left=_THIN, right=_THIN, top=_THIN, bottom=bottom)

        b_cell = ws.cell(row=rr, column=2, value=_batch_cell(batch))
        b_cell.font = copy(_SUMMARY_BODY_FONT)
        b_cell.alignment = copy(_CENTER)
        b_cell.border = row_border

        s_cell = ws.cell(row=rr, column=3, value=section or None)
        s_cell.font = copy(_SUMMARY_BODY_FONT)
        s_cell.alignment = copy(_CENTER)
        s_cell.border = row_border

        active_days = days_by_cohort.get(cohort, set())
        off_days: list[str] = []
        for d_idx, day in enumerate(DAYS):
            has_class = day in active_days
            if not has_class:
                off_days.append(DAY_SHORT[day])
            d_cell = ws.cell(row=rr, column=4 + d_idx, value=has_class)
            d_cell.font = copy(_SUMMARY_BODY_FONT)
            d_cell.alignment = copy(_CENTER)
            d_cell.border = row_border

        summary_text = f"{', '.join(off_days)} ({len(off_days)})" if off_days else "None (0)"
        o_cell = ws.cell(row=rr, column=11, value=summary_text)
        o_cell.alignment = copy(_LEFT_INDENT)
        o_cell.border = row_border
        if len(off_days) < min_off_days:
            o_cell.fill = copy(warn_fill)
            o_cell.font = copy(_SUMMARY_WARN_FONT)
        else:
            o_cell.font = copy(_SUMMARY_BODY_FONT)

    last_row = max(4, 4 + len(cohorts))
    _autofit_summary_columns(
        ws,
        header_row=4,
        last_row=last_row,
        min_col=2,
        max_col=11,
        min_widths={2: 10, 3: 12, 11: 30},
        padding=6,
    )

    for r in range(5 + len(cohorts), (ws.max_row or 5) + 1):
        ws.row_dimensions[r].hidden = True


def _rebuild_teacher_day_off_sheet(
    wb,
    rows: list[dict],
    config: dict,
    semester_label: str,
) -> None:
    """Rebuild 'Teacher Day Off' dynamically from current run teachers & solved rows."""
    from copy import copy

    sheet_name = "Teacher Day Off"
    ws = wb[sheet_name] if sheet_name in wb.sheetnames else wb.create_sheet(title=sheet_name)
    _clear_summary_sheet(ws)

    ws.merge_cells(start_row=2, start_column=2, end_row=2, end_column=11)
    title_cell = ws.cell(row=2, column=2, value=f"Teacher Off Days — {semester_label}")
    title_cell.font = copy(_SUMMARY_TITLE_FONT)
    title_cell.alignment = copy(_CENTER)
    ws.row_dimensions[2].height = 24

    headers = ["Teacher", *DAYS, "Off Days", "Off Day Names"]
    header_fill = PatternFill(fill_type="solid", start_color="FFF1F5F9", end_color="FFF1F5F9")
    ws.row_dimensions[4].height = 20
    for idx, text in enumerate(headers):
        col = 2 + idx
        c = ws.cell(row=4, column=col, value=text)
        c.font = copy(_SUMMARY_HEADER_FONT)
        c.alignment = copy(_CENTER)
        c.fill = copy(header_fill)
        c.border = Border(left=_THIN, right=_THIN, top=_THICK, bottom=_THICK)

    teaching_days: dict[str, set[str]] = {}

    def teacher_codes(raw_codes):
        if isinstance(raw_codes, (list, tuple, set)):
            candidates = raw_codes
        elif raw_codes:
            candidates = [raw_codes]
        else:
            candidates = []
        for candidate in candidates:
            for code in re.split(r"[/,]", str(candidate)):
                normalized = re.sub(r"\s+", "", code).upper()
                if normalized and normalized not in _PLACEHOLDER_TEACHERS:
                    yield normalized

    for r in rows:
        day = r["day"]
        for raw_codes in (r.get("teacher_codes"), r.get("teachers"), r.get("teacher_code")):
            for code in teacher_codes(raw_codes):
                teaching_days.setdefault(code, set()).add(day)

    configured_sources = (
        config.get("teacher_profiles"),
        config.get("teachers"),
        config.get("faculty"),
    )
    for source in configured_sources:
        if isinstance(source, dict):
            profiles = source.items()
        elif isinstance(source, (list, tuple, set)):
            profiles = ((None, profile) for profile in source)
        else:
            continue
        for key, profile in profiles:
            if not isinstance(profile, dict) or not profile.get("is_active", True):
                continue
            acronym = (
                profile.get("acronym")
                or profile.get("teacher_code")
                or profile.get("code")
                or key
            )
            for code in teacher_codes(acronym):
                teaching_days.setdefault(code, set())

    teachers = sorted(teaching_days.keys())

    for i, teacher in enumerate(teachers):
        rr = 5 + i
        ws.row_dimensions[rr].height = 18.5
        bottom = _THICK if i == len(teachers) - 1 else _THIN
        row_border = Border(left=_THIN, right=_THIN, top=_THIN, bottom=bottom)

        t_cell = ws.cell(row=rr, column=2, value=teacher)
        t_cell.font = copy(_SUMMARY_BODY_FONT)
        t_cell.alignment = copy(_CENTER)
        t_cell.border = row_border

        active_days = teaching_days[teacher]
        off_days: list[str] = []
        for d_idx, day in enumerate(DAYS):
            is_off = day not in active_days
            if is_off:
                off_days.append(DAY_SHORT[day])
            d_cell = ws.cell(row=rr, column=3 + d_idx, value=is_off)
            d_cell.font = copy(_SUMMARY_BODY_FONT)
            d_cell.alignment = copy(_CENTER)
            d_cell.border = row_border

        cnt_cell = ws.cell(row=rr, column=10, value=len(off_days))
        cnt_cell.font = copy(_SUMMARY_BODY_FONT)
        cnt_cell.alignment = copy(_CENTER)
        cnt_cell.border = row_border

        names_cell = ws.cell(row=rr, column=11, value=", ".join(off_days) if off_days else "None")
        names_cell.font = copy(_SUMMARY_BODY_FONT)
        names_cell.alignment = copy(_LEFT_INDENT)
        names_cell.border = row_border

    last_row = max(4, 4 + len(teachers))
    _autofit_summary_columns(
        ws,
        header_row=4,
        last_row=last_row,
        min_col=2,
        max_col=11,
        min_widths={2: 12, 10: 12, 11: 36},
        padding=6,
    )

    for r in range(5 + len(teachers), (ws.max_row or 5) + 1):
        ws.row_dimensions[r].hidden = True


if __name__ == "__main__":
    import ingest
    import solver

    cfg = solver.load_config()
    ds = ingest.ingest_path(
        "routine generation files/Main_Distribution_Summer25.xlsx",
        classes_per_week=cfg.get("classes_per_week"))
    res = solver.solve(ds, cfg, time_limit_s=20.0)
    data = render_bytes(res["rows"], ds["cohorts"], cfg)
    out = Path(__file__).parent / "out_routine.xlsx"
    out.write_bytes(data)
    print(f"rendered {len(res['rows'])} sessions -> {out} ({len(data)} bytes)")
