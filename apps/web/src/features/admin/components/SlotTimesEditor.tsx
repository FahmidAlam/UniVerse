import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ClockTime } from "@/core/utils/clockTime";
import {
  fillAllSlots,
  MAX_GAP_MINUTES,
  readSlotPattern,
  type SlotPattern,
} from "@/core/utils/slotTimes";
import type { PeriodDefinition } from "@/features/admin/services/settingsService";

const FIELD =
  "font-mono-tabular h-[34px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:border-[var(--ink-primary)] focus:outline-none";

/** A number that is only passed on once it is inside its limits. */
export function MinutesInput({
  label,
  value,
  min,
  max,
  onChange,
  id,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (minutes: number) => void;
  id?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const read = (raw: string) => {
    const minutes = Number(raw);
    return raw.trim() !== "" && Number.isInteger(minutes) && minutes >= min && minutes <= max
      ? minutes
      : null;
  };
  return (
    <input
      id={id}
      type="number"
      min={min}
      max={max}
      aria-label={label}
      aria-invalid={read(text) === null}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const minutes = read(e.target.value);
        if (minutes !== null) onChange(minutes);
      }}
      onBlur={() => setText(String(value))}
      className={`${FIELD} w-[78px]`}
    />
  );
}

/** Sets every slot at once (CAL-01). One slot can still be changed in the table below. */
export function SlotTimesQuickSetup({
  periods,
  onFill,
}: {
  periods: readonly PeriodDefinition[];
  onFill: (periods: PeriodDefinition[]) => void;
}) {
  const [pattern, setPattern] = useState<SlotPattern>(() => readSlotPattern(periods));
  useEffect(() => setPattern(readSlotPattern(periods)), [periods]);
  const set = (change: Partial<SlotPattern>) => setPattern((p) => ({ ...p, ...change }));
  const regular = periods.filter((p) => p.idx < 8);
  const startOk = ClockTime.normalize(pattern.start) !== null;

  return (
    <div
      data-testid="slot-times-quick-setup"
      className="flex flex-wrap items-end gap-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-3 text-[12px] text-[var(--ink-secondary)]"
    >
      <label className="flex flex-col gap-1">
        First class starts
        <input
          type="text"
          value={pattern.start}
          aria-invalid={!startOk}
          onChange={(e) => set({ start: e.target.value })}
          className={`${FIELD} w-[96px]`}
        />
      </label>
      <label className="flex flex-col gap-1">
        Class length (min)
        <MinutesInput
          label="Class length in minutes"
          min={30}
          max={180}
          value={pattern.lengthMinutes}
          onChange={(lengthMinutes) => set({ lengthMinutes })}
        />
      </label>
      <label className="flex flex-col gap-1">
        Gap between classes (min)
        <MinutesInput
          label="Gap between classes in minutes"
          min={0}
          max={MAX_GAP_MINUTES}
          value={pattern.gapMinutes}
          onChange={(gapMinutes) => set({ gapMinutes })}
        />
      </label>
      <label className="flex flex-col gap-1">
        Break after
        <select
          aria-label="Break after slot"
          value={pattern.breakAfter ?? ""}
          onChange={(e) => set({ breakAfter: e.target.value ? Number(e.target.value) : null })}
          className={FIELD}
        >
          <option value="">No break</option>
          {regular.slice(0, -1).map((p) => (
            <option key={p.idx} value={p.idx}>{`Slot ${p.idx}`}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Break length (min)
        <MinutesInput
          label="Break length in minutes"
          min={15}
          max={120}
          value={pattern.breakMinutes}
          onChange={(breakMinutes) => set({ breakMinutes })}
        />
      </label>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        data-testid="fill-all-slots-btn"
        disabled={!startOk}
        onClick={() => onFill(fillAllSlots(periods, { ...pattern, start: ClockTime.toHm(pattern.start) }))}
      >
        Fill All Slots
      </Button>
    </div>
  );
}
