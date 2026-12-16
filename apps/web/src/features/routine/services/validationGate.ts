import {
  POLICY_VIOLATION_KEYS,
  getRuleForViolationKey,
} from "@/core/rules/ruleRegistry";
import type {
  BaselineConfigCounts,
  EngineValidation,
  RoutineRow,
} from "@/features/routine/types";

export interface ValidationCounterDescriptor {
  key: keyof EngineValidation & string;
  label: string;
  formatProblem: (count: number) => string;
}

/**
 * Exact 20 blocking validation counters mirrored 1:1 from
 * `blockingValidationErrorFor` in `lib/features/admin/controllers/timetable_gen_controller.dart`.
 */
export const BLOCKING_VALIDATION_COUNTERS: readonly ValidationCounterDescriptor[] =
  [
    {
      key: "missing_courses",
      label: "Missing Courses",
      formatProblem: (n) => `${n} course(s) from the distribution are missing`,
    },
    {
      key: "under_scheduled",
      label: "Under-Scheduled",
      formatProblem: (n) =>
        `${n} course(s) have too few classes for their credit`,
    },
    {
      key: "over_scheduled",
      label: "Over-Scheduled",
      formatProblem: (n) => `${n} course(s) have too many classes`,
    },
    {
      key: "unexpected_courses",
      label: "Unexpected Courses",
      formatProblem: (n) => `${n} course(s) are not in the distribution`,
    },
    {
      key: "teacher_clashes",
      label: "Teacher Clashes",
      formatProblem: (n) => `${n} teacher clash(es)`,
    },
    {
      key: "cohort_clashes",
      label: "Cohort Clashes",
      formatProblem: (n) => `${n} section clash(es)`,
    },
    {
      key: "room_clashes",
      label: "Room Clashes",
      formatProblem: (n) => `${n} room clash(es)`,
    },
    {
      key: "same_day_sessions",
      label: "Same-Day Sessions",
      formatProblem: (n) =>
        `${n} course(s) scheduled twice on the same day`,
    },
    {
      key: "ineligible_assignments",
      label: "Ineligible Assignments",
      formatProblem: (n) =>
        `${n} class(es) assigned to a teacher who is not eligible for that course`,
    },
    {
      key: "dayoff_violations",
      label: "Day-Off Violations",
      formatProblem: (n) => `${n} class(es) on a day off`,
    },
    {
      key: "blocked_period_violations",
      label: "Blocked Period Violations",
      formatProblem: (n) => `${n} class(es) in a blocked period`,
    },
    {
      key: "lab_room_violations",
      label: "Lab Room Violations",
      formatProblem: (n) => `${n} lab(s) in a non-lab room`,
    },
    {
      key: "unplaced_rooms",
      label: "Unplaced Rooms (TBA)",
      formatProblem: (n) => `${n} class(es) with no room assigned`,
    },
    {
      key: "lab_theory_violations",
      label: "Lab–Theory Adjacency Violations",
      formatProblem: (n) =>
        `${n} lab(s) not adjacent to their theory class`,
    },
    {
      key: "invalid_time_slots",
      label: "Invalid Time Slots",
      formatProblem: (n) => `${n} class(es) at an unconfigured time`,
    },
    {
      key: "invalid_days",
      label: "Invalid Days",
      formatProblem: (n) => `${n} class(es) on a day that is not taught`,
    },
    {
      key: "teacher_assignment_mismatches",
      label: "Teacher Assignment Mismatches",
      formatProblem: (n) =>
        `${n} teacher assignment(s) differ from the distribution`,
    },
    {
      key: "unknown_rooms",
      label: "Unknown Rooms",
      formatProblem: (n) => `${n} class(es) use an unconfigured room`,
    },
    {
      key: "room_capacity_violations",
      label: "Room Capacity Violations",
      formatProblem: (n) => `${n} class(es) exceed known room capacity`,
    },
    {
      key: "unresolved_teachers",
      label: "Unresolved Teachers",
      formatProblem: (n) =>
        `${n} teacher assignment(s) need faculty verification`,
    },
  ] as const;

