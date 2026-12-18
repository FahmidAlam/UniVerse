import { ClockTime } from "@/core/utils/clockTime";
import type { SlotMatrixEntry } from "@/features/admin/components/DaySlotMatrixPicker";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import { HAS_DAY_LIMITS, slotCovers } from "@/features/admin/services/teacherSlots";
import {
  assignmentsByTeacher,
  memberSections,
  withTeachers,
} from "@/features/admin/services/courseAssignments";
import {
  saveDistributionBoardSnapshot,
  type DistributionBoardSnapshot,
} from "@/features/admin/services/courseAssignmentsService";
import {
  ACADEMIC_WEEK_DAYS,
  deleteFacultyRecords,
  fetchFaculty,
  isGuestTeacher,
  type TimetableFacultyRecord,
} from "@/features/admin/services/facultyService";
import type { PeriodDefinition } from "@/features/admin/services/settingsService";
import {
  detectRoutineClashes,
  fetchRoutines,
  setPreviewRoutineTeachers,
  teacherCodesOf,
} from "@/features/routine/services/routineService";
import type { DistributionBoardRow } from "@/features/routine/services/workbookCourseScanner";
import type { RoutineRow } from "@/features/routine/types";
import type {
  CommitteeRulePolicy,
  DailyLoadPolicy,
} from "@/features/scheduling/services/committeeRulePolicy";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

/** Gives the classes of N1, N2 … to a real teacher after the routine is published (FAC-11). */

const swap = (codes: readonly string[], from: string, to: string): string[] => [
  ...new Set(codes.map((c) => (c === from ? to : c))),
];

/** The chosen assignments with the new teacher in place of the placeholder. */
export const handOver = (
  rows: readonly DistributionBoardRow[],
  chosen: ReadonlySet<string>,
  placeholder: string,
  teacher: string,
): DistributionBoardRow[] =>
  rows.map((row) =>
    chosen.has(row.id) ? withTeachers(row, swap(row.teacherAcronyms, placeholder, teacher)) : row,
  );

/** The published classes that belong to one of the chosen assignments. */
export function publishedClassesOf(
  routine: readonly RoutineRow[],
  rows: readonly DistributionBoardRow[],
  chosen: ReadonlySet<string>,
  placeholder: string,
): RoutineRow[] {
  const keys = (code: string, batch: string, section: string) =>
    memberSections({ batch, section }).map((s) => `${normalizeCourseCode(code)}|${s}`);
  const mine = rows.filter((r) => r.teacherAcronyms.includes(placeholder));
  const listed = new Set(mine.flatMap((r) => keys(r.courseCode, r.batch, r.section)));
  const wanted = new Set(
    mine.filter((r) => chosen.has(r.id)).flatMap((r) => keys(r.courseCode, r.batch, r.section)),
  );
  const all = mine.every((r) => chosen.has(r.id));
  return routine.filter((r) => {
    if (!teacherCodesOf(r).includes(placeholder)) return false;
    const own = keys(r.subject_code, r.batch, r.section);
    // A class that Course Assignments no longer lists goes along when everything does.
    return own.some((k) => wanted.has(k)) || (all && !own.some((k) => listed.has(k)));
  });
}

export interface RoutineHandOver {
  id: string;
  from: string | null;
  teacher_code: string;
  teacher_codes: string[];
  teacher_name: string | null;
}

export function routineChanges(
  classes: readonly RoutineRow[],
  placeholder: string,
  teacher: TimetableFacultyRecord,
): RoutineHandOver[] {
  return classes.map((c) => {
    const codes = swap(teacherCodesOf(c), placeholder, teacher.acronym);
    return {
      id: c.id,
      from: c.teacher_code,
      teacher_code: (c.teacher_code ?? placeholder)
        .split(/(\s*[/,&+]\s*)/)
        .map((part) => (part.trim().toUpperCase() === placeholder ? teacher.acronym : part))
        .join(""),
      teacher_codes: codes,
      teacher_name: codes.length === 1 ? (teacher.full_name ?? teacher.acronym) : codes.join(" / "),
    };
  });
}

export interface AppointmentProblem {
  /** The class it is about, or null when it is about the whole week. */
  classId: string | null;
  message: string;
}

export const classLabel = (c: RoutineRow): string =>
  `${c.subject_code} · ${c.batch}-${c.section} · ${c.day} ${ClockTime.toHm(c.time_start)}`;

const inSlots = (
  slots: readonly SlotMatrixEntry[],
  at: Pick<RoutineRow, "day" | "time_start" | "time_end">,
  periods: readonly PeriodDefinition[],
) => slots.some((s) => slotCovers(s, at, periods));

