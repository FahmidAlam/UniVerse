import { ClockTime } from "@/core/utils/clockTime";
import {
  DEFAULT_CLASSES_PER_WEEK,
  readClassesPerWeek,
  type ClassesPerWeekTable,
} from "@/core/utils/classesPerWeek";
import {
  resolveBreakColumnLayout,
  resolveMiddayBreak,
} from "@/core/utils/breakPolicy";
import { slotMoves } from "@/core/utils/slotTimes";
import { ACADEMIC_WEEK_DAYS } from "@/features/admin/services/facultyService";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

export const SETTINGS_SELECT_COLUMNS =
  "id, semester_label, working_days, periods, friday_no_p4, blocked_periods, online_periods, allow_online_periods, excluded_periods, semester_map, service_scope, weights";
export const SETTINGS_JUMMAH_SELECT_COLUMNS = `${SETTINGS_SELECT_COLUMNS}, friday_jummah_period`;
export const SETTINGS_EXTENDED_SELECT_COLUMNS = `${SETTINGS_JUMMAH_SELECT_COLUMNS}, schedule_external_cohorts`;
export const SETTINGS_FULL_SELECT_COLUMNS = `${SETTINGS_EXTENDED_SELECT_COLUMNS}, allow_theory_in_cse_labs`;

export const REGULAR_PERIOD_COLS = ["D", "E", "F", "H", "I", "J", "K"] as const;
export const ONLINE_SLOT_IDX = 8;
export const ONLINE_SLOT_COL = "L";

export const WEIGHT_DEFAULTS = {
  different_days: 8,
  compactness: 3,
  spread: 2,
  late_slot: 1,
  friday_penalty: 45,
} as const;

export const WEIGHT_PRESETS = {
  strict: {
    label: "Strict Off-Day & Spread",
    weights: {
      different_days: 10,
      compactness: 6,
      spread: 4,
      late_slot: 2,
      friday_penalty: 60,
    },
  },
  balanced: {
    label: "Balanced Departmental",
    weights: {
      different_days: 8,
      compactness: 3,
      spread: 2,
      late_slot: 1,
      friday_penalty: 45,
    },
  },
  relaxed: {
    label: "Relaxed Packing",
    weights: {
      different_days: 5,
      compactness: 2,
      spread: 1,
      late_slot: 0,
      friday_penalty: 25,
    },
  },
} as const;

export interface PeriodDefinition {
  idx: number;
  label: string;
  start: string;
  end: string;
  col: string;
}

export interface SolverWeights {
  different_days: number;
  compactness: number;
  spread: number;
  late_slot: number;
  friday_penalty?: number;
}

export type GuestPendingAvailabilityMode =
  | "strict_whitelist"
  | "open_until_declared";

export interface TimetableSettingsRecord {
  id: 1;
  semester_label: string | null;
  working_days: string[];
  periods: PeriodDefinition[];
  friday_no_p4: boolean;
  friday_jummah_period?: number | null;
  blocked_periods: Record<string, number[]>;
  online_periods: number[];
  allow_online_periods: boolean;
  excluded_periods: number[];
  semester_map: Record<string, number>;
  service_scope: "resource_only" | "ignore";
  schedule_external_cohorts: boolean;
  allow_theory_in_cse_labs: boolean;
  /** Classes a week by credit (CRS-08). One course can differ, on the Courses page. */
  classes_per_week: ClassesPerWeekTable;
  /** Off: every room fits every section. */
  match_room_sizes: boolean;
  guest_pending_availability_mode: GuestPendingAvailabilityMode;
  weights: SolverWeights;
}

