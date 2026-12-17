import { isSpecialBatch } from "@/core/utils/specialCourses";

export interface RoomLoadDatum {
  room: string;
  classes: number;
}

export interface RoomCoverageMetrics {
  activeEntriesCount: number;
  distinctNonTbaRooms: number;
  roomsCount: number;
  roomCoveragePct: number | null;
  tbaRoomEntriesCount: number;
}

export interface RoutineRowLike {
  room?: unknown;
  batch?: unknown;
  day?: unknown;
  is_active?: unknown;
}

/** Special courses are placed by hand and always counted apart (CRS-09). */
export const isSpecial = (row: { batch?: unknown }): boolean =>
  typeof row.batch === "string" && isSpecialBatch(row.batch);

/** A class of one of our batches: what the dashboard's main numbers count. */
export const isOwnClass = (row: { batch?: unknown; is_service?: unknown }): boolean =>
  !row.is_service && !isSpecial(row);

export type BaselineCategoryStatus = "present" | "advisory" | "missing";

export interface ConfiguredInputRow {
  id: string;
  step: string;
  title: string;
  description: string;
  count: number;
  countLabel: string;
  status: BaselineCategoryStatus;
  ready: boolean;
  actionLabel: string;
  actionTo: string;
}

/**
 * Normalizes a room string, returning null for blank, null, or "TBA" (case-insensitive).
 */
