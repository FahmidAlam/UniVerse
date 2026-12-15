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

2.  The number of weekly sessions is **derived**, never assumed:

        required_sessions = ceil(total No. Of Classes / weeks_in_term)

    Verified against the published Summer-2025 routine: 28 classes -> 2/week,
    19 -> 2/week, and CSE-4116's 38 -> 3/week (Sun P1, Mon P1, Tue P4).
    The old hard-coded "every course meets twice" under-scheduled that course.

Nothing is ever dropped silently. A row that cannot become a scheduled
offering is recorded in `excluded` with a typed reason and its row number.
Blank faculty is instead retained as pending. Known teachers on other rows of
the same offering do not silently fill that pending portion; their identities
remain available for conservative resource reservations and source review.
"""

from __future__ import annotations

import io
import math
import re
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field

import openpyxl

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

#: Fallback when the workbook carries no usable session count for an offering.
DEFAULT_SESSIONS_PER_WEEK = 2
#: A single offering meeting more often than this is almost certainly a data
#: error rather than a real academic requirement; we still schedule it, but say so.
MAX_PLAUSIBLE_SESSIONS = 6

# Typed exclusion reasons. Anything not scheduled must carry one of these.
EXCLUDE_NO_CODE = "no_course_code"
EXCLUDE_NO_BATCH = "no_batch"
EXCLUDE_NO_SECTION = "no_section"
EXCLUDE_RED_MARKED = "red_marked_row"
EXCLUDE_NON_TIMETABLED_PROJECT = "non_timetabled_project"
# Historical report compatibility only; new imports retain these rows pending.
EXCLUDE_NO_TEACHER = "no_teacher"

EXCLUSION_DETAIL = {
    EXCLUDE_NO_CODE: "Row has no course code.",
    EXCLUDE_NO_BATCH: "Row has no batch — not a timetabled cohort offering.",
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
    classes_total: int | None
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


def credit_default_weekly_sessions(
    credit: float | None,
    is_lab: bool = False,
) -> int | None:
    """Fallback weekly class count derived from credit when sheet counts are absent."""
    if credit is None:
        return None
    cr = float(credit)
    if is_lab:
        if abs(cr - 1.0) < 1e-6:
            return 1
        if abs(cr - 1.5) < 1e-6:
            return 2
        if abs(cr - 2.0) < 1e-6:
            return 3
        return None
    if abs(cr - 3.0) < 1e-6:
        return 2
    return None


def derive_required_sessions(classes_total: int | None,
                             per_week_hint: int | None,
                             weeks_in_term: int,
                             fixed: int | None = None,
                             *,
                             credit: float | None = None,
                             is_lab: bool = False) -> tuple[int, str]:
    """Weekly meetings an offering needs, and the evidence used.

    `fixed` (from `fixed_sessions_per_week` in Timetable Settings) overrides
    everything and gives every offering the same number of weekly meetings.
    It is configuration rather than a literal so the department can set the
    rule it wants and change it back without a code edit, but be aware of
    what it costs: a course whose term total needs more meetings than this
    will not be fully taught. `ingest_workbook` warns for each one.

    Otherwise `No. Of Classes` (whole-term total) is authoritative, because
    it is the only column that actually varies per course. `Class/Week` is a
    constant 2 in every row of the Summer-2025 file even for courses that
    demonstrably meet three times a week, so it is only a fallback.
    """
    if fixed and fixed > 0:
        return fixed, "fixed"
    if classes_total and classes_total > 0 and weeks_in_term > 0:
        return max(1, math.ceil(classes_total / weeks_in_term)), "classes_total"
    if per_week_hint and per_week_hint > 0:
        return per_week_hint, "class_per_week"
    credit_default = credit_default_weekly_sessions(credit, is_lab)
    if credit_default is not None:
        return credit_default, "default"
    return DEFAULT_SESSIONS_PER_WEEK, "default"


def ingest_bytes(data: bytes, weeks_in_term: int = 14,
                 fixed_sessions_per_week: int | None = None,
                 committee_policy=None,
                 courses_catalog: dict | None = None,
                 schedule_external_cohorts: bool = False) -> dict:
    return ingest_workbook(
        openpyxl.load_workbook(io.BytesIO(data), data_only=True),
        weeks_in_term=weeks_in_term,
        fixed_sessions_per_week=fixed_sessions_per_week,
        committee_policy=committee_policy,
        courses_catalog=courses_catalog,
        schedule_external_cohorts=schedule_external_cohorts)


def ingest_path(path: str, weeks_in_term: int = 14,
                fixed_sessions_per_week: int | None = None,
                committee_policy=None,
                courses_catalog: dict | None = None,
                schedule_external_cohorts: bool = False) -> dict:
    return ingest_workbook(openpyxl.load_workbook(path, data_only=True),
                           weeks_in_term=weeks_in_term,
                           fixed_sessions_per_week=fixed_sessions_per_week,
                           committee_policy=committee_policy,
                           courses_catalog=courses_catalog,
                           schedule_external_cohorts=schedule_external_cohorts)


def ingest_workbook(wb, weeks_in_term: int = 14,
                    fixed_sessions_per_week: int | None = None,
                    committee_policy=None,
                    courses_catalog: dict | None = None,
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
    cNoC = _col(h, "no. of class", "no of class")
    cDur = _col(h, "class duration")
    cWk = _col(h, "class/week", "class /week", "class per week")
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
            if is_red_excluded and (raw_title or raw_teacher_val):
                sec_raw = ws.cell(row=r, column=cS).value
                sec_str = str(sec_raw).strip() if sec_raw is not None else None
                excluded.append(_exclusion(r, None, None, sec_str or None, EXCLUDE_RED_MARKED))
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
        service = (not batch.isdigit() and batch.casefold() not in
                   {'retake', 'improvement', 'retake/improvement'}) or bool(SERVICE_SECTION.match(section))
        if not section and UNSCHEDULED_REFERENCE_BATCH.match(batch):
            service = False
        explicit_service = ws.cell(row=r, column=cService).value if cService else None
        if explicit_service is not None and str(explicit_service).strip():
            value = str(explicit_service).strip().casefold()
            if value not in {'true', 'false', 'yes', 'no', '1', '0'}:
                raise ValueError(f'Row {r}: Is Service must be an explicit boolean')
            service = value in {'true', 'yes', '1'}
        elif schedule_external_cohorts:
            service = False

        if not section and not service:
            if not (schedule_external_cohorts and not batch.isdigit()):
                excluded.append(_exclusion(r, code, batch, section, EXCLUDE_NO_SECTION))
                continue
        title = ws.cell(row=r, column=cTitle).value if cTitle else None
        title = str(title).strip() if title else code
        raw_teacher = ws.cell(row=r, column=cTea).value
        teachers = _parse_teacher_tokens(raw_teacher)
        credit = _as_float(ws.cell(row=r, column=cCredit).value) if cCredit else None
        classes = _as_int(ws.cell(row=r, column=cNoC).value) if cNoC else None
        per_week = _as_int(ws.cell(row=r, column=cWk).value) if cWk else None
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

        if cDur:
            dur = _as_float(ws.cell(row=r, column=cDur).value)
            if dur is not None and abs(dur - 1.5) > 1e-6:
                warnings.append(
                    f"Row {r} ({code} {batch}-{section}): Class Duration={dur} "
                    f"(every other row is 1.5).")

        if not teachers:
            warnings.append(f'Row {r} ({code} {batch}-{section}): faculty pending; course requirement retained.')

        cohort = f"{batch}-{section}" if section else f"{batch}"
        key = (cohort, code)
        entry = acc.get(key)
        if entry is None:
            entry = acc[key] = {
                "code": code, "title": title, "batch": batch, "section": section,
                "cohort": cohort, "credit": credit, "classes_total": 0,
                "has_classes": False, "per_week": per_week, "students": students,
                "dept": dept, "teachers": [], "rows": [], "pending_rows": [],
                "is_lab": _infer_is_lab(code, title, credit),
                # "We teach this class to ANOTHER department's students."
                # Deliberately NOT the same thing as "the course is not a CSE
                # course": the 106 GED/MAT/EEE/CHE/PHY offerings taken BY CSE
                # batches are not service and must appear on the CSE grid,
                # while the 15 offerings taught to BuA/ENG/CE/Law/THM cohorts
                # are service — they hold real teacher and room time but are
                # not drawn on it. Course ownership lives in `course_dept`.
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
        if classes is not None:
            entry["classes_total"] += classes
            entry["has_classes"] = True
        if entry["credit"] is None and credit is not None:
            entry["credit"] = credit
            entry["is_lab"] = _infer_is_lab(code, entry["title"], credit)

    offerings: list[Offering] = []
    sessions: list[Session] = []
    cohorts: set[str] = set()
    teachers_used: set[str] = set()
    sid = 0

    for oid, ((cohort, code), e) in enumerate(acc.items()):
        total = e["classes_total"] if e["has_classes"] else None
        n, basis = derive_required_sessions(total, e["per_week"], weeks_in_term,
                                            fixed=fixed_sessions_per_week,
                                            credit=e["credit"],
                                            is_lab=e["is_lab"])
        # Say out loud what a fixed count costs. The department may well
        # want every course to meet the same number of times a week, but a
        # course whose term total needs more than that is being short-
        # changed, and that must never be silent.
        if basis == "fixed" and total and weeks_in_term > 0:
            natural = max(1, math.ceil(total / weeks_in_term))
            if natural != n:
                delivered = n * weeks_in_term
                warnings.append(
                    f"{code} {cohort}: {total} classes over {weeks_in_term} "
                    f"weeks needs {natural}/week, but the configured fixed "
                    f"rate is {n}/week — {abs(total - delivered)} class(es) "
                    f"{'short of' if delivered < total else 'beyond'} the "
                    f"distribution.")
        if n > MAX_PLAUSIBLE_SESSIONS:
            warnings.append(
                f"{code} {cohort}: No. Of Classes={total} over {weeks_in_term} weeks "
                f"implies {n} classes/week — check the distribution.")
        if basis == "default":
            warnings.append(
                f"{code} {cohort}: no usable No. Of Classes or Class/Week; "
                f"assuming {n} classes/week.")

        off = Offering(
            oid=oid, code=code, title=e["title"], batch=e["batch"],
            section=e["section"], cohort=cohort, credit=e["credit"],
            course_dept=e["dept"], students=e["students"],
            classes_total=total, required_sessions=n, sessions_basis=basis,
            teachers=list(e["teachers"]), is_lab=e["is_lab"],
            is_service=e["is_service"], source_rows=list(e["rows"]),
            pending_faculty_source_rows=list(e['pending_rows']))
        offerings.append(off)

        if len(off.teachers) > 1:
            warnings.append(
                f"{code} {cohort}: shared by {', '.join(off.teachers)} "
                f"({total} classes total) — scheduled as {n} weekly slot(s) "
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

    warnings.extend(_credit_consistency_warnings(offerings))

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
        "weeks_in_term": weeks_in_term,
        "fixed_sessions_per_week": fixed_sessions_per_week,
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
        "weeks_in_term": weeks_in_term,
    }
    if committee_policy is not None or courses_catalog:
        import policy_constraints
        result = policy_constraints.apply_policy_to_dataset(
            result,
            {
                "committee_policy": committee_policy,
                "courses_catalog": courses_catalog or {},
                "weeks_in_term": weeks_in_term,
            },
        )
    return result


def _exclusion(row: int, code: str | None, batch: str | None,
               section: str | None, reason: str) -> dict:
    return {"row": row, "code": code, "batch": batch, "section": section,
            "reason": reason, "detail": EXCLUSION_DETAIL[reason]}


def _credit_consistency_warnings(offerings: list[Offering]) -> list[str]:
    """Flag offerings whose class count disagrees with how the same credit
    value is treated everywhere else in the file.

    The distribution's Credit column is not currently a scheduling input, but a
    course that carries 3.0 credits while every other 3.0-credit theory course
    has twice its class count is a data error worth surfacing.
    """
    groups: dict[tuple[float | None, bool], list[Offering]] = defaultdict(list)
    for o in offerings:
        if o.credit is not None and o.classes_total:
            groups[(o.credit, o.is_lab)].append(o)

    out: list[str] = []
    for (credit, is_lab), group in sorted(groups.items(), key=lambda kv: (kv[0][0] or 0)):
        if len(group) < 3:
            continue
        modal, _ = Counter(o.classes_total for o in group).most_common(1)[0]
        kind = "lab" if is_lab else "theory"
        for o in group:
            if o.classes_total != modal:
                out.append(
                    f"{o.code} {o.cohort}: {o.classes_total} classes for a "
                    f"{credit}-credit {kind} course; the other {len(group) - 1} "
                    f"have {modal}.")
    return out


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
    weeks = int(sys.argv[2]) if len(sys.argv) > 2 else 14
    res = ingest_path(path, weeks_in_term=weeks)
    print(json.dumps(res["meta"], indent=2))
    print("cohorts:", res["cohorts"])
    print(f"\nexcluded ({len(res['excluded'])}):")
    for e in res["excluded"]:
        print(f"  row {e['row']:<5} {e['code']} {e['batch']}-{e['section']} :: {e['reason']}")
    multi = [o for o in res["offerings"] if len(o["teachers"]) > 1]
    print(f"\nshared offerings ({len(multi)}):")
    for o in multi:
        print(f"  {o['cohort']:<8} {o['code']:<10} {'+'.join(o['teachers']):<10} "
              f"{o['classes_total']} classes -> {o['required_sessions']}/week")
    odd = [o for o in res["offerings"] if o["required_sessions"] != 2]
    print(f"\nofferings not meeting twice a week ({len(odd)}):")
    for o in odd:
        print(f"  {o['cohort']:<8} {o['code']:<10} cr={o['credit']} "
              f"{o['classes_total']} classes -> {o['required_sessions']}/week")
    print(f"\nwarnings ({len(res['warnings'])}):")
    for w in res["warnings"][:20]:
        print("  -", w)
