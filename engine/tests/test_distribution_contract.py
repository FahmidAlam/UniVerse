import hashlib
import io

import openpyxl
import pytest

import distribution
import ingest
from conftest import build_workbook, make_row


def source(rows):
    return build_workbook(rows)


def test_source_bytes_are_hashed_and_never_mutated():
    raw = source([make_row(code='CSE-1101', weekly=1)])
    draft = distribution.DistributionDraft.create(raw)
    assert draft.source.sha256 == hashlib.sha256(raw).hexdigest()
    assert draft.source.bytes == raw
    assert draft.current_revision == 0


def test_correction_is_audited_and_rejects_a_stale_revision():
    draft = distribution.DistributionDraft.create(source([make_row(weekly=1)]))
    next_draft = draft.correct(
        expected_revision=0, author_id='reviewer-1', reason='Committee confirmed count',
        changes=[distribution.CellCorrection(row=6, column='J', value=28)],
    )
    assert next_draft.current_revision == 1
    assert next_draft.history[-1].reason == 'Committee confirmed count'
    with pytest.raises(distribution.StaleRevisionError):
        draft.correct(expected_revision=1, author_id='reviewer-1', reason='stale',
                      changes=[distribution.CellCorrection(row=6, column='J', value=21)])


def test_effective_revision_invalidates_derived_artifacts_and_normalizes_split_teachers():
    raw = source([
        make_row(section='B+C', code='CSE-2101', teacher='AAA', weekly=1),
        make_row(section='B+C', code='CSE-2101', teacher='BBB', weekly=1),
    ])
    draft = distribution.DistributionDraft.create(raw).mark_derived('normalization').mark_derived('generation')
    changed = draft.correct(expected_revision=0, author_id='reviewer-1', reason='Reviewed total',
                            changes=[distribution.CellCorrection(row=6, column='J', value=21)])
    assert changed.invalidated_artifacts == frozenset({'normalization', 'generation'})
    normalized = distribution.normalize(changed)
    offering, = normalized['offerings']
    assert offering['section'] == 'B+C'
    assert offering['teachers'] == ['AAA', 'BBB']
    assert offering['required_sessions'] == 1
    assert offering['source_rows'] == [6, 7]


def test_class_count_formulas_are_kept_in_the_source_but_never_used():
    raw = source([make_row(credit=3.0)])
    workbook = openpyxl.load_workbook(io.BytesIO(raw))
    sheet = workbook['Course Distribution']
    sheet['J6'], sheet['L6'] = '=IF(E6=2,19,IF(E6=1,19,28))', '=IF(J6=28,2,3)'
    output = io.BytesIO(); workbook.save(output)
    draft = distribution.DistributionDraft.create(output.getvalue())
    assert draft.source.cells[(6, 'L')].formula == '=IF(J6=28,2,3)'
    offering, = distribution.normalize(draft)['offerings']
    assert offering['required_sessions'] == 2 and offering['sessions_basis'] == 'credit_table'


def test_other_sheets_are_never_opened():
    workbook = openpyxl.load_workbook(io.BytesIO(source([make_row(weekly=1)])))
    workbook.create_sheet('Teacher Load')['A1'] = 'not needed'
    output = io.BytesIO(); workbook.save(output)
    read = distribution.ingest.load_distribution(output.getvalue(), data_only=True)
    assert read.sheetnames == ['Course Distribution']


def test_a_file_without_the_sheet_names_the_sheets_it_has():
    workbook = openpyxl.Workbook()
    workbook.active.title = 'Something else'
    output = io.BytesIO(); workbook.save(output)
    with pytest.raises(distribution.ValidationError, match='Course Distribution'):
        distribution.DistributionDraft.create(output.getvalue())
