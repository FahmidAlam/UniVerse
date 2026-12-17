"""Distribution ingest + normalization.

    Raw distribution workbook  ->  Normalized academic data  ->  Solver

This module is the ONLY place in the engine that knows a spreadsheet exists.
Everything downstream (solver, render, validation) works on the normalized
`Offering` / `Session` records produced here, so a change to the workbook's
layout can never reach the scheduling algorithm.

Two rules drive the normalization and both are departures from the older
row-per-session behaviour:

1.  The unit of academic truth is the **offering** — one (cohort, course
    code) pair — not a spreadsheet row. A course split between two teachers
    is written as two rows whose "No. Of Classes" sum to the term total; it
    is still ONE offering occupying its normal weekly slots. Treating each
    row as its own course was inflating the routine (18 offerings, 36 extra
    weekly classes, in the Summer-2025 file).

2.  The number of weekly classes comes from the **credit** through the
    "Classes per week" table in Timetable Settings, and a course can have its
    own number on the Courses page (CRS-08, see `policy_constraints`). The
    workbook's "No. Of Classes", "Class Duration" and "Class/Week" columns are
    never read: they hold Excel formulas with values the committee does not use.

Nothing is ever dropped silently. A row that cannot become a scheduled
offering is recorded in `excluded` with a typed reason and its row number.
Blank faculty is instead retained as pending. Known teachers on other rows of
the same offering do not silently fill that pending portion; their identities
remain available for conservative resource reservations and source review.
"""

from __future__ import annotations

import io
import re
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field

import openpyxl
from openpyxl.reader.excel import ExcelReader

SHEET = "Course Distribution"
HEADER_ROW = 5
DATA_START = 6

SERVICE_SECTION = re.compile(r"^(GED|WD|WE)", re.IGNORECASE)
UNSCHEDULED_REFERENCE_BATCH = re.compile(
    r"^(?:retake|improvement|m\.?\s*sc|msc)\b",
    re.IGNORECASE,
)
_PENDING_TEACHER_TOKENS = frozenset({
    "TBA",
    "TBD",
    "PENDING",
    "FACULTY-PENDING",
    "FACULTY_PENDING",
    "FACULTY PENDING",
    "UNASSIGNED",
    "NONE",
    "N/A",
    "NA",
    "-",
})


def _parse_teacher_tokens(raw: object) -> list[str]:
    """Parse scalar or slash/comma/ampersand-separated co-teacher tokens."""
    text = str(raw).strip() if raw is not None else ""
    if not text:
        return []
    tokens: list[str] = []
    seen_upper: set[str] = set()
    for part in re.split(r"[/,&+]+", text):
        cleaned = re.sub(r"\s+", " ", part).strip()
        if not cleaned:
            continue
        upper = cleaned.upper()
        if upper in _PENDING_TEACHER_TOKENS:
            continue
        if upper not in seen_upper:
            seen_upper.add(upper)
            tokens.append(cleaned)
    return tokens

#: Weekly classes by credit (CRS-01, CRS-02). Timetable Settings can replace it.
DEFAULT_CLASSES_PER_WEEK: dict[str, dict[str, int]] = {
    "theory": {"3": 2, "2": 1},
    "lab": {"2": 3, "1.5": 2, "1": 1},
}
MAX_CLASSES_PER_WEEK = 6
#: Used, with a warning, for a credit that the table does not have.
DEFAULT_SESSIONS_PER_WEEK = 2
# Typed exclusion reasons. Anything not scheduled must carry one of these.
EXCLUDE_NO_CODE = "no_course_code"
EXCLUDE_NO_BATCH = "no_batch"
EXCLUDE_NO_SECTION = "no_section"
EXCLUDE_RED_MARKED = "red_marked_row"
EXCLUDE_NON_TIMETABLED_PROJECT = "non_timetabled_project"
# Historical report compatibility only; new imports retain these rows pending.
EXCLUDE_NO_TEACHER = "no_teacher"
#: A Special course (ACM practice and the like). It is placed by hand, never by the solver.
EXCLUDE_SPECIAL = "special_course"

