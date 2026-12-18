import type { ClassesPerWeekTable } from "@/core/utils/classesPerWeek";
export type AcademicDay =
  | "Sunday"
  | "Monday"
  | "Tuesday"
  | "Wednesday"
  | "Thursday"
  | "Friday"
  | "Saturday";

export type RoutineMatrixLens = "section" | "faculty" | "room";
export type RoutineMatrixViewMode = "matrix" | "committee" | "list";
export type RoutineDataSource = "live" | "candidate";

export interface RoutineRow {
  id: string;
  day: string;
  time_start: string;
  time_end: string;
  subject: string;
  subject_code: string;
  teacher_name: string | null;
  teacher_code: string | null;
  teacher_codes?: string[];
  room: string;
  batch: string;
  section: string;
  semester: number;
  is_active: boolean;
  is_service: boolean;
  routine_version_id?: string | null;
  // Optional engine metadata present on candidate results / private drafts
  period?: number;
  oid?: number;
  teachers?: string[];
  teacher_state?: "assigned" | "pending";
  is_lab?: boolean;
}

export interface RoutineWriteInput {
  day: string;
  time_start: string;
  time_end: string;
  subject: string;
  subject_code: string;
  teacher_name?: string | null;
  teacher_code?: string | null;
  teacher_codes?: string[];
  room: string;
  batch: string;
  section: string;
  semester: number;
  is_active: boolean;
  is_service: boolean;
  routine_version_id?: string | null;
}

export interface RoutineVersionRecord {
  id: string;
  semester_label: string | null;
  source: "engine" | "upload" | "manual" | "rollback";
  is_active: boolean;
  row_count: number;
  stats: Record<string, unknown>;
  validation: Record<string, unknown>;
  notes: string | null;
  published_at: string | null;
  published_by: string | null;
  created_at: string;
  scheduling_scope_id?: string | null;
  revision_id?: string | null;
  revision_version?: number | null;
  policy_snapshot_id?: string | null;
  storage_path?: string | null;
  snapshot_rows?: unknown[] | null;
  restored_from_version_id?: string | null;
}

export interface RoutineClash {
  type: "teacher" | "room" | "cohort";
  message: string;
  conflictingRow: RoutineRow;
}

export interface BaselineConfigCounts {
  rooms: number;
  activeRooms: number;
  faculty: number;
  activeFaculty: number;
  hasSettings: boolean;
}

export interface EngineSlotWindow {
  day: string;
  period_idx?: number;
  start?: string;
  end?: string;
  priority?: number;
}

export interface EngineConfigPayload {
  break_after_period?: number;
  break_col?: string;
  friday_jummah_period?: number | null;
  schedule_external_cohorts?: boolean;
  allow_theory_in_cse_labs?: boolean;
  classes_per_week?: ClassesPerWeekTable;
  match_room_sizes?: boolean;
  guest_pending_availability_mode?: "strict_whitelist" | "open_until_declared";
  consecutive_theory_course_codes?: string[];
  rooms: Array<{
    name: string;
    is_lab: boolean;
    is_gallery: boolean;
    capacity?: number;
    room_pool_role?: string;
    available_slots?: EngineSlotWindow[];
    booked_slots?: EngineSlotWindow[];
    unavailable_days?: string[];
    calendar_pool?: "all" | "bi_semester" | "tri_semester";
    excluded_batches_theory?: string[];
    excluded_batches_lab?: string[];
  }>;
  teachers: Array<{
    acronym: string;
    full_name: string | null;
    dept: string | null;
    off_days: string[];
    employment_type?: string;
    allow_three_off_days?: boolean;
    is_sust_adjunct?: boolean;
    external_blocked_slots?: EngineSlotWindow[];
    available_slots?: EngineSlotWindow[];
    preferred_slots?: EngineSlotWindow[];
    avoided_slots?: EngineSlotWindow[];
    preferred_slots_mode?: "inherit" | "strict";
    pending_availability_mode?: "inherit" | "strict_whitelist" | "open_until_declared";
    max_classes_per_day?: number;
    employment_type_confirmed?: boolean;
    required_rooms_theory?: string[];
    required_rooms_lab?: string[];
  }>;
  days?: string[];
  room_aliases?: Record<string, string>;
  policy_snapshot?: Record<string, unknown>;
  sections?: Array<{
    batch: string;
    section: string;
    calendar_system: string;
    weekend_override_days: string[] | null;
    student_count: number | null;
    avoid_days?: string[];
    avoid_day_rank?: number | null;
    required_off_days?: string[];
  }>;
  courses?: Array<{
    code: string;
    title: string;
    dept_code: string;
    credit: number;
    class_type: string;
    is_service: boolean;
    is_physics_lab: boolean;
    default_weekly_sessions: number | null;
    theory_slot_mode?: "default" | "consecutive_pair" | "single_slot";
    fixed_rooms?: string[];
    lab_layout?: "inherit" | "off" | "one_beside_one_other_day";
    notes?: string | null;
  }>;
  settings: {
    semester_label: string | null;
    break_after_period?: number;
    break_col?: string;
    periods: Array<{
      idx: number;
      label: string;
      start: string;
      end: string;
      col: string;
    }>;
    blocked_periods: Record<string, number[]>;
    online_periods: number[];
    allow_online_periods: boolean;
    excluded_periods: number[];
    semester_map: Record<string, number>;
    friday_no_p4: boolean;
    friday_jummah_period?: number | null;
    service_scope: "resource_only" | "ignore";
    schedule_external_cohorts?: boolean;
    allow_theory_in_cse_labs?: boolean;
    guest_pending_availability_mode?: "strict_whitelist" | "open_until_declared";
    weights: {
      different_days: number;
      compactness: number;
      spread: number;
      late_slot: number;
      friday_penalty?: number;
    };
  };
}

