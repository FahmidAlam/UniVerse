// Generated from engine/rule_registry.py. Do not edit by hand.
// Regenerate with: python engine/tools/sync_rule_registry.py
export const RULE_REGISTRY_SNAPSHOT = {
  "schema_version": 1,
  "domains": [
    {
      "prefix": "CAL",
      "title": "Calendar, Time Grid & Breaks",
      "description": "Daily periods, midday break, Friday Jummah, and online or late slot use."
    },
    {
      "prefix": "SEC",
      "title": "Section & Cohort Schedules",
      "description": "Section weekends, batch fairness, gaps, and daily class load."
    },
    {
      "prefix": "FAC",
      "title": "Faculty Availability & Workload",
      "description": "Off-days, availability windows, preferences, and daily teaching load."
    },
    {
      "prefix": "CRS",
      "title": "Courses, Credits & Assignments",
      "description": "Weekly class counts by credit, meeting patterns, and who teaches which section."
    },
    {
      "prefix": "RM",
      "title": "Rooms, Lab Pools & Capacity",
      "description": "Room pools, shared lab windows, availability, and seating capacity."
    },
    {
      "prefix": "ING",
      "title": "Distribution & Workbook Ingestion",
      "description": "Source workbook integrity, row exclusions, and upload safety."
    },
    {
      "prefix": "GOV",
      "title": "Core Integrity, Diagnostics & Publication",
      "description": "Clash-free placement, clear solver outcomes, and publish safeguards."
    }
  ],
  "rules": [
    {
      "id": "CAL-01",
      "domain": "CAL",
      "title": "Daily Period Grid",
      "short_label": "Daily Period Grid",
      "legacy_ids": [
        "R15"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "Each day runs 6 or 7 regular on-campus periods with forward, non-overlapping clock times. Classes may only use configured days and periods.",
      "configurable_at": [
        "/admin/timetable/settings",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [
        "r15-period-grid"
      ],
      "conflict_codes": [
        "no_usable_periods"
      ],
      "violation_keys": [
        "invalid_time_slots",
        "invalid_days"
      ],
      "violation_labels": {
        "invalid_time_slots": "Invalid Time Slots",
        "invalid_days": "Invalid Days"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_settings.periods",
        "timetable_settings.working_days",
        "timetable_settings.excluded_periods"
      ]
    },
    {
      "id": "CAL-02",
      "domain": "CAL",
      "title": "Midday Break Detection",
      "short_label": "Midday Break",
      "legacy_ids": [
        "R15"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "The midday break is the largest gap of at least 15 minutes between regular periods, unless set explicitly. Back-to-back class pairs are judged against this break.",
      "configurable_at": [
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_settings.periods"
      ]
    },
    {
      "id": "CAL-03",
      "domain": "CAL",
      "title": "Friday Jummah & Blocked Periods",
      "short_label": "Friday Jummah Block",
      "legacy_ids": [
        "R15"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "No class may use the configured Friday Jummah period or any other blocked period.",
      "configurable_at": [
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [
        "r15-friday-jummah"
      ],
      "conflict_codes": [],
      "violation_keys": [
        "blocked_period_violations"
      ],
      "violation_labels": {
        "blocked_period_violations": "Blocked Period Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_settings.friday_jummah_period",
        "timetable_settings.friday_no_p4",
        "timetable_settings.blocked_periods"
      ]
    },
    {
      "id": "CAL-04",
      "domain": "CAL",
      "title": "Friday Load Minimization",
      "short_label": "Friday Load",
      "legacy_ids": [],
      "enforcement": "soft",
      "status": "active",
      "summary": "Friday classes are discouraged but allowed when the week needs them. A weight of 0 turns the preference off.",
      "configurable_at": [
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [
        "friday_classes"
      ],
      "db_targets": [
        "timetable_settings.weights"
      ]
    },
    {
      "id": "CAL-05",
      "domain": "CAL",
      "title": "Daytime First, Online Last Resort",
      "short_label": "Online Last Resort",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Online classes are off unless switched on in Timetable Settings. When on, only classes that cannot fit in any room go online, the configured courses first. Labs are never online.",
      "configurable_at": [
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "online_session_violations"
      ],
      "violation_labels": {
        "online_session_violations": "Online Class Violations"
      },
      "soft_metric_keys": [
        "online_last_resort"
      ],
      "db_targets": [
        "timetable_settings.online_periods",
        "timetable_settings.allow_online_periods",
        "timetable_settings.weights"
      ]
    },
    {
      "id": "CAL-06",
      "domain": "CAL",
      "title": "Late-Slot Avoidance",
      "short_label": "Late Slots",
      "legacy_ids": [],
      "enforcement": "soft",
      "status": "active",
      "summary": "Classes in the last period of the day are discouraged.",
      "configurable_at": [
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_settings.weights"
      ]
    },
    {
      "id": "CAL-07",
      "domain": "CAL",
      "title": "Friday Class Arrangement",
      "short_label": "Friday Arrangement",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "When on, a section's Friday classes are all before the saved Jummah slot or all after it, never on both sides, however many there are. Four classes is the preferred limit and five the last resort; a side with fewer slots holds fewer.",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "friday_class_limit"
      ],
      "violation_keys": [
        "friday_layout_violations"
      ],
      "violation_labels": {
        "friday_layout_violations": "Friday Arrangement Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "SEC-01",
      "domain": "SEC",
      "title": "Consecutive Two-Day Section Weekend",
      "short_label": "Section Weekend",
      "legacy_ids": [
        "R1",
        "D1"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Every section gets two consecutive class-free days. The default weekend is preferred; a section override is enforced.",
      "configurable_at": [
        "/admin/timetable/batches",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [
        "r1-section-weekends"
      ],
      "conflict_codes": [
        "invalid_section_weekend",
        "section_slot_deficit"
      ],
      "violation_keys": [
        "r1_section_weekend_violations"
      ],
      "violation_labels": {
        "r1_section_weekend_violations": "Section Weekend Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "section_policies.weekend_override_days",
        "policy_snapshots.default_section_weekend"
      ]
    },
    {
      "id": "SEC-02",
      "domain": "SEC",
      "title": "Batch Off-Day Fairness",
      "short_label": "Batch Fairness",
      "legacy_ids": [
        "R2",
        "D1"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "Weekly off-days of sections in the same batch may differ by no more than the configured spread (default 1).",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "r2_batch_fairness_violations"
      ],
      "violation_labels": {
        "r2_batch_fairness_violations": "Batch Off-Day Fairness Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "policy_snapshots.batch_max_off_day_spread"
      ]
    },
    {
      "id": "SEC-03",
      "domain": "SEC",
      "title": "Section Gap Limit",
      "short_label": "Section Gaps",
      "legacy_ids": [
        "R3"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "A section never waits longer than the configured number of empty slots in a row between two classes (committee default 1, never more than 2). Shorter gaps are discouraged. The total for the day is SEC-11.",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "r3_section_gap_violations"
      ],
      "violation_labels": {
        "r3_section_gap_violations": "Section Internal Gap Violations"
      },
      "soft_metric_keys": [
        "r3_single_slot_holes",
        "section_max_internal_gap"
      ],
      "db_targets": [
        "policy_snapshots.max_section_internal_gap"
      ]
    },
    {
      "id": "SEC-04",
      "domain": "SEC",
      "title": "Section Daily Class Load",
      "short_label": "Section Daily Load",
      "legacy_ids": [
        "SECTION_DAILY_CAP"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "On a teaching day a section has at least 2 classes, 2–5 as the target, and never more than 6. With the strict setting no section ever has a single-class day, except a retake section with one course. Days that start in the first period or end in the last are preferred, except a two-class day in the last two slots (SEC-09).",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "section_daily_cap_exceeded"
      ],
      "violation_keys": [
        "section_daily_cap_violations",
        "section_min_daily_violations",
        "section_daily_span_violations"
      ],
      "violation_labels": {
        "section_daily_cap_violations": "Section Daily Maximum Violations",
        "section_min_daily_violations": "Section Daily Minimum Violations",
        "section_daily_span_violations": "Section Daily Span Violations"
      },
      "soft_metric_keys": [
        "section_daily_classes"
      ],
      "db_targets": [
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "SEC-05",
      "domain": "SEC",
      "title": "Cohort Day Compactness",
      "short_label": "Cohort Compactness",
      "legacy_ids": [],
      "enforcement": "soft",
      "status": "active",
      "summary": "Each extra day a section has classes is discouraged, so classes group into fewer days.",
      "configurable_at": [
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_settings.weights"
      ]
    },
    {
      "id": "SEC-06",
      "domain": "SEC",
      "title": "Classes for Other Departments",
      "short_label": "Other Departments",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "Classes our teachers take for other departments are left out of the routine by default. When switched on they are scheduled, but only in rooms set aside for other departments, never in ours.",
      "configurable_at": [
        "/admin/timetable/settings",
        "/admin/routine",
        "/admin/timetable/rooms"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "other_department_no_room",
        "other_department_room_shortage",
        "other_department_classes_left_out"
      ],
      "violation_keys": [
        "other_department_room_violations"
      ],
      "violation_labels": {
        "other_department_room_violations": "Other Departments' Room Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_settings.schedule_external_cohorts"
      ]
    },
    {
      "id": "SEC-07",
      "domain": "SEC",
      "title": "Weekly Class Days by Calendar",
      "short_label": "Weekly Class Days",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Bi-semester and tri-semester sections each have a target and a maximum number of class days a week. The target is preferred; the maximum is never exceeded.",
      "configurable_at": [
        "/admin/scheduling",
        "/admin/timetable/batches"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "section_week_over_capacity"
      ],
      "violation_keys": [
        "section_weekly_day_violations"
      ],
      "violation_labels": {
        "section_weekly_day_violations": "Weekly Class Day Violations"
      },
      "soft_metric_keys": [
        "sections_over_day_target"
      ],
      "db_targets": [
        "policy_snapshots.policy_payload",
        "section_policies.calendar_system"
      ]
    },
    {
      "id": "SEC-08",
      "domain": "SEC",
      "title": "Section Days to Avoid",
      "short_label": "Days to Avoid",
      "legacy_ids": [],
      "enforcement": "soft",
      "status": "active",
      "summary": "Listed sections get no class on the days they should avoid. If that is impossible, sections are used in the configured order, and sections without an order come last. A day that must stay free belongs in SEC-10 instead.",
      "configurable_at": [
        "/admin/timetable/batches"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [
        "avoided_day_classes"
      ],
      "db_targets": [
        "section_policies.avoid_days",
        "section_policies.avoid_day_rank"
      ]
    },
    {
      "id": "SEC-09",
      "domain": "SEC",
      "title": "Two-Class Days",
      "short_label": "Two-Class Days",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "When a section has exactly two classes on a day, they are not the last two slots of the day. Always on. Fridays follow CAL-07 instead.",
      "configurable_at": [],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "section_closing_pair_violations"
      ],
      "violation_labels": {
        "section_closing_pair_violations": "Two-Class Day Violations"
      },
      "soft_metric_keys": [],
      "db_targets": []
    },
    {
      "id": "SEC-10",
      "domain": "SEC",
      "title": "Required Section Days Off",
      "short_label": "Required Days Off",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "A section has no class at all on its required days off. Unlike a day to avoid, this is never given up.",
      "configurable_at": [
        "/admin/timetable/batches"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "section_required_day_off_violations"
      ],
      "violation_labels": {
        "section_required_day_off_violations": "Required Day Off Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "section_policies.required_off_days"
      ]
    },
    {
      "id": "SEC-11",
      "domain": "SEC",
      "title": "Total Gaps in a Section's Day",
      "short_label": "Total Gaps a Day",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "All empty slots between a section's first and last class of a day, added up, never exceed the configured number (committee default 1). The midday break is not a slot and not a gap. Empty slots in a row are limited separately by SEC-03.",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "section_total_gap_violations"
      ],
      "violation_labels": {
        "section_total_gap_violations": "Total Gap Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "FAC-01",
      "domain": "FAC",
      "title": "Faculty Booked & External Slots",
      "short_label": "Booked Slots",
      "legacy_ids": [
        "R4"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "No class may overlap a slot where the teacher is already committed elsewhere.",
      "configurable_at": [
        "/admin/timetable/faculty"
      ],
      "preflight_check_ids": [
        "r4-external-overlap"
      ],
      "conflict_codes": [],
      "violation_keys": [
        "r4_external_block_violations"
      ],
      "violation_labels": {
        "r4_external_block_violations": "External Block Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_faculty.external_blocked_slots"
      ]
    },
    {
      "id": "FAC-02",
      "domain": "FAC",
      "title": "Guest & External Faculty Availability",
      "short_label": "Guest Availability",
      "legacy_ids": [
        "R5"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "Teachers with declared available slots teach only inside them. A guest, marked on the Faculty page, is never placed outside their own slots. For a guest who gave none, Settings decide whether to wait for them or treat the guest as free.",
      "configurable_at": [
        "/admin/timetable/faculty",
        "/admin/timetable/settings",
        "/admin/routine"
      ],
      "preflight_check_ids": [
        "r5-guest-availability"
      ],
      "conflict_codes": [
        "guest_missing_availability"
      ],
      "violation_keys": [
        "r5_guest_availability_violations"
      ],
      "violation_labels": {
        "r5_guest_availability_violations": "Guest Availability Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_faculty.available_slots",
        "timetable_faculty.pending_availability_mode",
        "timetable_settings.guest_pending_availability_mode"
      ]
    },
    {
      "id": "FAC-03",
      "domain": "FAC",
      "title": "Adjunct Teaching-Day Limits",
      "short_label": "Adjunct Day Limits",
      "legacy_ids": [
        "R6",
        "D4"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "The number of section assignments an adjunct has sets the most days they come in a week. One course in three sections is three assignments, however many classes it has. The limits and whether they are mandatory are on the Committee Rules page.",
      "configurable_at": [
        "/admin/timetable/faculty",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [
        "r6-r9-adjunct-bands"
      ],
      "conflict_codes": [
        "adjunct_no_teachable_days",
        "teacher_type_unconfirmed"
      ],
      "violation_keys": [
        "r6_adjunct_band_violations"
      ],
      "violation_labels": {
        "r6_adjunct_band_violations": "Adjunct Day-Band Violations"
      },
      "soft_metric_keys": [
        "r6_adjunct_workload",
        "adjunct_day_limits",
        "adjunct_days_over_preferred"
      ],
      "db_targets": [
        "timetable_faculty.employment_type",
        "timetable_faculty.employment_type_confirmed",
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "FAC-04",
      "domain": "FAC",
      "title": "Permanent Faculty Off-Days",
      "short_label": "Permanent Off-Days",
      "legacy_ids": [
        "R7",
        "D3"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Permanent faculty have 2 weekly off-days, or 3 when explicitly authorized. With Hybrid Resolution on, 0 or 1 declared off-days are completed to 2 automatically.",
      "configurable_at": [
        "/admin/timetable/faculty",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [
        "r7-permanent-offdays"
      ],
      "conflict_codes": [
        "permanent_invalid_off_days",
        "teacher_slot_deficit",
        "empty_session_domain"
      ],
      "violation_keys": [
        "r7_permanent_offday_violations",
        "dayoff_violations"
      ],
      "violation_labels": {
        "r7_permanent_offday_violations": "Permanent Faculty Off-Day Violations",
        "dayoff_violations": "Day-Off Violations"
      },
      "soft_metric_keys": [
        "resolved_faculty_off_days"
      ],
      "db_targets": [
        "timetable_faculty.off_days",
        "timetable_faculty.allow_three_off_days",
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "FAC-05",
      "domain": "FAC",
      "title": "Faculty Preferred & Avoided Slots",
      "short_label": "Preferred & Avoided Slots",
      "legacy_ids": [
        "R8"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Preferred (green) slots are filled first. Other slots are used only for classes proven not to fit in them, never because time ran out. Guests and teachers set to \"Only these slots\" are never placed elsewhere. Avoided slots are discouraged.",
      "configurable_at": [
        "/admin/timetable/faculty",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [
        "r8-strict-preferred-empty"
      ],
      "conflict_codes": [
        "too_few_slots_for_course",
        "own_slots_too_few",
        "preferred_slots_overflow"
      ],
      "violation_keys": [
        "r8_strict_window_violations",
        "preferred_slot_violations"
      ],
      "violation_labels": {
        "r8_strict_window_violations": "Strict Faculty Window Violations",
        "preferred_slot_violations": "Preferred Slot Violations"
      },
      "soft_metric_keys": [
        "r8_faculty_preferences",
        "preferred_slot_overflow"
      ],
      "db_targets": [
        "timetable_faculty.preferred_slots",
        "timetable_faculty.preferred_slots_mode",
        "timetable_faculty.avoided_slots"
      ]
    },
    {
      "id": "FAC-06",
      "domain": "FAC",
      "title": "SUST Adjunct Compactness",
      "short_label": "SUST Compactness",
      "legacy_ids": [
        "R9"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Travelling SUST adjuncts never wait longer than the configured gap between classes (default 2 periods), and their classes stay on one side of the break where possible.",
      "configurable_at": [
        "/admin/timetable/faculty",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "r9_sust_gap_violations"
      ],
      "violation_labels": {
        "r9_sust_gap_violations": "SUST Adjunct Gap Violations"
      },
      "soft_metric_keys": [
        "r9_sust_compactness"
      ],
      "db_targets": [
        "timetable_faculty.is_sust_adjunct",
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "FAC-07",
      "domain": "FAC",
      "title": "Faculty Daily Class Load",
      "short_label": "Faculty Daily Load",
      "legacy_ids": [
        "FACULTY_DAILY_CAP"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "On a teaching day a teacher has at least the configured number of classes (committee default 2) and at most 5, with 4 or fewer as the target. A lower maximum can be set for one teacher. Days with no classes are allowed. Only a teacher whose own week makes the minimum impossible is exempt. Booked slots count toward both limits when that is switched on.",
      "configurable_at": [
        "/admin/timetable/faculty",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "faculty_daily_cap_exceeded",
        "short_teaching_day_allowed"
      ],
      "violation_keys": [
        "faculty_daily_cap_violations",
        "faculty_daily_min_violations"
      ],
      "violation_labels": {
        "faculty_daily_cap_violations": "Faculty Daily Maximum Violations",
        "faculty_daily_min_violations": "Faculty Daily Minimum Violations"
      },
      "soft_metric_keys": [
        "max_faculty_daily_classes",
        "short_teaching_days_allowed"
      ],
      "db_targets": [
        "timetable_faculty.max_classes_per_day",
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "FAC-08",
      "domain": "FAC",
      "title": "Contractual Faculty Mode",
      "short_label": "Contractual Faculty",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "Contractual faculty are exempt from the permanent off-day count and the guest empty-availability block, but need at least one day they can teach.",
      "configurable_at": [
        "/admin/timetable/faculty"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "contractual_no_teachable_days"
      ],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_faculty.employment_type"
      ]
    },
    {
      "id": "FAC-09",
      "domain": "FAC",
      "title": "Weekly Days Off for Every Teacher",
      "short_label": "Teacher Days Off",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Every teacher gets the configured number of days off each week, declared or not. Permanent and contractual teachers with a light load get one more when possible.",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "teacher_week_over_capacity",
        "teacher_not_in_faculty_list"
      ],
      "violation_keys": [
        "faculty_weekly_days_off_violations"
      ],
      "violation_labels": {
        "faculty_weekly_days_off_violations": "Teacher Days Off Violations"
      },
      "soft_metric_keys": [
        "light_load_extra_day_off"
      ],
      "db_targets": [
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "FAC-10",
      "domain": "FAC",
      "title": "Adjunct Compact Days",
      "short_label": "Adjunct Compact Days",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "An adjunct with two classes a week teaches them back to back on one side of the break. Other adjuncts never wait longer than the configured gap, and shorter gaps are preferred.",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "adjunct_compactness_violations"
      ],
      "violation_labels": {
        "adjunct_compactness_violations": "Adjunct Compact Day Violations"
      },
      "soft_metric_keys": [
        "adjunct_days_with_wide_gap"
      ],
      "db_targets": [
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "FAC-11",
      "domain": "FAC",
      "title": "Teachers to Be Appointed",
      "short_label": "To Be Appointed",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "N1, N2 and so on stand for teachers who are not appointed yet. Each is a separate person with the adjunct rules, so their classes never clash. The classes are handed over on Course Assignments once someone is appointed.",
      "configurable_at": [
        "/admin/timetable/course-assignments",
        "/admin/timetable/faculty"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "teachers_to_be_appointed"
      ],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_faculty.to_be_appointed"
      ]
    },
    {
      "id": "FAC-12",
      "domain": "FAC",
      "title": "Adjunct Days Off Together",
      "short_label": "Adjunct Days Off Together",
      "legacy_ids": [],
      "enforcement": "soft",
      "status": "active",
      "summary": "When on, an adjunct's days off are placed next to each other where possible. It never blocks a routine. Off by default.",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [
        "adjuncts_with_split_days_off"
      ],
      "db_targets": [
        "policy_snapshots.policy_payload"
      ]
    },
    {
      "id": "FAC-13",
      "domain": "FAC",
      "title": "Full-Time Days Off in a Row",
      "short_label": "Days Off in a Row",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "Every full-time and contractual teacher gets at least two days off in a row each week. Saturday and Sunday count as next to each other. Days chosen on the Faculty page are kept; for everyone else the solver picks the pair that suits the routine best. Adjuncts and guests are not covered.",
      "configurable_at": [
        "/admin/scheduling",
        "/admin/timetable/faculty"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "no_days_off_in_a_row"
      ],
      "violation_keys": [
        "faculty_consecutive_days_off_violations"
      ],
      "violation_labels": {
        "faculty_consecutive_days_off_violations": "Days Off in a Row Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "policy_snapshots.policy_payload",
        "timetable_faculty.off_days"
      ]
    },
    {
      "id": "CRS-01",
      "domain": "CRS",
      "title": "Sessional Weekly Classes & 2+1 Pattern",
      "short_label": "Sessional Pattern",
      "legacy_ids": [
        "R12",
        "D5"
      ],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Labs meet by credit, from the Classes per week table in Settings (1 cr: 1, 1.5 cr: 2, 2 cr: 3). A 2-credit lab has one back-to-back pair in the same lab and its third class on another day. The pair crosses the midday break only when authorized, and can be set as mandatory.",
      "configurable_at": [
        "/admin/timetable/courses",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [
        "r12-d5-break-crossing"
      ],
      "conflict_codes": [],
      "violation_keys": [
        "r12_sessional_pattern_violations"
      ],
      "violation_labels": {
        "r12_sessional_pattern_violations": "Sessional Break & Pattern Violations"
      },
      "soft_metric_keys": [
        "r12_sessional_pairs"
      ],
      "db_targets": [
        "catalog_courses.credit",
        "catalog_courses.default_weekly_sessions",
        "policy_snapshots.allow_sessional_across_break"
      ]
    },
    {
      "id": "CRS-02",
      "domain": "CRS",
      "title": "Theory Credit Pattern & Low-Credit Blocks",
      "short_label": "Theory Slot Pattern",
      "legacy_ids": [
        "R13",
        "D2"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "Theory meets by credit, from the Classes per week table in Settings (3 cr: 2 on different days, 2 cr: 1). A course set to two in a row gets 2 consecutive slots in one room, and so does 2-credit CSE theory when the table gives it 2.",
      "configurable_at": [
        "/admin/timetable/settings",
        "/admin/timetable/courses",
        "/admin/routine"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "r13_no_consecutive_slot_pair"
      ],
      "violation_keys": [
        "r13_low_credit_theory_violations"
      ],
      "violation_labels": {
        "r13_low_credit_theory_violations": "Low-Credit Theory Block Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_settings.classes_per_week",
        "catalog_courses.theory_slot_mode"
      ]
    },
    {
      "id": "CRS-03",
      "domain": "CRS",
      "title": "One Class of a Course per Day",
      "short_label": "Same-Day Ban",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "A course meets a section at most once a day, except where a lab pair, a consecutive theory block, or an explicit exemption allows it.",
      "configurable_at": [
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "same_day_sessions"
      ],
      "violation_labels": {
        "same_day_sessions": "Same-Day Sessions"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_settings.weights"
      ]
    },
    {
      "id": "CRS-04",
      "domain": "CRS",
      "title": "Lab Next to Its Theory Class",
      "short_label": "Lab–Theory Adjacency",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "A lab is placed on the same day as, and directly beside, its matching theory class, without the break in between.",
      "configurable_at": [],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "lab_theory_violations"
      ],
      "violation_labels": {
        "lab_theory_violations": "Lab–Theory Adjacency Violations"
      },
      "soft_metric_keys": [],
      "db_targets": []
    },
    {
      "id": "CRS-05",
      "domain": "CRS",
      "title": "Course Assignments",
      "short_label": "Course Assignments",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "Course Assignments decide who teaches each course in each section. The routine uses them as they are: no separate list can allow, block, add, or replace a teacher.",
      "configurable_at": [
        "/admin/timetable/course-assignments"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_distribution_boards.rows"
      ]
    },
    {
      "id": "CRS-06",
      "domain": "CRS",
      "title": "Sections Without a Teacher",
      "short_label": "Pending Teachers",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "A course in a section with no teacher yet is scheduled as pending. A teacher is never chosen automatically.",
      "configurable_at": [
        "/admin/timetable/course-assignments"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "unresolved_teachers"
      ],
      "violation_labels": {
        "unresolved_teachers": "Unresolved Teachers"
      },
      "soft_metric_keys": [
        "pending_faculty_assignments"
      ],
      "db_targets": [
        "timetable_distribution_boards.rows"
      ]
    },
    {
      "id": "CRS-07",
      "domain": "CRS",
      "title": "Labs of a Double-Class Theory",
      "short_label": "Double Theory Labs",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "For a 2-credit theory taught in two back-to-back slots, one lab class sits beside the theory and the other is on a different day. The policy sets the default and a course can differ.",
      "configurable_at": [
        "/admin/scheduling",
        "/admin/timetable/courses"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "double_theory_lab_violations"
      ],
      "violation_labels": {
        "double_theory_lab_violations": "Double Theory Lab Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "policy_snapshots.policy_payload",
        "catalog_courses.lab_layout"
      ]
    },
    {
      "id": "CRS-08",
      "domain": "CRS",
      "title": "Classes per Week by Course",
      "short_label": "Classes per Week",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "A class count set on a course is used for every section, in place of the Classes per week table in Settings. The class-count columns of a workbook are never read.",
      "configurable_at": [
        "/admin/timetable/courses"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "catalog_courses.default_weekly_sessions"
      ]
    },
    {
      "id": "CRS-09",
      "domain": "CRS",
      "title": "Special Courses",
      "short_label": "Special Courses",
      "legacy_ids": [],
      "enforcement": "ingest",
      "status": "active",
      "summary": "Courses tagged Special, such as ACM practice, never go to the solver and count in no limit. They can be placed by hand in a slot where the teacher and a room are free.",
      "configurable_at": [
        "/admin/timetable/courses"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "catalog_courses.is_special"
      ]
    },
    {
      "id": "RM-01",
      "domain": "RM",
      "title": "Room Pools & Room Identity",
      "short_label": "Room Pools",
      "legacy_ids": [
        "R14"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "Every room belongs to one pool, such as general classroom, gallery, CSE lab, ECL lab, or Physics lab. Different names for one physical room resolve to a single room.",
      "configurable_at": [
        "/admin/timetable/rooms"
      ],
      "preflight_check_ids": [
        "r14-baseline-pools"
      ],
      "conflict_codes": [],
      "violation_keys": [
        "unknown_rooms"
      ],
      "violation_labels": {
        "unknown_rooms": "Unknown Rooms"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_rooms.room_pool_role",
        "timetable_rooms.is_active"
      ]
    },
    {
      "id": "RM-02",
      "domain": "RM",
      "title": "Course-to-Room Pool Matching",
      "short_label": "Course Room Pool",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "Each course uses its matching pool. An explicit course setting wins, then the lab type, then a reading of the title and code.",
      "configurable_at": [
        "/admin/timetable/courses",
        "/admin/routine"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "no_room_for_course",
        "weekly_room_shortage"
      ],
      "violation_keys": [
        "lab_room_violations"
      ],
      "violation_labels": {
        "lab_room_violations": "Lab Room Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "catalog_courses.class_type",
        "catalog_courses.notes"
      ]
    },
    {
      "id": "RM-03",
      "domain": "RM",
      "title": "Shared ECL Lab Windows",
      "short_label": "ECL Lab Windows",
      "legacy_ids": [
        "R10"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "EEE labs run only in ECL rooms, and only inside the slots EEE has released.",
      "configurable_at": [
        "/admin/timetable/rooms"
      ],
      "preflight_check_ids": [
        "r10-ecl-windows"
      ],
      "conflict_codes": [
        "ecl_lab_no_room",
        "ecl_lab_missing_windows",
        "ecl_lab_capacity_deficit"
      ],
      "violation_keys": [
        "r10_ecl_window_violations"
      ],
      "violation_labels": {
        "r10_ecl_window_violations": "ECL Lab Window Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_rooms.room_pool_role",
        "timetable_rooms.available_slots"
      ]
    },
    {
      "id": "RM-04",
      "domain": "RM",
      "title": "Physics Lab Exclusivity & Windows",
      "short_label": "Physics Lab",
      "legacy_ids": [
        "R11"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "Physics labs run only in the Physics lab, and only inside its declared slots.",
      "configurable_at": [
        "/admin/timetable/rooms",
        "/admin/timetable/courses",
        "/admin/scheduling"
      ],
      "preflight_check_ids": [
        "r11-physics-lab",
        "r11-physics-lab-room",
        "r11-physics-lab-windows"
      ],
      "conflict_codes": [
        "physics_lab_no_room",
        "physics_lab_missing_windows",
        "physics_lab_capacity_deficit"
      ],
      "violation_keys": [
        "r11_physics_lab_violations"
      ],
      "violation_labels": {
        "r11_physics_lab_violations": "Physics Lab Exclusivity Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_rooms.room_pool_role",
        "timetable_rooms.available_slots",
        "catalog_courses.is_physics_lab",
        "policy_snapshots.physics_lab_course_codes"
      ]
    },
    {
      "id": "RM-05",
      "domain": "RM",
      "title": "Room Availability & Booked Windows",
      "short_label": "Room Availability",
      "legacy_ids": [
        "R14"
      ],
      "enforcement": "hard",
      "status": "active",
      "summary": "A room is used only on its open days and slots, outside slots booked by others. Rooms without a number in their name are kept in the pool.",
      "configurable_at": [
        "/admin/timetable/rooms"
      ],
      "preflight_check_ids": [
        "r14-nondigit-rooms"
      ],
      "conflict_codes": [
        "cse_lab_capacity_deficit",
        "gallery_room_capacity_deficit",
        "theory_room_capacity_deficit",
        "room_allocation_failed"
      ],
      "violation_keys": [
        "r14_room_window_violations",
        "unplaced_rooms",
        "unavailable_room_assignments"
      ],
      "violation_labels": {
        "r14_room_window_violations": "Room Availability Window Violations",
        "unplaced_rooms": "Unplaced Rooms (TBA)",
        "unavailable_room_assignments": "Unavailable Room Assignments"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_rooms.available_slots",
        "timetable_rooms.booked_slots",
        "timetable_rooms.unavailable_days"
      ]
    },
    {
      "id": "RM-06",
      "domain": "RM",
      "title": "CSE Lab Theory Overflow",
      "short_label": "Lab Theory Overflow",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "When enabled, CSE theory may use a free CSE lab once classrooms run out. Labs always keep priority. Off by default.",
      "configurable_at": [
        "/admin/timetable/settings",
        "/admin/routine"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [
        "cse_lab_theory_overflow"
      ],
      "db_targets": [
        "timetable_settings.allow_theory_in_cse_labs"
      ]
    },
    {
      "id": "RM-07",
      "domain": "RM",
      "title": "Tri-Semester Room Isolation",
      "short_label": "Tri-Semester Rooms",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "Tri-semester sections use only the tri-semester room pool when one is configured. Other sections use those rooms last.",
      "configurable_at": [
        "/admin/timetable/rooms",
        "/admin/timetable/batches"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "tri_semester_room_pool_violations"
      ],
      "violation_labels": {
        "tri_semester_room_pool_violations": "Tri-Semester Room Pool Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_rooms.calendar_pool",
        "section_policies.calendar_system"
      ]
    },
    {
      "id": "RM-08",
      "domain": "RM",
      "title": "Room Capacity & Joint-Section Gallery Priority",
      "short_label": "Room Capacity",
      "legacy_ids": [],
      "enforcement": "hybrid",
      "status": "active",
      "summary": "Off unless Settings match rooms to student numbers; then a class never exceeds its room's known seating. Joint theory classes of unknown size use a gallery while it has room for them; single sections prefer a general classroom. A lab group larger than every lab uses the largest one and is reported.",
      "configurable_at": [
        "/admin/timetable/rooms"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "seats_not_checked",
        "lab_group_over_seats"
      ],
      "violation_keys": [
        "room_capacity_violations"
      ],
      "violation_labels": {
        "room_capacity_violations": "Room Capacity Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_rooms.capacity",
        "timetable_settings.match_room_sizes"
      ]
    },
    {
      "id": "RM-09",
      "domain": "RM",
      "title": "Fixed Course Rooms",
      "short_label": "Fixed Rooms",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "A course with fixed rooms is taught only in those rooms. Without fixed rooms the normal room rules apply.",
      "configurable_at": [
        "/admin/timetable/courses"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "fixed_room_unavailable"
      ],
      "violation_keys": [
        "fixed_room_violations"
      ],
      "violation_labels": {
        "fixed_room_violations": "Fixed Room Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "catalog_courses.fixed_rooms"
      ]
    },
    {
      "id": "RM-10",
      "domain": "RM",
      "title": "Rooms Closed to a Batch",
      "short_label": "Rooms Closed to a Batch",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "A room can be closed to chosen batches, separately for theory and labs. It narrows every other room rule, including the tri-semester pool.",
      "configurable_at": [
        "/admin/timetable/rooms"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "no_room_for_batch"
      ],
      "violation_keys": [
        "batch_room_violations"
      ],
      "violation_labels": {
        "batch_room_violations": "Batch Room Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_rooms.excluded_batches_theory",
        "timetable_rooms.excluded_batches_lab"
      ]
    },
    {
      "id": "RM-11",
      "domain": "RM",
      "title": "Rooms Requested by a Teacher",
      "short_label": "Requested Rooms",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "A teacher who asked for certain rooms teaches only there, with separate lists for theory and labs. With two teachers the room must suit both. The room must also be allowed for the course and the batch. Others may use it when it is free.",
      "configurable_at": [
        "/admin/timetable/faculty"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "teacher_room_unavailable",
        "teacher_room_shortage",
        "teacher_room_unknown"
      ],
      "violation_keys": [
        "teacher_room_violations"
      ],
      "violation_labels": {
        "teacher_room_violations": "Requested Room Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_faculty.required_rooms_theory",
        "timetable_faculty.required_rooms_lab"
      ]
    },
    {
      "id": "ING-01",
      "domain": "ING",
      "title": "Distribution Source Integrity",
      "short_label": "Source Integrity",
      "legacy_ids": [
        "CD1"
      ],
      "enforcement": "ingest",
      "status": "active",
      "summary": "The uploaded workbook is never altered and is identified by its hash. Corrections to columns A–L are audited, and blank teachers or uncalculated formulas are flagged before solving.",
      "configurable_at": [
        "/admin/scheduling"
      ],
      "preflight_check_ids": [
        "cd1-pending-teachers",
        "cd1-distribution-complete"
      ],
      "conflict_codes": [
        "semester_mismatch"
      ],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "course_distribution_sources",
        "course_distribution_revisions",
        "course_distribution_corrections"
      ]
    },
    {
      "id": "ING-02",
      "domain": "ING",
      "title": "Offering Consolidation & Co-Teachers",
      "short_label": "Offering Consolidation",
      "legacy_ids": [],
      "enforcement": "ingest",
      "status": "active",
      "summary": "Split rows for one section and course merge into one offering with all co-teachers and joint sections kept. Title, credit and department come from the Courses page.",
      "configurable_at": [
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "course_not_in_catalog"
      ],
      "violation_keys": [
        "teacher_assignment_mismatches"
      ],
      "violation_labels": {
        "teacher_assignment_mismatches": "Teacher Assignment Mismatches"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "routines.teacher_codes"
      ]
    },
    {
      "id": "ING-03",
      "domain": "ING",
      "title": "Hidden, Red & Struck-Out Row Exclusion",
      "short_label": "Excluded Rows",
      "legacy_ids": [],
      "enforcement": "ingest",
      "status": "active",
      "summary": "Rows that are hidden, marked red, struck out, or explicitly excluded are left out of the routine.",
      "configurable_at": [],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": []
    },
    {
      "id": "ING-04",
      "domain": "ING",
      "title": "Project & Thesis Exclusion",
      "short_label": "Project & Thesis",
      "legacy_ids": [],
      "enforcement": "ingest",
      "status": "active",
      "summary": "Projects, theses, internships, and capstones without a timetabled class are left out of the routine.",
      "configurable_at": [],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": []
    },
    {
      "id": "ING-05",
      "domain": "ING",
      "title": "Rendered Workbook Validation",
      "short_label": "Uploaded Routine Checks",
      "legacy_ids": [],
      "enforcement": "ingest",
      "status": "active",
      "summary": "An uploaded finished routine is checked against its own clock times for clashes and Friday Jummah overlap, with optional off-day and lab room checks.",
      "configurable_at": [
        "/admin/routine"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [
        "unresolved_faculty_names"
      ],
      "db_targets": []
    },
    {
      "id": "ING-06",
      "domain": "ING",
      "title": "Upload & Request Safety Limits",
      "short_label": "Upload Safety",
      "legacy_ids": [],
      "enforcement": "gate",
      "status": "active",
      "summary": "Only safe .xlsx files of 15 MiB or less are accepted, without macros or encryption. Requests and simultaneous solver runs are limited.",
      "configurable_at": [],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": []
    },
    {
      "id": "GOV-01",
      "domain": "GOV",
      "title": "Complete & Clash-Free Placement",
      "short_label": "Clash-Free Placement",
      "legacy_ids": [],
      "enforcement": "hard",
      "status": "active",
      "summary": "Every required class is placed exactly once, and no teacher, section, or room is in two classes at the same time.",
      "configurable_at": [],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "missing_courses",
        "under_scheduled",
        "over_scheduled",
        "unexpected_courses",
        "teacher_clashes",
        "cohort_clashes",
        "room_clashes"
      ],
      "violation_labels": {
        "missing_courses": "Missing Courses",
        "under_scheduled": "Under-Scheduled",
        "over_scheduled": "Over-Scheduled",
        "unexpected_courses": "Unexpected Courses",
        "teacher_clashes": "Teacher Clashes",
        "cohort_clashes": "Cohort Clashes",
        "room_clashes": "Room Clashes"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "routines"
      ]
    },
    {
      "id": "GOV-02",
      "domain": "GOV",
      "title": "No Silent Relaxation & Clear Solver Outcomes",
      "short_label": "Solver Outcomes",
      "legacy_ids": [
        "D6",
        "R16"
      ],
      "enforcement": "gate",
      "status": "active",
      "summary": "The solver never weakens a mandatory rule to produce a result. It reports the outcome and the conflicts it can identify, and committee rules are managed in the interface.",
      "configurable_at": [
        "/admin/scheduling",
        "/admin/timetable/settings"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [
        "solver_time_limit_exhausted",
        "interacting_constraints_conflict",
        "committee_rule_combination",
        "unknown_rule_setting"
      ],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "solver_jobs",
        "policy_snapshots"
      ]
    },
    {
      "id": "GOV-03",
      "domain": "GOV",
      "title": "Pre-Publish Validation Gate",
      "short_label": "Validation Gate",
      "legacy_ids": [],
      "enforcement": "gate",
      "status": "active",
      "summary": "A generated routine cannot be published while any blocking validation counter or committee rule violation is above zero.",
      "configurable_at": [],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [
        "policy_violation_count"
      ],
      "violation_labels": {
        "policy_violation_count": "Committee Rule Violations"
      },
      "soft_metric_keys": [],
      "db_targets": [
        "timetable_runs.validation"
      ]
    },
    {
      "id": "GOV-04",
      "domain": "GOV",
      "title": "Archived Publication & Version Control",
      "short_label": "Safe Publication",
      "legacy_ids": [],
      "enforcement": "gate",
      "status": "active",
      "summary": "Publishing archives the previous routine so it can be restored, and is refused if the distribution changed in the meantime.",
      "configurable_at": [
        "/admin/routine"
      ],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": [
        "routine_versions",
        "routines.is_active",
        "publish_routine",
        "restore_routine_version"
      ]
    },
    {
      "id": "GOV-05",
      "domain": "GOV",
      "title": "Scheduling Health Score",
      "short_label": "Scheduling Health",
      "legacy_ids": [],
      "enforcement": "soft",
      "status": "active",
      "summary": "The dashboard score (0–100) combines clashes, unassigned rooms, capacity, daily load, and off-day advisories. It informs; it does not block publishing.",
      "configurable_at": [],
      "preflight_check_ids": [],
      "conflict_codes": [],
      "violation_keys": [],
      "violation_labels": {},
      "soft_metric_keys": [],
      "db_targets": []
    }
  ],
  "policy_violation_keys": [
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
    "teacher_room_violations"
  ],
  "legacy_primary_rule": {
    "D1": "SEC-01",
    "R14": "RM-05",
    "R15": "CAL-01"
  },
  "contextual_conflict_codes": {
    "teacher_slot_deficit": [
      "FAC-01",
      "FAC-02",
      "FAC-04",
      "FAC-05"
    ],
    "empty_session_domain": [
      "FAC-01",
      "FAC-02",
      "FAC-04",
      "FAC-05"
    ],
    "teacher_week_over_capacity": [
      "FAC-03",
      "FAC-07",
      "FAC-09"
    ],
    "no_room_for_course": [
      "RM-02",
      "RM-08"
    ],
    "own_slots_too_few": [
      "FAC-02",
      "FAC-05"
    ],
    "committee_rule_combination": [
      "CAL-07",
      "CRS-01",
      "CRS-04",
      "FAC-07",
      "FAC-09",
      "FAC-10",
      "GOV-02",
      "RM-02",
      "SEC-01",
      "SEC-02",
      "SEC-04",
      "SEC-07",
      "SEC-11"
    ]
  }
} as const;
