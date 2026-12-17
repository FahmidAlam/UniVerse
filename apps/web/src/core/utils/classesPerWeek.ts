/**
 * How many classes a week a course gets (CRS-08). Mirrors
 * `engine/ingest.py::weekly_classes` and `engine/policy_constraints.py`.
 */

export interface ClassesPerWeekTable {
  /** Credit, written as "3" or "1.5", to classes a week. */
  theory: Record<string, number>;
  lab: Record<string, number>;
}

export const DEFAULT_CLASSES_PER_WEEK: ClassesPerWeekTable = {
  theory: { "3": 2, "2": 1 },
  lab: { "2": 3, "1.5": 2, "1": 1 },
};
export const MAX_CLASSES_PER_WEEK = 6;
/** The engine uses this, with a warning, for a credit the table does not have. */
const FOR_OTHER_CREDITS = 2;

export const creditKey = (credit: number): string => String(Number(credit));

/** The saved table, or the normal one when nothing usable is saved. */
export function readClassesPerWeek(raw: unknown): ClassesPerWeekTable {
  if (!raw || typeof raw !== "object") return structuredClone(DEFAULT_CLASSES_PER_WEEK);
  const readKind = (kind: "theory" | "lab") => {
    const row = (raw as Record<string, unknown>)[kind];
    if (!row || typeof row !== "object") return { ...DEFAULT_CLASSES_PER_WEEK[kind] };
    return Object.fromEntries(
      Object.entries(row as Record<string, unknown>)
        .map(([credit, count]) => [Number(credit), Number(count)] as const)
        .filter(
          ([credit, count]) =>
            credit > 0 && Number.isInteger(count) && count >= 1 && count <= MAX_CLASSES_PER_WEEK,
        )
        .map(([credit, count]) => [creditKey(credit), count]),
    );
  };
  return { theory: readKind("theory"), lab: readKind("lab") };
}

export interface CourseForWeeklyClasses {
  credit: number | null;
  class_type: "theory" | "lab";
  default_weekly_sessions?: number | null;
  theory_slot_mode?: "default" | "consecutive_pair" | "single_slot";
}

export interface WeeklyClasses {
  count: number;
  /** `course`: set on the Courses page. `missing`: Settings has no number for this credit. */
  from: "course" | "settings" | "missing";
}

export function weeklyClassesOf(
  course: CourseForWeeklyClasses,
  table: ClassesPerWeekTable = DEFAULT_CLASSES_PER_WEEK,
): WeeklyClasses {
  if (course.default_weekly_sessions) {
    return { count: course.default_weekly_sessions, from: "course" };
  }
  if (course.class_type === "theory" && course.theory_slot_mode === "consecutive_pair") {
    return { count: 2, from: "course" };
  }
  if (course.class_type === "theory" && course.theory_slot_mode === "single_slot") {
    return { count: 1, from: "course" };
  }
  const count =
    course.credit === null ? undefined : table[course.class_type][creditKey(course.credit)];
  return count === undefined
    ? { count: FOR_OTHER_CREDITS, from: "missing" }
    : { count, from: "settings" };
}

/** "2, from Settings", as the Courses page shows it. */
export function describeWeeklyClasses({ count, from }: WeeklyClasses): string {
  if (from === "course") return `${count}, set for this course`;
  if (from === "settings") return `${count}, from Settings`;
  return `${count}, because Settings has no number for this credit`;
}
