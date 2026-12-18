/**
 * Routine Committee rules stored inside `policy_snapshots.policy_payload`.
 * Mirrors `COMMITTEE_RULE_FIELDS` in `engine/domain.py`. Every value here is a
 * starting point that the Committee Rules page shows and can change.
 */

/** `first` is the rule for everyone: preferred slots first, others only when those are full. */
export type GreenSlotsMode = "first";
export type DoubleTheoryLabLayout = "off" | "one_beside_one_other_day";
export interface AdjunctDayLimits {
  two_courses: number;
  three_courses: number;
  four_courses: number;
  five_plus_courses: number;
  mode: "hard" | "preferred";
}

export interface CalendarDayTarget {
  target_days: number;
  max_days: number;
}

export interface CommitteeRulePolicy {
  faculty_min_days_off: number | null;
  /** Full-time and contractual teachers get two days off in a row. */
  faculty_consecutive_off_days: boolean;
  light_load_extra_day_off: boolean;
  light_load_max_classes: number;
  adjunct_day_limits: AdjunctDayLimits | null;
  adjunct_two_classes_consecutive: boolean;
  adjunct_max_gap: number | null;
  adjunct_preferred_gap: number;
  green_slots_mode: GreenSlotsMode;
  section_day_targets: {
    bi_semester?: CalendarDayTarget;
    trimester?: CalendarDayTarget;
  };
  never_single_class_day: boolean;
  friday_layout: boolean;
  /** Classes a section may have on a Friday before the solver tries to avoid it. */
  friday_preferred_max_classes: number;
  /** Never passed. The committee allows 5 at most. */
  friday_max_classes: number;
  double_theory_lab_layout: DoubleTheoryLabLayout;
  two_credit_lab_pair_required: boolean;
  online_first_prefixes: string[];
  /** Empty slots a section may have in one day, added up. `null` = no limit. */
  section_max_total_gaps: number | null;
  /** Fewest classes on a day a teacher comes in. 1 = no minimum. */
  faculty_min_classes_per_day: number;
  /** Booked slots count toward a teacher's fewest and most classes a day. */
  count_booked_in_daily_load: boolean;
  adjunct_prefer_consecutive_off_days: boolean;
}

export const DEFAULT_ADJUNCT_DAY_LIMITS: AdjunctDayLimits = {
  two_courses: 2,
  three_courses: 3,
  four_courses: 4,
  five_plus_courses: 5,
  mode: "hard",
};

/** Same bound as `friday_max_classes` in `engine/domain.py`. */
export const FRIDAY_LIMIT = 5;

export const COMMITTEE_RULE_DEFAULTS: CommitteeRulePolicy = {
  faculty_min_days_off: 2,
  faculty_consecutive_off_days: true,
  light_load_extra_day_off: true,
  light_load_max_classes: 8,
  adjunct_day_limits: DEFAULT_ADJUNCT_DAY_LIMITS,
  adjunct_two_classes_consecutive: true,
  adjunct_max_gap: 2,
  adjunct_preferred_gap: 1,
  green_slots_mode: "first",
  section_day_targets: {
    bi_semester: { target_days: 5, max_days: 5 },
    trimester: { target_days: 3, max_days: 4 },
  },
  never_single_class_day: true,
  friday_layout: true,
  friday_preferred_max_classes: 4,
  friday_max_classes: FRIDAY_LIMIT,
  double_theory_lab_layout: "one_beside_one_other_day",
  two_credit_lab_pair_required: true,
  online_first_prefixes: ["GED"],
  section_max_total_gaps: 1,
  faculty_min_classes_per_day: 2,
  count_booked_in_daily_load: false,
  adjunct_prefer_consecutive_off_days: false,
};

type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function whole(value: unknown, fallback: number, low: number, high: number): number {
  const n = value === null || value === undefined || value === "" ? NaN : Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, Math.trunc(n))) : fallback;
}

/** `null` is a real choice ("rule off"); only a missing key takes the default. */
function optionalWhole(
  raw: Raw,
  key: "faculty_min_days_off" | "adjunct_max_gap" | "section_max_total_gaps",
  high: number,
): number | null {
  if (!(key in raw)) return COMMITTEE_RULE_DEFAULTS[key];
  return raw[key] === null ? null : whole(raw[key], COMMITTEE_RULE_DEFAULTS[key] ?? 0, 0, high);
}

function flag(raw: Raw, key: keyof CommitteeRulePolicy): boolean {
  return typeof raw[key] === "boolean"
    ? (raw[key] as boolean)
    : Boolean(COMMITTEE_RULE_DEFAULTS[key]);
}