export function getDefaultPeriods6(): PeriodDefinition[] {
  return [
    { idx: 1, label: "08:50-10:05", start: "08:50", end: "10:05", col: "D" },
    { idx: 2, label: "10:10-11:25", start: "10:10", end: "11:25", col: "E" },
    { idx: 3, label: "11:30-12:45", start: "11:30", end: "12:45", col: "F" },
    { idx: 4, label: "13:10-14:25", start: "13:10", end: "14:25", col: "H" },
    { idx: 5, label: "14:30-15:45", start: "14:30", end: "15:45", col: "I" },
    { idx: 6, label: "15:50-17:05", start: "15:50", end: "17:05", col: "J" },
  ];
}

export function getDefaultPeriods7(): PeriodDefinition[] {
  return [
    { idx: 1, label: "08:50-10:05", start: "08:50", end: "10:05", col: "D" },
    { idx: 2, label: "10:10-11:25", start: "10:10", end: "11:25", col: "E" },
    { idx: 3, label: "11:30-12:45", start: "11:30", end: "12:45", col: "F" },
    { idx: 4, label: "12:50-14:05", start: "12:50", end: "14:05", col: "H" },
    { idx: 5, label: "14:30-15:45", start: "14:30", end: "15:45", col: "I" },
    { idx: 6, label: "15:50-17:05", start: "15:50", end: "17:05", col: "J" },
    { idx: 7, label: "17:10-18:25", start: "17:10", end: "18:25", col: "K" },
  ];
}

export function getDefaultOnlinePeriod(): PeriodDefinition {
  return {
    idx: ONLINE_SLOT_IDX,
    label: "19:00-20:20",
    start: "19:00",
    end: "20:20",
    col: ONLINE_SLOT_COL,
  };
}

export function getDefaultSettings(): TimetableSettingsRecord {
  return {
    id: 1,
    semester_label: "Spring 2026",
    working_days: [...ACADEMIC_WEEK_DAYS],
    periods: getDefaultPeriods7(),
    friday_no_p4: true,
    friday_jummah_period: 4,
    blocked_periods: { Friday: [4] },
    online_periods: [ONLINE_SLOT_IDX],
    allow_online_periods: false,
    excluded_periods: [],
    semester_map: {},
    service_scope: "resource_only",
    schedule_external_cohorts: false,
    allow_theory_in_cse_labs: false,
    classes_per_week: structuredClone(DEFAULT_CLASSES_PER_WEEK),
    match_room_sizes: false,
    guest_pending_availability_mode: "strict_whitelist",
    weights: { ...WEIGHT_DEFAULTS },
  };
}

const JUMMAH_PRAYER_START_MIN = 12 * 60 + 55;
const JUMMAH_PRAYER_END_MIN = 14 * 60 + 10;

/**
 * Recommends which regular on-campus period overlaps the Friday Jummah prayer
 * window (12:55–14:10) most strongly, or `null` when the midday break covers it.
 */
export function suggestFridayJummahPeriod(
  periods: readonly PeriodDefinition[],
): number | null {
  const regular = periods
    .filter((p) => p.idx < ONLINE_SLOT_IDX)
    .slice()
    .sort((a, b) => a.idx - b.idx);

  let bestIdx: number | null = null;
  let bestOverlap = 0;

  for (const period of regular) {
    const startMin = ClockTime.toMinutes(period.start);
    const endMin = ClockTime.toMinutes(period.end);
    if (startMin === null || endMin === null || endMin <= startMin) continue;
    const overlap =
      Math.min(endMin, JUMMAH_PRAYER_END_MIN) -
      Math.max(startMin, JUMMAH_PRAYER_START_MIN);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestIdx = period.idx;
    }
  }

  return bestOverlap > 0 ? bestIdx : null;
}

export function resolveEffectiveFridayJummahPeriod(
  settings: Pick<
    TimetableSettingsRecord,
    "friday_no_p4" | "friday_jummah_period"
  >,
): number | null {
  if (settings.friday_jummah_period !== undefined) {
    if (settings.friday_jummah_period === null) return null;
    if (
      Number.isInteger(settings.friday_jummah_period) &&
      settings.friday_jummah_period >= 1 &&
      settings.friday_jummah_period <= 12
    ) {
      // Honor callers that explicitly flip legacy `friday_no_p4` to false without resetting `4`.
      if (settings.friday_jummah_period === 4 && !settings.friday_no_p4) {
        return null;
      }
      return settings.friday_jummah_period;
    }
  }
  return settings.friday_no_p4 ? 4 : null;
}

