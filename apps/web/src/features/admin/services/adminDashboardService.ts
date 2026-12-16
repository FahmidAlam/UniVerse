import {
  ACADEMIC_WEEK_DAYS,
  evaluateR7FacultyPolicy,
  fetchFaculty,
  type FacultyEmploymentType,
} from "@/features/admin/services/facultyService";
import { fetchRooms } from "@/features/admin/services/roomsService";
import {
  fetchTimetableSettings,
  getDefaultSettings,
  resolveEffectiveFridayJummahPeriod,
} from "@/features/admin/services/settingsService";
import {
  aggregateRoomLoad,
  computeBatchSectionBreakdown,
  computeFullRoomLoad,
  computeTeacherWeeklyLoad,
  deriveRoomCoverageMetrics,
  deriveSchedulingHealth,
  type BatchSectionBreakdownResult,
  type FullRoomLoadDatum,
  type RoomLoadDatum,
  type SchedulingHealthSummary,
  type TeacherWeeklyLoadResult,
} from "@/features/admin/services/dashboardMetrics";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

export interface BatchLoadDatum {
  batch: string;
  slots: number;
}

export interface DailySlotLoadDatum {
  day: string;
  shortDay: string;
  slots: number;
}

export interface RoomCategoryDatum {
  category: string;
  active: number;
  inactive: number;
  total: number;
}

export interface LatestSolverRunSummary {
  id: string;
  semesterLabel: string | null;
  status: string | null;
  rowCount: number | null;
  createdAt: string;
}

export interface AdminDashboardCounts {
  profiles: number;
  routines: number;
  notifications: number;
  timetableRooms: number;
  timetableFaculty: number;
  timetableCourseEligibility: number;
  activeVersionLabel: string | null;
  checkedAt: string;
  source: "supabase" | "dev-preview";
  batchLoadSummary: BatchLoadDatum[];
  roomCategorySummary: RoomCategoryDatum[];
  dailySlotLoadSummary?: DailySlotLoadDatum[];
  r7AdvisoryCount?: number;
  /** Configured Friday Jummah period; null when disabled, undefined when settings are unavailable. */
  fridayJummahPeriod?: number | null;
  activeRoutineEntries?: number;
  activeRoomsCount?: number;
  distinctNonTbaRooms?: number;
  tbaRoomEntriesCount?: number;
  roomCoveragePct?: number | null;
  schedulingHealth?: SchedulingHealthSummary;
  roomLoadSummary?: RoomLoadDatum[];
  fullRoomLoad?: FullRoomLoadDatum[];
  teacherWeeklyLoad?: TeacherWeeklyLoadResult;
  batchSectionBreakdown?: BatchSectionBreakdownResult;
  whitelists?: number;
  resources?: number;
  latestSolverRun?: LatestSolverRunSummary | null;
}

