"""Schema-v1 canonical catalog. Labels never substitute for resource identities.

This additive contract is not yet connected to legacy ingestion or publication.
Academic progression is supplied explicitly; institutional rules are not inferred.
"""
from __future__ import annotations

from dataclasses import MISSING, dataclass, fields
from datetime import date
import hashlib
import json
import re
import types
from typing import Any, get_args, get_origin, get_type_hints
from uuid import UUID

WEEK_DAYS = (
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
)
_WEEK_DAY_INDEX = {day: idx for idx, day in enumerate(WEEK_DAYS)}


def is_valid_consecutive_weekend(days: tuple[str, ...] | list[str]) -> bool:
    """True when `days` holds 2 distinct consecutive weekdays on the 7-day cycle."""
    if len(days) != 2:
        return False
    d1, d2 = str(days[0]).strip(), str(days[1]).strip()
    if d1 == d2 or d1 not in _WEEK_DAY_INDEX or d2 not in _WEEK_DAY_INDEX:
        return False
    diff = (_WEEK_DAY_INDEX[d2] - _WEEK_DAY_INDEX[d1] + 7) % 7
    return diff in (1, 6)

# Unicode White_Space plus BOM; explicit so Dart and Python accept identical labels.
_EDGE_WHITESPACE = '\u0009\u000a\u000b\u000c\u000d\u0020\u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'


def _trim(value):
    return value.strip(_EDGE_WHITESPACE)


def _read(value, kind):
    if get_origin(kind) is types.UnionType:
        if value is None and type(None) in get_args(kind):
            return None
        return _read(value, next(t for t in get_args(kind) if t is not type(None)))
    if get_origin(kind) is tuple:
        if not isinstance(value, list):
            raise ValueError('Expected JSON array')
        return tuple(_read(v, get_args(kind)[0]) for v in value)
    if kind is date:
        if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
            raise ValueError('Expected ISO calendar date')
        return date.fromisoformat(value)
    if isinstance(kind, type) and issubclass(kind, _Record):
        return kind.from_map(value)
    if type(value) is not kind:
        raise ValueError(f'Expected {kind.__name__}')
    return value


def _write(value):
    if isinstance(value, _Record):
        return value.to_map()
    if isinstance(value, tuple):
        return [_write(v) for v in value]
    if isinstance(value, date):
        return value.isoformat()
    return value


class _Record:
    @classmethod
    def from_map(cls, data):
        names = {f.name for f in fields(cls)}
        if not isinstance(data, dict) or not set(data) <= names:
            raise ValueError(f'{cls.__name__}: missing or unknown fields')
        missing_required = {
            f.name
            for f in fields(cls)
            if f.name not in data and f.default is MISSING and f.default_factory is MISSING
        }
        if missing_required:
            raise ValueError(f'{cls.__name__}: missing or unknown fields')
        hints = get_type_hints(cls)
        kwargs = {
            f.name: _read(data[f.name], hints[f.name])
            for f in fields(cls)
            if f.name in data
        }
        return cls(**kwargs)

    def to_map(self):
        return {f.name: _write(getattr(self, f.name)) for f in fields(self)}

    def __post_init__(self):
        # Check direct construction as well as JSON parsing; freeze nested lists.
        hints = get_type_hints(type(self))
        for f in fields(self):
            value = getattr(self, f.name)
            if _read(_write(value), hints[f.name]) != value:
                raise ValueError(f'Invalid {f.name}')
            if isinstance(value, str) and not _trim(value):
                raise ValueError(f'Empty {f.name}')
            if value is not None and (f.name == 'id' or (f.name.endswith('_id') and f.name != 'rule_id')):
                if not isinstance(value, str) or str(UUID(value)) != value:
                    raise ValueError(f'{f.name} must be a canonical UUID')
            if f.name.endswith('_ids'):
                if len(set(value)) != len(value) or any(str(UUID(v)) != v for v in value):
                    raise ValueError(f'Invalid or duplicate {f.name}')


@dataclass(frozen=True)
class Department(_Record):
    id: str
    code: str
    name: str
    is_active: bool


@dataclass(frozen=True)
class AcademicCalendar(_Record):
    id: str
    name: str
    timezone: str


@dataclass(frozen=True)
class AcademicYear(_Record):
    id: str
    calendar_id: str
    label: str


@dataclass(frozen=True)
class AcademicProgram(_Record):
    id: str
    department_id: str
    calendar_id: str
    code: str
    title: str
    is_active: bool


@dataclass(frozen=True)
class AcademicTerm(_Record):
    id: str
    academic_year_id: str
    sequence: int
    label: str
    start_date: date
    end_date: date

    def __post_init__(self):
        super().__post_init__()
        if self.sequence < 1 or self.start_date > self.end_date:
            raise ValueError('Invalid term sequence/date range')


@dataclass(frozen=True)
class Cohort(_Record):
    id: str
    program_id: str
    code: str
    admitted_on: date
    status: str
    graduated_on: date | None
    archived_on: date | None

    def __post_init__(self):
        super().__post_init__()
        if self.status not in ('active', 'graduated', 'archived'):
            raise ValueError('Unknown cohort lifecycle status')
        if (self.status == 'active' and self.graduated_on is not None
                or self.status == 'graduated' and self.graduated_on is None
                or (self.status == 'archived') != (self.archived_on is not None)):
            raise ValueError('Inconsistent cohort lifecycle dates')
        if any(d is not None and d < self.admitted_on for d in (self.graduated_on, self.archived_on)):
            raise ValueError('Lifecycle date precedes admission')
        if self.graduated_on and self.archived_on and self.archived_on < self.graduated_on:
            raise ValueError('Archive precedes graduation')


@dataclass(frozen=True)
class StudentGroup(_Record):
    id: str
    cohort_id: str
    code: str
    is_active: bool


@dataclass(frozen=True)
class CohortTerm(_Record):
    id: str
    cohort_id: str
    term_id: str
    study_stage: int

    def __post_init__(self):
        super().__post_init__()
        if self.study_stage < 1:
            raise ValueError('Study stage must be positive')


@dataclass(frozen=True)
class Faculty(_Record):
    id: str
    home_department_id: str | None
    display_name: str
    is_active: bool


@dataclass(frozen=True)
class Room(_Record):
    id: str
    name: str
    campus: str | None
    capacity: int | None
    features: tuple[str, ...]
    is_active: bool

    def __post_init__(self):
        super().__post_init__()
        if self.capacity is not None and self.capacity < 1:
            raise ValueError('Known room capacity must be positive')
        if any(not _trim(f) for f in self.features) or len(set(self.features)) != len(self.features):
            raise ValueError('Invalid room features')


@dataclass(frozen=True)
class SchedulingScope(_Record):
    id: str
    department_id: str
    program_id: str | None
    term_id: str