/**
 * Splits `periods` into regular on-campus periods (`P1..P6` or `P1..P7`)
 * and the optional separate online slot (`online_periods`, defaulting to `idx = 8`).
 * Ensures regular slots 6 vs. 7 NEVER turn P7 into an online slot or mutate `allow_online_periods`.
 */
export function partitionPeriods(settings: TimetableSettingsRecord): {
  regularPeriods: PeriodDefinition[];
  onlinePeriod: PeriodDefinition | null;
} {
  const onlineSet = new Set(settings.online_periods);
  const explicitSeparateOnline = settings.periods.find(
    (p) => onlineSet.has(p.idx) && p.idx >= ONLINE_SLOT_IDX,
  );
  const regularPeriods = settings.periods.filter(
    (p) => !(onlineSet.has(p.idx) && p.idx >= ONLINE_SLOT_IDX),
  );
  return {
    regularPeriods,
    onlinePeriod: explicitSeparateOnline ?? null,
  };
}

/**
 * Switches regular on-campus daily slots between 6 (`P1..P6`, cols `D..J`)
 * and 7 (`P1..P7`, cols `D..K`) without altering `allow_online_periods` or the
 * independent online slot entry.
 */
export function setRegularSlotCount(
  settings: TimetableSettingsRecord,
  count: 6 | 7,
): TimetableSettingsRecord {
  const { regularPeriods, onlinePeriod } = partitionPeriods(settings);
  const defaults7 = getDefaultPeriods7();

  let nextRegular: PeriodDefinition[];
  if (count === 6) {
    nextRegular = (regularPeriods.length >= 6 ? regularPeriods : defaults7).slice(
      0,
      6,
    );
  } else {
    const base6 =
      regularPeriods.length >= 6
        ? regularPeriods.slice(0, 6)
        : defaults7.slice(0, 6);
    const existingP7 = regularPeriods.find((p) => p.idx === 7);
    const seventh = existingP7 ?? defaults7[6]!;
    nextRegular = [...base6, { ...seventh, idx: 7, col: "K" }];
  }

  const nextPeriods = onlinePeriod
    ? [...nextRegular, onlinePeriod]
    : nextRegular;

  const validIds = new Set(nextPeriods.map((p) => p.idx));
  const nextExcluded = settings.excluded_periods.filter((id) =>
    validIds.has(id),
  );
  const prunedBlocked: Record<string, number[]> = {};
  for (const [day, list] of Object.entries(settings.blocked_periods)) {
    const kept = list.filter((id) => validIds.has(id));
    if (kept.length > 0) prunedBlocked[day] = kept;
  }

  let nextJummah = settings.friday_jummah_period;
  let nextFridayNoP4 = settings.friday_no_p4;
  let nextBlocked = prunedBlocked;
  if (nextJummah !== undefined && nextJummah !== null && !validIds.has(nextJummah)) {
    const suggested = suggestFridayJummahPeriod(nextPeriods);
    nextBlocked = syncFridayJummahBlock(suggested, prunedBlocked, nextJummah);
    nextJummah = suggested;
    nextFridayNoP4 = suggested === 4;
  }

  return {
    ...settings,
    periods: nextPeriods,
    excluded_periods: nextExcluded,
    blocked_periods: nextBlocked,
    friday_jummah_period: nextJummah,
    friday_no_p4: nextFridayNoP4,
  };
}

/**
 * Toggles the separate Online Slot independently from regular 6-vs-7 on-campus periods.
 */
