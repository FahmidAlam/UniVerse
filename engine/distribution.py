"""Immutable, revisioned Course Distribution source contract.

This boundary deliberately preserves the uploaded workbook bytes.  Accepted
corrections are row/column overlays with audit metadata; normalization receives
only a freshly rendered in-memory effective copy, never a rewritten source.
"""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime, timezone
import hashlib
import io
from types import MappingProxyType
from typing import Mapping
from uuid import UUID

import openpyxl

import ingest


SHEET = 'Course Distribution'
EDITABLE_COLUMNS = frozenset('ABCDEFGHIJKL')


class ValidationError(ValueError):
    pass


class StaleRevisionError(ValidationError):
    pass


@dataclass(frozen=True)
class SourceCell:
    row: int
    column: str
    value: object
    formula: str | None
    cached_value: object


@dataclass(frozen=True)
class SourceWorkbook:
    bytes: bytes
    sha256: str
    sheet: str
    cells: MappingProxyType


@dataclass(frozen=True)
class CellCorrection:
    row: int
    column: str
    value: object

    def __post_init__(self):
        if self.row < ingest.DATA_START or self.column not in EDITABLE_COLUMNS:
            raise ValidationError('Correction needs a Course Distribution data cell')


@dataclass(frozen=True)
class CorrectionRevision:
    revision: int
    parent_revision: int
    author_id: str
    created_at: datetime
    reason: str
    changes: tuple[CellCorrection, ...]


@dataclass(frozen=True)
class DistributionDraft:
    source: SourceWorkbook
    current_revision: int
    history: tuple[CorrectionRevision, ...]
    effective_values: MappingProxyType
    invalidated_artifacts: frozenset[str]

    @classmethod
    def create(cls, raw: bytes) -> 'DistributionDraft':
        if not raw:
            raise ValidationError('Workbook bytes are required')
        formulas = ingest.load_distribution(raw, data_only=False)
        cached = ingest.load_distribution(raw, data_only=True)
        if SHEET not in formulas.sheetnames:
            raise ValidationError(f'Workbook has no {SHEET!r} sheet')
        formula_sheet, cached_sheet = formulas[SHEET], cached[SHEET]
        hmap = ingest._header_map(formula_sheet)
        c_batch = ingest._col(hmap, "batch")
        c_section = ingest._col(hmap, "section")
        c_code = ingest._col(hmap, "course code")
        c_title = ingest._col(hmap, "course title")
        c_dept = ingest._col(hmap, "conducting")
        c_teacher = ingest._col(hmap, "teacher")
        c_exclude = ingest._col(hmap, "exclude", "ignore", "skip", "row status", "status")
        cells = {}
        for row in range(ingest.DATA_START, (formula_sheet.max_row or ingest.DATA_START) + 1):
            row_dim = formula_sheet.row_dimensions[row]
            if row_dim.hidden or row_dim.height == 0:
                continue
            if ingest.row_is_excluded_by_style_or_marker(
                formula_sheet,
                row,
                c_batch=c_batch,
                c_section=c_section,
                c_code=c_code,
                c_title=c_title,
                c_teacher=c_teacher,
                c_exclude=c_exclude,
            ):
                continue
            row_title = formula_sheet.cell(row=row, column=c_title).value if c_title else None
            row_dept = formula_sheet.cell(row=row, column=c_dept).value if c_dept else None
            row_teachers = ingest._parse_teacher_tokens(
                formula_sheet.cell(row=row, column=c_teacher).value if c_teacher else None
            )
            code_title_red = bool(
                c_code is not None
                and c_title is not None
                and ingest._cell_has_red_fill(formula_sheet.cell(row=row, column=c_code))
                and ingest._cell_has_red_fill(formula_sheet.cell(row=row, column=c_title))
            )
            if ingest.is_non_timetabled_project_row(
                row_title,
                row_dept,
                row_teachers,
                is_code_title_red=code_title_red,
            ):
                continue
            for column in EDITABLE_COLUMNS:
                formula_value = formula_sheet[f'{column}{row}'].value
                if formula_value is None:
                    continue
                formula = formula_value if isinstance(formula_value, str) and formula_value.startswith('=') else None
                cells[(row, column)] = SourceCell(row, column, formula_value, formula,
                                                   cached_sheet[f'{column}{row}'].value)
        return cls(SourceWorkbook(raw, hashlib.sha256(raw).hexdigest(), SHEET,
                                  MappingProxyType(cells)), 0, (), MappingProxyType({}), frozenset())

    def mark_derived(self, artifact: str) -> 'DistributionDraft':
        if not artifact.strip():
            raise ValidationError('Derived artifact name is required')
        return replace(self, invalidated_artifacts=self.invalidated_artifacts | {artifact})

    def correct(self, *, expected_revision: int, author_id: str, reason: str,
                changes: list[CellCorrection]) -> 'DistributionDraft':
        if expected_revision != self.current_revision:
            raise StaleRevisionError(f'Expected revision {expected_revision}, current revision is {self.current_revision}')
        if not author_id.strip() or not reason.strip() or not changes:
            raise ValidationError('Correction author, reason, and at least one change are required')
        keys = [(change.row, change.column) for change in changes]
        if len(set(keys)) != len(keys) or any(key not in self.source.cells for key in keys):
            raise ValidationError('Corrections must target distinct existing source cells')
        values = dict(self.effective_values)
        for change in changes:
            values[(change.row, change.column)] = change.value
        revision = CorrectionRevision(self.current_revision + 1, self.current_revision, author_id,
                                      datetime.now(timezone.utc), reason, tuple(changes))
        return DistributionDraft(self.source, revision.revision, self.history + (revision,),
                                 MappingProxyType(values), self.invalidated_artifacts)

    def effective_bytes(self) -> bytes:
        workbook = openpyxl.load_workbook(io.BytesIO(self.source.bytes), data_only=False)
        sheet = workbook[self.source.sheet]
        for (row, column), value in self.effective_values.items():
            sheet[f'{column}{row}'] = value
        output = io.BytesIO(); workbook.save(output)
        return output.getvalue()

    def effective_workbook(self) -> openpyxl.Workbook:
        """The distribution sheet with the corrections applied, ready to read.

        A formula cell gives the result Excel saved. In a corrected row that result
        may be out of date, so there it reads as empty and the credit rules decide.
        """
        workbook = ingest.load_distribution(self.source.bytes, data_only=False)
        sheet = workbook[self.source.sheet]
        for (row, column), value in self.effective_values.items():
            sheet[f'{column}{row}'] = value
        corrected = {row for row, _column in self.effective_values}
        for cells in sheet.iter_rows():
            for cell in cells:
                if cell.data_type == 'f':
                    source = self.source.cells.get((cell.row, cell.column_letter))
                    cell.value = source.cached_value if source and cell.row not in corrected else None
        return workbook


