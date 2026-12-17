import type { SolverConflictItem } from "@/features/routine/types";

const PAGE_LABELS: Record<string, string> = {
  "/admin/timetable/faculty": "Fix in Faculty",
  "/admin/timetable/rooms": "Fix in Rooms",
  "/admin/timetable/batches": "Fix in Batches",
  "/admin/timetable/courses": "Fix in Courses",
  "/admin/timetable/course-assignments": "Fix in Course Assignments",
  "/admin/scheduling": "Open Committee Rules",
  "/admin/timetable/settings": "Fix in Settings",
};

const PAGE_BY_ENTITY: Record<string, string> = {
  faculty: "/admin/timetable/faculty",
  room: "/admin/timetable/rooms",
  section: "/admin/timetable/batches",
  course: "/admin/timetable/courses",
  settings: "/admin/timetable/settings",
};

/** Pages that open one record from `?edit=`. */
const OPENS_RECORD = new Set(
  ["faculty", "room", "section", "course"].map((entity) => PAGE_BY_ENTITY[entity]),
);

/** Where a problem is fixed, down to the record when the problem names one. */
export function fixLinkFor(conflict: SolverConflictItem): { to: string; label: string } {
  if (conflict.code === "teacher_not_in_faculty_list") {
    const code = (conflict.entity_id ?? "").trim();
    return {
      to: `/admin/timetable/faculty${code ? `?new=${encodeURIComponent(code)}` : ""}`,
      label: "Add to Faculty",
    };
  }
  if (conflict.code === "teacher_type_unconfirmed") {
    return { to: "/admin/timetable/faculty?filter=type", label: "Confirm Types" };
  }
  if (conflict.code === "other_department_no_room" || conflict.code === "other_department_room_shortage") {
    return { to: "/admin/timetable/rooms", label: "Fix in Rooms" };
  }
  if (conflict.code === "other_department_classes_left_out") {
    return { to: "/admin/timetable/faculty?filter=other-departments", label: "See Teachers" };
  }
  const entityPage = PAGE_BY_ENTITY[conflict.entity_type];
  const page =
    conflict.suggested_route && PAGE_LABELS[conflict.suggested_route]
      ? conflict.suggested_route
      : (entityPage ?? "/admin/scheduling");
  const record = (conflict.entity_id ?? "").trim();
  const opensRecord =
    record !== "" && page === entityPage && OPENS_RECORD.has(page) && !record.includes(",");
  return {
    to: opensRecord ? `${page}?edit=${encodeURIComponent(record)}` : page,
    label: PAGE_LABELS[page] ?? "Open Committee Rules",
  };
}
