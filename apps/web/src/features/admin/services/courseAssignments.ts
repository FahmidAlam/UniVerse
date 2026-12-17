import type { SectionPolicyRecord } from "@/features/admin/services/batchesService";
import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import { isSpecialBatch, SPECIAL_BATCH } from "@/core/utils/specialCourses";
import { isToBeAppointed } from "@/core/utils/teacherPlaceholders";
import {
  isPositiveIntegerBatch,
  normalizeBatchLabel,
  normalizeDistributionSectionKey,
  resolveBoardRowIsService,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";
import { isNonTimetabledProjectRow } from "@/features/routine/services/workbookFacultyScanner";

/** Rules shared by every place that shows, counts or edits Course Assignments (CRS-05). */

const teachersOf = (row: DistributionBoardRow): string[] => [
  ...new Set(row.teacherAcronyms.map((t) => t.trim().toUpperCase()).filter(Boolean)),
];

const isOtherDepartment = (row: DistributionBoardRow): boolean =>
  resolveBoardRowIsService(row.batch, row.section, row.isService);

/** Batch and section in one form, so "62.0" + "a" and "62" + "A" are the same section. */
const groupKey = (row: Pick<DistributionBoardRow, "batch" | "section">): string =>
  normalizeDistributionSectionKey(row.batch, row.section) ??
  normalizeBatchLabel(row.batch).toUpperCase();

/** The course in that section. Two rows with the same key are the same class group. */
export const courseSectionKey = (row: DistributionBoardRow): string =>
  `${normalizeCourseCode(row.courseCode)}|${groupKey(row)}`;

/** "62-B+C" stands for the sections 62-B and 62-C. */
export function memberSections(
  row: Pick<DistributionBoardRow, "batch" | "section">,
): string[] {
  const key = groupKey(row);
  const dash = key.indexOf("-");
  if (dash < 0 || !key.includes("+")) return [key];
  const batch = key.slice(0, dash);
  return key
    .slice(dash + 1)
    .split("+")
    .map((part) => `${batch}-${part.trim()}`);
}

/** The active sections of every batch, newest batch first. */
export function activeSectionsByBatch(
  sections: readonly Pick<SectionPolicyRecord, "batch" | "section" | "is_active">[],
): ReadonlyMap<string, readonly string[]> {
  const found = new Map<string, Set<string>>();
  for (const s of sections) {
    if (!s.is_active) continue;
    const batch = normalizeBatchLabel(s.batch);
    found.set(batch, (found.get(batch) ?? new Set()).add(s.section.trim().toUpperCase()));
  }
  return new Map(
    [...found]
      .sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true }))
      .map(([batch, list]) => [batch, [...list].sort((a, b) => a.localeCompare(b))]),
  );
}

// ── Section assignments ─────────────────────────────────────────────────────

/** One teacher, one course, one batch, one section. This is what every count counts. */
export interface SectionAssignment {
  key: string;
  /** The first row that says so. */
  rowId: string;
  teacher: string;
  courseCode: string;
  courseTitle: string;
  batch: string;
  /** A joint row such as "B+C" is one class group, so one assignment. */
  section: string;
  otherDepartment: boolean;
  /** Projects and theses have no class in the routine. */
  noClasses: boolean;
}

export interface TeacherAssignments {
  assignments: SectionAssignment[];
  /** Rows that name the teacher but no batch or course, so they cannot be counted. */
  incomplete: DistributionBoardRow[];
}

export const NO_ASSIGNMENTS: TeacherAssignments = { assignments: [], incomplete: [] };

/**
 * Teacher acronym to their section assignments. Teachers with none are absent.
 * Special courses belong to no section, so they are never counted (CRS-09).
 */
export function assignmentsByTeacher(
  rows: readonly DistributionBoardRow[],
): Map<string, TeacherAssignments> {
  const found = new Map<
    string,
    { assignments: Map<string, SectionAssignment>; incomplete: DistributionBoardRow[] }
  >();
  for (const row of rows) {
    if (isSpecialBatch(row.batch)) continue;
    const courseCode = normalizeCourseCode(row.courseCode);
    const batch = normalizeBatchLabel(row.batch);
    const otherDepartment = isOtherDepartment(row);
    const complete = Boolean(courseCode && batch && (row.section.trim() || otherDepartment));
    for (const teacher of teachersOf(row)) {
      const mine = found.get(teacher) ?? {
        assignments: new Map<string, SectionAssignment>(),
        incomplete: [] as DistributionBoardRow[],
      };
      found.set(teacher, mine);
      if (!complete) {
        mine.incomplete.push(row);
        continue;
      }
      const key = `${teacher}|${courseSectionKey(row)}`;
      if (mine.assignments.has(key)) continue;
      mine.assignments.set(key, {
        key,
        rowId: row.id,
        teacher,
        courseCode,
        courseTitle: row.courseTitle.trim() || courseCode,
        batch,
        section: row.section.trim().toUpperCase(),
        otherDepartment,
        noClasses: isNonTimetabledProjectRow({
          title: row.courseTitle,
          dept: row.conductingDept,
          teacherRaw: row.teacherAcronyms.join(" / ") || row.teacherRaw,
        }),
      });
    }
  }
  return new Map(
    [...found].map(([teacher, { assignments, incomplete }]) => [
      teacher,
      {
        assignments: [...assignments.values()].sort(
          (a, b) =>
            a.courseCode.localeCompare(b.courseCode) ||
            a.batch.localeCompare(b.batch, undefined, { numeric: true }) ||
            a.section.localeCompare(b.section),
        ),
        incomplete,
      },
    ]),
  );
}

