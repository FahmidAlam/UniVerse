import { normalizeCourseCode } from "@/core/utils/courseCode";
import { isSpecialBatch, SPECIAL_BATCH } from "@/core/utils/specialCourses";
import { classProblems, requestedRooms } from "@/features/admin/services/appointTeacher";
import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import {
  inferRoomPoolRole,
  type RoomPoolRole,
  type TimetableRoomRecord,
} from "@/features/admin/services/roomsService";
import {
  resolveEffectiveFridayJummahPeriod,
  type PeriodDefinition,
  type TimetableSettingsRecord,
} from "@/features/admin/services/settingsService";
import { slotCovers } from "@/features/admin/services/teacherSlots";
import { detectRoutineClashes, teacherCodesOf } from "@/features/routine/services/routineService";
import type { RoutineRow, RoutineWriteInput } from "@/features/routine/types";

/** Special courses such as ACM: placed by hand, never by the solver (CRS-09). */

export const specialClassesOf = (routine: readonly RoutineRow[], code: string): RoutineRow[] =>
  routine.filter(
    (r) =>
      isSpecialBatch(r.batch) && normalizeCourseCode(r.subject_code) === normalizeCourseCode(code),
  );

const ROOM_TYPES: Record<"theory" | "lab", readonly RoomPoolRole[]> = {
  theory: ["general", "gallery", "cse_lab"],
  lab: ["cse_lab"],
};

function roomsFor(course: CatalogCourseRecord, rooms: readonly TimetableRoomRecord[]) {
  const fixed = course.fixed_rooms ?? [];
  return rooms.filter((r) => {
    if (!r.is_active) return false;
    if (fixed.length > 0) return fixed.includes(r.name);
    if (course.class_type === "lab" && course.is_physics_lab) {
      return inferRoomPoolRole(r) === "physics_lab";
    }
    return ROOM_TYPES[course.class_type].includes(inferRoomPoolRole(r));
  });
}

export interface FreeSlot {
  day: string;
  period: PeriodDefinition;
  rooms: string[];
}

/** Every slot of the week in which the teacher and at least one suitable room are free. */
export function freeSlots({
  course,
  teacher,
  routine,
  rooms,
  settings,
}: {
  course: CatalogCourseRecord;
  teacher: TimetableFacultyRecord;
  routine: readonly RoutineRow[];
  rooms: readonly TimetableRoomRecord[];
  settings: TimetableSettingsRecord;
}): FreeSlot[] {
  const jummah = resolveEffectiveFridayJummahPeriod(settings);
  const theirs = routine.filter((r) => teacherCodesOf(r).includes(teacher.acronym));
  const wanted = requestedRooms(teacher, course.class_type);
  const usable = roomsFor(course, rooms).filter(
    (r) => wanted.length === 0 || wanted.includes(r.name),
  );
  const found: FreeSlot[] = [];
  for (const day of settings.working_days) {
    for (const period of settings.periods) {
      if (
        settings.online_periods.includes(period.idx) ||
        settings.excluded_periods.includes(period.idx) ||
        (settings.blocked_periods[day] ?? []).includes(period.idx) ||
        (day === "Friday" && jummah === period.idx)
      ) {
        continue;
      }
      const at = { day, time_start: period.start, time_end: period.end };
      if (classProblems(teacher, at, theirs, settings.periods).length > 0) continue;
      const free = usable
        .filter((room) => {
          const open = room.available_slots ?? [];
          return (
            !(room.unavailable_days ?? []).includes(day) &&
            !(room.booked_slots ?? []).some((s) => slotCovers(s, at, settings.periods)) &&
            (open.length === 0 || open.some((s) => slotCovers(s, at, settings.periods))) &&
            detectRoutineClashes(
              { ...at, teacher_code: null, room: room.name, batch: "", section: "" },
              routine,
            ).length === 0
          );
        })
        .map((r) => r.name);
      if (free.length > 0) found.push({ day, period, rooms: free });
    }
  }
  return found;
}

export function specialClassInput(
  course: CatalogCourseRecord,
  teacher: TimetableFacultyRecord,
  slot: FreeSlot,
  room: string,
  versionId: string,
): RoutineWriteInput {
  return {
    day: slot.day,
    time_start: slot.period.start,
    time_end: slot.period.end,
    subject: course.title,
    subject_code: normalizeCourseCode(course.code),
    teacher_code: teacher.acronym,
    teacher_codes: [teacher.acronym],
    teacher_name: teacher.full_name ?? teacher.acronym,
    room,
    batch: SPECIAL_BATCH,
    section: normalizeCourseCode(course.code),
    semester: 0,
    is_active: true,
    is_service: false,
    routine_version_id: versionId,
  };
}
