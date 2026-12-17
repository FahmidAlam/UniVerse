import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import type { DistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import type { TimetableSettingsRecord } from "@/features/admin/services/settingsService";
import { savedMatrixOfferings } from "@/features/routine/services/savedDistribution";

/**
 * Classes our teachers take for other departments (rule SEC-06).
 * The wording lives here so every page says the same.
 */
export const OTHER_DEPARTMENTS_TITLE = "Classes for Other Departments";
export const OTHER_DEPARTMENTS_HELP =
  "Some of our teachers also teach batches of other departments, such as Civil, EEE or Business. Choose whether the routine places those classes.";

export const OTHER_DEPARTMENTS_OPTIONS = [
  {
    value: false,
    title: "Leave Them Out (Default)",
    desc: "The solver gives them no day, slot or room. They still show on the teacher's Faculty page and in the dashboard's teaching load.",
  },
  {
    value: true,
    title: "Schedule in Their Own Rooms",
    desc: "The solver places them only in rooms whose pool is Other Departments, never in CSE rooms. Retake groups without a section are scheduled too, in CSE rooms.",
  },
] as const;

export const otherDepartmentsStatus = (scheduled: boolean): string =>
  scheduled ? "Scheduled" : "Left out";

/** One course a teacher gives to another department, from the saved distribution. */
export interface OtherDepartmentCourse {
  courseCode: string;
  /** As the distribution names it, such as "CE" or "BuA". */
  department: string;
  section: string;
  classesPerWeek: number;
}

export interface OtherDepartmentTeaching {
  courses: OtherDepartmentCourse[];
}

/**
 * Teacher acronym to what they teach for other departments. Teachers with none are
 * absent. Weekly classes are counted the way the engine counts them.
 */
export function otherDepartmentTeaching(
  board: DistributionBoardSnapshot | null | undefined,
  settings: Partial<TimetableSettingsRecord> | null | undefined,
  catalogCourses: readonly CatalogCourseRecord[],
): Map<string, OtherDepartmentTeaching> {
  const outside = new Map<string, OtherDepartmentCourse[]>();
  const perWeek = new Map(
    savedMatrixOfferings(board, settings, catalogCourses).map((o) => [o.id, o.classesPerWeek]),
  );
  for (const row of board?.rows ?? []) {
    const weekly = perWeek.get(row.id);
    // No batch means nobody to teach, such as a contest team's practice; a row that is
    // not turned into classes at all, such as a project, has no weekly count.
    if (!row.isService || !weekly || !row.batch.trim()) continue;
    for (const raw of row.teacherAcronyms) {
      const teacher = raw.trim().toUpperCase();
      if (!teacher) continue;
      const list = outside.get(teacher) ?? [];
      list.push({
        courseCode: row.courseCode,
        department: row.batch,
        section: row.section,
        classesPerWeek: weekly,
      });
      outside.set(teacher, list);
    }
  }
  return new Map([...outside].map(([teacher, courses]) => [teacher, { courses }]));
}