EXCLUSION_DETAIL = {
    EXCLUDE_NO_CODE: "Row has no course code.",
    EXCLUDE_NO_BATCH: "Row has no batch, so it is treated as a Special course and placed by hand from the Courses page.",
    EXCLUDE_SPECIAL: "Special course: placed by hand from the Courses page, never by the solver.",
    EXCLUDE_NO_SECTION: "Row has no section — not a scheduled cohort offering.",
    EXCLUDE_RED_MARKED: (
        "Row is red-marked, struck through, or explicitly flagged as excluded "
        "(e.g. other-department / non-timetabled offering)."
    ),
    EXCLUDE_NON_TIMETABLED_PROJECT: (
        "Project/thesis/internship/capstone course — does not require a classroom "
        "and is excluded from routine generation."
    ),
    EXCLUDE_NO_TEACHER: (
        "Row has no teacher — typically a project/thesis/internship course "
        "that is not timetabled."
    ),
}

_EXPLICIT_EXCLUDE_TOKENS = frozenset({
    "yes",
    "true",
    "1",
    "exclude",
    "excluded",
    "ignore",
    "ignored",
    "skip",
    "skipped",
    "drop",
    "dropped",
    "other dept",
    "other department",
    "other-dept",
})


def _extract_color_hex(color_obj) -> str | None:
    """Resolve an openpyxl Color object to a 6-char uppercase RGB hex string."""
    if color_obj is None:
        return None
    ctype = getattr(color_obj, "type", None)
    if ctype == "rgb":
        rgb = getattr(color_obj, "rgb", None)
        if isinstance(rgb, str):
            clean = rgb.strip().upper().lstrip("#")
            if len(clean) == 8:
                if clean[:2] == "00":
                    return None
                return clean[2:]
            if len(clean) == 6:
                return clean
        return None
    if ctype == "indexed":
        idx = getattr(color_obj, "indexed", None)
        try:
            idx_int = int(idx)
        except (TypeError, ValueError):
            return None
        from openpyxl.styles.colors import COLOR_INDEX
        if 0 <= idx_int < len(COLOR_INDEX):
            raw = str(COLOR_INDEX[idx_int]).strip().upper()
            return raw[-6:] if len(raw) >= 6 else None
    return None


def _is_red_rgb_hex(rgb_hex: str | None) -> bool:
    """True for red/rose highlights and red fonts, false for yellow/orange/blue/gray."""
    if not rgb_hex or len(rgb_hex) != 6:
        return False
    try:
        r = int(rgb_hex[0:2], 16)
        g = int(rgb_hex[2:4], 16)
        b = int(rgb_hex[4:6], 16)
    except ValueError:
        return False
    if r < 140:
        return False
    if r - max(g, b) < 35:
        return False
    if g > r * 0.85 or b > r * 0.85:
        return False
    # Reject orange / warm amber (green noticeably higher than blue)
    if g - b > 45:
        return False
    if abs(g - b) > max(45, (r - min(g, b)) * 0.45):
        return False
    return True


def _cell_has_red_fill(cell) -> bool:
    fill = getattr(cell, "fill", None)
    if fill is None:
        return False
    fill_type = getattr(fill, "fill_type", None)
    if not fill_type or str(fill_type).lower() == "none":
        return False
    fg_hex = _extract_color_hex(getattr(fill, "fgColor", None))
    if _is_red_rgb_hex(fg_hex):
        return True
    start_hex = _extract_color_hex(getattr(fill, "start_color", None))
    return _is_red_rgb_hex(start_hex)


def _cell_has_red_font(cell) -> bool:
    font = getattr(cell, "font", None)
    if font is None:
        return False
    return _is_red_rgb_hex(_extract_color_hex(getattr(font, "color", None)))


