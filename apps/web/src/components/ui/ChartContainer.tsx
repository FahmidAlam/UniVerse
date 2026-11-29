import type { ReactNode } from "react";
import { ResponsiveContainer } from "recharts";
import { cn } from "@/lib/utils";

export interface ChartContainerProps {
  children: ReactNode;
  height?: number;
  className?: string;
}

/**
 * CSP-safe Theme v3 Recharts v3 container.
 * Uses CSS tokens (--chart-1..4, --ink-muted, --border-subtle) directly with
 * zero `<style dangerouslySetInnerHTML>` injection and zero `.dark` selectors.
 */
export function ChartContainer({
  children,
  height = 240,
  className,
}: ChartContainerProps) {
  return (
    <div
      className={cn("w-full min-w-0 select-none", className)}
      style={{ height }}
    >
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}

export interface LedgerChartTooltipProps {
  active?: boolean;
  label?: string;
  payload?: ReadonlyArray<{ name?: string; value?: number }>;
  unit?: string;
}

export function LedgerChartTooltip({
  active,
  label,
  payload,
  unit = "active entries",
}: LedgerChartTooltipProps) {
  if (!active || !payload?.length) return null;
  const value = payload[0]?.value ?? 0;

  return (
    <div className="ledger-popover px-3 py-2 text-[12px]">
      <div className="font-semibold text-[var(--ink-primary)]">{label}</div>
      <div className="font-mono-tabular mt-0.5 text-[var(--accent-brand)]">
        {value} {unit}
      </div>
    </div>
  );
}