function readCounter(
  validation: Record<string, unknown>,
  key: string,
): number {
  const val = validation[key];
  return typeof val === "number" && Number.isFinite(val)
    ? Math.trunc(val)
    : 0;
}

export interface ValidationCounterInspection {
  key: string;
  label: string;
  count: number;
  summary: string;
  details: Array<Record<string, unknown>>;
}

export function inspectValidationCounters(
  validation: EngineValidation | Record<string, unknown> | null | undefined,
): ValidationCounterInspection[] {
  if (!validation) return [];
  const detailsMap =
    validation.details && typeof validation.details === "object"
      ? (validation.details as Record<string, Array<Record<string, unknown>>>)
      : {};

  return BLOCKING_VALIDATION_COUNTERS.map((desc) => {
    const count = readCounter(validation, desc.key);
    const rawDetails = detailsMap[desc.key];
    return {
      key: desc.key,
      label: desc.label,
      count,
      summary: desc.formatProblem(count),
      details: Array.isArray(rawDetails) ? rawDetails : [],
    };
  });
}

/** Committee-policy counter labels, generated from the canonical rule registry. */
export const POLICY_VIOLATION_LABELS: Readonly<Record<string, string>> =
  Object.fromEntries(
    POLICY_VIOLATION_KEYS.map((key) => [
      key,
      getRuleForViolationKey(key)?.violation_labels[key] ?? key,
    ]),
  );

export interface PolicyViolationInspection {
  key: string;
  label: string;
  /** Canonical rule behind the counter; null for a key the registry does not know. */
  ruleId: string | null;
  count: number;
  details: Array<Record<string, unknown>>;
}

/**
 * Every committee-policy counter the engine reports, passing ones included.
 * Returns an empty list for runs stored before `policy_violations` existed.
 */
export function inspectPolicyCounters(
  validation: EngineValidation | Record<string, unknown> | null | undefined,
): PolicyViolationInspection[] {
  if (
    !validation ||
    !validation.policy_violations ||
    typeof validation.policy_violations !== "object"
  ) {
    return [];
  }
  const raw = validation.policy_violations as Record<string, unknown>;
  const detailsMap =
    validation.details && typeof validation.details === "object"
      ? (validation.details as Record<string, unknown>)
      : {};
  const keys = new Set([...POLICY_VIOLATION_KEYS, ...Object.keys(raw)]);

  return [...keys].map((key) => {
    const rawDetails = detailsMap[key];
    return {
      key,
      label: POLICY_VIOLATION_LABELS[key] ?? key,
      ruleId: getRuleForViolationKey(key)?.id ?? null,
      count: readCounter(raw, key),
      details: Array.isArray(rawDetails)
        ? (rawDetails as Array<Record<string, unknown>>)
        : [],
    };
  });
}

/** Only the committee-policy counters that failed. */
export function inspectPolicyViolations(
  validation: EngineValidation | Record<string, unknown> | null | undefined,
): PolicyViolationInspection[] {
  return inspectPolicyCounters(validation).filter((item) => item.count > 0);
}

/** Lowercases a label for use mid-sentence, keeping acronyms such as ECL or SUST. */
function toSentenceCase(label: string): string {
  return label.replace(/\b[A-Z][a-z]+/g, (word) => word.toLowerCase());
}

