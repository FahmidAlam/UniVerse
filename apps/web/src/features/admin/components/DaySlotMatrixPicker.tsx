import { Lightning, Plus, X } from "@phosphor-icons/react";
import { useState } from "react";
import { ACADEMIC_WEEK_DAYS } from "@/features/admin/services/facultyService";
import { cn } from "@/lib/utils";
import { RuleBadge } from "@/components/ui/RuleBadge";

export interface SlotMatrixEntry {
  day: string;
  period_idx?: number;
  start?: string;
  end?: string;
  priority?: number;
}

export interface ParsedQuickFillSlots {
  periods: number[];
  invalidTokens: string[];
  outOfRangeTokens: string[];
}

/**
 * Parse fast slot entry strings separated by commas, periods, spaces, slashes,
 * or semicolons (e.g. `1,2,4,6,7`, `3.4`, `1.5`, `1.2.3.4`, `P1 P2`, `1-4`).
 * Valid period indices are deduplicated, sorted, and bounded to `1..maxPeriod`.
 */
export function parseQuickFillSlotTokens(
  rawInput: string,
  maxPeriod: number,
): ParsedQuickFillSlots {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { periods: [], invalidTokens: [], outOfRangeTokens: [] };
  }

  const tokens = trimmed
    .split(/[\s,.;/|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const periodsSet = new Set<number>();
  const invalidTokens: string[] = [];
  const outOfRangeTokens: string[] = [];

  for (const token of tokens) {
    const rangeMatch = /^p?(\d+)\s*[-–]\s*p?(\d+)$/i.exec(token);
    if (rangeMatch) {
      const startNum = Number.parseInt(rangeMatch[1]!, 10);
      const endNum = Number.parseInt(rangeMatch[2]!, 10);
      if (startNum > endNum) {
        invalidTokens.push(token);
        continue;
      }
      if (startNum < 1 || endNum > maxPeriod) {
        for (let p = startNum; p <= endNum; p += 1) {
          if (p >= 1 && p <= maxPeriod) {
            periodsSet.add(p);
          } else {
            outOfRangeTokens.push(String(p));
          }
        }
      } else {
        for (let p = startNum; p <= endNum; p += 1) {
          periodsSet.add(p);
        }
      }
      continue;
    }

    const singleMatch = /^p?(\d+)$/i.exec(token);
    if (!singleMatch) {
      invalidTokens.push(token);
      continue;
    }
    const num = Number.parseInt(singleMatch[1]!, 10);
    if (num < 1 || num > maxPeriod) {
      outOfRangeTokens.push(token);
      continue;
    }
    periodsSet.add(num);
  }

  return {
    periods: Array.from(periodsSet).sort((a, b) => a - b),
    invalidTokens,
    outOfRangeTokens,
  };
}

interface DaySlotMatrixPickerProps {
  label: string;
  /** Canonical rule enforced by the selected slots, shown as a badge. */
  ruleId?: string;
  description?: string;
  value: readonly SlotMatrixEntry[];
  onChange: (next: SlotMatrixEntry[]) => void;
  periodCount?: 6 | 7;
  jummahPeriod?: number | null;
  disabledDays?: readonly string[];
  tone?: "brand" | "joint" | "lab" | "conflict";
  allowTimeRange?: boolean;
  testId?: string;
}

export function DaySlotMatrixPicker({
  label,
  ruleId,
  description,
  value,
  onChange,
  periodCount = 7,
  jummahPeriod = 4,
  disabledDays = [],
  tone = "brand",
  allowTimeRange = false,
  testId,
}: DaySlotMatrixPickerProps) {
  const periods = Array.from({ length: periodCount }, (_, idx) => idx + 1);
  const disabledDaySet = new Set(disabledDays);
  const periodEntries = value.filter(
    (v) => typeof v.period_idx === "number" && Number.isInteger(v.period_idx),
  );
  const timeRangeEntries = value.filter(
    (v) =>
      (v.period_idx === undefined || v.period_idx === null) &&
      Boolean(v.start && v.end),
  );
  const selectedKeys = new Set(
    periodEntries.map((v) => `${v.day}|${v.period_idx}`),
  );

  const [rangeDay, setRangeDay] = useState<string>("Monday");
  const [rangeStart, setRangeStart] = useState<string>("13:10");
  const [rangeEnd, setRangeEnd] = useState<string>("16:10");

  const [quickFillOpen, setQuickFillOpen] = useState(false);
  const [quickFillDay, setQuickFillDay] = useState<string>(
    () => ACADEMIC_WEEK_DAYS.find((d) => !disabledDaySet.has(d)) ?? "Sunday",
  );
  const [quickFillInput, setQuickFillInput] = useState("");
  const [quickFillFeedback, setQuickFillFeedback] = useState<{
    tone: "ok" | "warn";
    text: string;
  } | null>(null);

  const effectiveQuickFillDay = disabledDaySet.has(quickFillDay)
    ? (ACADEMIC_WEEK_DAYS.find((d) => !disabledDaySet.has(d)) ?? quickFillDay)
    : quickFillDay;

  const applyQuickFill = (mode: "replace" | "add") => {
    if (disabledDaySet.has(effectiveQuickFillDay)) {
      setQuickFillFeedback({
        tone: "warn",
        text: `${effectiveQuickFillDay} is marked OFF / unavailable.`,
      });
      return;
    }
    const parsed = parseQuickFillSlotTokens(quickFillInput, periodCount);
    const skippedJummah: number[] = [];
    const usablePeriods: number[] = [];
    for (const p of parsed.periods) {
      if (isCellDisabled(effectiveQuickFillDay, p)) {
        skippedJummah.push(p);
      } else {
        usablePeriods.push(p);
      }
    }

    if (
      usablePeriods.length === 0 &&
      parsed.invalidTokens.length === 0 &&
      parsed.outOfRangeTokens.length === 0 &&
      skippedJummah.length === 0
    ) {
      setQuickFillFeedback({
        tone: "warn",
        text: `Enter slot numbers 1–${periodCount} (e.g. 1,2,4,6,7 or 1.2.3.4).`,
      });
      return;
    }

    if (usablePeriods.length > 0 || mode === "replace") {
      const base =
        mode === "replace"
          ? value.filter(
              (v) =>
                !(
                  v.day === effectiveQuickFillDay &&
                  typeof v.period_idx === "number"
                ),
            )
          : [...value];
      const existingOnDay = new Set(
        base
          .filter(
            (v) =>
              v.day === effectiveQuickFillDay &&
              typeof v.period_idx === "number",
          )
          .map((v) => v.period_idx!),
      );
      const additions = usablePeriods
        .filter((p) => !existingOnDay.has(p))
        .map((p) => ({ day: effectiveQuickFillDay, period_idx: p }));
      onChange([...base, ...additions]);
    }

    const parts: string[] = [];
    if (usablePeriods.length > 0) {
      parts.push(
        `${mode === "replace" ? "Set" : "Added"} ${effectiveQuickFillDay.slice(0, 3)} ${usablePeriods.map((p) => `P${p}`).join(", ")}`,
      );
    }
    if (skippedJummah.length > 0) {
      parts.push(
        `Skipped Jummah: ${skippedJummah.map((p) => `P${p}`).join(", ")}`,
      );
    }
    if (parsed.outOfRangeTokens.length > 0) {
      parts.push(
        `Out of range (1–${periodCount}): ${parsed.outOfRangeTokens.join(", ")}`,
      );
    }
    if (parsed.invalidTokens.length > 0) {
      parts.push(`Ignored invalid: ${parsed.invalidTokens.join(", ")}`);
    }
    const hasWarn =
      usablePeriods.length === 0 ||
      parsed.outOfRangeTokens.length > 0 ||
      parsed.invalidTokens.length > 0 ||
      skippedJummah.length > 0;
    setQuickFillFeedback({
      tone: hasWarn ? "warn" : "ok",
      text: parts.join(" · "),
    });
    if (usablePeriods.length > 0 && !hasWarn) {
      setQuickFillInput("");
    }
  };

  const isCellDisabled = (day: string, periodIdx: number) =>
    disabledDaySet.has(day) ||
    (day === "Friday" && jummahPeriod !== null && periodIdx === jummahPeriod);

  const toggleSlot = (day: string, periodIdx: number) => {
    if (isCellDisabled(day, periodIdx)) return;
    const key = `${day}|${periodIdx}`;
    if (selectedKeys.has(key)) {
      onChange(
        value.filter((v) => !(v.day === day && v.period_idx === periodIdx)),
      );
    } else {
      onChange([...value, { day, period_idx: periodIdx }]);
    }
  };

  const toggleEntireDay = (day: string) => {
    if (disabledDaySet.has(day)) return;
    const targetPeriods = periods.filter((p) => !isCellDisabled(day, p));
    if (targetPeriods.length === 0) return;
    const allSelected = targetPeriods.every((p) =>
      selectedKeys.has(`${day}|${p}`),
    );
    if (allSelected) {
      onChange(
        value.filter(
          (v) =>
            !(
              v.day === day &&
              typeof v.period_idx === "number" &&
              targetPeriods.includes(v.period_idx)
            ),
        ),
      );
    } else {
      const additions = targetPeriods
        .filter((p) => !selectedKeys.has(`${day}|${p}`))
        .map((p) => ({ day, period_idx: p }));
      onChange([...value, ...additions]);
    }
  };

  const toggleEntirePeriod = (periodIdx: number) => {
    const targetDays = ACADEMIC_WEEK_DAYS.filter(
      (day) => !isCellDisabled(day, periodIdx),
    );
    if (targetDays.length === 0) return;
    const allSelected = targetDays.every((day) =>
      selectedKeys.has(`${day}|${periodIdx}`),
    );
    if (allSelected) {
      onChange(
        value.filter(
          (v) =>
            !(
              v.period_idx === periodIdx &&
              targetDays.includes(v.day as (typeof ACADEMIC_WEEK_DAYS)[number])
            ),
        ),
      );
    } else {
      const additions = targetDays
        .filter((day) => !selectedKeys.has(`${day}|${periodIdx}`))
        .map((day) => ({ day, period_idx: periodIdx }));
      onChange([...value, ...additions]);
    }
  };

  const addTimeRange = () => {
    const start = rangeStart.trim();
    const end = rangeEnd.trim();
    if (!/^\d{1,2}:\d{2}$/.test(start) || !/^\d{1,2}:\d{2}$/.test(end)) return;
    const dup = timeRangeEntries.some(
      (e) => e.day === rangeDay && e.start === start && e.end === end,
    );
    if (dup) return;
    onChange([...value, { day: rangeDay, start, end }]);
  };

  const removeTimeRange = (target: SlotMatrixEntry) => {
    onChange(
      value.filter(
        (v) =>
          !(
            v.day === target.day &&
            v.period_idx === undefined &&
            v.start === target.start &&
            v.end === target.end
          ),
      ),
    );
  };

  const activeClass =
    tone === "conflict"
      ? "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] font-semibold text-[var(--sem-conflict-ink)]"
      : tone === "joint"
        ? "border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] font-semibold text-[var(--sem-joint-ink)]"
        : tone === "lab"
          ? "border-[var(--sem-lab-border)] bg-[var(--sem-lab-bg)] font-semibold text-[var(--sem-lab-ink)]"
          : "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]";

  return (
    <div
      data-testid={testId}
      className="flex flex-col gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
            {label}
            {ruleId && <RuleBadge rule={ruleId} />}
          </div>
          {description && (
            <div className="text-[11.5px] text-[var(--ink-muted)]">
              {description}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid={testId ? `${testId}-quickfill-toggle` : undefined}
            aria-expanded={quickFillOpen}
            onClick={() => {
              setQuickFillOpen((prev) => !prev);
              setQuickFillFeedback(null);
            }}
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors",
              quickFillOpen
                ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                : "text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
            )}
          >
            <Lightning size={11} aria-hidden="true" />
            <span>Quick Fill</span>
          </button>
          <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
            {value.length} slot{value.length === 1 ? "" : "s"}
          </span>
          {value.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {quickFillOpen && (
        <div
          data-testid={testId ? `${testId}-quickfill-bar` : undefined}
          className="flex flex-col gap-1.5 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Quick-fill day"
              data-testid={testId ? `${testId}-quickfill-day` : undefined}
              value={effectiveQuickFillDay}
              onChange={(e) => setQuickFillDay(e.target.value)}
              className="h-[28px] rounded-[4px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-1.5 text-[11.5px] text-[var(--ink-primary)]"
            >
              {ACADEMIC_WEEK_DAYS.map((d) => (
                <option key={d} value={d} disabled={disabledDaySet.has(d)}>
                  {d.slice(0, 3)}
                  {disabledDaySet.has(d) ? " (OFF)" : ""}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Quick-fill slot numbers"
              data-testid={testId ? `${testId}-quickfill-input` : undefined}
              value={quickFillInput}
              onChange={(e) => setQuickFillInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyQuickFill("replace");
                }
              }}
              placeholder={`e.g. 1,2,4,6,7 or 1.2.3.4 (1–${periodCount})`}
              className="font-mono-tabular h-[28px] min-w-[170px] flex-1 rounded-[4px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
            />
            <button
              type="button"
              data-testid={testId ? `${testId}-quickfill-replace` : undefined}
              onClick={() => applyQuickFill("replace")}
              className="h-[28px] rounded-[4px] border border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] px-2 text-[11px] font-semibold text-[var(--accent-brand)] hover:opacity-90"
            >
              Set Day
            </button>
            <button
              type="button"
              data-testid={testId ? `${testId}-quickfill-add` : undefined}
              onClick={() => applyQuickFill("add")}
              className="h-[28px] rounded-[4px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
            >
              Add
            </button>
          </div>
          {quickFillFeedback && (
            <div
              role="status"
              data-testid={testId ? `${testId}-quickfill-feedback` : undefined}
              className={cn(
                "text-[11px]",
                quickFillFeedback.tone === "warn"
                  ? "text-[var(--sem-joint-ink)]"
                  : "text-[var(--ink-secondary)]",
              )}
            >
              {quickFillFeedback.text}
            </div>
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-center">
          <thead>
            <tr>
              <th className="py-1 pr-2 text-left font-mono-tabular text-[10px] font-semibold text-[var(--ink-muted)] uppercase">
                Day
              </th>
              {periods.map((p) => (
                <th key={p} className="px-0.5 py-1">
                  <button
                    type="button"
                    title={`Toggle Period ${p} across all active days`}
                    aria-label={`Toggle all Period ${p} slots`}
                    onClick={() => toggleEntirePeriod(p)}
                    className="font-mono-tabular w-full rounded px-1 py-0.5 text-[10px] font-semibold text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                  >
                    P{p}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {ACADEMIC_WEEK_DAYS.map((day) => {
              const isDayOff = disabledDaySet.has(day);
              return (
                <tr key={day} className={cn(isDayOff && "opacity-55")}>
                  <td className="py-1 pr-2 text-left">
                    <button
                      type="button"
                      disabled={isDayOff}
                      title={
                        isDayOff
                          ? `${day} is marked OFF / unavailable`
                          : `Toggle all slots on ${day}`
                      }
                      aria-label={`Toggle all ${day} slots`}
                      onClick={() => toggleEntireDay(day)}
                      className="font-mono-tabular rounded px-1 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    >
                      {day.slice(0, 3)}
                    </button>
                  </td>
                  {periods.map((p) => {
                    const isJummah =
                      day === "Friday" &&
                      jummahPeriod !== null &&
                      p === jummahPeriod;
                    const disabled = isCellDisabled(day, p);
                    const active = selectedKeys.has(`${day}|${p}`);
                    return (
                      <td key={p} className="p-0.5">
                        <button
                          type="button"
                          disabled={disabled}
                          aria-pressed={active}
                          aria-label={`${day} Period ${p}${isJummah ? " Jummah blocked" : isDayOff ? " day off" : ""}`}
                          onClick={() => toggleSlot(day, p)}
                          className={cn(
                            "font-mono-tabular h-[26px] w-full min-w-[28px] rounded-[4px] border text-[10.5px] transition-colors",
                            disabled
                              ? "cursor-not-allowed border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-muted)] opacity-55"
                              : active
                                ? activeClass
                                : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-muted)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]",
                          )}
                        >
                          {isJummah ? "JUM" : isDayOff ? "OFF" : active ? "✓" : "·"}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {allowTimeRange && (
        <div className="flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Time-range day"
              value={rangeDay}
              onChange={(e) => setRangeDay(e.target.value)}
              className="h-[28px] rounded-[4px] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-1.5 text-[11.5px] text-[var(--ink-primary)]"
            >
              {ACADEMIC_WEEK_DAYS.map((d) => (
                <option key={d} value={d}>
                  {d.slice(0, 3)}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Time-range start (HH:MM)"
              value={rangeStart}
              onChange={(e) => setRangeStart(e.target.value)}
              placeholder="13:10"
              className="font-mono-tabular h-[28px] w-[62px] rounded-[4px] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-1.5 text-[11.5px] text-[var(--ink-primary)]"
            />
            <span className="text-[11px] text-[var(--ink-muted)]">–</span>
            <input
              type="text"
              aria-label="Time-range end (HH:MM)"
              value={rangeEnd}
              onChange={(e) => setRangeEnd(e.target.value)}
              placeholder="16:10"
              className="font-mono-tabular h-[28px] w-[62px] rounded-[4px] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-1.5 text-[11.5px] text-[var(--ink-primary)]"
            />
            <button
              type="button"
              onClick={addTimeRange}
              className="inline-flex h-[28px] items-center gap-1 rounded-[4px] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
            >
              <Plus size={11} aria-hidden="true" />
              <span>Add Time Window</span>
            </button>
          </div>
          {timeRangeEntries.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {timeRangeEntries.map((entry) => (
                <span
                  key={`${entry.day}|${entry.start}|${entry.end}`}
                  className={cn(
                    "font-mono-tabular inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 text-[11px]",
                    activeClass,
                  )}
                >
                  <span>
                    {entry.day.slice(0, 3)} {entry.start}–{entry.end}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${entry.day} ${entry.start}-${entry.end}`}
                    onClick={() => removeTimeRange(entry)}
                    className="opacity-75 hover:opacity-100"
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