def _cell_has_strike(cell) -> bool:
    font = getattr(cell, "font", None)
    return bool(getattr(font, "strike", False)) if font is not None else False


def is_non_timetabled_project_row(
    title: object,
    dept: object,
    teachers: list[str],
    *,
    is_code_title_red: bool = False,
) -> bool:
    """True for non-timetabled Project/Thesis/Internship/Capstone courses that do not use rooms.

    Matches rows where Conducting Department is 'Project' (any teacher state), OR
    where Course Title is a project/thesis/internship/capstone (not a lab/sessional)
    with no assigned instructor or red-marked Code/Title cells.
    """
    dept_clean = str(dept or "").strip().casefold()
    if dept_clean == "project" or dept_clean.startswith("project/") or dept_clean == "thesis":
        return True
    title_str = str(title or "").strip()
    if not title_str:
        return False
    if _PROJECT_TITLE_RE.search(title_str) and not _LAB_TITLE_RE.search(title_str):
        if not teachers or is_code_title_red:
            return True
    return False


def row_is_excluded_by_style_or_marker(
    ws,
    row_idx: int,
    *,
    c_batch: int | None,
    c_section: int | None,
    c_code: int | None,
    c_title: int | None = None,
    c_teacher: int | None = None,
    c_exclude: int | None = None,
) -> bool:
    """Detect red-marked other-department rows, red-font rows, struck rows, or explicit exclude markers.

    Preserves CSE project/thesis rows where only Course Code + Course Title cells
    are highlighted red while Batch/Section cells remain uncolored.
    """
    if c_exclude is not None:
        raw_flag = ws.cell(row=row_idx, column=c_exclude).value
        if raw_flag is not None and str(raw_flag).strip().casefold() in _EXPLICIT_EXCLUDE_TOKENS:
            return True

    batch_cell = ws.cell(row=row_idx, column=c_batch) if c_batch is not None else None
    section_cell = ws.cell(row=row_idx, column=c_section) if c_section is not None else None
    code_cell = ws.cell(row=row_idx, column=c_code) if c_code is not None else None
    title_cell = ws.cell(row=row_idx, column=c_title) if c_title is not None else None
    teacher_cell = ws.cell(row=row_idx, column=c_teacher) if c_teacher is not None else None

    # Full-row / batch-anchored red fill (e.g. Spring 2027 other-department block R530-R541)
    if batch_cell is not None and _cell_has_red_fill(batch_cell):
        return True
    if section_cell is not None and code_cell is not None:
        if _cell_has_red_fill(section_cell) and _cell_has_red_fill(code_cell):
            return True

    # Red font on core identity cells (Batch, Course Code, or Teacher)
    for cell in (batch_cell, code_cell, teacher_cell):
        if cell is not None and cell.value is not None and str(cell.value).strip():
            if _cell_has_red_font(cell):
                return True

    # Strikethrough on Batch or Course Code (or Title when Code is absent)
    if batch_cell is not None and batch_cell.value is not None and _cell_has_strike(batch_cell):
        return True
    if code_cell is not None and code_cell.value is not None and _cell_has_strike(code_cell):
        return True
    if (
        (code_cell is None or not code_cell.value)
        and title_cell is not None
        and title_cell.value is not None
        and _cell_has_strike(title_cell)
    ):
        return True

    return False


