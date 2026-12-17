import { ClockTime } from "@/core/utils/clockTime";
import type { SlotMatrixEntry } from "@/features/admin/components/DaySlotMatrixPicker";
import type { PeriodDefinition } from "@/features/admin/services/settingsService";

/** The employment type that has weekly day limits (FAC-03). */
export const HAS_DAY_LIMITS = "adjunct";

/** True when a slot saved on the Faculty or Rooms page falls in the time of this class. */
export function slotCovers(
  slot: SlotMatrixEntry,
  at: { day: string; time_start: string; time_end: string },
  periods: readonly PeriodDefinition[],
): boolean {
  if (slot.day !== at.day) return false;
  const period = slot.period_idx ? periods.find((p) => p.idx === slot.period_idx) : undefined;
  const from = ClockTime.toMinutes(period?.start ?? slot.start ?? "");
  const to = ClockTime.toMinutes(period?.end ?? slot.end ?? "");
  const a = ClockTime.toMinutes(at.time_start);
  const b = ClockTime.toMinutes(at.time_end);
  return from !== null && to !== null && a !== null && b !== null && from < b && a < to;
}
