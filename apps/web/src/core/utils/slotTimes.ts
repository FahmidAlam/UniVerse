import { ClockTime } from "@/core/utils/clockTime";
import { resolveMiddayBreak } from "@/core/utils/breakPolicy";
import { ONLINE_SLOT_IDX, type PeriodDefinition } from "@/features/admin/services/settingsService";

/** A longer gap between two slots is the break, and there is only one. */
export const MAX_GAP_MINUTES = 14;
const FALLBACK_LENGTH = 75;
const FALLBACK_GAP = 5;
const FALLBACK_START = 8 * 60 + 50;

const onCampus = (periods: readonly PeriodDefinition[]) =>
  periods.filter((p) => p.idx < ONLINE_SLOT_IDX).sort((a, b) => a.idx - b.idx);

export function slotLength(period: Pick<PeriodDefinition, "start" | "end">): number {
  const start = ClockTime.toMinutes(period.start);
  const end = ClockTime.toMinutes(period.end);
  return start !== null && end !== null && end > start ? end - start : FALLBACK_LENGTH;
}

/** Minutes after each slot until the next one. The last slot has none. */
export function gapsAfter(periods: readonly PeriodDefinition[]): number[] {
  const regular = onCampus(periods);
  return regular.slice(0, -1).map((p, i) => {
    const end = ClockTime.toMinutes(p.end);
    const next = ClockTime.toMinutes(regular[i + 1]!.start);
    return end !== null && next !== null && next >= end ? next - end : FALLBACK_GAP;
  });
}

/** The gap most slots have, leaving out the break. */
export function usualGap(periods: readonly PeriodDefinition[]): number {
  const counts = new Map<number, number>();
  for (const gap of gapsAfter(periods)) {
    if (gap <= MAX_GAP_MINUTES) counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? FALLBACK_GAP;
}

/** Lays the slots out again, one after the other. Online slots keep their times. */
function layOut(
  periods: readonly PeriodDefinition[],
  first: number,
  lengths: readonly number[],
  gaps: readonly number[],
): PeriodDefinition[] {
  let at = first;
  const regular = onCampus(periods).map((p, i) => {
    const start = ClockTime.toHm(ClockTime.fromMinutes(at));
    const end = ClockTime.toHm(ClockTime.fromMinutes(at + lengths[i]!));
    at += lengths[i]! + (gaps[i] ?? 0);
    return { ...p, start, end, label: `${start}-${end}` };
  });
  return [...regular, ...periods.filter((p) => p.idx >= ONLINE_SLOT_IDX)];
}

const firstStart = (periods: readonly PeriodDefinition[]) =>
  ClockTime.toMinutes(onCampus(periods)[0]?.start ?? "") ?? FALLBACK_START;

export interface SlotPattern {
  start: string;
  lengthMinutes: number;
  gapMinutes: number;
  breakAfter: number | null;
  breakMinutes: number;
}

export function readSlotPattern(periods: readonly PeriodDefinition[]): SlotPattern {
  const regular = onCampus(periods);
  const pause = resolveMiddayBreak(periods);
  return {
    start: regular[0]?.start ?? "08:50",
    lengthMinutes: regular[0] ? slotLength(regular[0]) : FALLBACK_LENGTH,
    gapMinutes: usualGap(periods),
    breakAfter: pause.afterPeriodIdx,
    breakMinutes: pause.durationMinutes || 25,
  };
}

/** Every slot gets the same length and gap, with one break. */
export function fillAllSlots(
  periods: readonly PeriodDefinition[],
  pattern: SlotPattern,
): PeriodDefinition[] {
  const regular = onCampus(periods);
  return layOut(
    periods,
    ClockTime.toMinutes(pattern.start) ?? FALLBACK_START,
    regular.map(() => pattern.lengthMinutes),
    regular.map((p) => (p.idx === pattern.breakAfter ? pattern.breakMinutes : pattern.gapMinutes)),
  );
}

/** Changes one slot's length. The slots after it move along. */
export function withSlotLength(
  periods: readonly PeriodDefinition[],
  idx: number,
  minutes: number,
): PeriodDefinition[] {
  const regular = onCampus(periods);
  return layOut(
    periods,
    firstStart(periods),
    regular.map((p) => (p.idx === idx ? minutes : slotLength(p))),
    gapsAfter(periods),
  );
}

/** Changes the gap after one slot. The slots after it move along. */
export function withGapAfter(
  periods: readonly PeriodDefinition[],
  idx: number,
  minutes: number,
): PeriodDefinition[] {
  const regular = onCampus(periods);
  return layOut(
    periods,
    firstStart(periods),
    regular.map(slotLength),
    gapsAfter(periods).map((gap, i) => (regular[i]!.idx === idx ? minutes : gap)),
  );
}

export interface SlotMove {
  idx: number;
  from_start: string;
  from_end: string;
  to_start: string;
  to_end: string;
}

/** The slots whose times differ, so published classes can move with them. */
export function slotMoves(
  before: readonly PeriodDefinition[],
  after: readonly PeriodDefinition[],
): SlotMove[] {
  const now = new Map(after.map((p) => [p.idx, p]));
  return before.flatMap((old) => {
    const next = now.get(old.idx);
    if (!next) return [];
    const move: SlotMove = {
      idx: old.idx,
      from_start: ClockTime.toHm(old.start),
      from_end: ClockTime.toHm(old.end),
      to_start: ClockTime.toHm(next.start),
      to_end: ClockTime.toHm(next.end),
    };
    return move.from_start === move.to_start && move.from_end === move.to_end ? [] : [move];
  });
}