export function setOnlineSlotEnabled(
  settings: TimetableSettingsRecord,
  enabled: boolean,
): TimetableSettingsRecord {
  const { regularPeriods, onlinePeriod } = partitionPeriods(settings);
  if (!enabled) {
    return {
      ...settings,
      allow_online_periods: false,
      periods: regularPeriods,
      online_periods: [ONLINE_SLOT_IDX],
      excluded_periods: settings.excluded_periods.filter(
        (id) => id !== ONLINE_SLOT_IDX,
      ),
    };
  }

  const ensuredOnline = onlinePeriod ?? getDefaultOnlinePeriod();
  return {
    ...settings,
    allow_online_periods: true,
    online_periods: [ensuredOnline.idx],
    periods: [...regularPeriods, ensuredOnline],
  };
}

export function syncFridayJummahBlock(
  jummah: boolean | number | null,
  blocked: Record<string, number[]>,
  previousJummah?: number | null,
): Record<string, number[]> {
  const next: Record<string, number[]> = {};
  for (const [day, list] of Object.entries(blocked)) {
    next[day] = Array.from(new Set(list)).sort((a, b) => a - b);
  }
  const fridaySet = new Set(next.Friday ?? []);
  if (typeof jummah === "boolean") {
    if (jummah) {
      fridaySet.add(4);
    } else {
      fridaySet.delete(4);
    }
  } else {
    if (previousJummah != null && previousJummah !== jummah) {
      fridaySet.delete(previousJummah);
    }
    if (jummah !== 4 && previousJummah === undefined) {
      // Clear stale default P4 when moving away from legacy P4 or disabling Jummah.
      fridaySet.delete(4);
    }
    if (jummah !== null && Number.isInteger(jummah) && jummah >= 1 && jummah <= 12) {
      fridaySet.add(jummah);
    }
  }
  if (fridaySet.size > 0) {
    next.Friday = Array.from(fridaySet).sort((a, b) => a - b);
  } else {
    delete next.Friday;
  }
  return next;
}

