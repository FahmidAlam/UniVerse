import { describe, expect, it } from "vitest";
import { describeWeeklyClasses, weeklyClassesOf } from "@/core/utils/classesPerWeek";
import { fillAllSlots, slotMoves, withGapAfter, withSlotLength } from "@/core/utils/slotTimes";
import { nextPlaceholder } from "@/core/utils/teacherPlaceholders";
import {
  appointmentProblems,
  classProblems,
  handOver,
  publishedClassesOf,
  routineChanges,
} from "@/features/admin/services/appointTeacher";
import {
  countAssignments,
  courseDifferences,
  markSpecialRows,
  unknownInFile,
} from "@/features/admin/services/courseAssignments";
import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import type { TimetableRoomRecord } from "@/features/admin/services/roomsService";
import { getDefaultPeriods7, getDefaultSettings } from "@/features/admin/services/settingsService";
import { freeSlots, specialClassInput } from "@/features/admin/services/specialPlacement";
import { assembleEngineConfigFromRecords } from "@/features/routine/services/buildEngineConfig";
import { parseDistributionBoardRowsFromText } from "@/features/routine/services/workbookCourseScanner";
import type { RoutineRow } from "@/features/routine/types";
import { DEFAULT_POLICY_SNAPSHOT_FORM } from "@/features/scheduling/services/policySnapshotService";

const HEADER =
  "Batch\tSection\tCourse Code\tCourse Title\tCredit\tPrerequisite\tConducting Dept\tNo. of Students\tTeacher\tNo. Of Classes\tClass Duration\tClass/Week";
const sheet = (...lines: string[]) => parseDistributionBoardRowsFromText([HEADER, ...lines].join("\n"));
const course = (code: string, over: Partial<CatalogCourseRecord> = {}) =>
  ({
    id: code,
    code,
    title: `Title of ${code}`,
    credit: 3,
    dept_code: "CSE",
    class_type: "theory",
    default_weekly_sessions: null,
    is_active: true,
    is_special: false,
    ...over,
  }) as CatalogCourseRecord;
const person = (acronym: string, over: Partial<TimetableFacultyRecord> = {}) =>
  ({
    id: acronym,
    acronym,
    full_name: `Teacher ${acronym}`,
    off_days: [],
    is_active: true,
    courses: [],
    employment_type: "permanent",
    ...over,
  }) as unknown as TimetableFacultyRecord;
const periods = getDefaultPeriods7();
let n = 0;
const held = (
  code: string,
  group: string,
  who: string,
  day: string,
  slot: number,
  over: Partial<RoutineRow> = {},
): RoutineRow => {
  const [batch = "", section = ""] = group.split("-");
  const p = periods[slot - 1]!;
  return {
    id: `c${n++}`,
    day,
    time_start: `${p.start}:00`,
    time_end: `${p.end}:00`,
    subject: code,
    subject_code: code,
    teacher_name: who,
    teacher_code: who,
    teacher_codes: [who],
    room: "R1",
    batch,
    section,
    semester: 1,
    is_active: true,
    is_service: false,
    ...over,
  } as RoutineRow;
};

describe("classes per week", () => {
  const count = (class_type: "theory" | "lab", credit: number, over = {}) =>
    weeklyClassesOf({ class_type, credit, ...over }).count;

  it("follows the committee's table", () => {
    expect([count("theory", 3), count("theory", 2)]).toEqual([2, 1]);
    expect([count("lab", 2), count("lab", 1.5), count("lab", 1)]).toEqual([3, 2, 1]);
  });

  it("says whether Settings or the course decides", () => {
    const own = weeklyClassesOf({ class_type: "theory", credit: 2, theory_slot_mode: "consecutive_pair" });
    expect(describeWeeklyClasses(own)).toBe("2, set for this course");
    const table = { theory: { "3": 4 }, lab: {} };
    const usual = weeklyClassesOf({ class_type: "theory", credit: 3 }, table);
    expect(describeWeeklyClasses(usual)).toBe("4, from Settings");
    expect(weeklyClassesOf({ class_type: "theory", credit: 1 }, table).from).toBe("missing");
  });

  it("never takes a count from the file", () => {
    const [row] = sheet("62\tA\tCSE-1101\tTitle\t2\t\tCSE\t40\tT1\t28\t75\t3");
    expect(JSON.stringify(row)).not.toMatch(/classesPerWeek|totalClasses/);
  });
});