/** Every teacher's section assignments together. */
export function countAssignments(rows: readonly DistributionBoardRow[]): number {
  let total = 0;
  for (const { assignments } of assignmentsByTeacher(rows).values()) total += assignments.length;
  return total;
}

// ── What needs a person's attention ─────────────────────────────────────────

export interface AssignmentIssue {
  code:
    | "no_course"
    | "unknown_course"
    | "inactive_course"
    | "special_course"
    | "no_batch"
    | "no_section"
    | "unknown_section"
    | "unlisted_teacher"
    | "inactive_teacher"
    | "duplicate"
    | "overlap";
  message: string;
}

export interface AssignmentReferences {
  /** Null while loading or when the list does not exist, so nothing is called unknown. */
  courses: readonly CatalogCourseRecord[] | null;
  sections: readonly SectionPolicyRecord[] | null;
  faculty: readonly TimetableFacultyRecord[] | null;
}

/**
 * Problems of each row, by row id. Nothing is corrected or guessed here.
 * A row without a teacher has no problem: it is simply not assigned yet (CRS-06).
 */
export function assignmentIssues(
  rows: readonly DistributionBoardRow[],
  { courses, sections, faculty }: AssignmentReferences,
): Map<string, AssignmentIssue[]> {
  const catalog = new Map((courses ?? []).map((c) => [normalizeCourseCode(c.code), c]));
  const sectionActive = new Map<string, boolean>();
  for (const s of sections ?? []) {
    const key = normalizeDistributionSectionKey(s.batch, s.section);
    if (key) sectionActive.set(key, sectionActive.get(key) === true || s.is_active);
  }
  const teacherActive = new Map(
    (faculty ?? []).map((f) => [f.acronym.trim().toUpperCase(), f.is_active !== false]),
  );

  // Who already has the course in a section, to find repeated and overlapping rows.
  const listed = new Map<string, string[]>();
  const holders = new Map<string, Set<string>>();
  for (const row of rows) {
    const courseCode = normalizeCourseCode(row.courseCode);
    if (!courseCode || !row.batch.trim()) continue;
    const key = courseSectionKey(row);
    // Two rows for two different teachers are co-teaching, not a repeat.
    const teachers = teachersOf(row);
    listed.set(key, [...(listed.get(key) ?? []), ...(teachers.length > 0 ? teachers : [""])]);
    for (const member of memberSections(row)) {
      const id = `${courseCode}|${member}`;
      holders.set(id, (holders.get(id) ?? new Set<string>()).add(groupKey(row)));
    }
  }

  const out = new Map<string, AssignmentIssue[]>();
  for (const row of rows) {
    const issues: AssignmentIssue[] = [];
    const add = (code: AssignmentIssue["code"], message: string) =>
      issues.push({ code, message });
    const courseCode = normalizeCourseCode(row.courseCode);
    const otherDepartment = isOtherDepartment(row);
    const special = isSpecialBatch(row.batch);

    if (!courseCode) add("no_course", "No course chosen");
    else if (courses && !catalog.has(courseCode))
      add("unknown_course", `${courseCode} is not in Courses`);
    else if (catalog.get(courseCode)?.is_active === false)
      add("inactive_course", `${courseCode} is inactive in Courses`);
    else if (catalog.get(courseCode)?.is_special && !special)
      add("special_course", `${courseCode} is a Special course, so the routine leaves this row out`);

    if (special) {
      // It has no batch or section to check.
    } else if (!row.batch.trim()) add("no_batch", "No batch, so it counts for nobody");
    else if (!otherDepartment && !row.section.trim()) add("no_section", "No section chosen");
    // Retake and similar groups of our own are not kept in Batches.
    else if (sections && isPositiveIntegerBatch(row.batch) && !otherDepartment && !sectionActive.get(groupKey(row))) {
      const missing = memberSections(row).filter((s) => !sectionActive.get(s));
      if (missing.length > 0)
        add(
          "unknown_section",
          `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not an active section in Batches`,
        );
    }

    if (faculty) {
      for (const teacher of teachersOf(row)) {
        // N1, N2 … get their Faculty record when the assignments are saved.
        if (!teacherActive.has(teacher) && !isToBeAppointed(teacher))
          add("unlisted_teacher", `${teacher} is not in Faculty`);
        else if (teacherActive.get(teacher) === false)
          add("inactive_teacher", `${teacher} is inactive in Faculty`);
      }
    }

    if (courseCode && row.batch.trim()) {
      const key = courseSectionKey(row);
      const names = listed.get(key) ?? [];
      if (names.length > 1 && (names.includes("") || new Set(names).size < names.length)) {
        add("duplicate", `${courseCode} for ${groupKey(row)} is listed more than once`);
      }
      const others = new Set(
        memberSections(row).flatMap((m) => [...(holders.get(`${courseCode}|${m}`) ?? [])]),
      );
      others.delete(groupKey(row));
      if (others.size > 0)
        add("overlap", `${groupKey(row)} shares students with ${[...others].join(", ")} in this course`);
    }
    if (issues.length > 0) out.set(row.id, issues);
  }
  return out;
}

