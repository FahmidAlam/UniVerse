import { ClockTime } from "@/core/utils/clockTime";
import {
  ONLINE_SLOT_IDX,
  type PeriodDefinition,
} from "@/features/admin/services/settingsService";

export interface MiddayBreakInfo {
  afterPeriodIdx: number | null;
  start: string;
  end: string;
  durationMinutes: number;
}

export interface BreakColumnLayout {
  periods: PeriodDefinition[];
  breakAfterPeriod: number;
  breakCol: string;
}

const MIN_MIDDAY_BREAK_MINUTES = 15;

/**
 * Resolves the midday break position and clock window from `periods`.
 * Detects the primary clock gap (`next.start - prev.end >= 15 min`) among regular
 * on-campus periods (`idx < ONLINE_SLOT_IDX`). Returns `afterPeriodIdx: null`
 * when no >= 15 min gap exists (representing "No Break").
 */
export function resolveMiddayBreak(
  periods: readonly PeriodDefinition[],
): MiddayBreakInfo {
  const regular = periods
    .filter((p) => p.idx < ONLINE_SLOT_IDX)
    .slice()
    .sort((a, b) => a.idx - b.idx);

  if (regular.length < 2) {
    return { afterPeriodIdx: null, start: "", end: "", durationMinutes: 0 };
  }

  let best: MiddayBreakInfo | null = null;
  for (let i = 0; i < regular.length - 1; i += 1) {
    const prev = regular[i]!;
    const next = regular[i + 1]!;
    const prevEnd = ClockTime.toMinutes(prev.end);
    const nextStart = ClockTime.toMinutes(next.start);
    if (prevEnd === null || nextStart === null) continue;
    const gap = nextStart - prevEnd;
    if (gap >= MIN_MIDDAY_BREAK_MINUTES) {
      if (!best || gap > best.durationMinutes) {
        best = {
          afterPeriodIdx: prev.idx,
          start: ClockTime.toHm(prev.end),
          end: ClockTime.toHm(next.start),
          durationMinutes: gap,
        };
      }
    }
  }

  return best ?? { afterPeriodIdx: null, start: "", end: "", durationMinutes: 0 };
}

/**
 * Returns the period index immediately following the midday break (for border/divider
 * placement before that column), or `null` when No Break is active.
 */
export function resolveBreakBeforePeriodIdx(
  periods: readonly PeriodDefinition[],
): number | null {
  const info = resolveMiddayBreak(periods);
  if (info.afterPeriodIdx === null) return null;
  const regular = periods
    .filter((p) => p.idx < ONLINE_SLOT_IDX)
    .slice()
    .sort((a, b) => a.idx - b.idx);
  const idx = regular.findIndex((p) => p.idx === info.afterPeriodIdx);
  if (idx === -1 || idx + 1 >= regular.length) return null;
  return regular[idx + 1]!.idx;
}

function columnNumber(column: string): number {
  return [...column.toUpperCase()].reduce(
    (value, character) => value * 26 + character.charCodeAt(0) - 64,
    0,
  );
}

function columnLetter(column: number): string {
  let value = column;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

/**
 * Assigns physical day-sheet columns around the derived break position.
 * Period identity remains its configured idx; only the workbook column moves.
 */
export function resolveBreakColumnLayout(
  periods: readonly PeriodDefinition[],
): BreakColumnLayout {
  const regular = periods
    .filter((period) => period.idx < ONLINE_SLOT_IDX)
    .slice()
    .sort((a, b) => a.idx - b.idx);
  const online = periods.filter((period) => period.idx >= ONLINE_SLOT_IDX);

  const clockBreak = resolveMiddayBreak(regular).afterPeriodIdx;
  let breakPosition =
    clockBreak === null
      ? -1
      : regular.findIndex((period) => period.idx === clockBreak);

  if (breakPosition < 0) {
    breakPosition = regular.findIndex((period, index) => {
      const next = regular[index + 1];
      return (
        next !== undefined &&
        columnNumber(next.col) - columnNumber(period.col) > 1
      );
    });
  }

  if (breakPosition < 0) {
    breakPosition = Math.min(2, Math.max(0, regular.length - 2));
  }

  const breakAfterPeriod = regular[breakPosition]?.idx ?? 3;
  const breakCol = columnLetter(4 + breakPosition + 1);
  const remappedRegular = regular.map((period, index) => ({
    ...period,
    col: columnLetter(4 + index + (index > breakPosition ? 1 : 0)),
  }));
  const remappedOnline = online.map((period) => ({ ...period }));

  return {
    periods: [...remappedRegular, ...remappedOnline].sort(
      (a, b) => a.idx - b.idx,
    ),
    breakAfterPeriod,
    breakCol,
  };
}