function dayLimits(raw: Raw): AdjunctDayLimits | null {
  if (raw.adjunct_day_limits === null) return null;
  const given = isObject(raw.adjunct_day_limits) ? raw.adjunct_day_limits : {};
  const d = DEFAULT_ADJUNCT_DAY_LIMITS;
  return {
    two_courses: whole(given.two_courses, d.two_courses, 1, 7),
    three_courses: whole(given.three_courses, d.three_courses, 1, 7),
    four_courses: whole(given.four_courses, d.four_courses, 1, 7),
    five_plus_courses: whole(given.five_plus_courses, d.five_plus_courses, 1, 7),
    mode: given.mode === "preferred" ? "preferred" : "hard",
  };
}

function dayTarget(value: unknown, fallback: CalendarDayTarget): CalendarDayTarget {
  if (!isObject(value)) return { ...fallback };
  const max = whole(value.max_days, fallback.max_days, 1, 7);
  return {
    max_days: max,
    target_days: Math.min(max, whole(value.target_days, fallback.target_days, 1, 7)),
  };
}

/**
 * Reads the committee rules of a saved snapshot. Snapshots saved before these
 * rules existed have no such fields and get the committee's starting values.
 */
export function readCommitteeRules(raw: Raw): CommitteeRulePolicy {
  const targets = isObject(raw.section_day_targets) ? raw.section_day_targets : null;
  const base = COMMITTEE_RULE_DEFAULTS.section_day_targets;
  const fridayMax = whole(raw.friday_max_classes, FRIDAY_LIMIT, 2, FRIDAY_LIMIT);
  return {
    faculty_min_days_off: optionalWhole(raw, "faculty_min_days_off", 6),
    faculty_consecutive_off_days: flag(raw, "faculty_consecutive_off_days"),
    light_load_extra_day_off: flag(raw, "light_load_extra_day_off"),
    light_load_max_classes: whole(
      raw.light_load_max_classes,
      COMMITTEE_RULE_DEFAULTS.light_load_max_classes,
      0,
      40,
    ),
    adjunct_day_limits: dayLimits(raw),
    adjunct_two_classes_consecutive: flag(raw, "adjunct_two_classes_consecutive"),
    adjunct_max_gap: optionalWhole(raw, "adjunct_max_gap", 6),
    adjunct_preferred_gap: whole(
      raw.adjunct_preferred_gap,
      COMMITTEE_RULE_DEFAULTS.adjunct_preferred_gap,
      0,
      6,
    ),
    // One rule for everyone, so an older saved choice is not carried over.
    green_slots_mode: "first",
    section_day_targets: targets
      ? {
          ...(targets.bi_semester
            ? { bi_semester: dayTarget(targets.bi_semester, base.bi_semester!) }
            : {}),
          ...(targets.trimester
            ? { trimester: dayTarget(targets.trimester, base.trimester!) }
            : {}),
        }
      : structuredClone(base),
    never_single_class_day: flag(raw, "never_single_class_day"),
    friday_layout: flag(raw, "friday_layout"),
    friday_preferred_max_classes: whole(
      raw.friday_preferred_max_classes,
      COMMITTEE_RULE_DEFAULTS.friday_preferred_max_classes,
      2,
      fridayMax,
    ),
    friday_max_classes: fridayMax,
    double_theory_lab_layout:
      raw.double_theory_lab_layout === "off" ? "off" : "one_beside_one_other_day",
    two_credit_lab_pair_required: flag(raw, "two_credit_lab_pair_required"),
    online_first_prefixes: Array.isArray(raw.online_first_prefixes)
      ? Array.from(
          new Set(
            raw.online_first_prefixes
              .map((p) => String(p).trim().toUpperCase())
              .filter(Boolean),
          ),
        )
      : [...COMMITTEE_RULE_DEFAULTS.online_first_prefixes],
    section_max_total_gaps: optionalWhole(raw, "section_max_total_gaps", 5),
    faculty_min_classes_per_day: whole(
      raw.faculty_min_classes_per_day,
      COMMITTEE_RULE_DEFAULTS.faculty_min_classes_per_day,
      1,
      3,
    ),
    count_booked_in_daily_load: flag(raw, "count_booked_in_daily_load"),
    adjunct_prefer_consecutive_off_days: flag(raw, "adjunct_prefer_consecutive_off_days"),
  };
}

/** Daily limits shared by every teacher and section, with the engine's bounds. */
export interface DailyLoadPolicy {
  max_faculty_classes_per_day: number;
  faculty_target_max_classes_per_day: number;
}

export const DAILY_LOAD_DEFAULTS: DailyLoadPolicy = {
  max_faculty_classes_per_day: 5,
  faculty_target_max_classes_per_day: 4,
};

export function readDailyLoad(raw: Raw): DailyLoadPolicy {
  const max = whole(
    raw.max_faculty_classes_per_day,
    DAILY_LOAD_DEFAULTS.max_faculty_classes_per_day,
    1,
    12,
  );
  return {
    max_faculty_classes_per_day: max,
    faculty_target_max_classes_per_day: Math.min(
      max,
      whole(
        raw.faculty_target_max_classes_per_day,
        DAILY_LOAD_DEFAULTS.faculty_target_max_classes_per_day,
        1,
        12,
      ),
    ),
  };
}