@dataclass(frozen=True)
class GroupAlias(_Record):
    id: str
    cohort_id: str
    label: str
    group_ids: tuple[str, ...]
    reviewed: bool

    def __post_init__(self):
        super().__post_init__()
        if not self.group_ids:
            raise ValueError('An alias needs explicit atomic group IDs')


def _unique(rows, key, label):
    keys = [key(r) for r in rows]
    if len(set(keys)) != len(keys):
        raise ValueError(f'Duplicate {label}')


def _label(value):
    return _trim(value).lower()


@dataclass(frozen=True)
class AcademicCatalog(_Record):
    departments: tuple[Department, ...]
    calendars: tuple[AcademicCalendar, ...]
    academic_years: tuple[AcademicYear, ...]
    programs: tuple[AcademicProgram, ...]
    terms: tuple[AcademicTerm, ...]
    cohorts: tuple[Cohort, ...]
    student_groups: tuple[StudentGroup, ...]
    cohort_terms: tuple[CohortTerm, ...]
    faculty: tuple[Faculty, ...]
    rooms: tuple[Room, ...]
    scopes: tuple[SchedulingScope, ...]
    group_aliases: tuple[GroupAlias, ...]
    schema_version: int = 1

    def __post_init__(self):
        # Nested records already validate their fields. Avoid recursively rebuilding
        # the entire catalog when checking the immutable collection boundary.
        if type(self.schema_version) is not int or self.schema_version != 1:
            raise ValueError('Unsupported catalog schema_version')
        hints = get_type_hints(type(self))
        for f in fields(self):
            if f.name != 'schema_version':
                rows = getattr(self, f.name)
                record_type = get_args(hints[f.name])[0]
                if type(rows) is not tuple or any(type(r) is not record_type for r in rows):
                    raise ValueError('Expected immutable typed catalog records')
                _unique(rows, lambda r: r.id, f.name + ' ID')
        indexes = {f.name: {r.id: r for r in getattr(self, f.name)}
                   for f in fields(self) if f.name != 'schema_version'}

        def ref(collection, identity):
            if identity not in indexes[collection]:
                raise ValueError(f'Unknown {collection} reference: {identity}')
            return indexes[collection][identity]

        for year in self.academic_years:
            ref('calendars', year.calendar_id)
        for program in self.programs:
            ref('departments', program.department_id)
            ref('calendars', program.calendar_id)
        for term in self.terms:
            ref('academic_years', term.academic_year_id)
        for cohort in self.cohorts:
            ref('programs', cohort.program_id)
        for group in self.student_groups:
            ref('cohorts', group.cohort_id)
        for row in self.cohort_terms:
            program = ref('programs', ref('cohorts', row.cohort_id).program_id)
            year = ref('academic_years', ref('terms', row.term_id).academic_year_id)
            if program.calendar_id != year.calendar_id:
                raise ValueError('Cohort term belongs to another calendar')
        for teacher in self.faculty:
            if teacher.home_department_id is not None:
                ref('departments', teacher.home_department_id)
        for scope in self.scopes:
            ref('departments', scope.department_id)
            year = ref('academic_years', ref('terms', scope.term_id).academic_year_id)
            if scope.program_id is not None:
                program = ref('programs', scope.program_id)
                if program.department_id != scope.department_id:
                    raise ValueError('Scope program belongs to another department')
                if program.calendar_id != year.calendar_id:
                    raise ValueError('Scope term belongs to another calendar')
        for alias in self.group_aliases:
            ref('cohorts', alias.cohort_id)
            if any(ref('student_groups', gid).cohort_id != alias.cohort_id for gid in alias.group_ids):
                raise ValueError('Group alias crosses cohort boundaries')
        for rows, key, label in (
            (self.departments, lambda r: _label(r.code), 'department code'),
            (self.programs, lambda r: (r.department_id, _label(r.code)), 'program code'),
            (self.academic_years, lambda r: (r.calendar_id, _label(r.label)), 'academic year'),
            (self.terms, lambda r: (r.academic_year_id, r.sequence), 'term sequence'),
            (self.cohorts, lambda r: (r.program_id, _label(r.code)), 'cohort code'),
            (self.student_groups, lambda r: (r.cohort_id, _label(r.code)), 'group code'),
            (self.cohort_terms, lambda r: (r.cohort_id, r.term_id), 'cohort term'),
            (self.scopes, lambda r: (r.department_id, r.program_id, r.term_id), 'scope'),
            (self.group_aliases, lambda r: (r.cohort_id, _label(r.label)), 'group alias'),
        ):
            _unique(rows, key, label)

    def resolve_group_alias(self, cohort_id, label):
        matches = [a for a in self.group_aliases if a.cohort_id == cohort_id and _label(a.label) == _label(label)]
        if len(matches) != 1:
            raise ValueError('Unknown or ambiguous group alias')
        alias = matches[0]
        if not alias.reviewed:
            raise ValueError('Group alias has not been reviewed')
        groups = {g.id: g for g in self.student_groups}
        return tuple(groups[gid] for gid in alias.group_ids)

# Engine exchange records. Policy approval and solving remain separate operations.
def _dates(values):
    if not values or len(set(values)) != len(values):
        raise ValueError('Expected nonempty distinct teaching dates')


@dataclass(frozen=True)
class SourceRef(_Record):
    file_hash: str
    sheet: str
    row: int
    column: str

    def __post_init__(self):
        super().__post_init__()
        if not re.fullmatch(r'[0-9a-f]{64}', self.file_hash) or self.row < 1:
            raise ValueError('Invalid source checksum or row')


@dataclass(frozen=True)
class TeacherAssignment(_Record):
    faculty_id: str
    assignment_kind: str
    effective_dates: tuple[date, ...]

    def __post_init__(self):
        super().__post_init__()
        _dates(self.effective_dates)
        if self.assignment_kind not in ('co_teaching', 'split'):
            raise ValueError('Unknown teacher assignment kind')


@dataclass(frozen=True)
class RoomCriteria(_Record):
    minimum_capacity: int | None
    required_features: tuple[str, ...]
    eligible_room_ids: tuple[str, ...]

    def __post_init__(self):
        super().__post_init__()
        if self.minimum_capacity is not None and self.minimum_capacity < 1:
            raise ValueError('Invalid minimum capacity')
        if any(not _trim(v) for v in self.required_features):
            raise ValueError('Empty room feature')


@dataclass(frozen=True)
class Offering(_Record):
    id: str
    course_id: str
    course_code: str
    title: str
    group_ids: tuple[str, ...]
    teacher_assignments: tuple[TeacherAssignment, ...]
    teacher_state: str
    meeting_count: int
    contact_minutes: int
    duration_minutes: int
    delivery_mode: str
    room_criteria: RoomCriteria
    source_refs: tuple[SourceRef, ...]
    is_service: bool

    def __post_init__(self):
        super().__post_init__()
        if not self.group_ids or not self.source_refs:
            raise ValueError('Offering needs groups and provenance')
        if self.teacher_state not in ('assigned', 'pending') or bool(self.teacher_assignments) != (self.teacher_state == 'assigned'):
            raise ValueError('Teacher state disagrees with assignments')
        if min(self.meeting_count, self.contact_minutes, self.duration_minutes) < 1:
            raise ValueError('Requirements must be positive')
        if self.delivery_mode not in ('in_person', 'online'):
            raise ValueError('Unknown delivery mode')