export function getDevPreviewCounts(): AdminDashboardCounts {
  return {
    profiles: 148,
    routines: 796,
    notifications: 18,
    timetableRooms: 0,
    timetableFaculty: 0,
    timetableCourseEligibility: 0,
    activeVersionLabel: "Spring 2026 · v2026.2",
    checkedAt: new Date().toISOString(),
    source: "dev-preview",
    batchLoadSummary: [
      { batch: "Batch 56", slots: 92 },
      { batch: "Batch 57", slots: 114 },
      { batch: "Batch 58", slots: 138 },
      { batch: "Batch 59", slots: 142 },
      { batch: "Batch 60", slots: 156 },
      { batch: "Batch 61", slots: 154 },
    ],
    roomCategorySummary: [],
    dailySlotLoadSummary: [
      { day: "Sunday", shortDay: "Sun", slots: 138 },
      { day: "Monday", shortDay: "Mon", slots: 142 },
      { day: "Tuesday", shortDay: "Tue", slots: 134 },
      { day: "Wednesday", shortDay: "Wed", slots: 128 },
      { day: "Thursday", shortDay: "Thu", slots: 118 },
      { day: "Friday", shortDay: "Fri", slots: 48 },
      { day: "Saturday", shortDay: "Sat", slots: 88 },
    ],
    r7AdvisoryCount: 0,
    fridayJummahPeriod: resolveEffectiveFridayJummahPeriod(getDefaultSettings()),
    activeRoutineEntries: 796,
    distinctNonTbaRooms: 18,
    tbaRoomEntriesCount: 0,
    roomCoveragePct: null,
    roomLoadSummary: [
      { room: "RAB-302", classes: 74 },
      { room: "RAB-304", classes: 68 },
      { room: "ACL-1", classes: 62 },
      { room: "ACL-2", classes: 58 },
      { room: "RKB-201", classes: 52 },
      { room: "RKB-202", classes: 48 },
      { room: "ECL-1", classes: 34 },
      { room: "G-101", classes: 28 },
    ],
    fullRoomLoad: [
      { room: "RAB-302", classes: 74, category: "theory", activeDays: 6, dayCounts: { Sunday: 14, Monday: 14, Tuesday: 14, Wednesday: 12, Thursday: 12, Friday: 4, Saturday: 4 }, isUnscheduled: false },
      { room: "RAB-304", classes: 68, category: "theory", activeDays: 6, dayCounts: { Sunday: 12, Monday: 14, Tuesday: 12, Wednesday: 12, Thursday: 10, Friday: 4, Saturday: 4 }, isUnscheduled: false },
      { room: "ACL-1", classes: 62, category: "lab", activeDays: 6, dayCounts: { Sunday: 12, Monday: 12, Tuesday: 10, Wednesday: 10, Thursday: 10, Friday: 4, Saturday: 4 }, isUnscheduled: false },
      { room: "ACL-2", classes: 58, category: "lab", activeDays: 6, dayCounts: { Sunday: 10, Monday: 12, Tuesday: 10, Wednesday: 10, Thursday: 8, Friday: 4, Saturday: 4 }, isUnscheduled: false },
      { room: "RKB-201", classes: 52, category: "theory", activeDays: 5, dayCounts: { Sunday: 12, Monday: 10, Tuesday: 10, Wednesday: 10, Thursday: 10, Friday: 0, Saturday: 0 }, isUnscheduled: false },
      { room: "RKB-202", classes: 48, category: "theory", activeDays: 5, dayCounts: { Sunday: 10, Monday: 10, Tuesday: 10, Wednesday: 10, Thursday: 8, Friday: 0, Saturday: 0 }, isUnscheduled: false },
      { room: "ECL-1", classes: 34, category: "lab", activeDays: 5, dayCounts: { Sunday: 8, Monday: 8, Tuesday: 6, Wednesday: 6, Thursday: 6, Friday: 0, Saturday: 0 }, isUnscheduled: false },
      { room: "G-101", classes: 28, category: "gallery", activeDays: 4, dayCounts: { Sunday: 8, Monday: 8, Tuesday: 6, Wednesday: 6, Thursday: 0, Friday: 0, Saturday: 0 }, isUnscheduled: false },
      { room: "RAB-305", classes: 24, category: "theory", activeDays: 4, dayCounts: { Sunday: 6, Monday: 6, Tuesday: 6, Wednesday: 6, Thursday: 0, Friday: 0, Saturday: 0 }, isUnscheduled: false },
      { room: "ACL-3", classes: 20, category: "lab", activeDays: 4, dayCounts: { Sunday: 5, Monday: 5, Tuesday: 5, Wednesday: 5, Thursday: 0, Friday: 0, Saturday: 0 }, isUnscheduled: false },
    ],
    teacherWeeklyLoad: {
      departmentMean: 12.5,
      teachers: [
        { code: "EBH", fullName: "Dr. Ehsanul Bari", dept: "CSE", totalClasses: 16, theoryCount: 10, labCount: 6, jointCount: 2, activeDays: 5, dayCounts: { Sunday: 4, Monday: 3, Tuesday: 3, Wednesday: 3, Thursday: 3, Friday: 0, Saturday: 0 }, configuredOffDays: ["Friday", "Saturday"] },
        { code: "STA", fullName: "Sadia Tasnim", dept: "CSE", totalClasses: 14, theoryCount: 8, labCount: 6, jointCount: 0, activeDays: 4, dayCounts: { Sunday: 4, Monday: 4, Tuesday: 3, Wednesday: 3, Thursday: 0, Friday: 0, Saturday: 0 }, configuredOffDays: ["Thursday", "Friday"] },
        { code: "KJH", fullName: "Kamrul Hasan", dept: "CSE", totalClasses: 12, theoryCount: 12, labCount: 0, jointCount: 2, activeDays: 4, dayCounts: { Sunday: 3, Monday: 3, Tuesday: 3, Wednesday: 0, Thursday: 3, Friday: 0, Saturday: 0 }, configuredOffDays: ["Friday", "Saturday"] },
        { code: "NSD", fullName: "Nafisa Sultana", dept: "GED", totalClasses: 8, theoryCount: 8, labCount: 0, jointCount: 0, activeDays: 3, dayCounts: { Sunday: 3, Monday: 3, Tuesday: 2, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0 }, configuredOffDays: ["Friday", "Saturday"] },
      ],
    },
    batchSectionBreakdown: {
      batches: ["61", "60"],
      byBatch: {
        "61": [
          { batch: "61", section: "A", key: "61-A", count: 18, theoryCount: 12, labCount: 6, activeDays: 4, dayCounts: { Sunday: 5, Monday: 5, Tuesday: 4, Wednesday: 4, Thursday: 0, Friday: 0, Saturday: 0 }, isJoint: false },
          { batch: "61", section: "B", key: "61-B", count: 16, theoryCount: 10, labCount: 6, activeDays: 4, dayCounts: { Sunday: 4, Monday: 4, Tuesday: 4, Wednesday: 4, Thursday: 0, Friday: 0, Saturday: 0 }, isJoint: false },
          { batch: "61", section: "B+C", key: "61-B+C", count: 6, theoryCount: 6, labCount: 0, activeDays: 2, dayCounts: { Sunday: 3, Monday: 3, Tuesday: 0, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0 }, isJoint: true },
        ],
        "60": [
          { batch: "60", section: "A", key: "60-A", count: 15, theoryCount: 9, labCount: 6, activeDays: 4, dayCounts: { Sunday: 4, Monday: 4, Tuesday: 4, Wednesday: 3, Thursday: 0, Friday: 0, Saturday: 0 }, isJoint: false },
          { batch: "60", section: "B", key: "60-B", count: 14, theoryCount: 8, labCount: 6, activeDays: 4, dayCounts: { Sunday: 4, Monday: 4, Tuesday: 3, Wednesday: 3, Thursday: 0, Friday: 0, Saturday: 0 }, isJoint: false },
        ],
      },
    },
    whitelists: 6,
    resources: 12,
    latestSolverRun: {
      id: "preview-run",
      semesterLabel: "Spring 2026 · v2026.2",
      status: "done",
      rowCount: 796,
      createdAt: new Date().toISOString(),
    },
  };
}

