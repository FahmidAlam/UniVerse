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
  dept?: string | null;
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
    { display: string; classes: number; dayCounts: Record<string, number>; category: RoomCategoryKind }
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
        dayCounts: emptyDayCounts(),
        category,
      };
      byKey.set(key, entry);
    }
    entry.classes += 1;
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
  totalClasses: number;
  theoryCount: number;
  labCount: number;
  jointCount: number;
  activeDays: number;
  dayCounts: Record<string, number>;
  configuredOffDays: string[];
}

export interface TeacherWeeklyLoadResult {
  teachers: TeacherWeeklyLoadDatum[];
  departmentMean: number;
}

/**
 * Computes full-roster weekly teaching load for every teacher in active routines.
 */
export function computeTeacherWeeklyLoad(
  routines: ReadonlyArray<FullRoutineRowLike>,
  catalogFaculty: ReadonlyArray<CatalogFacultyMeta> = [],
  catalogRooms: ReadonlyArray<CatalogRoomMeta> = [],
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
      dayCounts: Record<string, number>;
      configuredOffDays: string[];
    }
  >();

  for (const row of routines) {
    if (row.is_active === false) continue;
    const rawTeacher = typeof row.teacher_code === "string" ? row.teacher_code.trim() : "";
    if (!rawTeacher || /^tba$/i.test(rawTeacher)) continue;

    const codes = rawTeacher
      .split(/[,/&;+]+/)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s.length > 0 && s !== "TBA");
    if (codes.length === 0) continue;

    const lab = isLabEntry(row, labRoomNames);
    const isJoint = typeof row.section === "string" && row.section.includes("+");
    const rowTeacherName =
      typeof row.teacher_name === "string" && row.teacher_name.trim()
        ? row.teacher_name.trim()
        : null;

    for (const code of codes) {
      let entry = byCode.get(code);
      if (!entry) {
        const meta = facultyByCode.get(code);
        entry = {
          code,
          fullName: meta?.full_name ?? rowTeacherName,
          dept: meta?.dept ?? null,
          totalClasses: 0,
          theoryCount: 0,
          labCount: 0,
          jointCount: 0,
          dayCounts: emptyDayCounts(),
          configuredOffDays: Array.isArray(meta?.off_days) ? [...meta.off_days] : [],
        };
        byCode.set(code, entry);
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

  const teachers: TeacherWeeklyLoadDatum[] = Array.from(byCode.values())
    .map((entry) => ({
      ...entry,
      activeDays: WEEK_DAYS.filter((d) => (entry.dayCounts[d] ?? 0) > 0).length,
    }))
    .sort((a, b) => b.totalClasses - a.totalClasses || a.code.localeCompare(b.code));

  const departmentMean =
    teachers.length > 0
      ? Math.round(
          (teachers.reduce((sum, t) => sum + t.totalClasses, 0) / teachers.length) * 10,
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