describe("slot times", () => {
  const pattern = { start: "09:00", lengthMinutes: 60, gapMinutes: 0, breakAfter: 3, breakMinutes: 30 };

  it("fills every slot and leaves room for one break", () => {
    const filled = fillAllSlots(periods, pattern).filter((p) => p.idx < 8);
    expect(filled.map((p) => `${p.start}-${p.end}`)).toEqual([
      "09:00-10:00",
      "10:00-11:00",
      "11:00-12:00",
      "12:30-13:30",
      "13:30-14:30",
      "14:30-15:30",
      "15:30-16:30",
    ]);
  });

  it("moves the later slots when one length or gap changes", () => {
    const filled = fillAllSlots(periods, pattern);
    expect(withSlotLength(filled, 2, 90)[2]).toMatchObject({ start: "11:30", end: "12:30" });
    expect(withGapAfter(filled, 1, 10)[1]).toMatchObject({ start: "10:10", end: "11:10" });
    const moves = slotMoves(filled, withSlotLength(filled, 6, 75));
    expect(moves.map((m) => m.idx)).toEqual([6, 7]);
    expect(moves[1]).toMatchObject({ from_start: "15:30", to_start: "15:45" });
  });
});

describe("importing a file", () => {
  const rows = sheet(
    "62\tA\tCSE-1101\tOther title\t2\t\tCSE\t40\tT1",
    "62\tZ\tCSE-9999\tNew course\t3\t\tCSE\t40\tT9",
    "62\tA\tCSE-2201\tTitle of CSE-2201\t3\t\tCSE\t40\tN1",
  );
  const lists = {
    courses: [course("CSE-1101"), course("CSE-2201")],
    sections: [{ batch: "62", section: "A", is_active: true }] as never,
    faculty: [person("T1")],
  };

  it("lists what is unknown instead of creating it, and knows N1 is not a name", () => {
    expect(unknownInFile(rows, lists)).toEqual({
      courses: [{ code: "CSE-9999", title: "New course", credit: 3, dept: "CSE", special: false }],
      sections: [{ batch: "62", section: "Z" }],
      teachers: ["T9"],
    });
  });

  it("shows another title or credit once per course", () => {
    expect(courseDifferences(rows, lists.courses).map((d) => d.code)).toEqual(["CSE-1101"]);
  });

  it("treats a course without a batch as Special and counts it for nobody", () => {
    const [acm] = markSpecialRows(sheet("\t\tACM-2000\tPractice\t1.5\t\tCSE\t\tEMT"), lists.courses);
    expect(acm!.batch).toBe("Special");
    expect(countAssignments([acm!])).toBe(0);
    // A normal course without a batch is a mistake, not a Special course.
    const [normal] = markSpecialRows(sheet("\t\tCSE-1101\tTitle\t3\t\tCSE\t\tT1"), lists.courses);
    expect(normal!.batch).toBe("");
  });
});