@dataclass(frozen=True)
class Assignment(_Record):
    id: str
    offering_id: str
    teaching_dates: tuple[date, ...]
    start_minute: int
    end_minute: int
    room_id: str | None
    faculty_ids: tuple[str, ...]
    group_ids: tuple[str, ...]
    pinned: bool

    def __post_init__(self):
        super().__post_init__()
        _dates(self.teaching_dates)
        if not 0 <= self.start_minute < self.end_minute <= 1440 or not self.group_ids:
            raise ValueError('Invalid assignment interval/groups')


@dataclass(frozen=True)
class ApprovedExclusion(_Record):
    offering_id: str
    reason: str
    approved_by: str
    source_refs: tuple[SourceRef, ...]


@dataclass(frozen=True)
class SlotWindow:
    day: str
    period_idx: int | None = None
    start: str | None = None
    end: str | None = None
    priority: int | None = None

    def __post_init__(self):
        clean_day = _trim(str(self.day))
        if clean_day not in _WEEK_DAY_INDEX:
            raise ValueError(f'Unknown weekday in SlotWindow: {self.day!r}')
        object.__setattr__(self, 'day', clean_day)
        if self.period_idx is not None:
            if isinstance(self.period_idx, bool) or not isinstance(self.period_idx, int) or self.period_idx < 1 or self.period_idx > 12:
                raise ValueError('SlotWindow.period_idx must be 1..12')
        if self.period_idx is None and (not self.start or not self.end):
            raise ValueError('SlotWindow needs period_idx or start/end bounds')

    @classmethod
    def from_dict(cls, data: Any) -> 'SlotWindow':
        if not isinstance(data, dict):
            raise ValueError('SlotWindow must be a JSON object')
        return cls(
            day=str(data.get('day') or ''),
            period_idx=data.get('period_idx'),
            start=str(data['start']).strip() if data.get('start') else None,
            end=str(data['end']).strip() if data.get('end') else None,
            priority=data.get('priority'),
        )

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {'day': self.day}
        if self.period_idx is not None:
            out['period_idx'] = self.period_idx
        if self.start is not None:
            out['start'] = self.start
        if self.end is not None:
            out['end'] = self.end
        if self.priority is not None:
            out['priority'] = self.priority
        return out


@dataclass(frozen=True)
class SectionWeekendOverride:
    batch: str
    section: str
    weekend_days: tuple[str, str]
    calendar_system: str = 'bi_semester'

    def __post_init__(self):
        if not _trim(self.batch) or not _trim(self.section):
            raise ValueError('SectionWeekendOverride requires batch and section')
        if not is_valid_consecutive_weekend(self.weekend_days):
            raise ValueError('SectionWeekendOverride requires 2 consecutive weekdays')
        if self.calendar_system not in ('trimester', 'bi_semester'):
            raise ValueError('Unknown calendar_system')

    @classmethod
    def from_dict(cls, data: Any) -> 'SectionWeekendOverride':
        if not isinstance(data, dict):
            raise ValueError('SectionWeekendOverride must be a JSON object')
        raw_days = data.get('weekend_days') or data.get('weekend_override_days') or ()
        if not isinstance(raw_days, (list, tuple)) or len(raw_days) != 2:
            raise ValueError('weekend_days must contain 2 weekdays')
        return cls(
            batch=str(data.get('batch') or '').strip(),
            section=str(data.get('section') or '').strip(),
            weekend_days=(str(raw_days[0]).strip(), str(raw_days[1]).strip()),
            calendar_system=str(data.get('calendar_system') or 'bi_semester').strip(),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            'batch': self.batch,
            'section': self.section,
            'weekend_days': list(self.weekend_days),
            'calendar_system': self.calendar_system,
        }


#: `strict` = only these slots all week; `strict_days` = only these slots on the
#: days that have them, other days stay open; `inherit` = follow the policy.
#: `first` is the committee's rule: preferred slots must be used, and only classes
#: that cannot fit there go elsewhere. The others belong to older saved policies.
GREEN_SLOT_MODES = ('first', 'soft', 'strict_days', 'strict')
PREFERRED_SLOT_MODES = ('inherit', 'soft', 'strict', 'strict_days')
#: Where the lab of a double-class theory goes (CRS-07).
LAB_LAYOUTS = ('off', 'one_beside_one_other_day')

RULE_STRENGTHS = ('hard', 'preferred')


def _policy_bool(value: Any, default: bool = False) -> bool:
    return default if value is None else bool(value)


def _names(values: Any) -> tuple[str, ...]:
    return tuple(dict.fromkeys(str(v).strip() for v in (values or ()) if str(v).strip()))


def _bounded_int(value: Any, name: str, low: int, high: int) -> int:
    if isinstance(value, bool):
        raise ValueError(f'{name} must be a whole number')
    try:
        number = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f'{name} must be a whole number') from exc
    if not low <= number <= high:
        raise ValueError(f'{name} must be between {low} and {high}')
    return number


@dataclass(frozen=True)
class AdjunctDayLimitPolicy:
    """Maximum teaching days per week for an adjunct (FAC-03).

    "Courses" are section assignments: CSE-4325 in 62-A, 62-B and 62-C is three.
    """
    two_courses: int = 2
    three_courses: int = 3
    four_courses: int = 4
    five_plus_courses: int = 5
    mode: str = 'hard'

    def __post_init__(self):
        for name in ('two_courses', 'three_courses', 'four_courses', 'five_plus_courses'):
            _bounded_int(getattr(self, name), f'adjunct_day_limits.{name}', 1, 7)
        if self.mode not in RULE_STRENGTHS:
            raise ValueError(f'Unknown adjunct_day_limits.mode: {self.mode!r}')

    def days_for(self, assignments: int) -> int | None:
        """Day limit for that many section assignments; None when no limit applies."""
        if assignments >= 5:
            return self.five_plus_courses
        return {2: self.two_courses, 3: self.three_courses, 4: self.four_courses}.get(assignments)

    @classmethod
    def from_dict(cls, data: Any) -> 'AdjunctDayLimitPolicy':
        if not isinstance(data, dict):
            raise ValueError('adjunct_day_limits must be a JSON object')
        return cls(
            two_courses=int(data.get('two_courses', 2)),
            three_courses=int(data.get('three_courses', 3)),
            four_courses=int(data.get('four_courses', 4)),
            five_plus_courses=int(data.get('five_plus_courses', 5)),
            mode=str(data.get('mode') or 'hard').strip().lower(),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            'two_courses': self.two_courses,
            'three_courses': self.three_courses,
            'four_courses': self.four_courses,
            'five_plus_courses': self.five_plus_courses,
            'mode': self.mode,
        }


