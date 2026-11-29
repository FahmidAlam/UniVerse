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