@dataclass
class Offering:
    """One (cohort, course) requirement taken from the distribution."""

    oid: int
    code: str
    title: str
    batch: str
    section: str
    cohort: str
    credit: float | None
    #: "Conducting Department" — the department that OWNS the course. This is
    #: independent of who teaches it and of whose students take it: a CSE
    #: teacher may take a GED course, and a CSE batch takes MAT/PHY/EEE
    #: courses. Kept distinct from `is_service` for exactly that reason.
    course_dept: str | None
    #: "No. Of Students" — capacity input for room sizing. Parsed and carried;
    #: room assignment does not consult it yet.
    students: int | None
    required_sessions: int
    sessions_basis: str
    #: Sheet order. `teachers[0]` is the one printed in the routine cell; the
    #: rest co-teach the same slots later in the term and must stay free then.
    teachers: list[str]
    is_lab: bool
    is_service: bool
    source_rows: list[int] = field(default_factory=list)
    pending_faculty_source_rows: list[int] = field(default_factory=list)

    @property
    def teacher(self) -> str | None:
        return self.teachers[0] if self.teachers and not self.pending_faculty_source_rows else None


@dataclass
class Session:
    """One weekly meeting the solver has to place."""

    sid: int
    oid: int
    code: str
    title: str
    teacher: str | None
    teachers: list[str]
    batch: str
    section: str
    cohort: str
    is_lab: bool
    is_service: bool
    occurrence: int


def _norm_batch(v) -> str | None:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return str(int(v))
    s = str(v).strip()
    return s or None


def _as_int(v) -> int | None:
    try:
        return int(round(float(v)))
    except (TypeError, ValueError):
        return None


