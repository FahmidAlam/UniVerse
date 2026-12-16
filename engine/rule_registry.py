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
ROUTE_ELIGIBILITY = "/admin/timetable/course-eligibility"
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
    RuleDomain("CRS", "Courses, Credits & Eligibility",
               "Weekly class counts by credit, meeting patterns, and who may teach what."),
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
        summary="Daytime rooms are filled before any online slot is used, and online classes are kept to a minimum. Labs are never placed online.",
        configurable_at=(ROUTE_SETTINGS, ROUTE_SCHEDULING),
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
        summary="A section never waits longer than the configured number of consecutive empty periods between classes (committee default 1, never more than 2). Shorter gaps are discouraged.",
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
        summary="On a teaching day a section has at least 2 classes whenever that is reachable, 2–5 as the target, and never more than 6. Days that start in the first period or end in the last are preferred.",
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
        title="External & Retake Cohort Scheduling",
        short_label="External & Retake Cohorts",
        enforcement="hard",
        summary="Non-numeric and retake cohorts either only reserve the teacher's time (default) or are fully scheduled with slots and rooms.",
        configurable_at=(ROUTE_SETTINGS, ROUTE_ROUTINE),
        db_targets=("timetable_settings.schedule_external_cohorts",),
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
        summary="Faculty with declared available slots teach only inside them. Guest faculty with none declared are either blocked (default) or open until declared, as configured.",
        configurable_at=(ROUTE_FACULTY, ROUTE_SETTINGS, ROUTE_ROUTINE),
        preflight_check_ids=("r5-guest-availability",),
        conflict_codes=("guest_missing_availability",),
        violation_labels={"r5_guest_availability_violations": "Guest Availability Violations"},
        db_targets=("timetable_faculty.available_slots", "timetable_faculty.pending_availability_mode",
                    "timetable_settings.guest_pending_availability_mode"),
    ),
    RuleEntry(
        id="FAC-03",
        title="Adjunct Teaching-Day Bands",
        short_label="Adjunct Day Bands",
        legacy_ids=("R6", "D4"),
        enforcement="hybrid",
        summary="Adjunct teaching days scale with distinct courses: 2 courses in 1–2 days, 3 in 3–4 days, 4 or more in 4–5 days. A strong preference by default; mandatory in strict mode.",
        configurable_at=(ROUTE_FACULTY,),
        preflight_check_ids=("r6-r9-adjunct-bands",),
        conflict_codes=("adjunct_no_teachable_days",),
        violation_labels={"r6_adjunct_band_violations": "Adjunct Day-Band Violations"},
        soft_metric_keys=("r6_adjunct_workload",),
        db_targets=("timetable_faculty.employment_type", "policy_snapshots.policy_payload"),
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
        summary="Preferred slots are favoured in soft mode and become the only allowed slots in strict mode. Avoided slots are discouraged.",
        configurable_at=(ROUTE_FACULTY, ROUTE_SCHEDULING),
        preflight_check_ids=("r8-strict-preferred-empty",),
        violation_labels={"r8_strict_window_violations": "Strict Faculty Window Violations"},
        soft_metric_keys=("r8_faculty_preferences",),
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
        summary="A teacher has at most 5 classes a day, with 4 or fewer as the target. Days with no classes are allowed.",
        conflict_codes=("faculty_daily_cap_exceeded",),
        violation_labels={"faculty_daily_cap_violations": "Faculty Daily Maximum Violations"},
        soft_metric_keys=("max_faculty_daily_classes",),
        db_targets=("policy_snapshots.policy_payload",),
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
    # ── CRS ────────────────────────────────────────────────────────────────
    RuleEntry(
        id="CRS-01",
        title="Sessional Weekly Classes & 2+1 Pattern",
        short_label="Sessional Pattern",
        legacy_ids=("R12", "D5"),
        enforcement="hybrid",
        summary="Labs meet by credit: 1.0 cr -> 1/wk, 1.5 cr -> 2/wk, 2.0 cr -> 3/wk. A 2-credit lab may have one back-to-back pair, which crosses the midday break only when authorized.",
        configurable_at=(ROUTE_COURSES, ROUTE_SCHEDULING),
        preflight_check_ids=("r12-d5-break-crossing",),
        conflict_codes=("r12_credit_count_override",),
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
        summary="CSE theory of 2 credits or less runs as 2 consecutive slots in one room, or as single slots when configured; 2-credit Machine Learning keeps the 2-slot block by default. 3-credit theory meets twice a week on different days.",
        configurable_at=(ROUTE_SETTINGS, ROUTE_COURSES, ROUTE_ROUTINE),
        preflight_check_ids=("r12-r13-credit-sessions",),
        conflict_codes=("r13_credit_count_override", "r13_no_consecutive_slot_pair"),
        violation_labels={"r13_low_credit_theory_violations": "Low-Credit Theory Block Violations"},
        db_targets=("timetable_settings.low_credit_cse_theory_consecutive", "catalog_courses.theory_slot_mode"),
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
        title="Teacher–Course Eligibility",
        short_label="Course Eligibility",
        legacy_ids=("COURSE_ELIGIBILITY",),
        enforcement="hybrid",
        summary="Blocked teachers never teach the course. Once anyone is marked Allowed, only Allowed teachers may teach it. Must-teach sections are enforced; preferred sections and priority are favoured.",
        configurable_at=(ROUTE_ELIGIBILITY,),
        conflict_codes=("course_teacher_assignment_blocked",),
        violation_labels={"ineligible_assignments": "Ineligible Assignments"},
        db_targets=("timetable_course_eligibility.is_eligible", "timetable_course_eligibility.priority",
                    "timetable_course_eligibility.preferred_sections",
                    "timetable_course_eligibility.section_constraint_mode"),
    ),
    RuleEntry(
        id="CRS-06",
        title="Pending Teacher Selection",
        short_label="Pending Teachers",
        enforcement="hybrid",
        summary="A course with no teacher yet gets one eligible teacher for all its weekly classes when an Allowed list exists; otherwise it stays pending.",
        configurable_at=(ROUTE_ELIGIBILITY,),
        violation_labels={"unresolved_teachers": "Unresolved Teachers"},
        soft_metric_keys=("pending_faculty_assignments",),
        db_targets=("timetable_course_eligibility.is_eligible",),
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
        summary="A class never exceeds its room's known seating. Joint sections prefer a gallery; single sections prefer a general classroom.",
        configurable_at=(ROUTE_ROOMS,),
        violation_labels={"room_capacity_violations": "Room Capacity Violations"},
        db_targets=("timetable_rooms.capacity",),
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
        preflight_check_ids=("cd1-pending-teachers", "cd1-uncached-formulas", "cd1-distribution-complete"),
        db_targets=("course_distribution_sources", "course_distribution_revisions",
                    "course_distribution_corrections"),
    ),
    RuleEntry(
        id="ING-02",
        title="Offering Consolidation & Co-Teachers",
        short_label="Offering Consolidation",
        enforcement="ingest",
        summary="Split rows for one section and course merge into one offering with all co-teachers and joint sections kept. Weekly classes come from the fixed setting, then the workbook, then the credit default.",
        configurable_at=(ROUTE_SETTINGS,),
        violation_labels={"teacher_assignment_mismatches": "Teacher Assignment Mismatches"},
        db_targets=("timetable_settings.weeks_in_term", "timetable_settings.fixed_sessions_per_week",
                    "routines.teacher_codes"),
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
        summary="An uploaded finished routine is checked against its own clock times for clashes and Friday Jummah overlap, with optional off-day, lab room, and eligibility checks.",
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
        conflict_codes=("solver_time_limit_exhausted", "interacting_constraints_conflict"),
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

# The 19 committee-policy counters under `validation.policy_violations`. All other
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