/** Guests and teachers set to "Only these slots" never teach outside them (FAC-02, FAC-05). */
export const keepsToOwnSlots = (teacher: TimetableFacultyRecord): boolean =>
  isGuestTeacher(teacher) || teacher.preferred_slots_mode === "strict";

/** The only rooms the teacher asked for, or an empty list (RM-11). */
export const requestedRooms = (
  teacher: TimetableFacultyRecord,
  classType: "theory" | "lab",
): readonly string[] =>
  (classType === "lab" ? teacher.required_rooms_lab : teacher.required_rooms_theory) ?? [];

/**
 * What keeps a teacher from one slot: a day off, a booked slot, another class, or
 * slots they are bound to. `theirs` are the classes the teacher already has.
 */
export function classProblems(
  teacher: TimetableFacultyRecord,
  at: Pick<RoutineRow, "day" | "time_start" | "time_end">,
  theirs: readonly RoutineRow[],
  periods: readonly PeriodDefinition[],
): string[] {
  const found: string[] = [];
  const covers = (slots: readonly SlotMatrixEntry[]) => inSlots(slots, at, periods);
  if (teacher.off_days.includes(at.day)) found.push(`${at.day} is their day off`);
  if (covers(teacher.external_blocked_slots ?? [])) found.push("They are booked then");
  for (const clash of detectRoutineClashes(
    { ...at, teacher_code: teacher.acronym, room: "", batch: "", section: "" },
    theirs,
  )) {
    found.push(`They already teach ${classLabel(clash.conflictingRow)}`);
  }
  const available = teacher.available_slots ?? [];
  if (available.length > 0 && !covers(available)) {
    found.push("It is not one of their available slots");
  }
  const preferred = teacher.preferred_slots ?? [];
  if (preferred.length > 0 && keepsToOwnSlots(teacher) && !covers(preferred)) {
    found.push("They teach only in their own slots, and this is not one of them");
  }
  return found;
}

/**
 * Everything that would be wrong if the teacher took these published classes:
 * the problems of each class, then the limits of the whole week.
 */