@dataclass(frozen=True)
class CalendarDayTarget:
    """Weekly class days for sections of one calendar type (SEC-07)."""
    target_days: int
    max_days: int

    def __post_init__(self):
        _bounded_int(self.target_days, 'target_days', 1, 7)
        _bounded_int(self.max_days, 'max_days', 1, 7)
        if self.target_days > self.max_days:
            raise ValueError('target_days cannot exceed max_days')

    @classmethod
    def from_dict(cls, data: Any) -> 'CalendarDayTarget':
        if not isinstance(data, dict):
            raise ValueError('section_day_targets entries must be JSON objects')
        maximum = int(data.get('max_days', 5))
        return cls(target_days=int(data.get('target_days', maximum)), max_days=maximum)

    def to_dict(self) -> dict[str, int]:
        return {'target_days': self.target_days, 'max_days': self.max_days}


#: Policy fields added for the Spring 2027 committee rules. Every default keeps
#: the behaviour a snapshot had before the field existed; the admin console
#: shows and sends explicit values, so nothing is switched on silently.
COMMITTEE_RULE_FIELDS = (
    'faculty_min_days_off',
    'faculty_consecutive_off_days',
    'light_load_extra_day_off',
    'light_load_max_classes',
    'adjunct_day_limits',
    'adjunct_two_classes_consecutive',
    'adjunct_max_gap',
    'adjunct_preferred_gap',
    'green_slots_mode',
    'section_day_targets',
    'never_single_class_day',
    'friday_layout',
    'friday_preferred_max_classes',
    'friday_max_classes',
    'double_theory_lab_layout',
    'two_credit_lab_pair_required',
    'online_first_prefixes',
    'section_max_total_gaps',
    'faculty_min_classes_per_day',
    'count_booked_in_daily_load',
    'adjunct_prefer_consecutive_off_days',
)


#: Columns of a saved policy row that are not rules.
_POLICY_ROW_KEYS = frozenset({
    'policy_payload', 'id', 'label', 'version', 'is_active', 'policy_hash', 'created_by', 'created_at',
    'updated_at', 'scheduling_scope_id', 'revision_id',
})
#: Old keys that earlier saved policies still hold. Read by nothing.
RETIRED_POLICY_KEYS = frozenset({
    'adjunct_day_bands', 'strict_adjunct_day_bands', 'low_credit_cse_theory_consecutive',
    'guest_pending_availability_mode', 'pool_cse_labs_for_theory',
})


def unknown_policy_keys(raw: Any) -> list[str]:
    """Keys in a policy that no rule reads, for example a misspelt name."""
    if not isinstance(raw, dict):
        return []
    nested = raw.get('policy_payload')
    names = {str(k) for k in raw} | {str(k) for k in (nested if isinstance(nested, dict) else {})}
    known = set(CommitteePolicySnapshot.__dataclass_fields__) | _POLICY_ROW_KEYS | RETIRED_POLICY_KEYS
    return sorted(names - known)


@dataclass(frozen=True)
class FacultyPolicyProfile:
    acronym: str
    employment_type: str = 'permanent'
    off_days: tuple[str, ...] = ()
    allow_three_off_days: bool = False
    is_sust_adjunct: bool = False
    external_blocked_slots: tuple[SlotWindow, ...] = ()
    available_slots: tuple[SlotWindow, ...] = ()
    preferred_slots: tuple[SlotWindow, ...] = ()
    avoided_slots: tuple[SlotWindow, ...] = ()
    preferred_slots_mode: str = 'soft'
    pending_availability_mode: str = 'inherit'
    is_active: bool = True
    dept: str | None = None
    max_classes_per_day: int | None = None
    required_rooms_theory: tuple[str, ...] = ()
    required_rooms_lab: tuple[str, ...] = ()

    def __post_init__(self):
        if not _trim(self.acronym):
            raise ValueError('FacultyPolicyProfile requires acronym')
        if self.employment_type not in ('permanent', 'adjunct', 'contractual', 'guest'):
            raise ValueError(f'Unknown employment_type: {self.employment_type!r}')
        if self.preferred_slots_mode not in PREFERRED_SLOT_MODES:
            raise ValueError(f'Unknown preferred_slots_mode: {self.preferred_slots_mode!r}')
        if self.pending_availability_mode not in ('inherit', 'strict_whitelist', 'open_until_declared'):
            raise ValueError(f'Unknown pending_availability_mode: {self.pending_availability_mode!r}')

    @property
    def is_guest(self) -> bool:
        """A teacher from another university, placed only in their own slots (FAC-02)."""
        return self.employment_type == 'guest' or self.is_sust_adjunct

    @classmethod
    def from_dict(cls, data: Any) -> 'FacultyPolicyProfile':
        if not isinstance(data, dict):
            raise ValueError('Faculty item must be a JSON object')
        pref_mode = str(data.get('preferred_slots_mode') or 'soft').strip().lower()
        if pref_mode not in PREFERRED_SLOT_MODES:
            pref_mode = 'soft'
        daily_max = data.get('max_classes_per_day')
        pending_mode = str(data.get('pending_availability_mode') or 'inherit').strip().lower()
        if pending_mode not in ('inherit', 'strict_whitelist', 'open_until_declared'):
            pending_mode = 'inherit'
        return cls(
            acronym=str(data.get('acronym') or '').strip().upper(),
            employment_type=str(data.get('employment_type') or 'permanent').strip().lower(),
            off_days=tuple(str(d).strip() for d in (data.get('off_days') or []) if str(d).strip()),
            allow_three_off_days=bool(data.get('allow_three_off_days', False)),
            is_sust_adjunct=bool(data.get('is_sust_adjunct', False)),
            external_blocked_slots=tuple(SlotWindow.from_dict(s) for s in (data.get('external_blocked_slots') or [])),
            available_slots=tuple(SlotWindow.from_dict(s) for s in (data.get('available_slots') or [])),
            preferred_slots=tuple(SlotWindow.from_dict(s) for s in (data.get('preferred_slots') or [])),
            avoided_slots=tuple(SlotWindow.from_dict(s) for s in (data.get('avoided_slots') or [])),
            preferred_slots_mode=pref_mode,
            pending_availability_mode=pending_mode,
            is_active=bool(data.get('is_active', True)),
            dept=str(data['dept']).strip() if data.get('dept') else None,
            max_classes_per_day=(
                _bounded_int(daily_max, 'max_classes_per_day', 1, 12)
                if daily_max not in (None, '') else None
            ),
            required_rooms_theory=_names(data.get('required_rooms_theory')),
            required_rooms_lab=_names(data.get('required_rooms_lab')),
        )