export type EngineJobState =
  | "queued"
  | "ingesting"
  | "solving"
  | "rendering"
  | "done"
  | "failed";

export interface EngineSourceContract {
  source_sha256: string;
  revision: number;
  invalidated_artifacts: string[];
  source_id?: string;
  revision_id?: string;
  revision_number?: number;
  revision_version?: number;
}

export type SolverOutcomeStatus =
  | "OPTIMAL"
  | "FEASIBLE"
  | "INFEASIBLE"
  | "TIME_LIMIT_EXHAUSTED"
  | "UNKNOWN"
  | "INPUT_ERROR"
  /** The finished routine broke a hard rule, so no file was made. */
  | "RULE_CHECK_FAILED";

export type ConflictEntityType =
  | "faculty"
  | "room"
  | "section"
  | "course"
  | "policy"
  | "settings";

export interface SolverConflictItem {
  /** Historical tag (`R7`), kept for stored runs. */
  rule: string;
  /** Canonical registry ID (`FAC-04`); missing on runs stored by older engines. */
  rule_id?: string;
  legacy_rule?: string;
  legacy_ids?: string[];
  severity: "blocker" | "warning" | "info" | string;
  code: string;
  entity_type: ConflictEntityType | string;
  entity_id: string;
  message: string;
  suggested_route?: string;
  teacher?: string;
  course_code?: string;
  section?: string;
  proven: boolean;
}

export interface ResolvedFacultyOffDay {
  acronym: string;
  employment_type: "permanent" | "adjunct" | "contractual" | "guest" | string;
  declared_off_days: string[];
  resolved_off_days: string[];
  active_teaching_days: string[];
  provenance: "declared" | "partial_hybrid" | "solver_resolved" | string;
}

export interface SolverProgressDetail {
  phase: string;
  label: string;
  online_floor?: number | null;
  online_current?: number | null;
  daytime_utilization_pct?: number | null;
  /** Teaching days already finished and saved. */
  days_done?: number;
  days_total?: number;
}

