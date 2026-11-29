import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface ThresholdMeterProps {
  label: string;
  value: number;
  max: number;
  valueText: string;
  valueDisplay?: ReactNode;
  helperText?: string;
  tone?: "brand" | "lab" | "warning" | "neutral";
  action?: ReactNode;
  className?: string;
}

/**
 * Semantic ARIA `role="meter"` bar bound strictly to Theme v3 tokens and
 * Phosphor icons.
 */
export function ThresholdMeter({
  label,
  value,
  max,
  valueText,
  valueDisplay,
  helperText,
  tone = "brand",
  action,
  className,
}: ThresholdMeterProps) {
  const safeMax = Math.max(1, max);
  const clamped = Math.max(0, Math.min(safeMax, value));
  const pct = Math.round((clamped / safeMax) * 100);

  const barColor =
    tone === "lab"
      ? "var(--sem-lab-bar)"
      : tone === "warning"
        ? "var(--sem-joint-bar)"
        : tone === "neutral"
          ? "var(--ink-muted)"
          : "var(--accent-brand)";

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center justify-between gap-2 text-[12.5px]">
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-primary)]">
          {tone === "warning" ? (
            <WarningCircle
              size={15}
              weight="fill"
              className="shrink-0 text-[var(--sem-joint-bar)]"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle
              size={15}
              weight="fill"
              className="shrink-0 text-[var(--sem-lab-bar)]"
              aria-hidden="true"
            />
          )}
          <span>{label}</span>
        </span>
        <span className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
          {valueDisplay ?? valueText}
        </span>
      </div>

      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={clamped}
        aria-valuetext={valueText}
        className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-raised)]"
      >
        <div
          className="h-full rounded-full transition-[width] duration-[380ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
          style={{
            width: `${pct}%`,
            backgroundColor: barColor,
          }}
        />
      </div>

      {(helperText || action) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-secondary)]">
          <span>{helperText}</span>
          {action}
        </div>
      )}
    </div>
  );
}