@dataclass(frozen=True)
class RoomPolicyProfile:
    name: str
    room_pool_role: str = 'general'
    is_lab: bool = False
    is_gallery: bool = False
    capacity: int | None = None
    available_slots: tuple[SlotWindow, ...] = ()
    booked_slots: tuple[SlotWindow, ...] = ()
    unavailable_days: tuple[str, ...] = ()
    calendar_pool: str = 'all'
    is_active: bool = True
    dept: str | None = None
    excluded_batches_theory: tuple[str, ...] = ()
    excluded_batches_lab: tuple[str, ...] = ()

    def __post_init__(self):
        if not _trim(self.name):
            raise ValueError('RoomPolicyProfile requires name')
        if self.room_pool_role not in ('general', 'cse_lab', 'ecl_lab', 'physics_lab', 'gallery', 'other'):
            raise ValueError(f'Unknown room_pool_role: {self.room_pool_role!r}')
        if self.calendar_pool not in ('all', 'bi_semester', 'tri_semester'):
            raise ValueError(f'Unknown calendar_pool: {self.calendar_pool!r}')

    @classmethod
    def from_dict(cls, data: Any) -> 'RoomPolicyProfile':
        if not isinstance(data, dict):
            raise ValueError('Room item must be a JSON object')
        cap = data.get('capacity')
        cal_pool = str(data.get('calendar_pool') or 'all').strip().lower()
        if cal_pool not in ('all', 'bi_semester', 'tri_semester'):
            cal_pool = 'all'
        return cls(
            name=str(data.get('name') or '').strip(),
            room_pool_role=str(data.get('room_pool_role') or 'general').strip().lower(),
            is_lab=bool(data.get('is_lab', False)),
            is_gallery=bool(data.get('is_gallery', False)),
            capacity=int(cap) if cap is not None and cap != '' else None,
            available_slots=tuple(SlotWindow.from_dict(s) for s in (data.get('available_slots') or [])),
            booked_slots=tuple(SlotWindow.from_dict(s) for s in (data.get('booked_slots') or [])),
            unavailable_days=tuple(str(d).strip() for d in (data.get('unavailable_days') or []) if str(d).strip()),
            calendar_pool=cal_pool,
            is_active=bool(data.get('is_active', True)),
            dept=str(data['dept']).strip() if data.get('dept') else None,
            excluded_batches_theory=_names(data.get('excluded_batches_theory')),
            excluded_batches_lab=_names(data.get('excluded_batches_lab')),
        )


@dataclass(frozen=True)
class CoursePolicyProfile:
    code: str
    title: str
    credit: float = 3.0
    class_type: str = 'theory'
    is_service: bool = False
    is_physics_lab: bool = False
    default_weekly_sessions: int | None = None
    theory_slot_mode: str = 'default'
    notes: str | None = None
    dept_code: str = 'CSE'
    is_active: bool = True
    fixed_rooms: tuple[str, ...] = ()
    lab_layout: str = 'inherit'

    def __post_init__(self):
        if self.lab_layout not in ('inherit', *LAB_LAYOUTS):
            raise ValueError(f'Unknown lab_layout: {self.lab_layout!r}')
        if not _trim(self.code) or not _trim(self.title):
            raise ValueError('CoursePolicyProfile requires code and title')
        if self.class_type not in ('theory', 'lab'):
            raise ValueError(f'Unknown class_type: {self.class_type!r}')
        if self.theory_slot_mode not in ('default', 'consecutive_pair', 'single_slot'):
            raise ValueError(f'Unknown theory_slot_mode: {self.theory_slot_mode!r}')

    @classmethod
    def from_dict(cls, data: Any) -> 'CoursePolicyProfile':
        if not isinstance(data, dict):
            raise ValueError('Course item must be a JSON object')
        dws = data.get('default_weekly_sessions')
        raw_mode = str(data.get('theory_slot_mode') or 'default').strip().lower()
        if raw_mode not in ('default', 'consecutive_pair', 'single_slot'):
            raw_mode = 'default'
        return cls(
            code=str(data.get('code') or '').strip().upper(),
            title=str(data.get('title') or '').strip(),
            credit=float(data.get('credit', 3.0)),
            class_type=str(data.get('class_type') or 'theory').strip().lower(),
            is_service=bool(data.get('is_service', False)),
            is_physics_lab=bool(data.get('is_physics_lab', False)),
            default_weekly_sessions=int(dws) if dws is not None else None,
            theory_slot_mode=raw_mode,
            notes=str(data['notes']).strip() if data.get('notes') else None,
            dept_code=str(data.get('dept_code') or 'CSE').strip(),
            is_active=bool(data.get('is_active', True)),
            fixed_rooms=tuple(str(r).strip() for r in (data.get('fixed_rooms') or []) if str(r).strip()),
            lab_layout=str(data.get('lab_layout') or 'inherit').strip().lower(),
        )