// ── Comparing two versions ──────────────────────────────────────────────────

/**
 * What a row decides. A change of these is a change of the assignment. Title,
 * credit and department belong to Courses, so they are not part of it.
 */
const contentOf = (row: DistributionBoardRow): string =>
  JSON.stringify([
    normalizeCourseCode(row.courseCode),
    groupKey(row),
    [...teachersOf(row)].sort(),
    isOtherDepartment(row),
  ]);

/** Ids of rows that are new or differ from the saved ones. */
export function changedRowIds(
  saved: readonly DistributionBoardRow[],
  current: readonly DistributionBoardRow[],
): Set<string> {
  if (saved === current) return new Set();
  const before = new Map(saved.map((r) => [r.id, r]));
  return new Set(
    current
      .filter((r) => {
        const old = before.get(r.id);
        return !old || (old !== r && contentOf(old) !== contentOf(r));
      })
      .map((r) => r.id),
  );
}

export interface AssignmentDifference {
  added: DistributionBoardRow[];
  removed: DistributionBoardRow[];
  /** Same course and section, different teachers. */
  reassigned: { row: DistributionBoardRow; before: string[]; now: string[] }[];
  unchanged: number;
}

/** What replacing the saved assignments with an uploaded file would change. */
export function compareAssignments(
  saved: readonly DistributionBoardRow[],
  uploaded: readonly DistributionBoardRow[],
): AssignmentDifference {
  const collect = (rows: readonly DistributionBoardRow[]) => {
    const groups = new Map<string, { row: DistributionBoardRow; teachers: Set<string> }>();
    for (const row of rows) {
      const key = courseSectionKey(row);
      const group = groups.get(key) ?? { row, teachers: new Set<string>() };
      teachersOf(row).forEach((t) => group.teachers.add(t));
      groups.set(key, group);
    }
    return groups;
  };
  const before = collect(saved);
  const now = collect(uploaded);
  const diff: AssignmentDifference = { added: [], removed: [], reassigned: [], unchanged: 0 };
  for (const [key, group] of now) {
    const old = before.get(key);
    if (!old) diff.added.push(group.row);
    else {
      const [a, b] = [[...old.teachers].sort(), [...group.teachers].sort()];
      if (a.join() === b.join()) diff.unchanged += 1;
      else diff.reassigned.push({ row: group.row, before: a, now: b });
    }
  }
  for (const [key, group] of before) if (!now.has(key)) diff.removed.push(group.row);
  return diff;
}

// ── Reading a file ──────────────────────────────────────────────────────────

/**
 * A row with a course but no batch is a Special course such as ACM, unless Courses
 * knows the course as a normal one. Then the missing batch is a mistake to correct.
 */
export function markSpecialRows(
  rows: readonly DistributionBoardRow[],
  courses: readonly CatalogCourseRecord[] | null,
): DistributionBoardRow[] {
  const normal = new Set(
    (courses ?? []).filter((c) => !c.is_special).map((c) => normalizeCourseCode(c.code)),
  );
  return rows.map((row) =>
    row.batch.trim() || normal.has(normalizeCourseCode(row.courseCode))
      ? row
      : withSection(row, SPECIAL_BATCH, ""),
  );
}

export interface UnknownInFile {
  courses: { code: string; title: string; credit: number | null; dept: string; special: boolean }[];
  sections: { batch: string; section: string }[];
  teachers: string[];
}

