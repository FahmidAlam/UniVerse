import { describe, expect, it } from "vitest";
import type { SectionPolicyRecord } from "@/features/admin/services/batchesService";
import {
  assignmentIssues,
  assignmentsByTeacher,
  changedRowIds,
  compareAssignments,
  countAssignments,
  emptyAssignment,
  withCourse,
  withSection,
  withTeachers,
  type AssignmentReferences,
} from "@/features/admin/services/courseAssignments";
import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import type { DistributionBoardRow } from "@/features/routine/services/workbookCourseScanner";

let next = 0;
/** "CSE-1101 62-A T1/T2" */
const row = (text: string, over: Partial<DistributionBoardRow> = {}): DistributionBoardRow => {
  const [code = "", group = "", teachers = ""] = text.split(" ");
  const [batch = "", section = ""] = group.split("-");
  return {
    ...withTeachers(
      withSection(emptyAssignment(`r${next++}`), batch, section),
      teachers.split("/"),
    ),
    courseCode: code,
    courseTitle: `Title of ${code}`,
    conductingDept: "CSE",
    credit: 3,
    ...over,
  };
};
const rows = (...texts: string[]) => texts.map((t) => row(t));
const countOf = (teacher: string, list: DistributionBoardRow[]) =>
  assignmentsByTeacher(list).get(teacher)?.assignments.length ?? 0;

const courses = (...codes: string[]) =>
  codes.map((code) => ({
    code,
    title: `Title of ${code}`,
    credit: 3,
    dept_code: "CSE",
    default_weekly_sessions: 2,
    is_active: !code.startsWith("OLD"),
  })) as CatalogCourseRecord[];
const sections = (...keys: string[]) =>
  keys.map((k) => {
    const [batch, section] = k.split("-");
    return { batch, section, is_active: true };
  }) as SectionPolicyRecord[];
const faculty = (...codes: string[]) =>
  codes.map((acronym) => ({
    acronym,
    is_active: acronym !== "GONE",
  })) as TimetableFacultyRecord[];
const lists: AssignmentReferences = {
  courses: courses("CSE-1101", "CSE-2201", "OLD-1"),
  sections: sections("62-A", "62-B", "62-C", "63-A", "63-B"),
  faculty: faculty("T1", "T2", "GONE"),
};
const codesOf = (list: DistributionBoardRow[], refs = lists) =>
  [...assignmentIssues(list, refs).values()].flat().map((i) => i.code);

describe("counting section assignments (CRS-05)", () => {
  it.each([
    ["the same course in two sections", ["CSE-1101 62-A T1", "CSE-1101 62-B T1"], 2],
    ["two courses in two sections", ["CSE-1101 62-A T1", "CSE-2201 63-B T1"], 2],
    [
      "repeated and different courses",
      ["CSE-1101 62-A T1", "CSE-1101 62-B T1", "CSE-2201 63-A T1"],
      3,
    ],
    ["one section", ["CSE-1101 62-A T1"], 1],
  ])("counts %s", (_name, texts, expected) => {
    expect(countOf("T1", rows(...texts))).toBe(expected);
  });

  it("does not count weekly classes, repeated rows or sections taught by others", () => {
    expect(countOf("T1", [row("CSE-1101 62-A T1", { classesPerWeek: 4 })])).toBe(1);
    expect(countOf("T1", rows("CSE-1101 62-A T1", "cse-1101 62.0-a T1"))).toBe(1);
    const offered = rows("CSE-1101 62-A T1", "CSE-1101 62-B T2", "CSE-1101 62-C");
    expect([countOf("T1", offered), countOf("T2", offered)]).toEqual([1, 1]);
    expect(countAssignments(offered)).toBe(2);
  });

  it("keeps the same section letter of two batches apart", () => {
    expect(countOf("T1", rows("CSE-1101 62-A T1", "CSE-1101 63-A T1"))).toBe(2);
  });

  it("counts sections taught together as one class, and each co-teacher once", () => {
    const list = rows("CSE-1101 62-B+C T1/T2");
    expect([countOf("T1", list), countOf("T2", list)]).toEqual([1, 1]);
  });

  it("lists every counted section and names rows it cannot count", () => {
    const list = rows("CSE-1101 62-B T1", "CSE-1101 62-A T1", "CSE-2201  T1");
    const mine = assignmentsByTeacher(list).get("T1")!;
    expect(mine.assignments.map((a) => `${a.courseCode} ${a.batch}-${a.section}`)).toEqual([
      "CSE-1101 62-A",
      "CSE-1101 62-B",
    ]);
    expect(mine.incomplete).toHaveLength(1);
  });
});