@dataclass(frozen=True)
class CommitteePolicySnapshot:
    """Typed R1-R16 committee policy configuration (Gate C)."""
    schema_version: int = 1
    default_section_weekend: tuple[str, str] = ('Friday', 'Saturday')
    section_weekend_overrides: tuple[SectionWeekendOverride, ...] = ()
    batch_max_off_day_spread: int = 1
    max_section_internal_gap: int = 1
    faculty_preference_weight: int = 85
    sust_adjunct_single_half_day: bool = True
    sust_adjunct_max_gap: int = 2
    allow_sessional_across_break: bool = False
    physics_lab_course_codes: tuple[str, ...] = ()
    three_credit_theory_spread: bool = True
    active_room_pool: tuple[str, ...] = ()
    daily_slot_count: int = 7
    allow_online_slot: bool = False
    friday_no_p4: bool = True
    friday_jummah_period: int | None = None
    auto_resolve_undeclared_off_days: bool = True
    max_faculty_classes_per_day: int = 5
    faculty_target_max_classes_per_day: int = 4
    section_min_classes_per_day: int = 2
    section_target_max_classes_per_day: int = 5
    section_hard_max_classes_per_day: int = 6
    friday_load_penalty_weight: int = 45
    allow_theory_in_cse_labs: bool = False
    consecutive_theory_course_codes: tuple[str, ...] = ()
    # Committee rules (see COMMITTEE_RULE_FIELDS).
    faculty_min_days_off: int | None = None
    light_load_extra_day_off: bool = False
    light_load_max_classes: int = 8
    adjunct_day_limits: AdjunctDayLimitPolicy | None = None
    adjunct_two_classes_consecutive: bool = False
    adjunct_max_gap: int | None = None
    adjunct_preferred_gap: int = 1
    green_slots_mode: str = 'soft'
    section_day_targets: tuple[tuple[str, CalendarDayTarget], ...] = ()
    never_single_class_day: bool = False
    friday_layout: bool = False
    friday_preferred_max_classes: int = 4
    friday_max_classes: int = 5
    double_theory_lab_layout: str = 'off'
    two_credit_lab_pair_required: bool = False
    online_first_prefixes: tuple[str, ...] = ()
    section_max_total_gaps: int | None = None
    faculty_min_classes_per_day: int | None = None
    count_booked_in_daily_load: bool = False
    adjunct_prefer_consecutive_off_days: bool = False
    faculty_consecutive_off_days: bool = False

    def __post_init__(self):
        if self.faculty_min_days_off is not None:
            _bounded_int(self.faculty_min_days_off, 'faculty_min_days_off', 0, 6)
        _bounded_int(self.light_load_max_classes, 'light_load_max_classes', 0, 40)
        if self.adjunct_max_gap is not None:
            _bounded_int(self.adjunct_max_gap, 'adjunct_max_gap', 0, 6)
        _bounded_int(self.adjunct_preferred_gap, 'adjunct_preferred_gap', 0, 6)
        _bounded_int(self.friday_max_classes, 'friday_max_classes', 2, 5)
        _bounded_int(
            self.friday_preferred_max_classes, 'friday_preferred_max_classes', 2, self.friday_max_classes
        )
        if self.section_max_total_gaps is not None:
            _bounded_int(self.section_max_total_gaps, 'section_max_total_gaps', 0, 5)
        if self.faculty_min_classes_per_day is not None:
            _bounded_int(self.faculty_min_classes_per_day, 'faculty_min_classes_per_day', 1, 3)
            if self.faculty_min_classes_per_day > self.max_faculty_classes_per_day:
                raise ValueError('faculty_min_classes_per_day cannot exceed max_faculty_classes_per_day')
        if self.green_slots_mode not in GREEN_SLOT_MODES:
            raise ValueError(f'Unknown green_slots_mode: {self.green_slots_mode!r}')
        if self.double_theory_lab_layout not in LAB_LAYOUTS:
            raise ValueError(f'Unknown double_theory_lab_layout: {self.double_theory_lab_layout!r}')
        for calendar, _target in self.section_day_targets:
            if calendar not in ('bi_semester', 'trimester'):
                raise ValueError(f'Unknown calendar type in section_day_targets: {calendar!r}')
        if self.schema_version != 1:
            raise ValueError('Unsupported CommitteePolicySnapshot schema_version')
        if not is_valid_consecutive_weekend(self.default_section_weekend):
            raise ValueError('default_section_weekend must be 2 consecutive weekdays')
        if not 0 <= self.batch_max_off_day_spread <= 3:
            raise ValueError('batch_max_off_day_spread must be between 0 and 3')
        if not 0 <= self.max_section_internal_gap <= 2:
            raise ValueError('max_section_internal_gap must be between 0 and 2')
        if self.daily_slot_count not in (6, 7):
            raise ValueError('daily_slot_count must be 6 or 7')
        if not 0 <= self.sust_adjunct_max_gap <= 4:
            raise ValueError('sust_adjunct_max_gap must be between 0 and 4')
        if self.friday_jummah_period is not None and not 1 <= self.friday_jummah_period <= 12:
            raise ValueError('friday_jummah_period must be between 1 and 12 when set')
        if isinstance(self.max_faculty_classes_per_day, bool) or not 1 <= self.max_faculty_classes_per_day <= 12:
            raise ValueError('max_faculty_classes_per_day must be between 1 and 12')
        if isinstance(self.faculty_target_max_classes_per_day, bool) or not 1 <= self.faculty_target_max_classes_per_day <= self.max_faculty_classes_per_day:
            raise ValueError('faculty_target_max_classes_per_day must be between 1 and max_faculty_classes_per_day')
        if isinstance(self.section_min_classes_per_day, bool) or not 0 <= self.section_min_classes_per_day <= 6:
            raise ValueError('section_min_classes_per_day must be between 0 and 6')
        if isinstance(self.section_target_max_classes_per_day, bool) or not 1 <= self.section_target_max_classes_per_day <= 12:
            raise ValueError('section_target_max_classes_per_day must be between 1 and 12')
        if isinstance(self.section_hard_max_classes_per_day, bool) or not self.section_target_max_classes_per_day <= self.section_hard_max_classes_per_day <= 12:
            raise ValueError('section_hard_max_classes_per_day must be between section_target_max_classes_per_day and 12')
        if self.section_min_classes_per_day > self.section_target_max_classes_per_day:
            raise ValueError('section_min_classes_per_day cannot exceed section_target_max_classes_per_day')
        if isinstance(self.friday_load_penalty_weight, bool) or not 0 <= self.friday_load_penalty_weight <= 500:
            raise ValueError('friday_load_penalty_weight must be between 0 and 500')

    @classmethod
    def from_dict(cls, data: Any) -> 'CommitteePolicySnapshot':
        if data is None:
            return cls()
        if not isinstance(data, dict):
            raise ValueError('CommitteePolicySnapshot must be a JSON object')
        merged: dict[str, Any] = {}
        nested = data.get('policy_payload')
        if isinstance(nested, dict):
            merged.update(nested)
        merged.update(data)

        raw_weekend = merged.get('default_section_weekend') or ('Friday', 'Saturday')
        if not isinstance(raw_weekend, (list, tuple)) or len(raw_weekend) != 2:
            raise ValueError('default_section_weekend must have 2 days')
        weekend = (str(raw_weekend[0]).strip(), str(raw_weekend[1]).strip())

        overrides = tuple(
            SectionWeekendOverride.from_dict(item)
            for item in (merged.get('section_weekend_overrides') or ())
        )
        physics_codes = tuple(sorted({
            str(code).strip().upper()
            for code in (merged.get('physics_lab_course_codes') or ())
            if str(code).strip()
        }))
        room_pool = tuple(sorted({
            str(name).strip().upper()
            for name in (merged.get('active_room_pool') or ())
            if str(name).strip()
        }))

        raw_jummah = merged.get('friday_jummah_period')
        parsed_jummah: int | None
        if raw_jummah is None or raw_jummah == '':
            parsed_jummah = None
        else:
            parsed_jummah = int(raw_jummah)

        max_fac_daily = int(merged.get('max_faculty_classes_per_day', 5))
        raw_fac_target = merged.get('faculty_target_max_classes_per_day')
        fac_target_daily = (
            min(max_fac_daily, int(raw_fac_target))
            if raw_fac_target is not None
            else min(max_fac_daily, 4)
        )
        sec_min_daily = int(merged.get('section_min_classes_per_day', 2))
        sec_target_max = int(merged.get('section_target_max_classes_per_day', 5))
        raw_sec_hard_max = merged.get('section_hard_max_classes_per_day')
        sec_hard_max = (
            max(sec_target_max, int(raw_sec_hard_max))
            if raw_sec_hard_max is not None
            else max(sec_target_max, 6)
        )

        consecutive_theory_codes = tuple(sorted({
            str(code).strip().upper()
            for code in (merged.get('consecutive_theory_course_codes') or ())
            if str(code).strip()
        }))

        return cls(
            schema_version=int(merged.get('schema_version', 1)),
            default_section_weekend=weekend,
            section_weekend_overrides=overrides,
            batch_max_off_day_spread=int(merged.get('batch_max_off_day_spread', 1)),
            max_section_internal_gap=int(merged.get('max_section_internal_gap', 1)),
            faculty_preference_weight=int(merged.get('faculty_preference_weight', 85)),
            sust_adjunct_single_half_day=bool(merged.get('sust_adjunct_single_half_day', True)),
            sust_adjunct_max_gap=int(merged.get('sust_adjunct_max_gap', 2)),
            allow_sessional_across_break=bool(merged.get('allow_sessional_across_break', False)),
            physics_lab_course_codes=physics_codes,
            three_credit_theory_spread=bool(merged.get('three_credit_theory_spread', True)),
            active_room_pool=room_pool,
            daily_slot_count=int(merged.get('daily_slot_count', 7)),
            allow_online_slot=bool(merged.get('allow_online_slot', False)),
            friday_no_p4=bool(merged.get('friday_no_p4', True)),
            friday_jummah_period=parsed_jummah,
            auto_resolve_undeclared_off_days=bool(merged.get('auto_resolve_undeclared_off_days', True)),
            max_faculty_classes_per_day=max_fac_daily,
            faculty_target_max_classes_per_day=fac_target_daily,
            section_min_classes_per_day=sec_min_daily,
            section_target_max_classes_per_day=sec_target_max,
            section_hard_max_classes_per_day=sec_hard_max,
            friday_load_penalty_weight=int(merged.get('friday_load_penalty_weight', 45)),
            allow_theory_in_cse_labs=bool(
                merged.get(
                    'allow_theory_in_cse_labs',
                    merged.get('pool_cse_labs_for_theory', False),
                )
            ),
            consecutive_theory_course_codes=consecutive_theory_codes,
            **cls._committee_rules_from(merged),
        )

    @staticmethod
    def _committee_rules_from(merged: dict[str, Any]) -> dict[str, Any]:
        def optional_int(name: str) -> int | None:
            raw = merged.get(name)
            return int(raw) if raw not in (None, '') else None

        def number(name: str, default: int) -> int:
            raw = merged.get(name)
            return int(raw) if raw not in (None, '') else default

        raw_limits = merged.get('adjunct_day_limits')
        raw_targets = merged.get('section_day_targets') or {}
        if not isinstance(raw_targets, dict):
            raise ValueError('section_day_targets must be a JSON object')
        return {
            'faculty_min_days_off': optional_int('faculty_min_days_off'),
            'faculty_consecutive_off_days': _policy_bool(merged.get('faculty_consecutive_off_days')),
            'light_load_extra_day_off': _policy_bool(merged.get('light_load_extra_day_off')),
            'light_load_max_classes': number('light_load_max_classes', 8),
            'adjunct_day_limits': AdjunctDayLimitPolicy.from_dict(raw_limits) if raw_limits else None,
            'adjunct_two_classes_consecutive': _policy_bool(merged.get('adjunct_two_classes_consecutive')),
            'adjunct_max_gap': optional_int('adjunct_max_gap'),
            'adjunct_preferred_gap': number('adjunct_preferred_gap', 1),
            'green_slots_mode': str(merged.get('green_slots_mode') or 'soft').strip().lower(),
            'section_day_targets': tuple(
                (str(name).strip().lower(), CalendarDayTarget.from_dict(raw))
                for name, raw in sorted(raw_targets.items())
            ),
            'never_single_class_day': _policy_bool(merged.get('never_single_class_day')),
            'friday_layout': _policy_bool(merged.get('friday_layout')),
            'friday_preferred_max_classes': min(
                number('friday_preferred_max_classes', 4), number('friday_max_classes', 5)
            ),
            'friday_max_classes': number('friday_max_classes', 5),
            'double_theory_lab_layout': str(merged.get('double_theory_lab_layout') or 'off').strip().lower(),
            'two_credit_lab_pair_required': _policy_bool(merged.get('two_credit_lab_pair_required')),
            'online_first_prefixes': tuple(dict.fromkeys(
                str(p).strip().upper() for p in (merged.get('online_first_prefixes') or ()) if str(p).strip()
            )),
            'section_max_total_gaps': optional_int('section_max_total_gaps'),
            'faculty_min_classes_per_day': optional_int('faculty_min_classes_per_day'),
            'count_booked_in_daily_load': _policy_bool(merged.get('count_booked_in_daily_load')),
            'adjunct_prefer_consecutive_off_days': _policy_bool(merged.get('adjunct_prefer_consecutive_off_days')),
        }

    def day_target_for(self, calendar: str) -> CalendarDayTarget | None:
        return dict(self.section_day_targets).get(calendar)

    def has_committee_rules(self) -> bool:
        """True when any of the Spring 2027 committee rules is switched on."""
        return bool(
            self.faculty_min_days_off is not None
            or self.faculty_consecutive_off_days
            or self.light_load_extra_day_off
            or self.adjunct_day_limits is not None
            or self.adjunct_two_classes_consecutive
            or self.adjunct_max_gap is not None
            or self.section_day_targets
            or self.never_single_class_day
            or self.friday_layout
            or self.double_theory_lab_layout != 'off'
            or self.two_credit_lab_pair_required
            or self.green_slots_mode == 'first'
            or self.section_max_total_gaps is not None
            or self.faculty_min_classes_per_day is not None
            or self.adjunct_prefer_consecutive_off_days
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            'schema_version': self.schema_version,
            'default_section_weekend': list(self.default_section_weekend),
            'section_weekend_overrides': [o.to_dict() for o in self.section_weekend_overrides],
            'batch_max_off_day_spread': self.batch_max_off_day_spread,
            'max_section_internal_gap': self.max_section_internal_gap,
            'faculty_preference_weight': self.faculty_preference_weight,
            'sust_adjunct_single_half_day': self.sust_adjunct_single_half_day,
            'sust_adjunct_max_gap': self.sust_adjunct_max_gap,
            'allow_sessional_across_break': self.allow_sessional_across_break,
            'physics_lab_course_codes': list(self.physics_lab_course_codes),
            'three_credit_theory_spread': self.three_credit_theory_spread,
            'active_room_pool': list(self.active_room_pool),
            'daily_slot_count': self.daily_slot_count,
            'allow_online_slot': self.allow_online_slot,
            'friday_no_p4': self.friday_no_p4,
            'friday_jummah_period': self.friday_jummah_period,
            'auto_resolve_undeclared_off_days': self.auto_resolve_undeclared_off_days,
            'max_faculty_classes_per_day': self.max_faculty_classes_per_day,
            'faculty_target_max_classes_per_day': self.faculty_target_max_classes_per_day,
            'section_min_classes_per_day': self.section_min_classes_per_day,
            'section_target_max_classes_per_day': self.section_target_max_classes_per_day,
            'section_hard_max_classes_per_day': self.section_hard_max_classes_per_day,
            'friday_load_penalty_weight': self.friday_load_penalty_weight,
            'allow_theory_in_cse_labs': self.allow_theory_in_cse_labs,
            'consecutive_theory_course_codes': list(self.consecutive_theory_course_codes),
            'faculty_min_days_off': self.faculty_min_days_off,
            'faculty_consecutive_off_days': self.faculty_consecutive_off_days,
            'light_load_extra_day_off': self.light_load_extra_day_off,
            'light_load_max_classes': self.light_load_max_classes,
            'adjunct_day_limits': self.adjunct_day_limits.to_dict() if self.adjunct_day_limits else None,
            'adjunct_two_classes_consecutive': self.adjunct_two_classes_consecutive,
            'adjunct_max_gap': self.adjunct_max_gap,
            'adjunct_preferred_gap': self.adjunct_preferred_gap,
            'green_slots_mode': self.green_slots_mode,
            'section_day_targets': {name: target.to_dict() for name, target in self.section_day_targets},
            'never_single_class_day': self.never_single_class_day,
            'friday_layout': self.friday_layout,
            'friday_preferred_max_classes': self.friday_preferred_max_classes,
            'friday_max_classes': self.friday_max_classes,
            'double_theory_lab_layout': self.double_theory_lab_layout,
            'two_credit_lab_pair_required': self.two_credit_lab_pair_required,
            'online_first_prefixes': list(self.online_first_prefixes),
            'section_max_total_gaps': self.section_max_total_gaps,
            'faculty_min_classes_per_day': self.faculty_min_classes_per_day,
            'count_booked_in_daily_load': self.count_booked_in_daily_load,
            'adjunct_prefer_consecutive_off_days': self.adjunct_prefer_consecutive_off_days,
        }

    def policy_hash(self) -> str:
        canonical = json.dumps(self.to_dict(), sort_keys=True, separators=(',', ':'))
        return hashlib.sha256(canonical.encode('utf-8')).hexdigest()