def normalize(draft: DistributionDraft, *, classes_per_week: dict | None = None,
              schedule_external_cohorts: bool = False) -> dict:
    """Return legacy-engine compatible input for the draft's effective workbook.

    The legacy solver still consumes the ingest dictionary.  This adapter keeps
    that one parser/normalizer as the compatibility boundary until all solver
    consumers accept ``domain.NormalizedInput`` directly.
    """
    result = ingest.ingest_workbook(
        draft.effective_workbook(),
        classes_per_week=classes_per_week,
        schedule_external_cohorts=schedule_external_cohorts,
    )
    result['source_contract'] = {
        'source_sha256': draft.source.sha256,
        'revision': draft.current_revision,
        'invalidated_artifacts': sorted(draft.invalidated_artifacts),
    }
    return result


def draft_from_persisted_revision(raw: bytes, contract: Mapping[str, object]) -> DistributionDraft:
    """Build an effective draft only from an accepted, hash-bound DB bundle.

    The bundle is intentionally data, not an authority token. The caller must
    obtain it through the capability-checked database RPC; this boundary then
    verifies that the immutable bytes and every correction provenance record
    actually describe the workbook it is about to normalize.
    """
    required = {
        'source_id', 'revision_id', 'revision_number', 'revision_version',
        'status', 'source_sha256', 'corrections',
    }
    if not required.issubset(contract):
        raise ValidationError('Persisted source contract is incomplete')
    try:
        UUID(str(contract['source_id']))
        UUID(str(contract['revision_id']))
    except (TypeError, ValueError, AttributeError) as error:
        raise ValidationError('Persisted source contract has an invalid identity') from error
    if contract['status'] != 'accepted':
        raise ValidationError('Persisted source contract is not accepted')
    revision_number = contract['revision_number']
    revision_version = contract['revision_version']
    if (isinstance(revision_number, bool) or not isinstance(revision_number, int)
            or isinstance(revision_version, bool) or not isinstance(revision_version, int)
            or revision_number < 1 or revision_version < 1):
        raise ValidationError('Persisted source contract has an invalid revision')

    draft = DistributionDraft.create(raw)
    source_hash = contract['source_sha256']
    if not isinstance(source_hash, str) or source_hash != draft.source.sha256:
        raise ValidationError('Persisted source contract hash does not match workbook bytes')
    corrections = contract['corrections']
    if not isinstance(corrections, list):
        raise ValidationError('Persisted source contract corrections must be a list')

    effective_values: dict[tuple[int, str], object] = {}
    for correction in corrections:
        if not isinstance(correction, Mapping):
            raise ValidationError('Persisted correction is invalid')
        required_correction = {
            'source_row', 'source_column', 'original_formula',
            'original_cached_value', 'effective_value',
        }
        if not required_correction.issubset(correction):
            raise ValidationError('Persisted correction provenance is incomplete')
        row, column = correction['source_row'], correction['source_column']
        if isinstance(row, bool) or not isinstance(row, int) or not isinstance(column, str):
            raise ValidationError('Persisted correction location is invalid')
        key = (row, column)
        cell = draft.source.cells.get(key)
        if cell is None or key in effective_values:
            raise ValidationError('Persisted correction does not target one source cell')
        if (correction['original_formula'] != cell.formula
                or correction['original_cached_value'] != cell.cached_value):
            raise ValidationError('Persisted correction provenance does not match workbook')
        value = correction['effective_value']
        if value is None or not isinstance(value, (str, int, float, bool)):
            raise ValidationError('Persisted correction effective value is invalid')
        effective_values[key] = value

    return replace(
        draft,
        current_revision=revision_version,
        effective_values=MappingProxyType(effective_values),
    )


def normalize_persisted_revision(raw: bytes, contract: Mapping[str, object], *,
                                 classes_per_week: dict | None = None,
                                 schedule_external_cohorts: bool = False) -> dict:
    """Normalize an accepted database revision without mutating source bytes."""
    draft = draft_from_persisted_revision(raw, contract)
    result = normalize(
        draft,
        classes_per_week=classes_per_week,
        schedule_external_cohorts=schedule_external_cohorts,
    )
    result['source_contract'].update({
        'source_id': str(contract['source_id']),
        'revision_id': str(contract['revision_id']),
        'revision_number': contract['revision_number'],
        'revision_version': contract['revision_version'],
    })
    return result