export function aggregateDailySlotLoad(
  rows: ReadonlyArray<{ day?: unknown; is_active?: unknown }>,
): DailySlotLoadDatum[] {
  const activeRows = rows.filter((r) => r.is_active !== false);
  if (activeRows.length === 0) return [];
  const counts = new Map<string, number>();
  for (const d of ACADEMIC_WEEK_DAYS) counts.set(d, 0);
  for (const row of activeRows) {
    if (typeof row.day === "string" && counts.has(row.day)) {
      counts.set(row.day, (counts.get(row.day) ?? 0) + 1);
    }
  }
  return ACADEMIC_WEEK_DAYS.map((day) => ({
    day,
    shortDay: day.slice(0, 3),
    slots: counts.get(day) ?? 0,
  }));
}

export function countR7Advisories(
  rows: ReadonlyArray<{
    off_days?: unknown;
    is_active?: unknown;
    employment_type?: unknown;
    allow_three_off_days?: unknown;
  }>,
): number {
  let count = 0;
  for (const r of rows) {
    if (r.is_active === false) continue;
    const offDays = Array.isArray(r.off_days) ? r.off_days.map(String) : [];
    const emp: FacultyEmploymentType =
      r.employment_type === "adjunct" ||
      r.employment_type === "guest" ||
      r.employment_type === "contractual"
        ? r.employment_type
        : "permanent";
    const evaluation = evaluateR7FacultyPolicy({
      employment_type: emp,
      off_days: offDays,
      allow_three_off_days: Boolean(r.allow_three_off_days),
    });
    if (!evaluation.valid) {
      count += 1;
    }
  }
  return count;
}

async function countTable(table: string): Promise<number> {
  if (!supabase) return 0;
  const { count, error } = await supabase
    .from(table)
    .select("*", { count: "exact", head: true });
  if (error) throw new Error(`${table}: ${error.message}`);
  return count ?? 0;
}

async function safeCountTable(table: string): Promise<number> {
  try {
    return await countTable(table);
  } catch {
    return 0;
  }
}