@dataclass(frozen=True)
class PolicySnapshot(_Record):
    schema_version: int
    policy_revision_id: str
    scope_id: str
    term_id: str
    resource_revision: int
    teaching_dates: tuple[date, ...]
    committee_policy: CommitteePolicySnapshot | None = None

    def __post_init__(self):
        _dates(self.teaching_dates)
        if self.schema_version != 1 or self.resource_revision < 1:
            raise ValueError('Unsupported policy version/revision')
        for name in ('policy_revision_id', 'scope_id', 'term_id'):
            value = getattr(self, name)
            if not isinstance(value, str) or str(UUID(value)) != value:
                raise ValueError(f'{name} must be a canonical UUID')

    def to_map(self):
        out = {
            'schema_version': self.schema_version,
            'policy_revision_id': self.policy_revision_id,
            'scope_id': self.scope_id,
            'term_id': self.term_id,
            'resource_revision': self.resource_revision,
            'teaching_dates': [_write(d) for d in self.teaching_dates],
        }
        if self.committee_policy is not None:
            out['committee_policy'] = self.committee_policy.to_dict()
        return out

    @classmethod
    def from_map(cls, data):
        if not isinstance(data, dict):
            raise ValueError('PolicySnapshot must be a JSON object')
        allowed = {'schema_version', 'policy_revision_id', 'scope_id', 'term_id', 'resource_revision', 'teaching_dates', 'committee_policy'}
        if not set(data) <= allowed:
            raise ValueError('PolicySnapshot: unknown fields')
        required = allowed - {'committee_policy'}
        if not required <= set(data):
            raise ValueError('PolicySnapshot: missing fields')
        cp = data.get('committee_policy')
        return cls(
            schema_version=_read(data['schema_version'], int),
            policy_revision_id=_read(data['policy_revision_id'], str),
            scope_id=_read(data['scope_id'], str),
            term_id=_read(data['term_id'], str),
            resource_revision=_read(data['resource_revision'], int),
            teaching_dates=_read(data['teaching_dates'], tuple[date, ...]),
            committee_policy=CommitteePolicySnapshot.from_dict(cp) if cp is not None else None,
        )

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> 'PolicySnapshot':
        return cls.from_map(data)

    def to_dict(self) -> dict[str, Any]:
        return self.to_map()

    def policy_hash(self) -> str:
        canonical = json.dumps(self.to_dict(), sort_keys=True, separators=(',', ':'))
        return hashlib.sha256(canonical.encode('utf-8')).hexdigest()