describe("rows that need a person", () => {
  it("accepts a complete row and a section without a teacher", () => {
    expect(codesOf(rows("CSE-1101 62-A T1", "CSE-1101 62-B"))).toEqual([]);
  });

  it("names everything that is not in Courses, Batches or Faculty, and changes nothing", () => {
    const list = rows("CSE-9999 62-A T1", "CSE-1101 62-Z T1", "CSE-1101 62-A XYZ", "OLD-1 62-B GONE");
    const before = JSON.stringify(list);
    expect(codesOf(list)).toEqual([
      "unknown_course",
      "unknown_section",
      "unlisted_teacher",
      "inactive_course",
      "inactive_teacher",
    ]);
    expect(JSON.stringify(list)).toBe(before);
    expect(codesOf(rows("CSE-1101  T1"))).toEqual(["no_batch"]);
    expect(codesOf(rows("CSE-1101 62- T1"))).toEqual(["no_section"]);
  });

  it("finds repeated rows and sections that share students, but allows co-teaching", () => {
    expect(codesOf(rows("CSE-1101 62-A T1", "CSE-1101 62-A T1"))).toEqual(["duplicate", "duplicate"]);
    expect(codesOf(rows("CSE-1101 62-A T1", "CSE-1101 62-A"))).toEqual(["duplicate", "duplicate"]);
    expect(codesOf(rows("CSE-1101 62-B+C T1", "CSE-1101 62-C T2"))).toEqual(["overlap", "overlap"]);
    expect(codesOf(rows("CSE-1101 62-A T1", "CSE-1101 62-A T2"))).toEqual([]);
  });

  it("calls nothing unknown while the lists are still loading", () => {
    expect(
      codesOf(rows("CSE-9999 62-Z XYZ"), { courses: null, sections: null, faculty: null }),
    ).toEqual([]);
  });
});

describe("comparing and editing", () => {
  it("shows what a file changes", () => {
    const saved = rows("CSE-1101 62-A T1", "CSE-1101 62-B T1", "CSE-2201 63-A T2");
    const diff = compareAssignments(saved, rows("CSE-1101 62-A T1", "CSE-1101 62-B T2", "CSE-2201 63-B T2"));
    expect(diff.unchanged).toBe(1);
    expect(diff.added.map((r) => r.section)).toEqual(["B"]);
    expect(diff.removed.map((r) => r.section)).toEqual(["A"]);
    expect(diff.reassigned.map((r) => [r.before, r.now])).toEqual([[["T1"], ["T2"]]]);
  });

  it("marks a row as changed only when its content differs", () => {
    const saved = rows("CSE-1101 62-A T1", "CSE-1101 62-B T1");
    expect(changedRowIds(saved, saved.map((r) => ({ ...r }))).size).toBe(0);
    const edited = [saved[0]!, withTeachers(saved[1]!, ["T2"])];
    expect([...changedRowIds(saved, edited)]).toEqual([saved[1]!.id]);
  });

  it("takes the course's facts from Courses and drops the old section's students", () => {
    const course = { ...courses("CSE-2201")[0]!, credit: 1.5 };
    const edited = withCourse(row("CSE-1101 62-A T1", { students: 40 }), course);
    expect(edited).toMatchObject({
      courseCode: "CSE-2201",
      courseTitle: "Title of CSE-2201",
      credit: 1.5,
      teacherAcronyms: ["T1"],
      students: 40,
    });
    expect(withSection(edited, "63", "b")).toMatchObject({ sectionKey: "63-B", students: null });
  });
});