def _as_float(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _last_digit(code: str) -> int | None:
    m = re.search(r"(\d+)\s*$", code or "")
    return int(m.group(1)[-1]) if m else None


_LAB_TITLE_RE = re.compile(
    r"\b(lab|laboratory|sessional|practical|workshop|drawing|cad|simulation)\b",
    re.IGNORECASE,
)
_PROJECT_TITLE_RE = re.compile(r"\b(project|thesis|internship|capstone)\b", re.IGNORECASE)
_COURSE_CODE_HYPHEN_RE = re.compile(r"\b([A-Z]{2,5})\s*-\s*(\d{3,4}[A-Z]?)\b")
_COURSE_CODE_SPACE_RE = re.compile(r"\b([A-Z]{2,5})\s+(\d{3,4}[A-Z]?)\b")


def normalize_course_code(value: object) -> str:
    """Canonicalize department/number spacing before any catalog lookup."""
    code = str(value or "").strip().upper()
    code = _COURSE_CODE_HYPHEN_RE.sub(r"\1-\2", code)
    return _COURSE_CODE_SPACE_RE.sub(r"\1-\2", code)


def _infer_is_lab(code: str, title: str, credit: float | None = None) -> bool:
    """Infer whether an offering is a lab/sessional when no explicit catalog override is set.

    Tier 2 dynamic heuristic:
    - Lab if title contains a lab/sessional/simulation keyword; OR
    - Lab if course code ends in an even digit AND (credit is None OR credit <= 2.0).
    - Otherwise theory (e.g. odd-digit codes like GED-3213, or even-digit >= 3.0-credit
      courses without a lab keyword like GED-1116).
    """
    if _LAB_TITLE_RE.search(str(title or "")):
        return True
    if _PROJECT_TITLE_RE.search(str(title or "")):
        return False
    clean_code = str(code or "").strip().upper()
    ld = _last_digit(clean_code)
    return ld is not None and ld % 2 == 0 and (credit is None or credit <= 2.0)


def _header_map(ws) -> dict[str, int]:
    out: dict[str, int] = {}
    for c in range(1, (ws.max_column or 30) + 1):
        v = ws.cell(row=HEADER_ROW, column=c).value
        if v:
            out[str(v).strip().lower()] = c
    return out


def _col(hmap: dict[str, int], *prefixes: str) -> int | None:
    """Bind a column by header TEXT, never by position, so the distribution's
    columns can be reordered or extended without breaking the parser."""
    for p in prefixes:
        for k, v in hmap.items():
            if k.startswith(p.lower()):
                return v
    return None


def credit_key(credit: float) -> str:
    """Table key of a credit value: 3.0 -> "3", 1.5 -> "1.5"."""
    return f"{float(credit):g}"


def parse_classes_per_week(raw: object) -> dict[str, dict[str, int]]:
    """The "Classes per week" table from Timetable Settings, or the default table."""
    if raw in (None, "", {}):
        return {kind: dict(row) for kind, row in DEFAULT_CLASSES_PER_WEEK.items()}
    if not isinstance(raw, dict) or not set(raw) <= {"theory", "lab"}:
        raise ValueError('"Classes per week" must have a "theory" and a "lab" list')
    table: dict[str, dict[str, int]] = {"theory": {}, "lab": {}}
    for kind, row in raw.items():
        if not isinstance(row, dict):
            raise ValueError(f'"Classes per week" for {kind} must list credits')
        for credit, count in row.items():
            credit_value = _as_float(credit)
            if credit_value is None or credit_value <= 0:
                raise ValueError(f'"Classes per week": {credit!r} is not a credit value')
            if isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= MAX_CLASSES_PER_WEEK:
                raise ValueError(
                    f'"Classes per week" for {credit}-credit {kind} must be 1 to {MAX_CLASSES_PER_WEEK}'
                )
            table[kind][credit_key(credit_value)] = count
    return table


def weekly_classes(
    credit: float | None, is_lab: bool, table: dict[str, dict[str, int]] | None = None
) -> tuple[int, str]:
    """Classes a week for a course, and where the number comes from."""
    row = (table or DEFAULT_CLASSES_PER_WEEK)["lab" if is_lab else "theory"]
    count = None if credit is None else row.get(credit_key(credit))
    return (DEFAULT_SESSIONS_PER_WEEK, "default") if count is None else (count, "credit_table")


class _OneSheetReader(ExcelReader):
    """Reads one worksheet and skips the others. Their names stay unread on purpose."""

    def read_worksheets(self):
        find_sheets = self.parser.find_sheets
        self.parser.find_sheets = lambda: (pair for pair in find_sheets() if pair[0].name == SHEET)
        # Print areas and names point at sheets by position, which no longer matches.
        self.parser.assign_names = lambda: None
        super().read_worksheets()


def load_distribution(data: bytes, *, data_only: bool):
    """Open a workbook with only its Course Distribution sheet.

    Distribution files carry a dozen large sheets nobody reads here. On the free
    server, opening all of them takes longer than a web request may last.
    """
    reader = _OneSheetReader(io.BytesIO(data), read_only=False, keep_vba=False, data_only=data_only, keep_links=False)
    reader.read()
    if SHEET not in reader.wb.sheetnames:
        # Opened normally so the message can list the sheets the file does have.
        return openpyxl.load_workbook(io.BytesIO(data), data_only=data_only)
    return reader.wb


def ingest_bytes(data: bytes, *, classes_per_week: dict | None = None,
                 schedule_external_cohorts: bool = False) -> dict:
    return ingest_workbook(load_distribution(data, data_only=True),
                           classes_per_week=classes_per_week,
                           schedule_external_cohorts=schedule_external_cohorts)


def ingest_path(path: str, **options) -> dict:
    with open(path, "rb") as handle:
        return ingest_bytes(handle.read(), **options)


def ingest_workbook(wb, *, classes_per_week: dict | None = None,
                    schedule_external_cohorts: bool = False) -> dict:
    if SHEET not in wb.sheetnames:
        raise ValueError(f'Workbook has no "{SHEET}" sheet. Got: {wb.sheetnames}')
    ws = wb[SHEET]
    h = _header_map(ws)

    cB = _col(h, "batch")
    cS = _col(h, "section")
    cCode = _col(h, "course code")
    cTitle = _col(h, "course title")
    cCredit = _col(h, "credit")
    cDept = _col(h, "conducting")
    cStud = _col(h, "no. of student", "no of student")
    cTea = _col(h, "teacher")
    cService = _col(h, "is service", "is_service")
    cExclude = _col(h, "exclude", "ignore", "skip", "row status", "status")
    missing = [n for n, c in {"Batch": cB, "Section": cS, "Course Code": cCode,
                              "Teacher": cTea}.items() if c is None]
    if missing:
        raise ValueError(f"Could not find required column(s): {missing}. "
                         f"Headers seen: {sorted(h.keys())}")

    excluded: list[dict] = []
    warnings: list[str] = []
    # Accumulate per offering so a course split across teacher rows stays ONE
    # offering. Keyed by (cohort, course code); insertion order = sheet order.
    acc: dict[tuple[str, str], dict] = {}
    n_rows = 0

    for r in range(DATA_START, (ws.max_row or DATA_START) + 1):
        row_dimension = ws.row_dimensions[r]
        if row_dimension.hidden or row_dimension.height == 0:
            continue
        code = ws.cell(row=r, column=cCode).value
        batch = _norm_batch(ws.cell(row=r, column=cB).value)
        raw_title = ws.cell(row=r, column=cTitle).value if cTitle else None
        raw_teacher_val = ws.cell(row=r, column=cTea).value
        is_red_excluded = row_is_excluded_by_style_or_marker(
            ws,
            r,
            c_batch=cB,
            c_section=cS,
            c_code=cCode,
            c_title=cTitle,
            c_teacher=cTea,
            c_exclude=cExclude,
        )
        if not code and not batch:
            if raw_title or (is_red_excluded and raw_teacher_val):
                sec_raw = ws.cell(row=r, column=cS).value
                sec_str = str(sec_raw).strip() if sec_raw is not None else None
                excluded.append(_exclusion(
                    r, None, None, sec_str or None,
                    EXCLUDE_RED_MARKED if is_red_excluded else EXCLUDE_NO_CODE))
            continue  # blank spacer row, not a real omission
        code = normalize_course_code(code) if code else None
        if is_red_excluded:
            sec_raw = ws.cell(row=r, column=cS).value
            sec_str = str(sec_raw).strip() if sec_raw is not None else None
            excluded.append(_exclusion(r, code, batch, sec_str or None, EXCLUDE_RED_MARKED))
            continue
        if not code:
            excluded.append(_exclusion(r, None, batch, None, EXCLUDE_NO_CODE))
            continue
        if not batch:
            excluded.append(_exclusion(r, code, None, None, EXCLUDE_NO_BATCH))
            continue

        section = ws.cell(row=r, column=cS).value
        section = re.sub(r"\s*\+\s*", "+", str(section).strip()) if section is not None else ""
        # Retake, improvement and M.Sc. groups are ours, whatever they are called.
        service = not UNSCHEDULED_REFERENCE_BATCH.match(batch) and (
            not batch.isdigit() or bool(SERVICE_SECTION.match(section)))
        explicit_service = ws.cell(row=r, column=cService).value if cService else None
        if explicit_service is not None and str(explicit_service).strip():
            value = str(explicit_service).strip().casefold()
            if value not in {'true', 'false', 'yes', 'no', '1', '0'}:
                raise ValueError(f'Row {r}: Is Service must be an explicit boolean')
            service = value in {'true', 'yes', '1'}

        if not section and not service:
            if not (schedule_external_cohorts and not batch.isdigit()):
                excluded.append(_exclusion(r, code, batch, section, EXCLUDE_NO_SECTION))
                continue
        title = ws.cell(row=r, column=cTitle).value if cTitle else None
        title = str(title).strip() if title else code
        raw_teacher = ws.cell(row=r, column=cTea).value
        teachers = _parse_teacher_tokens(raw_teacher)
        credit = _as_float(ws.cell(row=r, column=cCredit).value) if cCredit else None
        dept = ws.cell(row=r, column=cDept).value if cDept else None
        dept = str(dept).strip() if dept else None
        students = _as_int(ws.cell(row=r, column=cStud).value) if cStud else None

        code_title_red = bool(
            cCode is not None
            and cTitle is not None
            and _cell_has_red_fill(ws.cell(row=r, column=cCode))
            and _cell_has_red_fill(ws.cell(row=r, column=cTitle))
        )
        if is_non_timetabled_project_row(
            title,
            dept,
            teachers,
            is_code_title_red=code_title_red,
        ):
            excluded.append(
                _exclusion(r, code, batch, section or None, EXCLUDE_NON_TIMETABLED_PROJECT)
            )
            continue

        n_rows += 1

        if not teachers:
            warnings.append(f'Row {r} ({code} {batch}-{section}): faculty pending; course requirement retained.')

        cohort = f"{batch}-{section}" if section else f"{batch}"
        key = (cohort, code)
        entry = acc.get(key)
        if entry is None:
            entry = acc[key] = {
                "code": code, "title": title, "batch": batch, "section": section,
                "cohort": cohort, "credit": credit, "students": students,
                "dept": dept, "teachers": [], "rows": [], "pending_rows": [],
                "is_lab": _infer_is_lab(code, title, credit),
                # "We teach this class to ANOTHER department's students."
                # Deliberately NOT the same thing as "the course is not a CSE
                # course": the 106 GED/MAT/EEE/CHE/PHY offerings taken BY CSE
                # batches are not service and must appear on the CSE grid,
                # while the 15 offerings taught to BuA/ENG/CE/Law/THM cohorts
                # are service: they take teacher time, but are left out of the
                # routine unless the admin switches them on (SEC-06).
                # Course ownership lives in `course_dept`.
                "is_service": service,
            }
        else:
            if entry['is_service'] != service:
                raise ValueError(f'Row {r}: Is Service disagrees within offering {cohort} {code}')
            if credit is not None and entry["credit"] is not None \
                    and abs(credit - entry["credit"]) > 1e-6:
                warnings.append(
                    f"{code} {cohort}: rows disagree on Credit "
                    f"({entry['credit']} vs {credit}); keeping {entry['credit']}.")

        existing_upper = {t.upper() for t in entry["teachers"]}
        for teacher_tok in teachers:
            if teacher_tok.upper() not in existing_upper:
                existing_upper.add(teacher_tok.upper())
                entry["teachers"].append(teacher_tok)
        if not teachers:
            entry['pending_rows'].append(r)
        entry["rows"].append(r)
        if entry["credit"] is None and credit is not None:
            entry["credit"] = credit
            entry["is_lab"] = _infer_is_lab(code, entry["title"], credit)

    offerings: list[Offering] = []
    sessions: list[Session] = []
    cohorts: set[str] = set()
    teachers_used: set[str] = set()
    sid = 0

    for oid, ((cohort, code), e) in enumerate(acc.items()):
        n, basis = weekly_classes(e["credit"], e["is_lab"], classes_per_week)
        if basis == "default":
            warnings.append(
                f"{code} {cohort}: no class count for {e['credit'] or 'an unknown'} credit(s); "
                f"{n} classes a week are used. Set them in Settings or on the Courses page.")

        off = Offering(
            oid=oid, code=code, title=e["title"], batch=e["batch"],
            section=e["section"], cohort=cohort, credit=e["credit"],
            course_dept=e["dept"], students=e["students"],
            required_sessions=n, sessions_basis=basis,
            teachers=list(e["teachers"]), is_lab=e["is_lab"],
            is_service=e["is_service"], source_rows=list(e["rows"]),
            pending_faculty_source_rows=list(e['pending_rows']))
        offerings.append(off)

        if len(off.teachers) > 1:
            warnings.append(
                f"{code} {cohort}: shared by {', '.join(off.teachers)} "
                f"— scheduled as {n} weekly slot(s) "
                f"printed under {off.teacher or 'faculty pending'}; all known co-teachers are held free then.")

        teachers_used.update(off.teachers)
        if not off.is_service:
            cohorts.add(cohort)

        for occ in range(1, n + 1):
            sessions.append(Session(
                sid=sid, oid=oid, code=code, title=off.title,
                teacher=off.teacher, teachers=list(off.teachers),
                batch=off.batch, section=off.section, cohort=cohort,
                is_lab=off.is_lab, is_service=off.is_service, occurrence=occ))
            sid += 1

    shared = [o for o in offerings if len(o.teachers) > 1]
    meta = {
        "rows": n_rows,
        "offerings": len(offerings),
        "shared_offerings": len(shared),
        "sessions": len(sessions),
        "render_sessions": sum(1 for s in sessions if not s.is_service),
        "service_sessions": sum(1 for s in sessions if s.is_service),
        "excluded": len(excluded),
        "cohorts": len(cohorts),
        "teachers": len(teachers_used),
        "pending_faculty_offerings": sum(bool(o.pending_faculty_source_rows) for o in offerings),
        "sessions_per_week_histogram": dict(
            sorted(Counter(o.required_sessions for o in offerings).items())),
    }
    result = {
        "cohorts": _ordered_cohorts(cohorts),
        "offerings": [asdict(o) for o in offerings],
        "sessions": [asdict(s) for s in sessions],
        "teachers_used": sorted(teachers_used),
        "excluded": excluded,
        "warnings": warnings,
        "meta": meta,
    }
    return result


def _exclusion(row: int, code: str | None, batch: str | None,
               section: str | None, reason: str) -> dict:
    return {"row": row, "code": code, "batch": batch, "section": section,
            "reason": reason, "detail": EXCLUSION_DETAIL[reason]}


def _ordered_cohorts(cohorts: set[str]) -> list[str]:
    """Canonical render order: newest batch first, then section ascending.

    The ordering is DERIVED from the batch numbers present in this term's
    distribution — there is no notion of a current or special batch anywhere
    in it. Whatever the highest number in the file is leads, so 66/65/64
    becomes 70/69/68 with no code change when the batches roll over. A
    non-numeric batch (BuA, ENG, Law) sorts deterministically after every
    numeric one instead of being ranked against them.
    """
    def key(c: str):
        if "-" in c:
            b, s = c.split("-", 1)
        else:
            b, s = c, ""
        try:
            bnum = int(b)
        except ValueError:
            bnum = -1
        # `c` breaks ties. Every non-numeric batch collapses to bnum -1, so
        # without it two such cohorts sharing a section letter would be ordered
        # by the iteration order of the incoming SET — which Python randomises
        # per process, making the rendered row order differ between runs of the
        # same input.
        return (-bnum, s, c)
    return sorted(cohorts, key=key)


if __name__ == "__main__":
    import json
    import sys
    path = sys.argv[1] if len(sys.argv) > 1 else \
        "routine generation files/Main_Distribution_Summer25.xlsx"
    res = ingest_path(path)
    print(json.dumps(res["meta"], indent=2))
    print("cohorts:", res["cohorts"])
    print(f"\nexcluded ({len(res['excluded'])}):")
    for e in res["excluded"]:
        print(f"  row {e['row']:<5} {e['code']} {e['batch']}-{e['section']} :: {e['reason']}")
    multi = [o for o in res["offerings"] if len(o["teachers"]) > 1]
    print(f"\nshared offerings ({len(multi)}):")
    for o in multi:
        print(f"  {o['cohort']:<8} {o['code']:<10} {'+'.join(o['teachers']):<10} "
              f"{o['required_sessions']}/week")
    odd = [o for o in res["offerings"] if o["required_sessions"] != 2]
    print(f"\nofferings not meeting twice a week ({len(odd)}):")
    for o in odd:
        print(f"  {o['cohort']:<8} {o['code']:<10} cr={o['credit']} "
              f"{o['required_sessions']}/week")
    print(f"\nwarnings ({len(res['warnings'])}):")
    for w in res["warnings"][:20]:
        print("  -", w)