@dataclass(frozen=True)
class ValidationIssue(_Record):
    rule_id: str
    severity: str
    message: str
    offering_ids: tuple[str, ...]
    resource_ids: tuple[str, ...]
    source_refs: tuple[SourceRef, ...]

    def __post_init__(self):
        super().__post_init__()
        if self.severity not in ('error', 'warning'):
            raise ValueError('Unknown issue severity')


@dataclass(frozen=True)
class ValidationReport(_Record):
    schema_version: int
    input_revision_id: str
    policy_revision_id: str
    resource_revision: int
    issues: tuple[ValidationIssue, ...]

    def __post_init__(self):
        super().__post_init__()
        if self.schema_version != 1 or self.resource_revision < 1:
            raise ValueError('Unsupported report version/revision')

    @property
    def ok(self):
        return not any(issue.severity == 'error' for issue in self.issues)


@dataclass(frozen=True)
class NormalizedInput(_Record):
    schema_version: int
    input_revision_id: str
    scope_id: str
    term_id: str
    policy_revision_id: str
    resource_revision: int
    timezone: str
    teaching_dates: tuple[date, ...]
    offerings: tuple[Offering, ...]
    faculty: tuple[Faculty, ...]
    rooms: tuple[Room, ...]
    external_reservations: tuple[Assignment, ...]
    approved_exclusions: tuple[ApprovedExclusion, ...]

    def __post_init__(self):
        super().__post_init__()
        _dates(self.teaching_dates)
        if self.schema_version != 1 or self.resource_revision < 1:
            raise ValueError('Unsupported input version/revision')
        faculty = {v.id for v in self.faculty}
        rooms = {v.id for v in self.rooms}
        offerings = {v.id for v in self.offerings}
        for values in (self.faculty, self.rooms, self.offerings):
            if len({v.id for v in values}) != len(values):
                raise ValueError('Duplicate resource identity')
        for offering in self.offerings:
            if not set(offering.room_criteria.eligible_room_ids) <= rooms:
                raise ValueError('Unknown room identity')
            for teacher in offering.teacher_assignments:
                if teacher.faculty_id not in faculty or not set(teacher.effective_dates) <= set(self.teaching_dates):
                    raise ValueError('Unknown teacher identity or teaching date')
        for reservation in self.external_reservations:
            if (not set(reservation.faculty_ids) <= faculty or
                (reservation.room_id is not None and reservation.room_id not in rooms)):
                raise ValueError('Unknown external reservation resource')
        if any(v.offering_id not in offerings for v in self.approved_exclusions):
            raise ValueError('Unknown excluded offering')