export interface SolverSoftMetrics {
  online_last_resort?: {
    online_sessions: number;
    theoretical_min_online: number;
    excess_online_above_theoretical_min: number;
    unused_daytime_cse_room_slots: number;
  };
  r8_faculty_preferences?: {
    matched_slots: number;
    total_with_preferences: number;
    satisfaction_pct: number | null;
    avoided_hits?: number;
    total_with_avoided?: number;
  };
  r9_sust_compactness?: {
    sust_faculty_count: number;
    split_break_days: number;
  };
  r12_sessional_pairs?: {
    paired_two_credit_labs: number;
    total_two_credit_labs: number;
    allow_sessional_across_break: boolean;
  };
  r6_adjunct_workload?: Array<{
    teacher: string;
    /** "CSE-2231 68-A": one course in one section. A joint class counts once. */
    section_assignments: string[];
    section_assignment_count: number;
    active_days: number;
    target_band: [number, number] | null;
    in_band: boolean;
  }>;
  r3_single_slot_holes?: number;
  /** Preferences given up because the routine was proven impossible with them, or time ran out. */
  released_preferences?: Array<{ preference: string; count: number; proven: boolean }>;
  preferred_slot_overflow?: Array<{
    teacher: string;
    classes_outside: number;
    must_overflow: number;
    slots: string[];
  }>;
  /** Teachers whose own week makes the fewest-classes rule impossible. */
  short_teaching_days_allowed?: Array<{ teacher: string; days: string[]; min_required: number }>;
  section_max_internal_gap?: {
    max_observed: number;
    cap: number;
  };
  friday_classes?: {
    count: number;
    total_classes: number;
    pct: number;
  };
  max_faculty_daily_classes?: {
    max_observed: number;
    target_max?: number | null;
    cap: number | null;
    days_at_worst_case?: number;
    teachers_at_cap: string[];
    teachers_with_zero_class_days?: number;
    zero_class_days_allowed?: boolean;
  };
  section_daily_classes?: {
    min_active_observed: number;
    max_observed: number;
    target_min: number;
    target_max: number | null;
    hard_cap: number | null;
    days_below_target_min: number;
    days_at_worst_case_six: number;
    days_span_over_target?: number;
    edge_anchored_days?: number;
    active_daytime_days?: number;
    edge_anchored_pct?: number;
    worst_case_sections?: string[];
    under_min_sections?: string[];
  };
  cse_lab_theory_overflow?: {
    enabled: boolean;
    overflow_classes: number;
    rooms_used: string[];
  };
  resolved_faculty_off_days?: ResolvedFacultyOffDay[];
  [key: string]: unknown;
}

export interface SolverOutcomeDiagnostics {
  outcome: SolverOutcomeStatus;
  raw_status: string;
  termination_reason: string;
  proven_infeasible: boolean;
  conflicts: SolverConflictItem[];
  error?: string | null;
  soft_metrics?: SolverSoftMetrics | null;
  resolved_faculty_off_days?: ResolvedFacultyOffDay[];
}

export interface GateCPreflightSummary {
  policySnapshotActive: boolean;
  policyLabel: string | null;
  policyHash: string | null;
  defaultSectionWeekend: [string, string];
  sectionOverrideCount: number;
  allowSessionalAcrossBreak: boolean;
  physicsLabCourseCount: number;
  catalogCoursesCount: number;
  sectionPoliciesCount: number;
}

export interface EngineStats {
  status: string;
  outcome?: SolverOutcomeStatus;
  termination_reason?: string;
  solve_ms: number;
  meetings: number;
  service_meetings: number;
  offerings: number;
  cohorts: number;
  teachers: number;
  objective: number;
  lab_theory_pairs: number;
  lab_theory_adjacent: number;
  resolved_faculty_off_days?: ResolvedFacultyOffDay[];
}

export interface EngineValidation {
  required_offerings?: number;
  scheduled_offerings?: number;
  missing_courses?: number;
  under_scheduled?: number;
  over_scheduled?: number;
  unexpected_courses?: number;
  teacher_clashes?: number;
  cohort_clashes?: number;
  room_clashes?: number;
  same_day_sessions?: number;
  dayoff_violations?: number;
  blocked_period_violations?: number;
  lab_room_violations?: number;
  unplaced_rooms?: number;
  lab_theory_violations?: number;
  invalid_time_slots?: number;
  invalid_days?: number;
  teacher_assignment_mismatches?: number;
  unknown_rooms?: number;
  room_capacity_violations?: number;
  unresolved_teachers?: number;
  pending_faculty_assignments?: number;
  same_day_rule?: "enforced" | "off";
  lab_theory_pairs?: number;
  lab_theory_adjacent?: number;
  policy_violations?: Record<string, number>;
  policy_violation_count?: number;
  soft_metrics?: SolverSoftMetrics | null;
  resolved_faculty_off_days?: ResolvedFacultyOffDay[];
  details?: Record<string, Array<Record<string, unknown>>>;
  source_contract?: EngineSourceContract | null;
  ok: boolean;
  [key: string]: unknown;
}