function normalizeFetchedSettings(
  raw: Record<string, unknown> | null,
): TimetableSettingsRecord {
  const defaults = getDefaultSettings();
  if (!raw) return defaults;

  const rawPeriods = Array.isArray(raw.periods) ? raw.periods : defaults.periods;
  const periods: PeriodDefinition[] = rawPeriods
    .map((item, idx) => {
      if (!item || typeof item !== "object") return null;
      const obj = item as Record<string, unknown>;
      const start = ClockTime.toHm(String(obj.start ?? "08:50"));
      const end = ClockTime.toHm(String(obj.end ?? "10:05"));
      const periodIdx =
        typeof obj.idx === "number" && Number.isFinite(obj.idx)
          ? Math.trunc(obj.idx)
          : idx + 1;
      const col =
        typeof obj.col === "string" && obj.col.trim().length > 0
          ? obj.col.trim().toUpperCase()
          : periodIdx >= ONLINE_SLOT_IDX
            ? ONLINE_SLOT_COL
            : (REGULAR_PERIOD_COLS[idx] ?? "K");
      return {
        idx: periodIdx,
        start,
        end,
        label:
          typeof obj.label === "string" && obj.label.trim().length > 0
            ? obj.label.trim()
            : `${start}-${end}`,
        col,
      };
    })
    .filter((p): p is PeriodDefinition => p !== null);

  const validDays = new Set<string>(ACADEMIC_WEEK_DAYS);
  const rawWorkingDays = Array.isArray(raw.working_days)
    ? (raw.working_days as unknown[])
    : null;
  const workingDays = rawWorkingDays
    ? ACADEMIC_WEEK_DAYS.filter(
        (d) =>
          validDays.has(d) &&
          rawWorkingDays.some((item) => String(item) === d),
      )
    : defaults.working_days;

  const rawBlocked =
    raw.blocked_periods && typeof raw.blocked_periods === "object"
      ? (raw.blocked_periods as Record<string, unknown>)
      : {};
  const blockedPeriods: Record<string, number[]> = {};
  for (const [day, list] of Object.entries(rawBlocked)) {
    if (!Array.isArray(list)) continue;
    const nums = list
      .map((v) => (typeof v === "number" ? v : Number(v)))
      .filter((v) => Number.isInteger(v) && v >= 1 && v <= 12);
    if (nums.length > 0) {
      blockedPeriods[day] = Array.from(new Set(nums)).sort((a, b) => a - b);
    }
  }

  // Preserve decoupled online_periods idx=8 when allow_online_periods is false
  const resolvedPeriods = periods.length > 0 ? periods : defaults.periods;

  let fridayJummahPeriod: number | null;
  let staleLegacyJummah: number | null | undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "friday_jummah_period")) {
    const rawJummah = raw.friday_jummah_period;
    const parsedJummah =
      rawJummah === null || rawJummah === "" ? null : Number(rawJummah);
    fridayJummahPeriod =
      parsedJummah !== null &&
      Number.isInteger(parsedJummah) &&
      parsedJummah >= 1 &&
      parsedJummah <= 12
        ? parsedJummah
        : null;
    staleLegacyJummah = fridayJummahPeriod;
  } else {
    const legacyNoP4 =
      typeof raw.friday_no_p4 === "boolean"
        ? raw.friday_no_p4
        : Boolean(blockedPeriods.Friday?.includes(4));
    const suggested = suggestFridayJummahPeriod(resolvedPeriods);
    const midday = resolveMiddayBreak(resolvedPeriods);
    if (legacyNoP4) {
      fridayJummahPeriod =
        midday.afterPeriodIdx === 4 && suggested !== null ? suggested : 4;
      staleLegacyJummah = fridayJummahPeriod !== 4 ? 4 : fridayJummahPeriod;
    } else if (
      suggested !== null &&
      suggested !== 4 &&
      Boolean(blockedPeriods.Friday?.includes(suggested))
    ) {
      fridayJummahPeriod = suggested;
      staleLegacyJummah = fridayJummahPeriod;
    } else {
      fridayJummahPeriod = null;
      staleLegacyJummah = null;
    }
  }

  const fridayNoP4 = fridayJummahPeriod === 4;
  const syncedBlocked = syncFridayJummahBlock(
    fridayJummahPeriod,
    blockedPeriods,
    staleLegacyJummah,
  );

  const allowOnline = Boolean(raw.allow_online_periods);
  const rawOnline = Array.isArray(raw.online_periods)
    ? raw.online_periods
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 10)
    : defaults.online_periods;

  const normalizedOnline =
    allowOnline && rawOnline.length > 0 ? rawOnline : [ONLINE_SLOT_IDX];

  const rawExcluded = Array.isArray(raw.excluded_periods)
    ? raw.excluded_periods
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 10)
    : [];

  const rawSemMap =
    raw.semester_map && typeof raw.semester_map === "object"
      ? (raw.semester_map as Record<string, unknown>)
      : {};
  const semesterMap: Record<string, number> = {};
  for (const [batch, sem] of Object.entries(rawSemMap)) {
    const semNum = Number(sem);
    if (batch.trim() && Number.isInteger(semNum) && semNum >= 1 && semNum <= 12) {
      semesterMap[batch.trim()] = semNum;
    }
  }

  const rawWeights =
    raw.weights && typeof raw.weights === "object"
      ? (raw.weights as Record<string, unknown>)
      : {};
  const weights: SolverWeights = {
    different_days: Number(
      rawWeights.different_days ?? WEIGHT_DEFAULTS.different_days,
    ),
    compactness: Number(rawWeights.compactness ?? WEIGHT_DEFAULTS.compactness),
    spread: Number(rawWeights.spread ?? WEIGHT_DEFAULTS.spread),
    late_slot: Number(rawWeights.late_slot ?? WEIGHT_DEFAULTS.late_slot),
    friday_penalty: Number(
      rawWeights.friday_penalty ?? WEIGHT_DEFAULTS.friday_penalty,
    ),
  };

  return {
    id: 1,
    semester_label:
      typeof raw.semester_label === "string" ? raw.semester_label : null,
    working_days: workingDays,
    periods: resolvedPeriods,
    friday_no_p4: fridayNoP4,
    friday_jummah_period: fridayJummahPeriod,
    blocked_periods: syncedBlocked,
    online_periods: normalizedOnline,
    allow_online_periods: allowOnline,
    excluded_periods: rawExcluded,
    semester_map: semesterMap,
    service_scope: raw.service_scope === "ignore" ? "ignore" : "resource_only",
    schedule_external_cohorts: Boolean(raw.schedule_external_cohorts),
    allow_theory_in_cse_labs: Boolean(raw.allow_theory_in_cse_labs),
    classes_per_week: readClassesPerWeek(raw.classes_per_week),
    match_room_sizes: raw.match_room_sizes === true,
    guest_pending_availability_mode:
      raw.guest_pending_availability_mode === "open_until_declared"
        ? "open_until_declared"
        : "strict_whitelist",
    weights,
  };
}