export function appointmentProblems({
  classes,
  routine,
  teacher,
  rowsAfter,
  periods,
  workingDays,
  policy,
  labCodes,
}: {
  classes: readonly RoutineRow[];
  routine: readonly RoutineRow[];
  teacher: TimetableFacultyRecord;
  /** Course Assignments as they would be saved. */
  rowsAfter: readonly DistributionBoardRow[];
  periods: readonly PeriodDefinition[];
  workingDays: readonly string[];
  policy: CommitteeRulePolicy & DailyLoadPolicy;
  /** Codes of the lab courses, from the Courses page. */
  labCodes: ReadonlySet<string>;
}): AppointmentProblem[] {
  const problems: AppointmentProblem[] = [];
  const moved = new Set(classes.map((c) => c.id));
  const others = routine.filter(
    (r) => !moved.has(r.id) && teacherCodesOf(r).includes(teacher.acronym),
  );
  const type = teacher.employment_type ?? "permanent";

  for (const c of classes) {
    for (const message of classProblems(teacher, c, others, periods)) {
      problems.push({ classId: c.id, message });
    }
    const wanted = requestedRooms(
      teacher,
      labCodes.has(normalizeCourseCode(c.subject_code)) ? "lab" : "theory",
    );
    if (wanted.length > 0 && !wanted.includes(c.room.trim().toUpperCase())) {
      problems.push({
        classId: c.id,
        message: `They asked for ${wanted.join(" or ")}, and this class is in ${c.room}`,
      });
    }
  }

  const perDay = new Map<string, number>();
  for (const r of [...others, ...classes]) perDay.set(r.day, (perDay.get(r.day) ?? 0) + 1);
  // Booked slots count toward both limits when Committee Rules say so (FAC-07).
  const bookedOn = (day: string) =>
    policy.count_booked_in_daily_load
      ? periods.filter((p) =>
          inSlots(
            teacher.external_blocked_slots ?? [],
            { day, time_start: p.start, time_end: p.end },
            periods,
          ),
        ).length
      : 0;
  const ownDaily = teacher.max_classes_per_day;
  const daily = policy.max_faculty_classes_per_day;
  const least = policy.faculty_min_classes_per_day;
  for (const [day, count] of perDay) {
    const total = count + bookedOn(day);
    if (ownDaily && count > ownDaily) {
      problems.push({ classId: null, message: `${count} classes on ${day}, and the limit is ${ownDaily}` });
    } else if (total > daily) {
      problems.push({ classId: null, message: `${total} classes on ${day}, and the limit is ${daily}` });
    }
    if (total < least && others.length + classes.length >= least) {
      problems.push({
        classId: null,
        message: `Only ${total} ${total === 1 ? "class" : "classes"} on ${day}, and a teaching day needs ${least}`,
      });
    }
  }
  const preferred = teacher.preferred_slots ?? [];
  if (preferred.length > 0 && !keepsToOwnSlots(teacher)) {
    const week = [...others, ...classes];
    const outside = week.filter((c) => !inSlots(preferred, c, periods));
    const free = workingDays
      .filter((day) => !teacher.off_days.includes(day))
      .flatMap((day) => periods.map((p) => ({ day, time_start: p.start, time_end: p.end })))
      .filter(
        (at) =>
          inSlots(preferred, at, periods) &&
          !inSlots(teacher.external_blocked_slots ?? [], at, periods) &&
          !week.some((c) => c.day === at.day && ClockTime.toHm(c.time_start) === ClockTime.toHm(at.time_start)),
      );
    if (outside.length > 0 && free.length > 0) {
      problems.push({
        classId: null,
        message: `${outside.length} ${outside.length === 1 ? "class is" : "classes are"} outside their preferred slots, and ${free.length} preferred ${free.length === 1 ? "slot is" : "slots are"} still free`,
      });
    }
  }
  const days = perDay.size;
  if (policy.faculty_min_days_off !== null && workingDays.length - days < policy.faculty_min_days_off) {
    problems.push({
      classId: null,
      message: `Classes on ${days} days leave fewer than ${policy.faculty_min_days_off} days off`,
    });
  }
  const isFree = (day: string) => !perDay.has(day);
  const restsTwoDaysInARow = ACADEMIC_WEEK_DAYS.some(
    (day, i) => isFree(day) && isFree(ACADEMIC_WEEK_DAYS[(i + 1) % ACADEMIC_WEEK_DAYS.length]!),
  );
  if (
    policy.faculty_consecutive_off_days &&
    (type === "permanent" || type === "contractual") &&
    !restsTwoDaysInARow
  ) {
    problems.push({
      classId: null,
      message: "These classes leave no two days off in a row, which full-time and contractual teachers get",
    });
  }
  const limits = policy.adjunct_day_limits;
  if (type === HAS_DAY_LIMITS && limits?.mode === "hard") {
    const sections = (assignmentsByTeacher(rowsAfter).get(teacher.acronym)?.assignments ?? []).filter(
      (a) => !a.noClasses,
    ).length;
    const most =
      sections >= 5
        ? limits.five_plus_courses
        : { 2: limits.two_courses, 3: limits.three_courses, 4: limits.four_courses }[sections];
    if (most !== undefined && days > most) {
      problems.push({
        classId: null,
        message: `An adjunct with ${sections} section assignments may come on ${most} days, and this makes ${days}`,
      });
    }
  }
  return problems;
}

/** Saves the assignments and the published routine in one step, or changes nothing. */
export async function appointTeacher(
  {
    board,
    rows,
    changes,
    placeholder,
  }: {
    board: DistributionBoardSnapshot;
    rows: DistributionBoardRow[];
    changes: RoutineHandOver[];
    placeholder: string;
  },
  isDevPreview: boolean,
): Promise<DistributionBoardSnapshot> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const saved = await saveDistributionBoardSnapshot(
      { ...board, rows, basedOn: board.updatedAt },
      isDevPreview,
    );
    setPreviewRoutineTeachers(changes);
    const stillUsed =
      rows.some((r) => r.teacherAcronyms.includes(placeholder)) ||
      (await fetchRoutines(isDevPreview)).some((r) => teacherCodesOf(r).includes(placeholder));
    if (!stillUsed) {
      const left = (await fetchFaculty(isDevPreview)).filter((f) => f.acronym === placeholder);
      await deleteFacultyRecords(left.map((f) => f.id), isDevPreview);
    }
    return saved;
  }
  const { data, error } = await supabase.rpc("appoint_teacher", {
    p_board_rows: rows,
    p_based_on: board.updatedAt,
    p_changes: changes,
    p_placeholder: placeholder,
  });
  if (error) throw new Error(error.message);
  const updatedAt = String((data as { updated_at?: unknown } | null)?.updated_at ?? "");
  return { ...board, rows, rowCount: rows.length, updatedAt: updatedAt || board.updatedAt };
}