export function normalizeNonTbaRoom(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /^tba$/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/** Rooms set aside for other departments (SEC-06) never host one of our classes. */
export const isOurRoom = (room: { room_pool_role?: string | null }): boolean =>
  room.room_pool_role !== "other";

/**
 * A class for another department that uses none of our rooms. Routines made before
 * such classes got rooms of their own say "External" instead.
 */
export const isOutsideOurRooms = (
  row: { is_service?: unknown; room?: unknown },
  roomsSetAside: ReadonlySet<string> = new Set(),
): boolean => {
  if (!row.is_service) return false;
  const room = normalizeNonTbaRoom(row.room)?.toUpperCase();
  return room === "EXTERNAL" || (room !== undefined && roomsSetAside.has(room));
};

/**
 * Derives Room Coverage (presence >= 1x in active routine vs. configured rooms)
 * and exact Unassigned (TBA) room entries count. Never implies hourly capacity utilization.
 */
export function deriveRoomCoverageMetrics(
  rows: ReadonlyArray<RoutineRowLike>,
  roomsCount: number,
): RoomCoverageMetrics {
  const activeRows = rows.filter((r) => r.is_active !== false);
  const distinctRoomKeys = new Map<string, string>();
  let tbaRoomEntriesCount = 0;

  for (const row of activeRows) {
    const normalized = normalizeNonTbaRoom(row.room);
    if (!normalized) {
      tbaRoomEntriesCount += 1;
      continue;
    }
    const key = normalized.toUpperCase();
    if (!distinctRoomKeys.has(key)) {
      distinctRoomKeys.set(key, normalized);
    }
  }

  const distinctNonTbaRooms = distinctRoomKeys.size;
  const roomCoveragePct =
    roomsCount > 0
      ? Math.min(100, Math.round((distinctNonTbaRooms / roomsCount) * 100))
      : null;

  return {
    activeEntriesCount: activeRows.length,
    distinctNonTbaRooms,
    roomsCount,
    roomCoveragePct,
    tbaRoomEntriesCount,
  };
}

/**
 * Aggregates raw scheduled class counts per non-TBA room (top N descending).
 * Strictly descriptive entry counts — never implies room capacity saturation.
 */
export function aggregateRoomLoad(
  rows: ReadonlyArray<RoutineRowLike>,
  limit = 8,
): RoomLoadDatum[] {
  const counts = new Map<string, { display: string; classes: number }>();

  for (const row of rows) {
    if (row.is_active === false) continue;
    const normalized = normalizeNonTbaRoom(row.room);
    if (!normalized) continue;
    const key = normalized.toUpperCase();
    const existing = counts.get(key);
    if (existing) {
      existing.classes += 1;
    } else {
      counts.set(key, { display: normalized, classes: 1 });
    }
  }

  return Array.from(counts.values())
    .sort((a, b) => b.classes - a.classes || a.display.localeCompare(b.display))
    .slice(0, limit)
    .map((item) => ({ room: item.display, classes: item.classes }));
}

/**
 * Groups batch load series to top 10 batches plus "Other" when exceeding 10 cohorts.
 */
export function capBatchLoadSeries<T extends { batch: string; slots: number }>(
  series: ReadonlyArray<T>,
  maxCategories = 10,
): { batch: string; slots: number }[] {
  if (series.length <= maxCategories) {
    return series.map((item) => ({ batch: item.batch, slots: item.slots }));
  }
  const sorted = [...series].sort((a, b) => b.slots - a.slots);
  const top = sorted.slice(0, maxCategories).map((item) => ({
    batch: item.batch,
    slots: item.slots,
  }));
  const otherSlots = sorted
    .slice(maxCategories)
    .reduce((acc, item) => acc + item.slots, 0);
  if (otherSlots > 0) {
    top.push({ batch: "Other", slots: otherSlots });
  }
  return top;
}

/**
 * Computes mean slots per active scheduled day (Sun-Sat days with slots > 0).
 */
export function computeWeeklyDayMean(
  dailySummary: ReadonlyArray<{ slots: number }>,
): number {
  const activeDays = dailySummary.filter((d) => d.slots > 0);
  if (activeDays.length === 0) return 0;
  const total = activeDays.reduce((sum, d) => sum + d.slots, 0);
  return Math.round((total / activeDays.length) * 10) / 10;
}

const WEEK_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const LAB_KEYWORD_RE = /\b(lab|laboratory|sessional|practical|workshop|cad|simulation)\b/i;

function emptyDayCounts(): Record<string, number> {
  return {
    Sunday: 0,
    Monday: 0,
    Tuesday: 0,
    Wednesday: 0,
    Thursday: 0,
    Friday: 0,
    Saturday: 0,
  };
}

function isLabEntry(
  row: { subject?: unknown; subject_code?: unknown; room?: unknown },
  labRoomNames: ReadonlySet<string>,
): boolean {
  const subj = typeof row.subject === "string" ? row.subject : "";
  if (LAB_KEYWORD_RE.test(subj)) return true;
  const normRoom = normalizeNonTbaRoom(row.room);
  if (normRoom && labRoomNames.has(normRoom.toUpperCase())) return true;
  return false;
}

export interface CatalogRoomMeta {
  name: string;
  is_lab?: boolean | null;
  is_gallery?: boolean | null;
  is_active?: boolean | null;
  dept?: string | null;
}

export interface CatalogFacultyMeta {
  acronym: string;
  full_name?: string | null;
  employment_dept?: string | null;
  designation?: string | null;
  off_days?: string[] | null;
  is_active?: boolean | null;
}

export interface FullRoutineRowLike extends RoutineRowLike {
  section?: unknown;
  teacher_code?: unknown;
  teacher_name?: unknown;
  subject_code?: unknown;
  subject?: unknown;
  is_service?: unknown;
}

export type RoomCategoryKind = "theory" | "lab" | "gallery";

export interface FullRoomLoadDatum {
  room: string;
  classes: number;
  /** The part of `classes` that is Special, such as ACM (CRS-09). */
  specialClasses?: number;
  category: RoomCategoryKind;
  activeDays: number;
  dayCounts: Record<string, number>;
  isUnscheduled: boolean;
}

/**
 * Full-roster room load (zero 8-room truncation). Includes all non-TBA rooms
 * from active routines plus active catalog rooms with 0 scheduled entries.
 */
export function computeFullRoomLoad(
  routines: ReadonlyArray<FullRoutineRowLike>,
  catalogRooms: ReadonlyArray<CatalogRoomMeta> = [],
): FullRoomLoadDatum[] {
  const catalogByKey = new Map<string, CatalogRoomMeta>();
  for (const r of catalogRooms) {
    if (r.is_active === false) continue;
    const norm = normalizeNonTbaRoom(r.name);
    if (!norm) continue;
    catalogByKey.set(norm.toUpperCase(), { ...r, name: norm });
  }

  const byKey = new Map<
    string,
    {
      display: string;
      classes: number;
      specialClasses: number;
      dayCounts: Record<string, number>;
      category: RoomCategoryKind;
    }
  >();

  for (const row of routines) {
    if (row.is_active === false) continue;
    const norm = normalizeNonTbaRoom(row.room);
    if (!norm) continue;
    const key = norm.toUpperCase();
    let entry = byKey.get(key);
    if (!entry) {
      const meta = catalogByKey.get(key);
      const category: RoomCategoryKind = meta?.is_lab
        ? "lab"
        : meta?.is_gallery
          ? "gallery"
          : "theory";
      entry = {
        display: meta?.name ?? norm,
        classes: 0,
        specialClasses: 0,
        dayCounts: emptyDayCounts(),
        category,
      };
      byKey.set(key, entry);
    }
    entry.classes += 1;
    if (isSpecial(row)) entry.specialClasses += 1;
    if (typeof row.day === "string" && row.day in entry.dayCounts) {
      entry.dayCounts[row.day] = (entry.dayCounts[row.day] ?? 0) + 1;
    }
  }

  const result: FullRoomLoadDatum[] = [];
  for (const [key, entry] of byKey.entries()) {
    const activeDays = WEEK_DAYS.filter((d) => (entry.dayCounts[d] ?? 0) > 0).length;
    result.push({
      room: entry.display,
      classes: entry.classes,
      ...(entry.specialClasses > 0 ? { specialClasses: entry.specialClasses } : {}),
      category: entry.category,
      activeDays,
      dayCounts: entry.dayCounts,
      isUnscheduled: false,
    });
    catalogByKey.delete(key);
  }

  for (const meta of catalogByKey.values()) {
    const category: RoomCategoryKind = meta.is_lab
      ? "lab"
      : meta.is_gallery
        ? "gallery"
        : "theory";
    result.push({
      room: meta.name,
      classes: 0,
      category,
      activeDays: 0,
      dayCounts: emptyDayCounts(),
      isUnscheduled: true,
    });
  }

  return result.sort((a, b) => b.classes - a.classes || a.room.localeCompare(b.room));
}

export interface TeacherWeeklyLoadDatum {
  code: string;
  fullName: string | null;
  dept: string | null;
  /** Classes for CSE batches. Days, theory and lab counts below cover only these. */
  totalClasses: number;
  /** Classes a week for other departments, and which ones. */
  otherClasses?: number;
  otherDepartments?: string[];
  /** Special classes placed by hand, such as ACM practice. */
  specialClasses?: number;
  theoryCount: number;
  labCount: number;
  jointCount: number;
  activeDays: number;
  dayCounts: Record<string, number>;
  configuredOffDays: string[];
}

export interface TeacherWeeklyLoadResult {
  teachers: TeacherWeeklyLoadDatum[];
  /** Mean of everything taught, so it compares with the full length of each bar. */
  departmentMean: number;
}

export const fullWeeklyLoad = (t: TeacherWeeklyLoadDatum): number =>
  t.totalClasses + (t.otherClasses ?? 0) + (t.specialClasses ?? 0);

/**
 * Computes full-roster weekly teaching load for every teacher in active routines.
 *
 * Classes for other departments are counted apart. They come from the routine when
 * it has any, and otherwise from the saved distribution, because a routine normally
 * leaves them out.
 */
export function computeTeacherWeeklyLoad(
  routines: ReadonlyArray<FullRoutineRowLike>,
  catalogFaculty: ReadonlyArray<CatalogFacultyMeta> = [],
  catalogRooms: ReadonlyArray<CatalogRoomMeta> = [],
  taughtElsewhere: ReadonlyMap<
    string,
    { courses: ReadonlyArray<{ department: string; classesPerWeek: number }> }
  > = new Map(),
): TeacherWeeklyLoadResult {
  const facultyByCode = new Map<string, CatalogFacultyMeta>();
  for (const f of catalogFaculty) {
    const code = f.acronym?.trim().toUpperCase();
    if (code) facultyByCode.set(code, f);
  }

  const labRoomNames = new Set<string>();
  for (const r of catalogRooms) {
    if (r.is_lab && r.name) labRoomNames.add(r.name.trim().toUpperCase());
  }

  const byCode = new Map<
    string,
    {
      code: string;
      fullName: string | null;
      dept: string | null;
      totalClasses: number;
      theoryCount: number;
      labCount: number;
      jointCount: number;
      otherClasses: number;
      specialClasses: number;
      otherDepartments: Set<string>;
      dayCounts: Record<string, number>;
      configuredOffDays: string[];
    }
  >();
  const entryFor = (code: string, rowTeacherName: string | null) => {
    let entry = byCode.get(code);
    if (!entry) {
      const meta = facultyByCode.get(code);
      entry = {
        code,
        fullName: meta?.full_name ?? rowTeacherName,
        dept: meta?.employment_dept ?? null,
        totalClasses: 0,
        theoryCount: 0,
        labCount: 0,
        jointCount: 0,
        otherClasses: 0,
        specialClasses: 0,
        otherDepartments: new Set(),
        dayCounts: emptyDayCounts(),
        configuredOffDays: Array.isArray(meta?.off_days) ? [...meta.off_days] : [],
      };
      byCode.set(code, entry);
    }
    return entry;
  };
  let routineHasThem = false;

  for (const row of routines) {
    if (row.is_active === false) continue;
    const codes = extractTeacherCodes(row);
    if (codes.length === 0) continue;

    const lab = isLabEntry(row, labRoomNames);
    const isJoint = typeof row.section === "string" && row.section.includes("+");
    const rowTeacherName =
      typeof row.teacher_name === "string" && row.teacher_name.trim()
        ? row.teacher_name.trim()
        : null;

    for (const code of codes) {
      const entry = entryFor(code, rowTeacherName);
      if (row.is_service) {
        routineHasThem = true;
        entry.otherClasses += 1;
        const department = String(row.batch ?? "").trim();
        if (department) entry.otherDepartments.add(department);
        continue;
      }
      if (isSpecial(row)) {
        entry.specialClasses += 1;
        continue;
      }
      entry.totalClasses += 1;
      if (lab) entry.labCount += 1;
      else entry.theoryCount += 1;
      if (isJoint) entry.jointCount += 1;
      if (typeof row.day === "string" && row.day in entry.dayCounts) {
        entry.dayCounts[row.day] = (entry.dayCounts[row.day] ?? 0) + 1;
      }
    }
  }

  if (!routineHasThem && byCode.size > 0) {
    for (const [code, { courses }] of taughtElsewhere) {
      if (!byCode.has(code) && !facultyByCode.has(code)) continue;
      const entry = entryFor(code, null);
      for (const course of courses) {
        entry.otherClasses += course.classesPerWeek;
        entry.otherDepartments.add(course.department);
      }
    }
  }

  const teachers: TeacherWeeklyLoadDatum[] = Array.from(byCode.values())
    .map((entry) => ({
      ...entry,
      otherDepartments: [...entry.otherDepartments].sort(),
      activeDays: WEEK_DAYS.filter((d) => (entry.dayCounts[d] ?? 0) > 0).length,
    }))
    .sort((a, b) => fullWeeklyLoad(b) - fullWeeklyLoad(a) || a.code.localeCompare(b.code));

  const departmentMean =
    teachers.length > 0
      ? Math.round(
          (teachers.reduce((sum, t) => sum + fullWeeklyLoad(t), 0) / teachers.length) * 10,
        ) / 10
      : 0;

  return { teachers, departmentMean };
}

export interface BatchSectionDatum {
  batch: string;
  section: string;
  key: string;
  count: number;
  theoryCount: number;
  labCount: number;
  activeDays: number;
  dayCounts: Record<string, number>;
  isJoint: boolean;
}

export interface BatchSectionBreakdownResult {
  batches: string[];
  byBatch: Record<string, BatchSectionDatum[]>;
}

/**
 * Groups active routine entries dynamically by (batch, section), sorted
 * descending by batch and ascending by section.
 */
export function computeBatchSectionBreakdown(
  routines: ReadonlyArray<FullRoutineRowLike>,
  catalogRooms: ReadonlyArray<CatalogRoomMeta> = [],
): BatchSectionBreakdownResult {
  const labRoomNames = new Set<string>();
  for (const r of catalogRooms) {
    if (r.is_lab && r.name) labRoomNames.add(r.name.trim().toUpperCase());
  }

  const byKey = new Map<
    string,
    {
      batch: string;
      section: string;
      key: string;
      count: number;
      theoryCount: number;
      labCount: number;
      dayCounts: Record<string, number>;
      isJoint: boolean;
    }
  >();

  for (const row of routines) {
    if (row.is_active === false) continue;
    const batch =
      typeof row.batch === "string" && row.batch.trim() ? row.batch.trim() : "Unassigned";
    const section =
      typeof row.section === "string" && row.section.trim() ? row.section.trim() : "A";
    const key = `${batch}-${section}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        batch,
        section,
        key,
        count: 0,
        theoryCount: 0,
        labCount: 0,
        dayCounts: emptyDayCounts(),
        isJoint: section.includes("+"),
      };
      byKey.set(key, entry);
    }
    entry.count += 1;
    if (isLabEntry(row, labRoomNames)) entry.labCount += 1;
    else entry.theoryCount += 1;
    if (typeof row.day === "string" && row.day in entry.dayCounts) {
      entry.dayCounts[row.day] = (entry.dayCounts[row.day] ?? 0) + 1;
    }
  }

  const byBatch: Record<string, BatchSectionDatum[]> = {};
  for (const entry of byKey.values()) {
    const activeDays = WEEK_DAYS.filter((d) => (entry.dayCounts[d] ?? 0) > 0).length;
    const item: BatchSectionDatum = { ...entry, activeDays };
    if (!byBatch[entry.batch]) byBatch[entry.batch] = [];
    byBatch[entry.batch]!.push(item);
  }

  for (const batch of Object.keys(byBatch)) {
    byBatch[batch]!.sort((a, b) =>
      a.section.localeCompare(b.section, undefined, { numeric: true }),
    );
  }

  const batches = Object.keys(byBatch).sort((a, b) =>
    b.localeCompare(a, undefined, { numeric: true }),
  );

  return { batches, byBatch };
}

export type ComparisonEntityKind = "teacher" | "section" | "room";

export interface ComparisonEntitySummary {
  id: string;
  label: string;
  sublabel: string | null;
  totalClasses: number;
  activeDays: number;
  peakDay: string;
  peakCount: number;
  theoryCount: number;
  labCount: number;
  drillTo: string;
}

export interface DailyComparisonResult {
  chartData: Array<Record<string, string | number>>;
  summaries: ComparisonEntitySummary[];
}

export function buildDailyComparisonSeries(
  kind: ComparisonEntityKind,
  selectedIds: ReadonlyArray<string>,
  sources: {
    teachers: ReadonlyArray<TeacherWeeklyLoadDatum>;
    byBatch: Record<string, ReadonlyArray<BatchSectionDatum>>;
    rooms: ReadonlyArray<FullRoomLoadDatum>;
  },
): DailyComparisonResult {
  const summaries: ComparisonEntitySummary[] = [];
  const dayMaps = new Map<string, Record<string, number>>();

  if (kind === "teacher") {
    const byId = new Map(sources.teachers.map((t) => [t.code, t]));
    for (const id of selectedIds) {
      const t = byId.get(id);
      if (!t) continue;
      dayMaps.set(id, t.dayCounts);
      let peakDay = "—";
      let peakCount = 0;
      for (const d of WEEK_DAYS) {
        const c = t.dayCounts[d] ?? 0;
        if (c > peakCount) {
          peakCount = c;
          peakDay = d.slice(0, 3);
        }
      }
      summaries.push({
        id,
        label: t.code,
        sublabel: t.fullName ?? t.dept,
        totalClasses: t.totalClasses,
        activeDays: t.activeDays,
        peakDay,
        peakCount,
        theoryCount: t.theoryCount,
        labCount: t.labCount,
        drillTo: `/admin/timetable/grid?from=dashboard&lens=faculty&teacher=${encodeURIComponent(t.code)}`,
      });
    }
  } else if (kind === "section") {
    const allSections = Object.values(sources.byBatch).flat();
    const byId = new Map(allSections.map((s) => [s.key, s]));
    for (const id of selectedIds) {
      const s = byId.get(id);
      if (!s) continue;
      dayMaps.set(id, s.dayCounts);
      let peakDay = "—";
      let peakCount = 0;
      for (const d of WEEK_DAYS) {
        const c = s.dayCounts[d] ?? 0;
        if (c > peakCount) {
          peakCount = c;
          peakDay = d.slice(0, 3);
        }
      }
      summaries.push({
        id,
        label: `${s.batch}-${s.section}`,
        sublabel: s.isJoint ? "Joint Section" : `Batch ${s.batch}`,
        totalClasses: s.count,
        activeDays: s.activeDays,
        peakDay,
        peakCount,
        theoryCount: s.theoryCount,
        labCount: s.labCount,
        drillTo: `/admin/timetable/grid?from=dashboard&lens=section&batch=${encodeURIComponent(s.batch)}&section=${encodeURIComponent(s.section)}`,
      });
    }
  } else {
    const byId = new Map(sources.rooms.map((r) => [r.room, r]));
    for (const id of selectedIds) {
      const r = byId.get(id);
      if (!r) continue;
      dayMaps.set(id, r.dayCounts);
      let peakDay = "—";
      let peakCount = 0;
      for (const d of WEEK_DAYS) {
        const c = r.dayCounts[d] ?? 0;
        if (c > peakCount) {
          peakCount = c;
          peakDay = d.slice(0, 3);
        }
      }
      summaries.push({
        id,
        label: r.room,
        sublabel: r.category === "lab" ? "Lab" : r.category === "gallery" ? "Gallery" : "Theory",
        totalClasses: r.classes,
        activeDays: r.activeDays,
        peakDay,
        peakCount,
        theoryCount: r.category === "lab" ? 0 : r.classes,
        labCount: r.category === "lab" ? r.classes : 0,
        drillTo: `/admin/timetable/grid?from=dashboard&lens=room&room=${encodeURIComponent(r.room)}`,
      });
    }
  }

  const chartData = WEEK_DAYS.map((day) => {
    const row: Record<string, string | number> = {
      day,
      shortDay: day.slice(0, 3),
    };
    for (const s of summaries) {
      row[s.id] = dayMaps.get(s.id)?.[day] ?? 0;
    }
    return row;
  });

  return { chartData, summaries };
}

export type SchedulingHealthStatus =
  | "healthy"
  | "constrained"
  | "degraded"
  | "unavailable";

export interface SchedulingHealthSignal {
  id: string;
  label: string;
  detail: string;
  severity: "ok" | "warning" | "critical";
}

export interface SchedulingHealthSummary {
  score: number | null;
  status: SchedulingHealthStatus;
  statusLabel: string;
  headline: string;
  roomCoveragePct: number | null;
  distinctNonTbaRooms: number;
  activeRoomsCount: number;
  occupiedRoomSlots: number;
  availableRoomSlots: number | null;
  slotLoadPct: number | null;
  peakConcurrentRooms: number;
  peakSlotPressurePct: number | null;
  activeEntriesCount: number;
  tbaRoomEntriesCount: number;
  hardClashCount: number;
  policyViolationCount: number;
  facultyOverCapCount: number;
  facultyWorstCaseFiveDays: number;
  sectionOverCapCount: number;
  sectionWorstCaseSixDays: number;
  sectionUnderMinDays: number;
  sectionGapBreachCount: number;
  r7AdvisoryCount: number;
  missingPoolCount: number;
  missingBaselineCount: number;
  signals: SchedulingHealthSignal[];
}

export interface HealthRoutineRowLike extends FullRoutineRowLike {
  time_start?: unknown;
  time_end?: unknown;
  teacher_codes?: unknown;
}

export interface HealthRoomMeta extends CatalogRoomMeta {
  room_pool_role?: string | null;
  available_slots?: ReadonlyArray<{ day?: string; period_idx?: number | null }> | null;
  booked_slots?: ReadonlyArray<{ day?: string; period_idx?: number | null }> | null;
  unavailable_days?: ReadonlyArray<string> | null;
  calendar_pool?: string | null;
}

export interface HealthSettingsMeta {
  working_days?: ReadonlyArray<string>;
  periods?: ReadonlyArray<{ idx: number; start: string; end: string }>;
  blocked_periods?: Record<string, ReadonlyArray<number>>;
  excluded_periods?: ReadonlyArray<number>;
  online_periods?: ReadonlyArray<number>;
  allow_online_periods?: boolean;
}

/**
 * The day and slot pairs in which a room can host a class: blocked periods, the
 * room's own opening slots, its unavailable days and its booked slots considered.
 */
export function roomOpenSlots(
  room: HealthRoomMeta,
  workingDays: ReadonlyArray<string>,
  periodIdxs: ReadonlyArray<number>,
  blocked: Record<string, ReadonlyArray<number>>,
): Array<{ day: string; idx: number }> {
  const windows = room.available_slots ?? [];
  const role = String(room.room_pool_role ?? "").trim().toLowerCase();
  // ECL and Physics are open only in the slots listed for them.
  if (
    Array.isArray(room.available_slots) &&
    windows.length === 0 &&
    (role === "ecl_lab" || role === "physics_lab")
  ) {
    return [];
  }
  const covers = (
    slots: ReadonlyArray<{ day?: string; period_idx?: number | null }>,
    day: string,
    idx: number,
  ) =>
    slots.some(
      (w) =>
        typeof w.day === "string" &&
        w.day.trim().toLowerCase() === day.toLowerCase() &&
        (w.period_idx === null || w.period_idx === undefined || w.period_idx === idx),
    );
  const closedDays = new Set((room.unavailable_days ?? []).map((d) => d.toLowerCase()));
  return workingDays
    .filter((day) => !closedDays.has(day.toLowerCase()))
    .flatMap((day) =>
      periodIdxs
        .filter(
          (idx) =>
            !(blocked[day] ?? []).includes(idx) &&
            (windows.length === 0 || covers(windows, day, idx)) &&
            !covers(room.booked_slots ?? [], day, idx),
        )
        .map((idx) => ({ day, idx })),
    );
}

export interface DeriveSchedulingHealthInput {
  routines?: ReadonlyArray<HealthRoutineRowLike>;
  catalogRooms?: ReadonlyArray<HealthRoomMeta>;
  settings?: HealthSettingsMeta | null;
  activeVersionValidation?: Record<string, unknown> | null;
  r7AdvisoryCount?: number;
  timetableFacultyCount?: number;
  courseAssignmentCount?: number;
  fallbackCounts?: {
    activeEntriesCount?: number;
    distinctNonTbaRooms?: number;
    activeRoomsCount?: number;
    tbaRoomEntriesCount?: number;
    roomCoveragePct?: number | null;
  };
}

function normalizeClockHm(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  return `${match[1]!.padStart(2, "0")}:${match[2]!}`;
}

function readNumericField(obj: Record<string, unknown> | null | undefined, key: string): number {
  if (!obj) return 0;
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}

function extractTeacherCodes(row: HealthRoutineRowLike): string[] {
  if (Array.isArray(row.teacher_codes) && row.teacher_codes.length > 0) {
    return row.teacher_codes
      .map((t) => String(t ?? "").trim().toUpperCase())
      .filter((t) => t.length > 0 && t !== "TBA");
  }
  const rawTeacher = typeof row.teacher_code === "string" ? row.teacher_code.trim() : "";
  if (!rawTeacher || /^tba$/i.test(rawTeacher)) return [];
  return rawTeacher
    .split(/[,/&;+]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0 && s !== "TBA");
}

function expandAtomicSections(batchRaw: unknown, sectionRaw: unknown): string[] {
  const batch = typeof batchRaw === "string" && batchRaw.trim() ? batchRaw.trim() : "";
  const section = typeof sectionRaw === "string" ? sectionRaw.trim() : "";
  if (!batch) return [];
  if (!section) return [batch];
  return section
    .split("+")
    .map((m) => m.trim().toUpperCase())
    .filter(Boolean)
    .map((m) => `${batch}-${m}`);
}

/** SEC-03 hard ceiling; the committee default of 1 may only be raised to 2. */
const SECTION_GAP_CEILING = 2;

/**
 * Longest run of empty periods a section may have (SEC-03). The live routine is
 * judged by the limit it was generated with, which the engine records under
 * `soft_metrics.section_max_internal_gap.cap`. Uploaded and older routines carry
 * no limit, so they are judged by the ceiling of 2 and not the stricter default.
 */
function resolveSectionGapLimit(
  validation: Record<string, unknown> | null | undefined,
): number {
  const soft = validation?.soft_metrics as Record<string, unknown> | null | undefined;
  const gap = soft?.section_max_internal_gap as { cap?: unknown } | null | undefined;
  const cap = gap?.cap;
  return typeof cap === "number" && Number.isFinite(cap) && cap >= 0
    ? Math.min(Math.trunc(cap), SECTION_GAP_CEILING)
    : SECTION_GAP_CEILING;
}

/**
 * Computes end-to-end Scheduling Health from live routine rows, active room catalog,
 * configured time grid (`timetable_settings`), and active version validation metadata.
 * Never reports a misleading 100% Healthy score when slot capacity bottlenecks,
 * TBA rooms, clashes, or daily load/gap constraints are degraded.
 */
export function deriveSchedulingHealth(
  input: DeriveSchedulingHealthInput,
): SchedulingHealthSummary {
  const routines = (input.routines ?? []).filter((r) => r.is_active !== false);
  const setAside = new Set(
    (input.catalogRooms ?? [])
      .filter((r) => !isOurRoom(r))
      .map((r) => String(r.name ?? "").trim().toUpperCase()),
  );
  const catalogRooms = (input.catalogRooms ?? []).filter(isOurRoom);
  const activeCatalogRooms = catalogRooms.filter((r) => r.is_active !== false);
  const fallback = input.fallbackCounts ?? {};

  const activeRoomsCount =
    catalogRooms.length > 0
      ? activeCatalogRooms.length
      : (fallback.activeRoomsCount ?? 0);

  const hasRawRows = routines.length > 0;
  const coverageFromRows = hasRawRows
    ? deriveRoomCoverageMetrics(
        routines.filter((r) => !isOutsideOurRooms(r, setAside)),
        activeRoomsCount,
      )
    : null;

  const activeEntriesCount = hasRawRows
    ? coverageFromRows!.activeEntriesCount
    : (fallback.activeEntriesCount ?? 0);
  const distinctNonTbaRooms = hasRawRows
    ? coverageFromRows!.distinctNonTbaRooms
    : (fallback.distinctNonTbaRooms ?? 0);
  const tbaRoomEntriesCount = hasRawRows
    ? coverageFromRows!.tbaRoomEntriesCount
    : (fallback.tbaRoomEntriesCount ?? 0);
  const roomCoveragePct = hasRawRows
    ? coverageFromRows!.roomCoveragePct
    : fallback.roomCoveragePct !== undefined
      ? fallback.roomCoveragePct
      : activeRoomsCount > 0
        ? Math.min(100, Math.round((distinctNonTbaRooms / activeRoomsCount) * 100))
        : null;

  const r7AdvisoryCount = Math.max(0, input.r7AdvisoryCount ?? 0);
  let missingBaselineCount = 0;
  if (
    typeof input.timetableFacultyCount === "number" &&
    input.timetableFacultyCount === 0
  ) {
    missingBaselineCount += 1;
  }
  if (
    typeof input.courseAssignmentCount === "number" &&
    input.courseAssignmentCount === 0
  ) {
    missingBaselineCount += 1;
  }

  // Available room-slot denominator from active rooms x configured working days x usable periods
  let availableRoomSlots: number | null = null;
  const settings = input.settings ?? null;
  let usableRegularPeriods: Array<{ idx: number; startHm: string | null }> = [];

  if (settings && Array.isArray(settings.periods) && settings.periods.length > 0) {
    const workingDays =
      Array.isArray(settings.working_days) && settings.working_days.length > 0
        ? settings.working_days
        : WEEK_DAYS;
    const excluded = new Set(settings.excluded_periods ?? []);
    const online = new Set(settings.online_periods ?? []);
    const allowOnline = Boolean(settings.allow_online_periods);
    const blocked = settings.blocked_periods ?? {};

    const usablePeriods = settings.periods.filter(
      (p) => !excluded.has(p.idx) && (allowOnline || !online.has(p.idx)),
    );
    usableRegularPeriods = settings.periods
      .filter((p) => !excluded.has(p.idx) && !online.has(p.idx))
      .slice()
      .sort((a, b) => a.idx - b.idx)
      .map((p) => ({ idx: p.idx, startHm: normalizeClockHm(p.start) }));

    if (activeCatalogRooms.length > 0 && usablePeriods.length > 0) {
      let openSlots = 0;
      for (const room of activeCatalogRooms) {
        openSlots += roomOpenSlots(
          room,
          workingDays,
          usablePeriods.map((p) => p.idx),
          blocked,
        ).length;
      }
      availableRoomSlots = openSlots;
    }
  }

  // Live row-level audit: slot load, peak concurrent room pressure, clashes, daily loads, gaps, pool presence
  const labRoomNames = new Set<string>();
  let activeLabRooms = 0;
  let activeTheoryRooms = 0;
  for (const r of activeCatalogRooms) {
    if (r.is_lab) {
      activeLabRooms += 1;
      if (r.name) labRoomNames.add(r.name.trim().toUpperCase());
    } else {
      activeTheoryRooms += 1;
    }
  }

  let occupiedRoomSlots = 0;
  let hasLabEntries = false;
  let hasTheoryEntries = false;
  const roomsByDayTime = new Map<string, Set<string>>();
  const roomSlotCounts = new Map<string, number>();
  const teacherSlotCounts = new Map<string, number>();
  const sectionSlotCounts = new Map<string, number>();
  const teacherDayCounts = new Map<string, number>();
  const sectionDayCounts = new Map<string, number>();
  const sectionTotalCounts = new Map<string, number>();
  const sectionDayPeriodIdx = new Map<string, Set<number>>();

  const periodIdxByStart = new Map<string, number>();
  usableRegularPeriods.forEach((p, pos) => {
    if (p.startHm) periodIdxByStart.set(p.startHm, pos);
  });

  for (const row of routines) {
    const day = typeof row.day === "string" ? row.day.trim() : "";
    const startHm = normalizeClockHm(row.time_start);
    const normRoom = normalizeNonTbaRoom(row.room);
    const isElsewhere = isOutsideOurRooms(row, setAside);

    if (normRoom && !isElsewhere) {
      occupiedRoomSlots += 1;
      const roomUpper = normRoom.toUpperCase();
      if (day && startHm) {
        const slotKey = `${day}|${startHm}`;
        let set = roomsByDayTime.get(slotKey);
        if (!set) {
          set = new Set();
          roomsByDayTime.set(slotKey, set);
        }
        set.add(roomUpper);

        const rKey = `${roomUpper}|${slotKey}`;
        roomSlotCounts.set(rKey, (roomSlotCounts.get(rKey) ?? 0) + 1);
      }
    }

    if (!isElsewhere) {
      if (isLabEntry(row, labRoomNames)) hasLabEntries = true;
      else hasTheoryEntries = true;
    }

    const teachers = extractTeacherCodes(row);
    for (const teacher of teachers) {
      if (day) {
        const tdKey = `${teacher}|${day}`;
        teacherDayCounts.set(tdKey, (teacherDayCounts.get(tdKey) ?? 0) + 1);
      }
      if (day && startHm) {
        const tsKey = `${teacher}|${day}|${startHm}`;
        teacherSlotCounts.set(tsKey, (teacherSlotCounts.get(tsKey) ?? 0) + 1);
      }
    }

    if (isOwnClass(row)) {
      const atomicSecs = expandAtomicSections(row.batch, row.section);
      for (const sec of atomicSecs) {
        sectionTotalCounts.set(sec, (sectionTotalCounts.get(sec) ?? 0) + 1);
        if (day) {
          const sdKey = `${sec}|${day}`;
          sectionDayCounts.set(sdKey, (sectionDayCounts.get(sdKey) ?? 0) + 1);
          if (startHm && periodIdxByStart.has(startHm)) {
            let posSet = sectionDayPeriodIdx.get(sdKey);
            if (!posSet) {
              posSet = new Set();
              sectionDayPeriodIdx.set(sdKey, posSet);
            }
            posSet.add(periodIdxByStart.get(startHm)!);
          }
        }
        if (day && startHm) {
          const ssKey = `${sec}|${day}|${startHm}`;
          sectionSlotCounts.set(ssKey, (sectionSlotCounts.get(ssKey) ?? 0) + 1);
        }
      }
    }
  }

  let peakConcurrentRooms = 0;
  for (const usedSet of roomsByDayTime.values()) {
    if (usedSet.size > peakConcurrentRooms) peakConcurrentRooms = usedSet.size;
  }

  const slotLoadPct =
    availableRoomSlots !== null && availableRoomSlots > 0 && hasRawRows
      ? Math.min(100, Math.round((occupiedRoomSlots / availableRoomSlots) * 100))
      : null;
  const peakSlotPressurePct =
    activeRoomsCount > 0 && peakConcurrentRooms > 0
      ? Math.min(100, Math.round((peakConcurrentRooms / activeRoomsCount) * 100))
      : null;

  let liveClashes = 0;
  for (const cnt of roomSlotCounts.values()) {
    if (cnt > 1) liveClashes += cnt - 1;
  }
  for (const cnt of teacherSlotCounts.values()) {
    if (cnt > 1) liveClashes += cnt - 1;
  }
  for (const cnt of sectionSlotCounts.values()) {
    if (cnt > 1) liveClashes += cnt - 1;
  }

  let facultyOverCapCount = 0;
  let facultyWorstCaseFiveDays = 0;
  for (const cnt of teacherDayCounts.values()) {
    if (cnt > 5) facultyOverCapCount += 1;
    else if (cnt === 5) facultyWorstCaseFiveDays += 1;
  }

  let sectionOverCapCount = 0;
  let sectionWorstCaseSixDays = 0;
  let sectionUnderMinDays = 0;
  for (const [sdKey, cnt] of sectionDayCounts.entries()) {
    const secKey = sdKey.split("|")[0] ?? "";
    const totalForSec = sectionTotalCounts.get(secKey) ?? 0;
    if (cnt > 6) sectionOverCapCount += 1;
    else if (cnt === 6) sectionWorstCaseSixDays += 1;
    else if (cnt === 1 && totalForSec >= 4) sectionUnderMinDays += 1;
  }

  const sectionGapLimit = resolveSectionGapLimit(input.activeVersionValidation);
  let sectionGapBreachCount = 0;
  for (const posSet of sectionDayPeriodIdx.values()) {
    if (posSet.size < 2) continue;
    const sorted = Array.from(posSet).sort((a, b) => a - b);
    const lo = sorted[0]!;
    const hi = sorted[sorted.length - 1]!;
    let run = 0;
    let breached = false;
    for (let pos = lo; pos <= hi; pos += 1) {
      if (!posSet.has(pos)) {
        run += 1;
        if (run > sectionGapLimit) {
          breached = true;
          break;
        }
      } else {
        run = 0;
      }
    }
    if (breached) sectionGapBreachCount += 1;
  }

  let missingPoolCount = 0;
  if (activeCatalogRooms.length > 0 && hasRawRows) {
    if (hasLabEntries && activeLabRooms === 0) missingPoolCount += 1;
    if (hasTheoryEntries && activeTheoryRooms === 0) missingPoolCount += 1;
  }

  // Merge active routine_versions.validation JSONB signals when present
  const val = input.activeVersionValidation ?? null;
  const valClashes =
    readNumericField(val, "teacher_clashes") +
    readNumericField(val, "room_clashes") +
    readNumericField(val, "cohort_clashes");
  const hardClashCount = Math.max(liveClashes, valClashes);
  const policyViolationCount = readNumericField(val, "policy_violation_count");
  const validationExplicitlyFailed = Boolean(val && val.ok === false);

  const valSoft =
    val && typeof val.soft_metrics === "object" && val.soft_metrics !== null
      ? (val.soft_metrics as Record<string, unknown>)
      : null;
  const valFacSoft =
    valSoft &&
    typeof valSoft.max_faculty_daily_classes === "object" &&
    valSoft.max_faculty_daily_classes !== null
      ? (valSoft.max_faculty_daily_classes as Record<string, unknown>)
      : null;
  const valSecSoft =
    valSoft &&
    typeof valSoft.section_daily_classes === "object" &&
    valSoft.section_daily_classes !== null
      ? (valSoft.section_daily_classes as Record<string, unknown>)
      : null;

  facultyWorstCaseFiveDays = Math.max(
    facultyWorstCaseFiveDays,
    readNumericField(valFacSoft, "days_at_worst_case"),
  );
  sectionWorstCaseSixDays = Math.max(
    sectionWorstCaseSixDays,
    readNumericField(valSecSoft, "days_at_worst_case_six"),
  );
  if (!hasRawRows) {
    sectionUnderMinDays = Math.max(
      sectionUnderMinDays,
      readNumericField(valSecSoft, "days_below_target_min"),
    );
  }

  // Unavailable state when either room catalog or active routine is absent
  if (activeRoomsCount === 0 || activeEntriesCount === 0) {
    const reason =
      activeRoomsCount === 0
        ? "Add active campus rooms to measure room-pool coverage and slot load."
        : "Publish an active routine to evaluate slot load, TBA entries, and constraint health.";
    return {
      score: null,
      status: "unavailable",
      statusLabel:
        activeRoomsCount === 0 ? "Room catalog missing" : "No active routine",
      headline: reason,
      roomCoveragePct,
      distinctNonTbaRooms,
      activeRoomsCount,
      occupiedRoomSlots,
      availableRoomSlots,
      slotLoadPct,
      peakConcurrentRooms,
      peakSlotPressurePct,
      activeEntriesCount,
      tbaRoomEntriesCount,
      hardClashCount,
      policyViolationCount,
      facultyOverCapCount,
      facultyWorstCaseFiveDays,
      sectionOverCapCount,
      sectionWorstCaseSixDays,
      sectionUnderMinDays,
      sectionGapBreachCount,
      r7AdvisoryCount,
      missingPoolCount,
      missingBaselineCount,
      signals: [
        {
          id: "unavailable",
          label: activeRoomsCount === 0 ? "Room catalog empty" : "No published routine",
          detail: reason,
          severity: "warning",
        },
      ],
    };
  }

  // Deterministic, verifiable health deductions
  let score = 100;
  const signals: SchedulingHealthSignal[] = [];

  const hardIssueCount =
    hardClashCount +
    policyViolationCount +
    facultyOverCapCount +
    sectionOverCapCount +
    sectionGapBreachCount;
  const hasCritical = hardIssueCount > 0 || validationExplicitlyFailed;

  if (hasCritical) {
    const deduction = Math.min(45, 15 + Math.max(0, hardIssueCount - 1) * 5);
    score -= deduction;
    const parts: string[] = [];
    if (hardClashCount > 0) parts.push(`${hardClashCount} clash${hardClashCount === 1 ? "" : "es"}`);
    if (policyViolationCount > 0) parts.push(`${policyViolationCount} policy breach${policyViolationCount === 1 ? "" : "es"}`);
    if (facultyOverCapCount > 0) parts.push(`${facultyOverCapCount} faculty >5/day`);
    if (sectionOverCapCount > 0) parts.push(`${sectionOverCapCount} section >6/day`);
    if (sectionGapBreachCount > 0) parts.push(`${sectionGapBreachCount} >${sectionGapLimit}-slot gap${sectionGapBreachCount === 1 ? "" : "s"}`);
    signals.push({
      id: "hard-constraints",
      label: "Constraint breach",
      detail: parts.length > 0 ? parts.join(" · ") : "Active routine validation flagged errors",
      severity: "critical",
    });
  }

  if (tbaRoomEntriesCount > 0) {
    const tbaDeduction = Math.min(
      30,
      Math.max(8, Math.round((tbaRoomEntriesCount / activeEntriesCount) * 150)),
    );
    score -= tbaDeduction;
    signals.push({
      id: "tba-rooms",
      label: "Unassigned rooms",
      detail: `${tbaRoomEntriesCount} active ${tbaRoomEntriesCount === 1 ? "entry" : "entries"} marked TBA`,
      severity: tbaRoomEntriesCount >= 5 ? "critical" : "warning",
    });
  }

  if (missingPoolCount > 0) {
    score -= Math.min(24, missingPoolCount * 12);
    signals.push({
      id: "missing-room-pool",
      label: "Room pool gap",
      detail: "Active classes reference a room category with 0 active catalog rooms",
      severity: "critical",
    });
  }

  const isTightCapacity =
    (slotLoadPct !== null && slotLoadPct >= 92) ||
    (peakSlotPressurePct !== null && peakSlotPressurePct >= 95);
  const isElevatedCapacity =
    !isTightCapacity &&
    ((slotLoadPct !== null && slotLoadPct >= 82) ||
      (peakSlotPressurePct !== null && peakSlotPressurePct >= 85));

  if (isTightCapacity) {
    score -= 18;
    signals.push({
      id: "slot-capacity",
      label: "Tight room-slot capacity",
      detail:
        peakSlotPressurePct !== null && peakSlotPressurePct >= 95
          ? `Peak slot uses ${peakConcurrentRooms}/${activeRoomsCount} active rooms (${peakSlotPressurePct}%)`
          : `${occupiedRoomSlots}/${availableRoomSlots} room-slots occupied (${slotLoadPct}%)`,
      severity: "warning",
    });
  } else if (isElevatedCapacity) {
    score -= 8;
    signals.push({
      id: "slot-capacity",
      label: "Elevated slot pressure",
      detail:
        peakSlotPressurePct !== null && peakSlotPressurePct >= 85
          ? `Peak slot uses ${peakConcurrentRooms}/${activeRoomsCount} active rooms (${peakSlotPressurePct}%)`
          : `${occupiedRoomSlots}/${availableRoomSlots} room-slots occupied (${slotLoadPct}%)`,
      severity: "warning",
    });
  }

  if (roomCoveragePct !== null && roomCoveragePct < 50) {
    score -= 6;
    signals.push({
      id: "room-spread",
      label: "Narrow room spread",
      detail: `Only ${distinctNonTbaRooms} of ${activeRoomsCount} active rooms scheduled (${roomCoveragePct}%)`,
      severity: "warning",
    });
  }

  if (facultyWorstCaseFiveDays > 0) {
    score -= Math.min(12, facultyWorstCaseFiveDays * 3);
    signals.push({
      id: "faculty-worst-case",
      label: "Faculty worst-case load",
      detail: `${facultyWorstCaseFiveDays} teacher-day${facultyWorstCaseFiveDays === 1 ? "" : "s"} at 5 classes/day ceiling`,
      severity: "warning",
    });
  }

  if (sectionWorstCaseSixDays > 0) {
    score -= Math.min(12, sectionWorstCaseSixDays * 3);
    signals.push({
      id: "section-worst-case",
      label: "Section worst-case load",
      detail: `${sectionWorstCaseSixDays} section-day${sectionWorstCaseSixDays === 1 ? "" : "s"} at 6 classes/day fallback`,
      severity: "warning",
    });
  }

  if (sectionUnderMinDays > 0) {
    score -= Math.min(8, sectionUnderMinDays * 2);
    signals.push({
      id: "section-under-min",
      label: "Single-class section days",
      detail: `${sectionUnderMinDays} active section-day${sectionUnderMinDays === 1 ? "" : "s"} below 2-class target`,
      severity: "warning",
    });
  }

  if (r7AdvisoryCount > 0) {
    score -= Math.min(10, r7AdvisoryCount * 2);
    signals.push({
      id: "r7-advisory",
      label: "Faculty off-days",
      detail: `${r7AdvisoryCount} active faculty profile${r7AdvisoryCount === 1 ? "" : "s"} need off-day review`,
      severity: "warning",
    });
  }

  if (missingBaselineCount > 0) {
    score -= Math.min(16, missingBaselineCount * 8);
    signals.push({
      id: "baseline-incomplete",
      label: "Incomplete baseline",
      detail: `${missingBaselineCount} required configuration table${missingBaselineCount === 1 ? "" : "s"} empty`,
      severity: "warning",
    });
  }

  if (hasCritical) {
    score = Math.min(score, 69);
  } else if (tbaRoomEntriesCount > 0 || isTightCapacity || missingPoolCount > 0) {
    score = Math.min(score, 84);
  }
  score = Math.max(0, Math.min(100, Math.round(score)));

  let status: SchedulingHealthStatus;
  let statusLabel: string;
  if (hasCritical || score < 65) {
    status = "degraded";
    statusLabel = "Needs attention";
  } else if (
    score < 85 ||
    tbaRoomEntriesCount > 0 ||
    isTightCapacity ||
    isElevatedCapacity ||
    facultyWorstCaseFiveDays > 0 ||
    sectionWorstCaseSixDays > 0 ||
    r7AdvisoryCount > 0 ||
    missingBaselineCount > 0
  ) {
    status = "constrained";
    statusLabel = "Constrained";
  } else {
    status = "healthy";
    statusLabel = "Healthy";
  }

  if (signals.length === 0) {
    signals.push({
      id: "all-clear",
      label: "All checks nominal",
      detail:
        slotLoadPct !== null
          ? `${distinctNonTbaRooms}/${activeRoomsCount} active rooms used · ${slotLoadPct}% slot load · 0 TBA`
          : `${distinctNonTbaRooms}/${activeRoomsCount} active rooms used · 0 TBA · 0 clashes`,
      severity: "ok",
    });
  }

  const headline =
    status === "healthy"
      ? "Rooms, slot headroom, daily load bounds, and placement checks are within target."
      : status === "constrained"
        ? signals[0]?.detail ?? "Schedule is valid with capacity or load pressure signals."
        : signals[0]?.detail ?? "Active routine contains placement or constraint breaches.";

  return {
    score,
    status,
    statusLabel,
    headline,
    roomCoveragePct,
    distinctNonTbaRooms,
    activeRoomsCount,
    occupiedRoomSlots,
    availableRoomSlots,
    slotLoadPct,
    peakConcurrentRooms,
    peakSlotPressurePct,
    activeEntriesCount,
    tbaRoomEntriesCount,
    hardClashCount,
    policyViolationCount,
    facultyOverCapCount,
    facultyWorstCaseFiveDays,
    sectionOverCapCount,
    sectionWorstCaseSixDays,
    sectionUnderMinDays,
    sectionGapBreachCount,
    r7AdvisoryCount,
    missingPoolCount,
    missingBaselineCount,
    signals,
  };
}