/**
 * Ensures every period in `periods` has unique integer `idx`, unique uppercase
 * workbook `col` (never colliding with break column `G`), and 24h `HH:MM` clocks
 * compatible with both `engine/solver.py` and `engine/render.py`.
 */
export function ensureSolverSafePeriods(
  periods: readonly PeriodDefinition[],
): PeriodDefinition[] {
  const usedIdx = new Set<number>();
  const fallbackRegularCols = [
    "D",
    "E",
    "F",
    "G",
    "H",
    "I",
    "J",
    "K",
    "M",
    "N",
    "O",
  ];

  const repaired = ClockTime.repairSequence(
    periods.map((p) => ({
      ...p,
      start: ClockTime.toHm(ClockTime.normalizeOr(p.start)),
      end: ClockTime.toHm(ClockTime.normalizeOr(p.end)),
    })),
  );

  const uniqueNormalized = repaired.map((p, i) => {
    let idx = Number.isInteger(p.idx) && p.idx > 0 ? p.idx : i + 1;
    while (usedIdx.has(idx)) idx += 1;
    usedIdx.add(idx);
    const start = ClockTime.toHm(p.start);
    const end = ClockTime.toHm(p.end);
    return {
      idx,
      start,
      end,
      label: `${start}-${end}`,
      col: (p.col ?? "").trim().toUpperCase(),
    };
  });

  const breakLayout = resolveBreakColumnLayout(uniqueNormalized);
  const usedCols = new Set<string>(
    breakLayout.breakCol ? [breakLayout.breakCol] : [],
  );

  return breakLayout.periods.map((p) => {
    let col = (p.col ?? "").trim().toUpperCase();
    if (
      !/^[A-Z]+$/.test(col) ||
      col === "A" ||
      col === "B" ||
      col === "C" ||
      usedCols.has(col)
    ) {
      if (p.idx >= ONLINE_SLOT_IDX && !usedCols.has(ONLINE_SLOT_COL)) {
        col = ONLINE_SLOT_COL;
      } else {
        col = fallbackRegularCols.find((c) => !usedCols.has(c)) ?? `P${p.idx}`;
      }
    }
    usedCols.add(col);
    return { ...p, col };
  });
}