/** What a file names that the Courses, Batches and Faculty pages do not have. Never created here. */
export function unknownInFile(
  rows: readonly DistributionBoardRow[],
  { courses, sections, faculty }: AssignmentReferences,
): UnknownInFile {
  const known = {
    courses: new Set((courses ?? []).map((c) => normalizeCourseCode(c.code))),
    sections: new Set(
      (sections ?? []).map((s) => normalizeDistributionSectionKey(s.batch, s.section)),
    ),
    faculty: new Set((faculty ?? []).map((f) => f.acronym.trim().toUpperCase())),
  };
  const newCourses = new Map<string, UnknownInFile["courses"][number]>();
  const newSections = new Map<string, UnknownInFile["sections"][number]>();
  const newTeachers = new Set<string>();
  for (const row of rows) {
    const code = normalizeCourseCode(row.courseCode);
    if (courses && code && !known.courses.has(code) && !newCourses.has(code)) {
      newCourses.set(code, {
        code,
        title: row.courseTitle.trim(),
        credit: row.credit,
        dept: row.conductingDept.trim().toUpperCase(),
        special: isSpecialBatch(row.batch),
      });
    }
    if (sections && isPositiveIntegerBatch(row.batch) && row.section.trim() && !isOtherDepartment(row)) {
      const batch = normalizeBatchLabel(row.batch);
      for (const key of memberSections(row)) {
        // A section named "B+C" may itself be in Batches.
        if (known.sections.has(key) || known.sections.has(groupKey(row))) continue;
        newSections.set(key, { batch, section: key.slice(batch.length + 1) });
      }
    }
    if (faculty) {
      for (const t of teachersOf(row)) {
        if (!known.faculty.has(t) && !isToBeAppointed(t)) newTeachers.add(t);
      }
    }
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  return {
    courses: [...newCourses.values()].sort((a, b) => byName(a.code, b.code)),
    sections: [...newSections].sort(([a], [b]) => byName(a, b)).map(([, s]) => s),
    teachers: [...newTeachers].sort(byName),
  };
}

export interface CourseDifference {
  code: string;
  inCourses: string;
  inFile: string;
}

/** Courses whose title or credit in the file is not what Courses has, once per course. */
export function courseDifferences(
  rows: readonly DistributionBoardRow[],
  courses: readonly CatalogCourseRecord[] | null,
): CourseDifference[] {
  const catalog = new Map((courses ?? []).map((c) => [normalizeCourseCode(c.code), c]));
  const plain = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const found = new Map<string, CourseDifference>();
  for (const row of rows) {
    const code = normalizeCourseCode(row.courseCode);
    const course = catalog.get(code);
    if (!course || found.has(code)) continue;
    const title = row.courseTitle.trim();
    const otherTitle = Boolean(title) && title !== code && plain(title) !== plain(course.title);
    const otherCredit = row.credit !== null && row.credit !== course.credit;
    if (!otherTitle && !otherCredit) continue;
    const words = (t: string, credit: number | null) =>
      [otherTitle && t, otherCredit && `${credit} credit`].filter(Boolean).join(", ");
    found.set(code, {
      code,
      inCourses: words(course.title, course.credit),
      inFile: words(title, row.credit),
    });
  }
  return [...found.values()].sort((a, b) => a.code.localeCompare(b.code));
}

// ── Editing ─────────────────────────────────────────────────────────────────

/** The course's own facts come from Courses, so they are never typed twice. */
export function withCourse(
  row: DistributionBoardRow,
  course: CatalogCourseRecord,
): DistributionBoardRow {
  return {
    ...row,
    courseCode: normalizeCourseCode(course.code),
    courseTitle: course.title.trim() || course.code,
    credit: course.credit,
    conductingDept: course.dept_code.trim().toUpperCase(),
  };
}

export function withSection(
  row: DistributionBoardRow,
  batch: string,
  section: string,
): DistributionBoardRow {
  const cleanBatch = normalizeBatchLabel(batch);
  const cleanSection = section.trim().replace(/\s*\+\s*/g, "+").toUpperCase();
  return {
    ...row,
    batch: cleanBatch,
    section: cleanSection,
    sectionKey: normalizeDistributionSectionKey(cleanBatch, cleanSection),
    isService: resolveBoardRowIsService(cleanBatch, cleanSection),
    // The number of students belongs to the old section.
    students: null,
  };
}

export function withTeachers(
  row: DistributionBoardRow,
  teachers: readonly string[],
): DistributionBoardRow {
  const clean = [...new Set(teachers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  return { ...row, teacherRaw: clean.join(" / "), teacherAcronyms: clean };
}

export const emptyAssignment = (id: string): DistributionBoardRow => ({
  id,
  batch: "",
  section: "",
  sectionKey: null,
  courseCode: "",
  courseTitle: "",
  credit: null,
  conductingDept: "",
  teacherRaw: "",
  teacherAcronyms: [],
  isService: false,
  students: null,
});
