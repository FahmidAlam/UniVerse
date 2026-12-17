import type { DistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import type { SectionPolicyRecord } from "@/features/admin/services/batchesService";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import { extractSemesterFromText } from "@/features/routine/services/workbookSemesterScanner";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

/** Saved values that belong to one semester and need a fresh look in the next. */
export type SemesterItemId = "matrix" | "tri_batches" | "teacher_slots" | "avoid_days";

const SEMESTER_ITEM_IDS: readonly SemesterItemId[] = [
  "matrix",
  "tri_batches",
  "teacher_slots",
  "avoid_days",
];

export interface SemesterReview {
  semester: string;
  kept: SemesterItemId[];
}

export interface SemesterItem {
  id: SemesterItemId;
  title: string;
  value: string;
  to: string;
}

/** "Spring 2027", "spring-27" and "Spring_2027" are the same semester. */
export function sameSemester(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = (v: string | null | undefined) =>
    extractSemesterFromText(v) ?? (v ?? "").trim().toLowerCase();
  return key(a) !== "" && key(a) === key(b);
}

/** Says so when a file or saved list names another semester than Settings. */
export function otherSemesterNote(
  name: string | null | undefined,
  semester: string | null | undefined,
): string | null {
  const named = extractSemesterFromText(name);
  if (!named || !semester?.trim() || sameSemester(named, semester)) return null;
  return `${name} is for ${named}, but the semester in Settings is ${semester}.`;
}

/** The semester a saved list belongs to: the one in its name, else the one in Settings. */
export const semesterOf = (
  name: string | null | undefined,
  semester: string | null | undefined,
): string | null => extractSemesterFromText(name) ?? (semester?.trim() || null);

export function savedOn(iso: string | null | undefined): string {
  const date = new Date(iso ?? "");
  if (Number.isNaN(date.getTime())) return "on an unknown date";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function parseReview(value: unknown): SemesterReview {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const kept = Array.isArray(raw.kept) ? raw.kept : [];
  return {
    semester: typeof raw.semester === "string" ? raw.semester : "",
    kept: SEMESTER_ITEM_IDS.filter((id) => kept.includes(id)),
  };
}

const list = (values: readonly string[], max = 8) =>
  values.length > max
    ? `${values.slice(0, max).join(", ")} and ${values.length - max} more`
    : values.join(", ");

/** What still carries the previous semester's values and was not confirmed yet. */
export function pendingSemesterItems({
  semester,
  review,
  board,
  sections,
  faculty,
}: {
  semester: string;
  review: SemesterReview;
  board: DistributionBoardSnapshot | null;
  sections: readonly SectionPolicyRecord[];
  faculty: readonly TimetableFacultyRecord[];
}): SemesterItem[] {
  if (!semester.trim()) return [];
  const items: SemesterItem[] = [];
  const active = sections.filter((s) => s.is_active);

  // A matrix whose own name says this semester needs no confirmation.
  if (board && board.rowCount > 0 && !sameSemester(board.sourceName, semester)) {
    items.push({
      id: "matrix",
      title: "Course Assignments",
      value: `${board.sourceName}, ${board.rowCount} rows, saved ${savedOn(board.updatedAt)}`,
      to: "/admin/timetable/course-assignments",
    });
  }
  const tri = [
    ...new Set(
      active.filter((s) => s.calendar_system === "trimester").map((s) => s.batch),
    ),
  ].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (tri.length > 0) {
    items.push({
      id: "tri_batches",
      title: "Tri-semester batches",
      value: list(tri),
      to: "/admin/timetable/batches?filter=trimester",
    });
  }
  const withSlots = faculty.filter(
    (f) =>
      f.is_active &&
      ((f.external_blocked_slots?.length ?? 0) > 0 || (f.preferred_slots?.length ?? 0) > 0),
  );
  if (withSlots.length > 0) {
    items.push({
      id: "teacher_slots",
      title: "Booked and green slots",
      value: `${withSlots.length} ${withSlots.length === 1 ? "teacher" : "teachers"}: ${list(withSlots.map((f) => f.acronym).sort())}`,
      to: "/admin/timetable/faculty",
    });
  }
  const avoiding = active.filter((s) => (s.avoid_days ?? []).length > 0);
  if (avoiding.length > 0) {
    const days = [...new Set(avoiding.flatMap((s) => s.avoid_days ?? []))];
    items.push({
      id: "avoid_days",
      title: "Sections that avoid a day",
      value: `${avoiding.length} ${avoiding.length === 1 ? "section" : "sections"} avoid ${days.join(", ")}`,
      to: "/admin/timetable/batches?filter=avoids",
    });
  }
  const kept = sameSemester(review.semester, semester) ? review.kept : [];
  return items.filter((item) => !kept.includes(item.id));
}

// The sample data of the preview workspace needs no review until its semester changes.
let previewReview: SemesterReview = {
  semester: "Spring 2026",
  kept: [...SEMESTER_ITEM_IDS],
};

export async function fetchSemesterReview(isDevPreview: boolean): Promise<SemesterReview> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) return previewReview;
  const { data, error } = await supabase
    .from("timetable_settings")
    .select("semester_review")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return parseReview(data?.semester_review);
}

export async function keepSemesterItems(
  semester: string,
  ids: readonly SemesterItemId[],
  isDevPreview: boolean,
): Promise<SemesterReview> {
  const before = await fetchSemesterReview(isDevPreview);
  const kept = new Set([
    ...(sameSemester(before.semester, semester) ? before.kept : []),
    ...ids,
  ]);
  const next: SemesterReview = {
    semester: semester.trim(),
    kept: SEMESTER_ITEM_IDS.filter((id) => kept.has(id)),
  };
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    previewReview = next;
    return next;
  }
  const { data, error } = await supabase
    .from("timetable_settings")
    .update({ semester_review: next })
    .eq("id", 1)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) {
    throw new Error("Save the Timetable Settings once, then try again.");
  }
  return next;
}