export function toSettingsUpsertPayload(
  settings: TimetableSettingsRecord,
): TimetableSettingsRecord {
  const normalizedPeriods = ensureSolverSafePeriods(settings.periods);

  const periodError = ClockTime.validateMonotonicPeriods(normalizedPeriods);
  if (periodError) {
    throw new Error(periodError);
  }

  const effectiveJummah = resolveEffectiveFridayJummahPeriod(settings);
  const syncedBlocked = syncFridayJummahBlock(
    effectiveJummah,
    settings.blocked_periods,
  );

  return {
    id: 1,
    semester_label: settings.semester_label?.trim()
      ? settings.semester_label.trim()
      : null,
    working_days: [...settings.working_days],
    periods: normalizedPeriods,
    friday_no_p4: effectiveJummah === 4,
    friday_jummah_period: effectiveJummah,
    blocked_periods: syncedBlocked,
    online_periods: settings.allow_online_periods
      ? settings.online_periods.length > 0
        ? settings.online_periods
        : [ONLINE_SLOT_IDX]
      : [ONLINE_SLOT_IDX],
    allow_online_periods: Boolean(settings.allow_online_periods),
    excluded_periods: settings.excluded_periods,
    semester_map: settings.semester_map,
    service_scope: settings.service_scope === "ignore" ? "ignore" : "resource_only",
    schedule_external_cohorts: Boolean(settings.schedule_external_cohorts),
    allow_theory_in_cse_labs: Boolean(settings.allow_theory_in_cse_labs),
    classes_per_week: readClassesPerWeek(settings.classes_per_week),
    match_room_sizes: Boolean(settings.match_room_sizes),
    guest_pending_availability_mode:
      settings.guest_pending_availability_mode === "open_until_declared"
        ? "open_until_declared"
        : "strict_whitelist",
    weights: {
      ...settings.weights,
      friday_penalty: Number(
        settings.weights.friday_penalty ?? WEIGHT_DEFAULTS.friday_penalty,
      ),
    },
  };
}

export function isMissingOptionalSettingsColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
  columnName: string,
): boolean {
  if (!err) return false;
  const code = (err.code ?? "").toUpperCase();
  const msg = (err.message ?? "").toLowerCase();
  return (
    (code === "42703" || code === "PGRST204" || msg.includes("column")) &&
    msg.includes(columnName.toLowerCase())
  );
}

export function isMissingJummahColumnError(err: {
  code?: string | null;
  message?: string | null;
} | null | undefined): boolean {
  return isMissingOptionalSettingsColumnError(err, "friday_jummah_period");
}

export function isMissingScheduleExternalCohortsColumnError(err: {
  code?: string | null;
  message?: string | null;
} | null | undefined): boolean {
  return isMissingOptionalSettingsColumnError(err, "schedule_external_cohorts");
}

export function isMissingAllowTheoryInCseLabsColumnError(err: {
  code?: string | null;
  message?: string | null;
} | null | undefined): boolean {
  return isMissingOptionalSettingsColumnError(err, "allow_theory_in_cse_labs");
}

export function isMissingGuestPendingModeColumnError(err: {
  code?: string | null;
  message?: string | null;
} | null | undefined): boolean {
  return isMissingOptionalSettingsColumnError(
    err,
    "guest_pending_availability_mode",
  );
}

type OptionalSettingsCol =
  | "friday_jummah_period"
  | "schedule_external_cohorts"
  | "allow_theory_in_cse_labs"
  | "classes_per_week"
  | "match_room_sizes"
  | "guest_pending_availability_mode";

const OPTIONAL_SETTINGS_COLS: readonly OptionalSettingsCol[] = [
  "friday_jummah_period",
  "schedule_external_cohorts",
  "allow_theory_in_cse_labs",
  "classes_per_week",
  "match_room_sizes",
  "guest_pending_availability_mode",
];

function selectColumnsFor(optionalCols: readonly OptionalSettingsCol[]): string {
  return optionalCols.length > 0
    ? `${SETTINGS_SELECT_COLUMNS}, ${optionalCols.join(", ")}`
    : SETTINGS_SELECT_COLUMNS;
}

let devPreviewSettingsStore: TimetableSettingsRecord = getDefaultSettings();

