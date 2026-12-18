"""Canonical scheduling rule registry (single source of truth).

Every enforced scheduling, ingest, preflight, validation, room, faculty, section
and governance rule has exactly one entry here, identified by a domain-prefixed
code (``FAC-04``). ``apps/web/src/core/rules/ruleRegistry.generated.ts`` and
``test/fixtures/scheduling_rule_registry_v1.json`` are generated from this module
by ``engine/tools/sync_rule_registry.py``; parity tests on both sides fail when
they drift, or when the engine emits a key that is not registered here.

Contract notes:

* IDs are permanent. Retire a rule with ``status="deprecated"``; never reuse its ID.
* Wire compatibility: JSON violation keys and the ``rule`` field of conflict
  payloads keep their historical values. Canonical IDs travel next to them as
  ``rule_id``; see ``rule_reference``.
* This module is metadata only. It must never influence solver behaviour.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Iterable, Mapping

REGISTRY_SCHEMA_VERSION = 1
RULE_ID_PATTERN = re.compile(r"^(CAL|SEC|FAC|CRS|RM|ING|GOV)-\d{2}$")
ENFORCEMENT_KINDS = ("hard", "soft", "hybrid", "gate", "ingest")
RULE_STATUSES = ("active", "deprecated")

ROUTE_SETTINGS = "/admin/timetable/settings"
ROUTE_FACULTY = "/admin/timetable/faculty"
ROUTE_ROOMS = "/admin/timetable/rooms"
ROUTE_COURSES = "/admin/timetable/courses"
ROUTE_BATCHES = "/admin/timetable/batches"
ROUTE_ASSIGNMENTS = "/admin/timetable/course-assignments"
ROUTE_ROUTINE = "/admin/routine"
ROUTE_SCHEDULING = "/admin/scheduling"


@dataclass(frozen=True)
class RuleDomain:
    prefix: str
    title: str
    description: str


@dataclass(frozen=True)
class RuleEntry:
    id: str
    title: str
    short_label: str
    enforcement: str
    summary: str
    legacy_ids: tuple[str, ...] = ()
    status: str = "active"
    configurable_at: tuple[str, ...] = ()
    preflight_check_ids: tuple[str, ...] = ()
    conflict_codes: tuple[str, ...] = ()
    # Violation counter key -> human-readable label.
    violation_labels: Mapping[str, str] = field(default_factory=dict)
    soft_metric_keys: tuple[str, ...] = ()
    db_targets: tuple[str, ...] = ()

    @property
    def domain(self) -> str:
        return self.id.split("-", 1)[0]

    @property
    def violation_keys(self) -> tuple[str, ...]:
        return tuple(self.violation_labels)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "domain": self.domain,
            "title": self.title,
            "short_label": self.short_label,
            "legacy_ids": list(self.legacy_ids),
            "enforcement": self.enforcement,
            "status": self.status,
            "summary": self.summary,
            "configurable_at": list(self.configurable_at),
            "preflight_check_ids": list(self.preflight_check_ids),
            "conflict_codes": list(self.conflict_codes),
            "violation_keys": list(self.violation_keys),
            "violation_labels": dict(self.violation_labels),
            "soft_metric_keys": list(self.soft_metric_keys),
            "db_targets": list(self.db_targets),
        }


DOMAINS: tuple[RuleDomain, ...] = (
    RuleDomain("CAL", "Calendar, Time Grid & Breaks",
               "Daily periods, midday break, Friday Jummah, and online or late slot use."),
    RuleDomain("SEC", "Section & Cohort Schedules",
               "Section weekends, batch fairness, gaps, and daily class load."),
    RuleDomain("FAC", "Faculty Availability & Workload",
               "Off-days, availability windows, preferences, and daily teaching load."),
    RuleDomain("CRS", "Courses, Credits & Assignments",
               "Weekly class counts by credit, meeting patterns, and who teaches which section."),
    RuleDomain("RM", "Rooms, Lab Pools & Capacity",
               "Room pools, shared lab windows, availability, and seating capacity."),
    RuleDomain("ING", "Distribution & Workbook Ingestion",
               "Source workbook integrity, row exclusions, and upload safety."),
    RuleDomain("GOV", "Core Integrity, Diagnostics & Publication",
               "Clash-free placement, clear solver outcomes, and publish safeguards."),
)


RULES: tuple[RuleEntry, ...] = (
    # ── CAL ────────────────────────────────────────────────────────────────
    RuleEntry(
        id="CAL-01",
        title="Daily Period Grid",
        short_label="Daily Period Grid",
        legacy_ids=("R15",),
        enforcement="hard",
        summary="Each day runs 6 or 7 regular on-campus periods with forward, non-overlapping clock times. Classes may only use configured days and periods.",
        configurable_at=(ROUTE_SETTINGS, ROUTE_SCHEDULING),
        preflight_check_ids=("r15-period-grid",),
        conflict_codes=("no_usable_periods",),
        violation_labels={
            "invalid_time_slots": "Invalid Time Slots",
            "invalid_days": "Invalid Days",
        },
        db_targets=("timetable_settings.periods", "timetable_settings.working_days",
                    "timetable_settings.excluded_periods"),
    ),
    RuleEntry(
        id="CAL-02",
        title="Midday Break Detection",
        short_label="Midday Break",
        legacy_ids=("R15",),
        enforcement="hard",
        summary="The midday break is the largest gap of at least 15 minutes between regular periods, unless set explicitly. Back-to-back class pairs are judged against this break.",
        configurable_at=(ROUTE_SETTINGS,),
        db_targets=("timetable_settings.periods",),
    ),
    RuleEntry(
        id="CAL-03",
        title="Friday Jummah & Blocked Periods",
        short_label="Friday Jummah Block",
        legacy_ids=("R15",),
        enforcement="hard",
        summary="No class may use the configured Friday Jummah period or any other blocked period.",
        configurable_at=(ROUTE_SETTINGS,),
        preflight_check_ids=("r15-friday-jummah",),
        violation_labels={"blocked_period_violations": "Blocked Period Violations"},
        db_targets=("timetable_settings.friday_jummah_period", "timetable_settings.friday_no_p4",
                    "timetable_settings.blocked_periods"),
    ),
    RuleEntry(
        id="CAL-04",
        title="Friday Load Minimization",
        short_label="Friday Load",
        enforcement="soft",
        summary="Friday classes are discouraged but allowed when the week needs them. A weight of 0 turns the preference off.",
        configurable_at=(ROUTE_SETTINGS,),
        soft_metric_keys=("friday_classes",),
        db_targets=("timetable_settings.weights",),
    ),
    RuleEntry(
        id="CAL-05",
        title="Daytime First, Online Last Resort",
        short_label="Online Last Resort",
        enforcement="hybrid",
        summary="Online classes are off unless switched on in Timetable Settings. When on, only classes that cannot fit in any room go online, the configured courses first. Labs are never online.",
        configurable_at=(ROUTE_SETTINGS,),
        violation_labels={"online_session_violations": "Online Class Violations"},
        soft_metric_keys=("online_last_resort",),
        db_targets=("timetable_settings.online_periods", "timetable_settings.allow_online_periods",
                    "timetable_settings.weights"),
    ),
    RuleEntry(
        id="CAL-06",
        title="Late-Slot Avoidance",
        short_label="Late Slots",
        enforcement="soft",
        summary="Classes in the last period of the day are discouraged.",
        configurable_at=(ROUTE_SETTINGS,),
        db_targets=("timetable_settings.weights",),
    ),
    RuleEntry(
        id="CAL-07",
        title="Friday Class Arrangement",
        short_label="Friday Arrangement",
        enforcement="hard",
        summary="When on, a section's Friday classes are all before the saved Jummah slot or all after it, never on both sides, however many there are. Four classes is the preferred limit and five the last resort; a side with fewer slots holds fewer.",
        configurable_at=(ROUTE_SCHEDULING,),
        conflict_codes=("friday_class_limit",),
        violation_labels={"friday_layout_violations": "Friday Arrangement Violations"},
        db_targets=("policy_snapshots.policy_payload",),
    ),
    # ── SEC ────────────────────────────────────────────────────────────────
    RuleEntry(
        id="SEC-01",
        title="Consecutive Two-Day Section Weekend",
        short_label="Section Weekend",
        legacy_ids=("R1", "D1"),
        enforcement="hybrid",
        summary="Every section gets two consecutive class-free days. The default weekend is preferred; a section override is enforced.",
        configurable_at=(ROUTE_BATCHES, ROUTE_SCHEDULING),
        preflight_check_ids=("r1-section-weekends",),
        conflict_codes=("invalid_section_weekend", "section_slot_deficit"),
        violation_labels={"r1_section_weekend_violations": "Section Weekend Violations"},
        db_targets=("section_policies.weekend_override_days", "policy_snapshots.default_section_weekend"),
    ),
    RuleEntry(
        id="SEC-02",
        title="Batch Off-Day Fairness",
        short_label="Batch Fairness",
        legacy_ids=("R2", "D1"),
        enforcement="hard",
        summary="Weekly off-days of sections in the same batch may differ by no more than the configured spread (default 1).",
        configurable_at=(ROUTE_SCHEDULING,),
        violation_labels={"r2_batch_fairness_violations": "Batch Off-Day Fairness Violations"},
        db_targets=("policy_snapshots.batch_max_off_day_spread",),
    ),
    RuleEntry(
        id="SEC-03",
        title="Section Gap Limit",
        short_label="Section Gaps",
        legacy_ids=("R3",),
        enforcement="hybrid",
        summary="A section never waits longer than the configured number of empty slots in a row between two classes (committee default 1, never more than 2). Shorter gaps are discouraged. The total for the day is SEC-11.",
        configurable_at=(ROUTE_SCHEDULING,),
        violation_labels={"r3_section_gap_violations": "Section Internal Gap Violations"},
        soft_metric_keys=("r3_single_slot_holes", "section_max_internal_gap"),
        db_targets=("policy_snapshots.max_section_internal_gap",),
    ),
    RuleEntry(
        id="SEC-04",
        title="Section Daily Class Load",
        short_label="Section Daily Load",
        legacy_ids=("SECTION_DAILY_CAP",),
        enforcement="hybrid",
        summary="On a teaching day a section has at least 2 classes, 2–5 as the target, and never more than 6. With the strict setting no section ever has a single-class day, except a retake section with one course. Days that start in the first period or end in the last are preferred, except a two-class day in the last two slots (SEC-09).",
        configurable_at=(ROUTE_SCHEDULING,),
        conflict_codes=("section_daily_cap_exceeded",),
        violation_labels={
            "section_daily_cap_violations": "Section Daily Maximum Violations",
            "section_min_daily_violations": "Section Daily Minimum Violations",
            "section_daily_span_violations": "Section Daily Span Violations",
        },
        soft_metric_keys=("section_daily_classes",),
        db_targets=("policy_snapshots.policy_payload",),
    ),
    RuleEntry(
        id="SEC-05",
        title="Cohort Day Compactness",
        short_label="Cohort Compactness",
        enforcement="soft",
        summary="Each extra day a section has classes is discouraged, so classes group into fewer days.",
        configurable_at=(ROUTE_SETTINGS,),
        db_targets=("timetable_settings.weights",),
    ),
    RuleEntry(
        id="SEC-06",
        title="Classes for Other Departments",
        short_label="Other Departments",
        enforcement="hard",
        summary="Classes our teachers take for other departments are left out of the routine by default. When switched on they are scheduled, but only in rooms set aside for other departments, never in ours.",
        configurable_at=(ROUTE_SETTINGS, ROUTE_ROUTINE, ROUTE_ROOMS),
        conflict_codes=(
            "other_department_no_room",
            "other_department_room_shortage",
            "other_department_classes_left_out",
        ),
        violation_labels={"other_department_room_violations": "Other Departments' Room Violations"},
        db_targets=("timetable_settings.schedule_external_cohorts",),
    ),
    RuleEntry(
        id="SEC-07",
        title="Weekly Class Days by Calendar",
        short_label="Weekly Class Days",
        enforcement="hybrid",
        summary="Bi-semester and tri-semester sections each have a target and a maximum number of class days a week. The target is preferred; the maximum is never exceeded.",
        configurable_at=(ROUTE_SCHEDULING, ROUTE_BATCHES),
        conflict_codes=("section_week_over_capacity",),
        violation_labels={"section_weekly_day_violations": "Weekly Class Day Violations"},
        soft_metric_keys=("sections_over_day_target",),
        db_targets=("policy_snapshots.policy_payload", "section_policies.calendar_system"),
    ),
    RuleEntry(
        id="SEC-08",
        title="Section Days to Avoid",
        short_label="Days to Avoid",
        enforcement="soft",
        summary="Listed sections get no class on the days they should avoid. If that is impossible, sections are used in the configured order, and sections without an order come last. A day that must stay free belongs in SEC-10 instead.",
        configurable_at=(ROUTE_BATCHES,),
        soft_metric_keys=("avoided_day_classes",),
        db_targets=("section_policies.avoid_days", "section_policies.avoid_day_rank"),
    ),
    RuleEntry(
        id="SEC-09",
        title="Two-Class Days",
        short_label="Two-Class Days",
        enforcement="hard",
        summary="When a section has exactly two classes on a day, they are not the last two slots of the day. Always on. Fridays follow CAL-07 instead.",
        violation_labels={"section_closing_pair_violations": "Two-Class Day Violations"},
    ),
    RuleEntry(
        id="SEC-10",
        title="Required Section Days Off",
        short_label="Required Days Off",
        enforcement="hard",
        summary="A section has no class at all on its required days off. Unlike a day to avoid, this is never given up.",
        configurable_at=(ROUTE_BATCHES,),
        violation_labels={"section_required_day_off_violations": "Required Day Off Violations"},
        db_targets=("section_policies.required_off_days",),
    ),
    RuleEntry(
        id="SEC-11",
        title="Total Gaps in a Section's Day",
        short_label="Total Gaps a Day",
        enforcement="hard",
        summary="All empty slots between a section's first and last class of a day, added up, never exceed the configured number (committee default 1). The midday break is not a slot and not a gap. Empty slots in a row are limited separately by SEC-03.",
        configurable_at=(ROUTE_SCHEDULING,),
        violation_labels={"section_total_gap_violations": "Total Gap Violations"},
        db_targets=("policy_snapshots.policy_payload",),
    ),
    # ── FAC ────────────────────────────────────────────────────────────────
    RuleEntry(
        id="FAC-01",
        title="Faculty Booked & External Slots",
        short_label="Booked Slots",
        legacy_ids=("R4",),
        enforcement="hard",
        summary="No class may overlap a slot where the teacher is already committed elsewhere.",
        configurable_at=(ROUTE_FACULTY,),
        preflight_check_ids=("r4-external-overlap",),
        violation_labels={"r4_external_block_violations": "External Block Violations"},
        db_targets=("timetable_faculty.external_blocked_slots",),
    ),
    RuleEntry(
        id="FAC-02",
        title="Guest & External Faculty Availability",
        short_label="Guest Availability",
        legacy_ids=("R5",),
        enforcement="hard",
        summary="Teachers with declared available slots teach only inside them. A guest, marked on the Faculty page, is never placed outside their own slots. For a guest who gave none, Settings decide whether to wait for them or treat the guest as free.",
        configurable_at=(ROUTE_FACULTY, ROUTE_SETTINGS, ROUTE_ROUTINE),
        preflight_check_ids=("r5-guest-availability",),
        conflict_codes=("guest_missing_availability",),
        violation_labels={"r5_guest_availability_violations": "Guest Availability Violations"},
        db_targets=("timetable_faculty.available_slots", "timetable_faculty.pending_availability_mode",
                    "timetable_settings.guest_pending_availability_mode"),
    ),
    RuleEntry(
        id="FAC-03",
        title="Adjunct Teaching-Day Limits",
        short_label="Adjunct Day Limits",
        legacy_ids=("R6", "D4"),
        enforcement="hybrid",
        summary="The number of section assignments an adjunct has sets the most days they come in a week. One course in three sections is three assignments, however many classes it has. The limits and whether they are mandatory are on the Committee Rules page.",
        configurable_at=(ROUTE_FACULTY, ROUTE_SCHEDULING),
        preflight_check_ids=("r6-r9-adjunct-bands",),
        conflict_codes=("adjunct_no_teachable_days", "teacher_type_unconfirmed"),
        violation_labels={"r6_adjunct_band_violations": "Adjunct Day-Band Violations"},
        soft_metric_keys=("r6_adjunct_workload", "adjunct_day_limits", "adjunct_days_over_preferred"),
        db_targets=("timetable_faculty.employment_type", "timetable_faculty.employment_type_confirmed",
                    "policy_snapshots.policy_payload"),
    ),
    RuleEntry(
        id="FAC-04",
        title="Permanent Faculty Off-Days",
        short_label="Permanent Off-Days",
        legacy_ids=("R7", "D3"),
        enforcement="hybrid",
        summary="Permanent faculty have 2 weekly off-days, or 3 when explicitly authorized. With Hybrid Resolution on, 0 or 1 declared off-days are completed to 2 automatically.",
        configurable_at=(ROUTE_FACULTY, ROUTE_SCHEDULING),
        preflight_check_ids=("r7-permanent-offdays",),
        conflict_codes=("permanent_invalid_off_days", "teacher_slot_deficit", "empty_session_domain"),
        violation_labels={
            "r7_permanent_offday_violations": "Permanent Faculty Off-Day Violations",
            "dayoff_violations": "Day-Off Violations",
        },
        soft_metric_keys=("resolved_faculty_off_days",),
        db_targets=("timetable_faculty.off_days", "timetable_faculty.allow_three_off_days",
                    "policy_snapshots.policy_payload"),
    ),
    RuleEntry(
        id="FAC-05",
        title="Faculty Preferred & Avoided Slots",
        short_label="Preferred & Avoided Slots",
        legacy_ids=("R8",),
        enforcement="hybrid",
        summary="Preferred (green) slots are filled first. Other slots are used only for classes proven not to fit in them, never because time ran out. Guests and teachers set to \"Only these slots\" are never placed elsewhere. Avoided slots are discouraged.",
        configurable_at=(ROUTE_FACULTY, ROUTE_SCHEDULING),
        preflight_check_ids=("r8-strict-preferred-empty",),
        conflict_codes=("too_few_slots_for_course", "own_slots_too_few", "preferred_slots_overflow"),
        violation_labels={
            "r8_strict_window_violations": "Strict Faculty Window Violations",
            "preferred_slot_violations": "Preferred Slot Violations",
        },
        soft_metric_keys=("r8_faculty_preferences", "preferred_slot_overflow"),
        db_targets=("timetable_faculty.preferred_slots", "timetable_faculty.preferred_slots_mode",
                    "timetable_faculty.avoided_slots"),
    ),
    RuleEntry(
        id="FAC-06",
        title="SUST Adjunct Compactness",
        short_label="SUST Compactness",
        legacy_ids=("R9",),
        enforcement="hybrid",
        summary="Travelling SUST adjuncts never wait longer than the configured gap between classes (default 2 periods), and their classes stay on one side of the break where possible.",
        configurable_at=(ROUTE_FACULTY, ROUTE_SCHEDULING),
        violation_labels={"r9_sust_gap_violations": "SUST Adjunct Gap Violations"},
        soft_metric_keys=("r9_sust_compactness",),
        db_targets=("timetable_faculty.is_sust_adjunct", "policy_snapshots.policy_payload"),
    ),
    RuleEntry(
        id="FAC-07",
        title="Faculty Daily Class Load",
        short_label="Faculty Daily Load",
        legacy_ids=("FACULTY_DAILY_CAP",),
        enforcement="hybrid",
        summary="On a teaching day a teacher has at least the configured number of classes (committee default 2) and at most 5, with 4 or fewer as the target. A lower maximum can be set for one teacher. Days with no classes are allowed. Only a teacher whose own week makes the minimum impossible is exempt. Booked slots count toward both limits when that is switched on.",
        configurable_at=(ROUTE_FACULTY, ROUTE_SCHEDULING),
        conflict_codes=("faculty_daily_cap_exceeded", "short_teaching_day_allowed"),
        violation_labels={
            "faculty_daily_cap_violations": "Faculty Daily Maximum Violations",
            "faculty_daily_min_violations": "Faculty Daily Minimum Violations",
        },
        soft_metric_keys=("max_faculty_daily_classes", "short_teaching_days_allowed"),
        db_targets=("timetable_faculty.max_classes_per_day", "policy_snapshots.policy_payload"),
    ),
    RuleEntry(
        id="FAC-08",
        title="Contractual Faculty Mode",
        short_label="Contractual Faculty",
        enforcement="hard",
        summary="Contractual faculty are exempt from the permanent off-day count and the guest empty-availability block, but need at least one day they can teach.",
        configurable_at=(ROUTE_FACULTY,),
        conflict_codes=("contractual_no_teachable_days",),
        db_targets=("timetable_faculty.employment_type",),
    ),
    RuleEntry(
        id="FAC-09",
        title="Weekly Days Off for Every Teacher",
        short_label="Teacher Days Off",
        enforcement="hybrid",
        summary="Every teacher gets the configured number of days off each week, declared or not. Permanent and contractual teachers with a light load get one more when possible.",
        configurable_at=(ROUTE_SCHEDULING,),
        conflict_codes=("teacher_week_over_capacity", "teacher_not_in_faculty_list"),
        violation_labels={"faculty_weekly_days_off_violations": "Teacher Days Off Violations"},
        soft_metric_keys=("light_load_extra_day_off",),
        db_targets=("policy_snapshots.policy_payload",),
    ),
    RuleEntry(
        id="FAC-10",
        title="Adjunct Compact Days",
        short_label="Adjunct Compact Days",
        enforcement="hybrid",
        summary="An adjunct with two classes a week teaches them back to back on one side of the break. Other adjuncts never wait longer than the configured gap, and shorter gaps are preferred.",
        configurable_at=(ROUTE_SCHEDULING,),
        violation_labels={"adjunct_compactness_violations": "Adjunct Compact Day Violations"},
        soft_metric_keys=("adjunct_days_with_wide_gap",),
        db_targets=("policy_snapshots.policy_payload",),
    ),
    RuleEntry(
        id="FAC-11",
        title="Teachers to Be Appointed",
        short_label="To Be Appointed",
        enforcement="hard",
        summary="N1, N2 and so on stand for teachers who are not appointed yet. Each is a separate person with the adjunct rules, so their classes never clash. The classes are handed over on Course Assignments once someone is appointed.",
        configurable_at=(ROUTE_ASSIGNMENTS, ROUTE_FACULTY),
        conflict_codes=("teachers_to_be_appointed",),
        db_targets=("timetable_faculty.to_be_appointed",),
    ),
    RuleEntry(
        id="FAC-12",
        title="Adjunct Days Off Together",
        short_label="Adjunct Days Off Together",
        enforcement="soft",
        summary="When on, an adjunct's days off are placed next to each other where possible. It never blocks a routine. Off by default.",
        configurable_at=(ROUTE_SCHEDULING,),
        soft_metric_keys=("adjuncts_with_split_days_off",),
        db_targets=("policy_snapshots.policy_payload",),
    ),
    RuleEntry(
        id="FAC-13",
        title="Full-Time Days Off in a Row",
        short_label="Days Off in a Row",
        enforcement="hard",
        summary="Every full-time and contractual teacher gets at least two days off in a row each week. Saturday and Sunday count as next to each other. Days chosen on the Faculty page are kept; for everyone else the solver picks the pair that suits the routine best. Adjuncts and guests are not covered.",
        configurable_at=(ROUTE_SCHEDULING, ROUTE_FACULTY),
        conflict_codes=("no_days_off_in_a_row",),
        violation_labels={"faculty_consecutive_days_off_violations": "Days Off in a Row Violations"},
        db_targets=("policy_snapshots.policy_payload", "timetable_faculty.off_days"),
    ),
    # ── CRS ────────────────────────────────────────────────────────────────
    RuleEntry(
        id="CRS-01",
        title="Sessional Weekly Classes & 2+1 Pattern",
        short_label="Sessional Pattern",
        legacy_ids=("R12", "D5"),
        enforcement="hybrid",
        summary="Labs meet by credit, from the Classes per week table in Settings (1 cr: 1, 1.5 cr: 2, 2 cr: 3). A 2-credit lab has one back-to-back pair in the same lab and its third class on another day. The pair crosses the midday break only when authorized, and can be set as mandatory.",
        configurable_at=(ROUTE_COURSES, ROUTE_SCHEDULING),
        preflight_check_ids=("r12-d5-break-crossing",),
        violation_labels={"r12_sessional_pattern_violations": "Sessional Break & Pattern Violations"},
        soft_metric_keys=("r12_sessional_pairs",),
        db_targets=("catalog_courses.credit", "catalog_courses.default_weekly_sessions",
                    "policy_snapshots.allow_sessional_across_break"),
    ),
    RuleEntry(
        id="CRS-02",
        title="Theory Credit Pattern & Low-Credit Blocks",
        short_label="Theory Slot Pattern",
        legacy_ids=("R13", "D2"),
        enforcement="hard",
        summary="Theory meets by credit, from the Classes per week table in Settings (3 cr: 2 on different days, 2 cr: 1). A course set to two in a row gets 2 consecutive slots in one room, and so does 2-credit CSE theory when the table gives it 2.",
        configurable_at=(ROUTE_SETTINGS, ROUTE_COURSES, ROUTE_ROUTINE),
        conflict_codes=("r13_no_consecutive_slot_pair",),
        violation_labels={"r13_low_credit_theory_violations": "Low-Credit Theory Block Violations"},
        db_targets=("timetable_settings.classes_per_week", "catalog_courses.theory_slot_mode"),
    ),
    RuleEntry(
        id="CRS-03",
        title="One Class of a Course per Day",
        short_label="Same-Day Ban",
        enforcement="hybrid",
        summary="A course meets a section at most once a day, except where a lab pair, a consecutive theory block, or an explicit exemption allows it.",
        configurable_at=(ROUTE_SETTINGS,),
        violation_labels={"same_day_sessions": "Same-Day Sessions"},
        db_targets=("timetable_settings.weights",),
    ),
    RuleEntry(
        id="CRS-04",
        title="Lab Next to Its Theory Class",
        short_label="Lab–Theory Adjacency",
        enforcement="hybrid",
        summary="A lab is placed on the same day as, and directly beside, its matching theory class, without the break in between.",
        violation_labels={"lab_theory_violations": "Lab–Theory Adjacency Violations"},
    ),
    RuleEntry(
        id="CRS-05",
        title="Course Assignments",
        short_label="Course Assignments",
        enforcement="hard",
        summary="Course Assignments decide who teaches each course in each section. The routine uses them as they are: no separate list can allow, block, add, or replace a teacher.",
        configurable_at=(ROUTE_ASSIGNMENTS,),
        db_targets=("timetable_distribution_boards.rows",),
    ),
    RuleEntry(
        id="CRS-06",
        title="Sections Without a Teacher",
        short_label="Pending Teachers",
        enforcement="hybrid",
        summary="A course in a section with no teacher yet is scheduled as pending. A teacher is never chosen automatically.",
        configurable_at=(ROUTE_ASSIGNMENTS,),
        violation_labels={"unresolved_teachers": "Unresolved Teachers"},
        soft_metric_keys=("pending_faculty_assignments",),
        db_targets=("timetable_distribution_boards.rows",),
    ),
    RuleEntry(
        id="CRS-07",
        title="Labs of a Double-Class Theory",
        short_label="Double Theory Labs",
        enforcement="hard",
        summary="For a 2-credit theory taught in two back-to-back slots, one lab class sits beside the theory and the other is on a different day. The policy sets the default and a course can differ.",
        configurable_at=(ROUTE_SCHEDULING, ROUTE_COURSES),
        violation_labels={"double_theory_lab_violations": "Double Theory Lab Violations"},
        db_targets=("policy_snapshots.policy_payload", "catalog_courses.lab_layout"),
    ),
    RuleEntry(
        id="CRS-08",
        title="Classes per Week by Course",
        short_label="Classes per Week",
        enforcement="hard",
        summary="A class count set on a course is used for every section, in place of the Classes per week table in Settings. The class-count columns of a workbook are never read.",
        configurable_at=(ROUTE_COURSES,),
        db_targets=("catalog_courses.default_weekly_sessions",),
    ),
    RuleEntry(
        id="CRS-09",
        title="Special Courses",
        short_label="Special Courses",
        enforcement="ingest",
        summary="Courses tagged Special, such as ACM practice, never go to the solver and count in no limit. They can be placed by hand in a slot where the teacher and a room are free.",
        configurable_at=(ROUTE_COURSES,),
        db_targets=("catalog_courses.is_special",),
    ),
    # ── RM ─────────────────────────────────────────────────────────────────
    RuleEntry(
        id="RM-01",
        title="Room Pools & Room Identity",
        short_label="Room Pools",
        legacy_ids=("R14",),
        enforcement="hard",
        summary="Every room belongs to one pool, such as general classroom, gallery, CSE lab, ECL lab, or Physics lab. Different names for one physical room resolve to a single room.",
        configurable_at=(ROUTE_ROOMS,),
        preflight_check_ids=("r14-baseline-pools",),
        violation_labels={"unknown_rooms": "Unknown Rooms"},
        db_targets=("timetable_rooms.room_pool_role", "timetable_rooms.is_active"),
    ),
    RuleEntry(
        id="RM-02",
        title="Course-to-Room Pool Matching",
        short_label="Course Room Pool",
        enforcement="hard",
        summary="Each course uses its matching pool. An explicit course setting wins, then the lab type, then a reading of the title and code.",
        configurable_at=(ROUTE_COURSES, ROUTE_ROUTINE),
        conflict_codes=("no_room_for_course", "weekly_room_shortage"),
        violation_labels={"lab_room_violations": "Lab Room Violations"},
        db_targets=("catalog_courses.class_type", "catalog_courses.notes"),
    ),
    RuleEntry(
        id="RM-03",
        title="Shared ECL Lab Windows",
        short_label="ECL Lab Windows",
        legacy_ids=("R10",),
        enforcement="hard",
        summary="EEE labs run only in ECL rooms, and only inside the slots EEE has released.",
        configurable_at=(ROUTE_ROOMS,),
        preflight_check_ids=("r10-ecl-windows",),
        conflict_codes=("ecl_lab_no_room", "ecl_lab_missing_windows", "ecl_lab_capacity_deficit"),
        violation_labels={"r10_ecl_window_violations": "ECL Lab Window Violations"},
        db_targets=("timetable_rooms.room_pool_role", "timetable_rooms.available_slots"),
    ),
    RuleEntry(
        id="RM-04",
        title="Physics Lab Exclusivity & Windows",
        short_label="Physics Lab",
        legacy_ids=("R11",),
        enforcement="hard",
        summary="Physics labs run only in the Physics lab, and only inside its declared slots.",
        configurable_at=(ROUTE_ROOMS, ROUTE_COURSES, ROUTE_SCHEDULING),
        preflight_check_ids=("r11-physics-lab", "r11-physics-lab-room", "r11-physics-lab-windows"),
        conflict_codes=("physics_lab_no_room", "physics_lab_missing_windows", "physics_lab_capacity_deficit"),
        violation_labels={"r11_physics_lab_violations": "Physics Lab Exclusivity Violations"},
        db_targets=("timetable_rooms.room_pool_role", "timetable_rooms.available_slots",
                    "catalog_courses.is_physics_lab", "policy_snapshots.physics_lab_course_codes"),
    ),
    RuleEntry(
        id="RM-05",
        title="Room Availability & Booked Windows",
        short_label="Room Availability",
        legacy_ids=("R14",),
        enforcement="hard",
        summary="A room is used only on its open days and slots, outside slots booked by others. Rooms without a number in their name are kept in the pool.",
        configurable_at=(ROUTE_ROOMS,),
        preflight_check_ids=("r14-nondigit-rooms",),
        conflict_codes=("cse_lab_capacity_deficit", "gallery_room_capacity_deficit",
                        "theory_room_capacity_deficit", "room_allocation_failed"),
        violation_labels={
            "r14_room_window_violations": "Room Availability Window Violations",
            "unplaced_rooms": "Unplaced Rooms (TBA)",
            "unavailable_room_assignments": "Unavailable Room Assignments",
        },
        db_targets=("timetable_rooms.available_slots", "timetable_rooms.booked_slots",
                    "timetable_rooms.unavailable_days"),
    ),
    RuleEntry(
        id="RM-06",
        title="CSE Lab Theory Overflow",
        short_label="Lab Theory Overflow",
        enforcement="hybrid",
        summary="When enabled, CSE theory may use a free CSE lab once classrooms run out. Labs always keep priority. Off by default.",
        configurable_at=(ROUTE_SETTINGS, ROUTE_ROUTINE),
        soft_metric_keys=("cse_lab_theory_overflow",),
        db_targets=("timetable_settings.allow_theory_in_cse_labs",),
    ),
    RuleEntry(
        id="RM-07",
        title="Tri-Semester Room Isolation",
        short_label="Tri-Semester Rooms",
        enforcement="hard",
        summary="Tri-semester sections use only the tri-semester room pool when one is configured. Other sections use those rooms last.",
        configurable_at=(ROUTE_ROOMS, ROUTE_BATCHES),
        violation_labels={"tri_semester_room_pool_violations": "Tri-Semester Room Pool Violations"},
        db_targets=("timetable_rooms.calendar_pool", "section_policies.calendar_system"),
    ),
    RuleEntry(
        id="RM-08",
        title="Room Capacity & Joint-Section Gallery Priority",
        short_label="Room Capacity",
        enforcement="hybrid",
        summary="Off unless Settings match rooms to student numbers; then a class never exceeds its room's known seating. Joint theory classes of unknown size use a gallery while it has room for them; single sections prefer a general classroom. A lab group larger than every lab uses the largest one and is reported.",
        configurable_at=(ROUTE_ROOMS,),
        conflict_codes=("seats_not_checked", "lab_group_over_seats"),
        violation_labels={"room_capacity_violations": "Room Capacity Violations"},
        db_targets=("timetable_rooms.capacity", "timetable_settings.match_room_sizes"),
    ),
    RuleEntry(
        id="RM-09",
        title="Fixed Course Rooms",
        short_label="Fixed Rooms",
        enforcement="hard",
        summary="A course with fixed rooms is taught only in those rooms. Without fixed rooms the normal room rules apply.",
        configurable_at=(ROUTE_COURSES,),
        conflict_codes=("fixed_room_unavailable",),
        violation_labels={"fixed_room_violations": "Fixed Room Violations"},
        db_targets=("catalog_courses.fixed_rooms",),
    ),
    RuleEntry(
        id="RM-10",
        title="Rooms Closed to a Batch",
        short_label="Rooms Closed to a Batch",
        enforcement="hard",
        summary="A room can be closed to chosen batches, separately for theory and labs. It narrows every other room rule, including the tri-semester pool.",
        configurable_at=(ROUTE_ROOMS,),
        conflict_codes=("no_room_for_batch",),
        violation_labels={"batch_room_violations": "Batch Room Violations"},
        db_targets=("timetable_rooms.excluded_batches_theory", "timetable_rooms.excluded_batches_lab"),
    ),
    RuleEntry(
        id="RM-11",
        title="Rooms Requested by a Teacher",
        short_label="Requested Rooms",
        enforcement="hard",
        summary="A teacher who asked for certain rooms teaches only there, with separate lists for theory and labs. With two teachers the room must suit both. The room must also be allowed for the course and the batch. Others may use it when it is free.",
        configurable_at=(ROUTE_FACULTY,),
        conflict_codes=("teacher_room_unavailable", "teacher_room_shortage", "teacher_room_unknown"),
        violation_labels={"teacher_room_violations": "Requested Room Violations"},
        db_targets=("timetable_faculty.required_rooms_theory", "timetable_faculty.required_rooms_lab"),
    ),
    # ── ING ────────────────────────────────────────────────────────────────
    RuleEntry(
        id="ING-01",
        title="Distribution Source Integrity",
        short_label="Source Integrity",
        legacy_ids=("CD1",),
        enforcement="ingest",
        summary="The uploaded workbook is never altered and is identified by its hash. Corrections to columns A–L are audited, and blank teachers or uncalculated formulas are flagged before solving.",
        configurable_at=(ROUTE_SCHEDULING,),
        preflight_check_ids=("cd1-pending-teachers", "cd1-distribution-complete"),
        conflict_codes=("semester_mismatch",),
        db_targets=("course_distribution_sources", "course_distribution_revisions",
                    "course_distribution_corrections"),
    ),
    RuleEntry(
        id="ING-02",
        title="Offering Consolidation & Co-Teachers",
        short_label="Offering Consolidation",
        enforcement="ingest",
        summary="Split rows for one section and course merge into one offering with all co-teachers and joint sections kept. Title, credit and department come from the Courses page.",
        configurable_at=(ROUTE_SETTINGS,),
        conflict_codes=("course_not_in_catalog",),
        violation_labels={"teacher_assignment_mismatches": "Teacher Assignment Mismatches"},
        db_targets=("routines.teacher_codes",),
    ),
    RuleEntry(
        id="ING-03",
        title="Hidden, Red & Struck-Out Row Exclusion",
        short_label="Excluded Rows",
        enforcement="ingest",
        summary="Rows that are hidden, marked red, struck out, or explicitly excluded are left out of the routine.",
    ),
    RuleEntry(
        id="ING-04",
        title="Project & Thesis Exclusion",
        short_label="Project & Thesis",
        enforcement="ingest",
        summary="Projects, theses, internships, and capstones without a timetabled class are left out of the routine.",
    ),
    RuleEntry(
        id="ING-05",
        title="Rendered Workbook Validation",
        short_label="Uploaded Routine Checks",
        enforcement="ingest",
        summary="An uploaded finished routine is checked against its own clock times for clashes and Friday Jummah overlap, with optional off-day and lab room checks.",
        configurable_at=(ROUTE_ROUTINE,),
        soft_metric_keys=("unresolved_faculty_names",),
    ),
    RuleEntry(
        id="ING-06",
        title="Upload & Request Safety Limits",
        short_label="Upload Safety",
        enforcement="gate",
        summary="Only safe .xlsx files of 15 MiB or less are accepted, without macros or encryption. Requests and simultaneous solver runs are limited.",
    ),
    # ── GOV ────────────────────────────────────────────────────────────────
    RuleEntry(
        id="GOV-01",
        title="Complete & Clash-Free Placement",
        short_label="Clash-Free Placement",
        enforcement="hard",
        summary="Every required class is placed exactly once, and no teacher, section, or room is in two classes at the same time.",
        violation_labels={
            "missing_courses": "Missing Courses",
            "under_scheduled": "Under-Scheduled",
            "over_scheduled": "Over-Scheduled",
            "unexpected_courses": "Unexpected Courses",
            "teacher_clashes": "Teacher Clashes",
            "cohort_clashes": "Cohort Clashes",
            "room_clashes": "Room Clashes",
        },
        db_targets=("routines",),
    ),
    RuleEntry(
        id="GOV-02",
        title="No Silent Relaxation & Clear Solver Outcomes",
        short_label="Solver Outcomes",
        legacy_ids=("D6", "R16"),
        enforcement="gate",
        summary="The solver never weakens a mandatory rule to produce a result. It reports the outcome and the conflicts it can identify, and committee rules are managed in the interface.",
        configurable_at=(ROUTE_SCHEDULING, ROUTE_SETTINGS),
        conflict_codes=("solver_time_limit_exhausted", "interacting_constraints_conflict",
                        "committee_rule_combination", "unknown_rule_setting"),
        db_targets=("solver_jobs", "policy_snapshots"),
    ),
    RuleEntry(
        id="GOV-03",
        title="Pre-Publish Validation Gate",
        short_label="Validation Gate",
        enforcement="gate",
        summary="A generated routine cannot be published while any blocking validation counter or committee rule violation is above zero.",
        violation_labels={"policy_violation_count": "Committee Rule Violations"},
        db_targets=("timetable_runs.validation",),
    ),
    RuleEntry(
        id="GOV-04",
        title="Archived Publication & Version Control",
        short_label="Safe Publication",
        enforcement="gate",
        summary="Publishing archives the previous routine so it can be restored, and is refused if the distribution changed in the meantime.",
        configurable_at=(ROUTE_ROUTINE,),
        db_targets=("routine_versions", "routines.is_active", "publish_routine", "restore_routine_version"),
    ),
    RuleEntry(
        id="GOV-05",
        title="Scheduling Health Score",
        short_label="Scheduling Health",
        enforcement="soft",
        summary="The dashboard score (0–100) combines clashes, unassigned rooms, capacity, daily load, and off-day advisories. It informs; it does not block publishing.",
    ),
)

# The committee-policy counters under `validation.policy_violations`. All other
# violation keys are core `_validate` counters or rendered-workbook counters.
POLICY_VIOLATION_KEYS: tuple[str, ...] = (
    "r1_section_weekend_violations",
    "r2_batch_fairness_violations",
    "r3_section_gap_violations",
    "r4_external_block_violations",
    "r5_guest_availability_violations",
    "r6_adjunct_band_violations",
    "r7_permanent_offday_violations",
    "r8_strict_window_violations",
    "r9_sust_gap_violations",
    "r10_ecl_window_violations",
    "r11_physics_lab_violations",
    "r12_sessional_pattern_violations",
    "r13_low_credit_theory_violations",
    "r14_room_window_violations",
    "faculty_daily_cap_violations",
    "section_daily_cap_violations",
    "section_min_daily_violations",
    "section_daily_span_violations",
    "tri_semester_room_pool_violations",
    "faculty_weekly_days_off_violations",
    "faculty_consecutive_days_off_violations",
    "adjunct_compactness_violations",
    "section_weekly_day_violations",
    "friday_layout_violations",
    "double_theory_lab_violations",
    "fixed_room_violations",
    "online_session_violations",
    "other_department_room_violations",
    "section_total_gap_violations",
    "section_closing_pair_violations",
    "section_required_day_off_violations",
    "faculty_daily_min_violations",
    "preferred_slot_violations",
    "batch_room_violations",
    "teacher_room_violations",
)

# Legacy IDs that were absorbed by more than one canonical rule resolve here.
LEGACY_PRIMARY_RULE: dict[str, str] = {
    "D1": "SEC-01",
    "R14": "RM-05",
    "R15": "CAL-01",
}

# Codes the engine raises for whichever faculty rule left no usable slot. The
# registry entry owning the code is the default attribution; the payload's own
# `rule_id` is authoritative.
CONTEXTUAL_CONFLICT_CODES: dict[str, tuple[str, ...]] = {
    "teacher_slot_deficit": ("FAC-01", "FAC-02", "FAC-04", "FAC-05"),
    "empty_session_domain": ("FAC-01", "FAC-02", "FAC-04", "FAC-05"),
    "teacher_week_over_capacity": ("FAC-03", "FAC-07", "FAC-09"),
    "no_room_for_course": ("RM-02", "RM-08"),
    "own_slots_too_few": ("FAC-02", "FAC-05"),
    # Names the rule whose relaxation makes the input possible again.
    "committee_rule_combination": (
        "CAL-07", "CRS-01", "CRS-04", "FAC-07", "FAC-09", "FAC-10", "GOV-02", "RM-02", "SEC-01", "SEC-02", "SEC-04",
        "SEC-07", "SEC-11",
    ),
}


def _index(pairs: Iterable[tuple[str, RuleEntry]]) -> dict[str, RuleEntry]:
    out: dict[str, RuleEntry] = {}
    for key, rule in pairs:
        if key in out:
            raise ValueError(f"{key!r} is registered by both {out[key].id} and {rule.id}.")
        out[key] = rule
    return out


_BY_ID = _index((r.id, r) for r in RULES)
_BY_VIOLATION_KEY = _index((k, r) for r in RULES for k in r.violation_keys)
_BY_CONFLICT_CODE = _index((c, r) for r in RULES for c in r.conflict_codes)
_BY_PREFLIGHT_CHECK = _index((c, r) for r in RULES for c in r.preflight_check_ids)


def get_rule(rule_id: str) -> RuleEntry:
    """Return the rule for a canonical ID. Raises KeyError for unknown IDs."""
    return _BY_ID[rule_id]


def resolve_legacy_rule(legacy_id: str) -> RuleEntry | None:
    """Resolve ``R7``, ``D3``, ``CD1``, ``FACULTY_DAILY_CAP`` or ``R7 / D3`` to its rule."""
    for token in re.split(r"[/,+]", str(legacy_id or "")):
        clean = token.strip().upper()
        if not clean:
            continue
        if clean in _BY_ID:
            return _BY_ID[clean]
        if clean in LEGACY_PRIMARY_RULE:
            return _BY_ID[LEGACY_PRIMARY_RULE[clean]]
        for rule in RULES:
            if clean in rule.legacy_ids:
                return rule
    return None


def rule_for_violation_key(key: str) -> RuleEntry | None:
    return _BY_VIOLATION_KEY.get(key)


def rule_for_conflict_code(code: str) -> RuleEntry | None:
    return _BY_CONFLICT_CODE.get(code)


def rule_for_preflight_check(check_id: str) -> RuleEntry | None:
    return _BY_PREFLIGHT_CHECK.get(check_id)


def rule_reference(rule_id: str, legacy_rule: str | None = None) -> dict[str, Any]:
    """Payload fields identifying a rule to both current and older clients."""
    rule = get_rule(rule_id)
    return {
        "rule_id": rule.id,
        "legacy_rule": legacy_rule or (rule.legacy_ids[0] if rule.legacy_ids else rule.id),
        "legacy_ids": list(rule.legacy_ids),
    }


def export_registry_snapshot() -> dict[str, Any]:
    """JSON-safe registry used by the generated web mirror and parity fixture."""
    return {
        "schema_version": REGISTRY_SCHEMA_VERSION,
        "domains": [
            {"prefix": d.prefix, "title": d.title, "description": d.description} for d in DOMAINS
        ],
        "rules": [r.to_dict() for r in RULES],
        "policy_violation_keys": list(POLICY_VIOLATION_KEYS),
        "legacy_primary_rule": dict(LEGACY_PRIMARY_RULE),
        "contextual_conflict_codes": {k: list(v) for k, v in CONTEXTUAL_CONFLICT_CODES.items()},
    }