async function fetchLatestSolverRunSafe(): Promise<LatestSolverRunSummary | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from("timetable_runs")
      .select("id, semester_label, status, row_count, created_at")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return {
      id: String(data.id),
      semesterLabel:
        typeof data.semester_label === "string" ? data.semester_label : null,
      status: typeof data.status === "string" ? data.status : null,
      rowCount: typeof data.row_count === "number" ? data.row_count : null,
      createdAt:
        typeof data.created_at === "string"
          ? data.created_at
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function aggregateBatchLoad(
  rows: ReadonlyArray<{ batch?: unknown; is_active?: unknown }>,
): BatchLoadDatum[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.is_active === false) continue;
    const rawBatch =
      typeof row.batch === "string" && row.batch.trim().length > 0
        ? row.batch.trim()
        : "Unassigned";
    counts.set(rawBatch, (counts.get(rawBatch) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([batch, slots]) => ({ batch, slots }));
}

export function aggregateRoomCategories(
  rows: ReadonlyArray<{
    is_lab?: unknown;
    is_gallery?: unknown;
    is_active?: unknown;
  }>,
): RoomCategoryDatum[] {
  if (rows.length === 0) return [];
  const buckets: Record<"General Classrooms" | "Labs" | "Galleries", RoomCategoryDatum> = {
    "General Classrooms": { category: "General Classrooms", active: 0, inactive: 0, total: 0 },
    Labs: { category: "Labs", active: 0, inactive: 0, total: 0 },
    Galleries: { category: "Galleries", active: 0, inactive: 0, total: 0 },
  };
  for (const r of rows) {
    const bucket = r.is_lab
      ? buckets.Labs
      : r.is_gallery
        ? buckets.Galleries
        : buckets["General Classrooms"];
    if (r.is_active === false) {
      bucket.inactive += 1;
    } else {
      bucket.active += 1;
    }
    bucket.total += 1;
  }
  return [buckets["General Classrooms"], buckets.Labs, buckets.Galleries];
}

/**
 * Queries live production/staging Supabase counts matching `AdminService.counts()`,
 * plus compact chart & room-coverage aggregates strictly derived from `routines`
 * and `timetable_rooms`.
 */
export async function fetchAdminDashboardCounts(
  isDevPreview: boolean,
): Promise<AdminDashboardCounts> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return getDevPreviewCounts();
  }

  const [
    profiles,
    routines,
    notifications,
    timetableCourseEligibility,
    activeVerResp,
    routinesLoadResp,
    catalogRooms,
    catalogFaculty,
    timetableSettings,
    whitelists,
    resources,
    latestSolverRun,
  ] = await Promise.all([
    countTable("profiles"),
    countTable("routines"),
    countTable("notifications"),
    countTable("timetable_course_eligibility"),
    supabase
      .from("routine_versions")
      .select("semester_label, validation, stats, row_count, source")
      .eq("is_active", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("routines")
      .select("day, time_start, time_end, batch, section, room, teacher_code, teacher_name, subject_code, subject, is_service, is_active")
      .eq("is_active", true),
    fetchRooms(false),
    fetchFaculty(false),
    fetchTimetableSettings(false).catch(() => null),
    safeCountTable("whitelists"),
    safeCountTable("resources"),
    fetchLatestSolverRunSafe(),
  ]);

  if (activeVerResp.error) {
    throw new Error(`routine_versions: ${activeVerResp.error.message}`);
  }
  if (routinesLoadResp.error) {
    throw new Error(`routines: ${routinesLoadResp.error.message}`);
  }

  const activeRoutineRows = routinesLoadResp.data ?? [];
  const timetableRooms = catalogRooms.length;
  const timetableFaculty = catalogFaculty.length;
  const activeRoomsCount = catalogRooms.filter((r) => r.is_active).length;
  const coverage = deriveRoomCoverageMetrics(activeRoutineRows, activeRoomsCount);
  const r7AdvisoryCount = countR7Advisories(catalogFaculty);
  const activeVersionValidation =
    activeVerResp.data &&
    typeof activeVerResp.data.validation === "object" &&
    activeVerResp.data.validation !== null
      ? (activeVerResp.data.validation as Record<string, unknown>)
      : null;
  const schedulingHealth = deriveSchedulingHealth({
    routines: activeRoutineRows,
    catalogRooms,
    settings: timetableSettings,
    activeVersionValidation,
    r7AdvisoryCount,
    timetableFacultyCount: timetableFaculty,
    timetableCourseEligibilityCount: timetableCourseEligibility,
  });

  return {
    profiles,
    routines,
    notifications,
    timetableRooms,
    activeRoomsCount,
    timetableFaculty,
    timetableCourseEligibility,
    activeVersionLabel:
      typeof activeVerResp.data?.semester_label === "string"
        ? activeVerResp.data.semester_label
        : null,
    checkedAt: new Date().toISOString(),
    source: "supabase",
    batchLoadSummary: aggregateBatchLoad(activeRoutineRows),
    roomCategorySummary: aggregateRoomCategories(catalogRooms),
    dailySlotLoadSummary: aggregateDailySlotLoad(activeRoutineRows),
    r7AdvisoryCount,
    fridayJummahPeriod: timetableSettings
      ? resolveEffectiveFridayJummahPeriod(timetableSettings)
      : undefined,
    activeRoutineEntries: coverage.activeEntriesCount,
    distinctNonTbaRooms: coverage.distinctNonTbaRooms,
    tbaRoomEntriesCount: coverage.tbaRoomEntriesCount,
    roomCoveragePct: coverage.roomCoveragePct,
    schedulingHealth,
    roomLoadSummary: aggregateRoomLoad(activeRoutineRows),
    fullRoomLoad: computeFullRoomLoad(activeRoutineRows, catalogRooms),
    teacherWeeklyLoad: computeTeacherWeeklyLoad(activeRoutineRows, catalogFaculty, catalogRooms),
    batchSectionBreakdown: computeBatchSectionBreakdown(activeRoutineRows, catalogRooms),
    whitelists,
    resources,
    latestSolverRun,
  };
}