export interface EngineReport {
  source_contract?: EngineSourceContract | null;
  cohorts: string[];
  meta: Record<string, unknown>;
  excluded: Array<Record<string, unknown>>;
  warnings: string[];
  offerings: Array<Record<string, unknown>>;
}

export interface EngineStatusResponse {
  job_id: string;
  state: EngineJobState;
  progress: number;
  progress_detail?: SolverProgressDetail | null;
  outcome?: SolverOutcomeStatus;
  raw_status?: string;
  termination_reason?: string;
  proven_infeasible?: boolean;
  conflicts?: SolverConflictItem[];
  soft_metrics?: SolverSoftMetrics | null;
  stats?: EngineStats;
  validation?: EngineValidation;
  source_contract?: EngineSourceContract | null;
  error?: string;
  /** How often the engine picked this routine up again after an interruption. */
  resume_count?: number;
  /** The input and the finished steps are saved, so it can be continued. */
  can_resume?: boolean;
}

/** One line of the Ready check: a problem, a warning or a note. */
export interface ReadinessItem extends SolverConflictItem {
  teachers?: string[];
  changed?: Array<{
    course_code: string;
    section: string;
    before: string;
    now: string[];
  }>;
  sections?: number;
}

export interface ReadinessCapacity {
  kind: string;
  label: string;
  needed: number;
  available: number;
  spare: number;
  /** Whose classes need the slots. Older engines do not send it. */
  by_calendar?: { bi: number; tri: number; other: number };
  rooms: Array<{ name: string; slots: number }>;
  may_use_labs: number;
}

export interface ReadinessReport {
  ready: boolean;
  blockers: ReadinessItem[];
  warnings: ReadinessItem[];
  notes: ReadinessItem[];
  capacity: ReadinessCapacity[];
  totals: {
    courses: number;
    classes: number;
    teachers: number;
    /** Taught by our teachers outside our rooms. */
    other_department_classes?: number;
  };
}

export interface EngineResultResponse {
  job_id: string;
  outcome?: SolverOutcomeStatus;
  raw_status?: string;
  termination_reason?: string;
  proven_infeasible?: boolean;
  conflicts?: SolverConflictItem[];
  error?: string | null;
  soft_metrics?: SolverSoftMetrics | null;
  rows: RoutineRow[];
  service_rows: RoutineRow[];
  stats: EngineStats;
  validation: EngineValidation;
  source_contract?: EngineSourceContract | null;
  report: EngineReport;
  has_workbook: boolean;
}

export interface ParsedWorkbookStats {
  meetings: number;
  service_meetings: number;
  total_meetings: number;
  cohorts: number;
  teachers: number;
  days: number;
  sheets_parsed: number;
  [key: string]: unknown;
}

export interface DetectedWorkbookPeriod {
  period_index: number;
  col_letter: string;
  start_time: string;
  end_time: string;
}

export interface DetectedWorkbookBreak {
  after_period_index: number;
  label: string;
  col_letter: string;
}

export type FridayJummahValidationMode = "auto" | "p4" | "p5" | "off";

export interface UploadValidationPolicy {
  friday_jummah_mode: FridayJummahValidationMode;
  check_settings_blocked_periods: boolean;
  check_teacher_off_days: boolean;
  check_room_and_lab_rules: boolean;
  /** Judge the file by every saved Committee Rule, like a generated routine. */
  check_committee_rules: boolean;
}

export interface ParsedRenderedWorkbookResponse {
  rows: RoutineRow[];
  service_rows: RoutineRow[];
  warnings: string[];
  stats: ParsedWorkbookStats;
  validation: EngineValidation;
  detected_format: string;
  sheet_names: string[];
  detected_periods?: DetectedWorkbookPeriod[];
  detected_break?: DetectedWorkbookBreak | null;
  detected_semester?: string | null;
  detected_jummah_period?: number | null;
}

export interface RetryAuditParams {
  semesterLabel: string | null;
  filePath: string | null;
  stats: EngineStats | Record<string, unknown>;
  validation: EngineValidation;
  rowCount: number;
  createdBy: string | null;
}

export interface PublishPipelineResult {
  published: boolean;
  versionId: string;
  rowCount: number;
  filePath: string | null;
  secondaryAuditError: string | null;
  secondaryBroadcastError: string | null;
  retryAuditParams: RetryAuditParams | null;
}
