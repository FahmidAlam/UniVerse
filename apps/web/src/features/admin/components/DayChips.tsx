import { ACADEMIC_WEEK_DAYS } from "@/features/admin/services/facultyService";
import { cn } from "@/lib/utils";

/** Pick any number of weekdays. Returned in week order. */
export function DayChips({
  value,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  value: readonly string[];
  onChange: (days: string[]) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap gap-1.5">
      {ACADEMIC_WEEK_DAYS.map((day) => {
        const selected = value.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={selected}
            aria-label={day}
            disabled={disabled}
            onClick={() =>
              onChange(
                ACADEMIC_WEEK_DAYS.filter((d) =>
                  d === day ? !selected : value.includes(d),
                ),
              )
            }
            className={cn(
              "h-[34px] rounded-[var(--r-control)] border px-2.5 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
              selected
                ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                : "border-[var(--border-control)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]",
            )}
          >
            {day.slice(0, 3)}
          </button>
        );
      })}
    </div>
  );
}