export async function fetchTimetableSettings(
  isDevPreview: boolean,
): Promise<TimetableSettingsRecord> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return structuredClone(devPreviewSettingsStore);
  }

  let activeOptional: OptionalSettingsCol[] = [...OPTIONAL_SETTINGS_COLS];
  while (true) {
    const res = await supabase
      .from("timetable_settings")
      .select(selectColumnsFor(activeOptional))
      .eq("id", 1)
      .maybeSingle();

    if (!res.error) {
      return normalizeFetchedSettings(
        (res.data as unknown as Record<string, unknown> | null) ?? null,
      );
    }

    if (activeOptional.length === 0) {
      throw new Error(res.error.message);
    }

    if (
      activeOptional.includes("friday_jummah_period") &&
      isMissingJummahColumnError(res.error)
    ) {
      // Oldest optional migration missing -> fall back directly to baseline columns
      activeOptional = [];
      continue;
    }

    const nextOptional = activeOptional.filter(
      (col) => !isMissingOptionalSettingsColumnError(res.error, col),
    );
    if (nextOptional.length === activeOptional.length) {
      throw new Error(res.error.message);
    }
    activeOptional = nextOptional;
  }
}

export async function saveTimetableSettings(
  settings: TimetableSettingsRecord,
  isDevPreview: boolean,
): Promise<TimetableSettingsRecord> {
  const payload = toSettingsUpsertPayload(settings);

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    devPreviewSettingsStore = structuredClone(payload);
    return structuredClone(devPreviewSettingsStore);
  }

  let activeOptional: OptionalSettingsCol[] = [...OPTIONAL_SETTINGS_COLS];
  while (true) {
    const writePayload: Partial<TimetableSettingsRecord> = { ...payload };
    for (const col of OPTIONAL_SETTINGS_COLS) {
      if (!activeOptional.includes(col)) {
        delete writePayload[col];
      }
    }

    const res = await supabase
      .from("timetable_settings")
      .upsert(writePayload, { onConflict: "id" })
      .select(selectColumnsFor(activeOptional))
      .single();

    if (!res.error) {
      return normalizeFetchedSettings(
        res.data as unknown as Record<string, unknown>,
      );
    }

    if (activeOptional.length === 0) {
      throw new Error(res.error.message);
    }

    if (
      activeOptional.includes("friday_jummah_period") &&
      isMissingJummahColumnError(res.error)
    ) {
      activeOptional = [];
      continue;
    }

    const nextOptional = activeOptional.filter(
      (col) => !isMissingOptionalSettingsColumnError(res.error, col),
    );
    if (nextOptional.length === activeOptional.length) {
      throw new Error(res.error.message);
    }
    activeOptional = nextOptional;
  }
}

/**
 * Saves the slot times and moves the published classes with them, in one step
 * (`change_slot_times`). Returns how many classes moved.
 */
export async function changeSlotTimes(
  before: readonly PeriodDefinition[],
  next: TimetableSettingsRecord,
  isDevPreview: boolean,
): Promise<number> {
  const { periods } = toSettingsUpsertPayload(next);
  const moves = slotMoves(before, periods).map(({ idx: _idx, ...move }) => move);
  if (isDevPreview || !isSupabaseConfigured || !supabase) return 0;
  const { data, error } = await supabase.rpc("change_slot_times", {
    p_periods: periods,
    p_moves: moves,
  });
  if (error) throw new Error(error.message);
  return Number((data as { classes?: unknown } | null)?.classes ?? 0);
}

/** The semester number of each batch. Edited on the Batches page. */
export async function saveSemesterMap(
  semesterMap: Record<string, number>,
  isDevPreview: boolean,
): Promise<void> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    devPreviewSettingsStore = { ...devPreviewSettingsStore, semester_map: { ...semesterMap } };
    return;
  }
  const { data, error } = await supabase
    .from("timetable_settings")
    .update({ semester_map: semesterMap })
    .eq("id", 1)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) {
    throw new Error("Save the Timetable Settings once, then try again.");
  }
}