describe("teachers still to be appointed", () => {
  const rows = sheet(
    "64\tE\tCSE-2221\tA\t3\t\tCSE\t40\tN1",
    "64\tF\tCSE-2221\tA\t3\t\tCSE\t40\tN1",
    "64\tG\tCSE-2221\tA\t3\t\tCSE\t40\tT1",
  );
  const routine = [
    held("CSE-2221", "64-E", "N1", "Sunday", 1),
    held("CSE-2221", "64-F", "N1", "Monday", 2),
    held("CSE-2221", "64-G", "T1", "Sunday", 1),
  ];
  // One class a day here, so the daily minimum is not what is tested.
  const policy = { ...DEFAULT_POLICY_SNAPSHOT_FORM.policyPayload, faculty_min_classes_per_day: 1 };
  const check = (who: TimetableFacultyRecord) =>
    appointmentProblems({
      classes: publishedClassesOf(routine, rows, new Set(rows.map((r) => r.id)), "N1"),
      routine,
      teacher: who,
      rowsAfter: handOver(rows, new Set(rows.map((r) => r.id)), "N1", who.acronym),
      periods,
      workingDays: getDefaultSettings().working_days,
      policy,
      labCodes: new Set(),
    }).map((p) => p.message);

  it("numbers the next one", () => {
    expect(nextPlaceholder([])).toBe("N1");
    expect(nextPlaceholder(["T1", "N1", "N2"])).toBe("N3");
  });

  it("hands over all classes, or only the chosen ones", () => {
    const one = new Set([rows[0]!.id]);
    expect(publishedClassesOf(routine, rows, one, "N1").map((r) => r.section)).toEqual(["E"]);
    expect(handOver(rows, one, "N1", "NEW").map((r) => r.teacherAcronyms[0])).toEqual(["NEW", "N1", "T1"]);
    expect(routineChanges([routine[0]!], "N1", person("NEW"))).toEqual([
      { id: routine[0]!.id, from: "N1", teacher_code: "NEW", teacher_codes: ["NEW"], teacher_name: "Teacher NEW" },
    ]);
  });

  it("names every class the person cannot take", () => {
    expect(check(person("NEW"))).toEqual([]);
    expect(check(person("NEW", { off_days: ["Sunday"] }))).toEqual(["Sunday is their day off"]);
    expect(check(person("NEW", { external_blocked_slots: [{ day: "Monday", period_idx: 2 }] }))).toEqual([
      "They are booked then",
    ]);
    expect(check(person("T1")).join()).toContain("They already teach CSE-2221 · 64-G");
  });

  it("keeps two days off in a row for full-time and contractual teachers only", () => {
    // Monday, Wednesday and Friday, then Saturday: no two free days touch.
    const spread = ["Monday", "Wednesday", "Friday", "Saturday"].map((day, i) =>
      held(`CSE-30${i}0`, "63-A", "N9", day, 1),
    );
    const told = (type: string, days = spread, on = true) =>
      appointmentProblems({
        classes: days,
        routine: days,
        teacher: person("NEW", { employment_type: type as never }),
        rowsAfter: [],
        periods,
        workingDays: getDefaultSettings().working_days,
        policy: { ...policy, faculty_consecutive_off_days: on },
        labCodes: new Set(),
      }).some((p) => p.message.includes("two days off in a row"));
    expect(told("permanent")).toBe(true);
    expect(told("contractual")).toBe(true);
    expect(told("adjunct")).toBe(false);
    expect(told("permanent", spread, false)).toBe(false);
    // Without the Saturday class, Saturday and Sunday are the pair.
    expect(told("permanent", spread.slice(0, 3))).toBe(false);
  });

  it("keeps fixed slots of a SUST guest", () => {
    const guest = person("G", {
      preferred_slots: [{ day: "Sunday", period_idx: 2 }],
      preferred_slots_mode: "strict",
    });
    expect(classProblems(guest, routine[0]!, [], periods)).toHaveLength(1);
  });
});

describe("Special courses", () => {
  const acm = course("ACM-2000", { is_special: true });
  const room = (name: string) =>
    ({ id: name, name, is_active: true, is_lab: false, is_gallery: false, room_pool_role: "general" }) as TimetableRoomRecord;

  it("offers only slots in which the teacher and a room are free", () => {
    const routine = [
      held("CSE-1101", "62-A", "EMT", "Sunday", 1, { room: "R2" }),
      held("CSE-1101", "62-B", "T1", "Sunday", 2, { room: "R1" }),
    ];
    const settings = { ...getDefaultSettings(), periods, friday_jummah_period: 4 };
    const slots = freeSlots({
      course: acm,
      teacher: person("EMT"),
      routine,
      rooms: [room("R1")],
      settings,
    });
    const has = (day: string, idx: number) => slots.some((s) => s.day === day && s.period.idx === idx);
    expect([has("Sunday", 1), has("Sunday", 2), has("Sunday", 3)]).toEqual([false, false, true]);
    expect(has("Friday", 4)).toBe(false);
    const placed = specialClassInput(acm, person("EMT"), slots[0]!, "R1", "v1");
    expect(placed).toMatchObject({ batch: "Special", section: "ACM-2000", teacher_code: "EMT", is_service: false });
  });

  it("never reach the solver", () => {
    const { config } = assembleEngineConfigFromRecords({
      rooms: [],
      faculty: [],
      settings: getDefaultSettings(),
      hasSettings: true,
      includeGateCFields: true,
      catalogCourses: [acm, course("CSE-1101")],
    });
    expect(config.courses?.map((c) => c.code)).toEqual(["CSE-1101"]);
  });
});