export function blockingValidationErrorFor(
  validation: EngineValidation | Record<string, unknown> | null | undefined,
  outcome?: string | null,
): string | null {
  if (outcome && outcome !== "OPTIMAL" && outcome !== "FEASIBLE") {
    return `Solver outcome ${outcome} did not produce a publishable schedule. Resolve the reported hard conflicts and generate again.`;
  }

  if (!validation || typeof validation.ok !== "boolean") {
    return "Validation is missing or incomplete. Review the routine before publishing.";
  }

  const problems: string[] = [];
  for (const desc of BLOCKING_VALIDATION_COUNTERS) {
    const count = readCounter(validation, desc.key);
    if (count > 0) {
      problems.push(desc.formatProblem(count));
    }
  }

  const policyProblems = inspectPolicyViolations(validation);
  for (const item of policyProblems) {
    problems.push(
      `${item.count} ${toSentenceCase(item.label)}${item.ruleId ? ` (${item.ruleId})` : ""}`,
    );
  }
  const totalPolicyCount = readCounter(validation, "policy_violation_count");
  if (policyProblems.length === 0 && totalPolicyCount > 0) {
    problems.push(`${totalPolicyCount} committee hard-policy violation(s)`);
  }

  if (problems.length === 0) {
    if (validation.ok === false) {
      return "The engine reported this routine as invalid. Open the validation details, fix the cause, and generate again.";
    }
    return null;
  }

  return `This routine does not match the distribution: ${problems.join(", ")}. Fix the distribution or the settings and generate again.`;
}

/**
 * Exact parity with `RoutineEntry.requiresSharedTeacherStorage` (`lib/core/models/routine_model.dart`).
 * `public.routines` persists only a single scalar `teacher_code` column (`F-22`).
 */
export function extractRowTeacherCodes(
  row: Pick<RoutineRow, "teacher_code" | "teacher_codes" | "teachers">,
): string[] {
  const ordered = [
    ...(row.teacher_codes ?? []),
    ...(row.teachers ?? []),
    ...(row.teacher_code ? [row.teacher_code] : []),
  ]
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  return Array.from(new Set(ordered));
}

export function requiresSharedTeacherStorage(
  row: Pick<RoutineRow, "teacher_code" | "teacher_codes" | "teachers">,
): boolean {
  const scalar = row.teacher_code?.trim() ?? "";
  const codes = extractRowTeacherCodes(row);
  if (codes.length > 1) return true;
  return codes.some((code) => code !== scalar);
}

export function findCoTeacherBlockers(
  rows: readonly RoutineRow[],
  serviceRows: readonly RoutineRow[] = [],
  options?: { coTeacherStorageLive?: boolean },
): RoutineRow[] {
  if (options?.coTeacherStorageLive) {
    return [];
  }
  return [...rows, ...serviceRows].filter((row) =>
    requiresSharedTeacherStorage(row),
  );
}

export interface EmptyConfigAssessment {
  blockingReasons: string[];
  warnings: string[];
  canPublish: boolean;
}

/**
 * Empty-Config Pre-Publish Guard (`F-20`): prevents publishing an unconstrained
 * routine over live schedules when baseline tables are empty.
 */
export function assessBaselineConfigForPublish(
  counts: BaselineConfigCounts | null | undefined,
): EmptyConfigAssessment {
  if (!counts) {
    return {
      blockingReasons: [
        "Baseline room, faculty, and settings counts have not been verified yet.",
      ],
      warnings: [],
      canPublish: false,
    };
  }

  const blockingReasons: string[] = [];
  const warnings: string[] = [];

  if (counts.activeRooms === 0) {
    blockingReasons.push(
      counts.rooms === 0
        ? "0 rooms configured in Room Pools."
        : "0 active rooms enabled in Room Pools.",
    );
  }
  if (counts.activeFaculty === 0) {
    blockingReasons.push(
      counts.faculty === 0
        ? "0 faculty members configured in the Faculty roster."
        : "0 active faculty members enabled in the Faculty roster.",
    );
  }
  if (!counts.hasSettings) {
    blockingReasons.push("Timetable Settings have not been saved yet.");
  }
  if (counts.eligibility === 0) {
    warnings.push(
      "0 course eligibility rules configured; faculty qualification checks are relaxed until rules are added.",
    );
  }

  return {
    blockingReasons,
    warnings,
    canPublish: blockingReasons.length === 0,
  };
}
