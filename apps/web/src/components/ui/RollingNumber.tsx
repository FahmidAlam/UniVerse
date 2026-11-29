import NumberFlow, { type Format } from "@number-flow/react";
import { useReducedMotion } from "motion/react";
import { useMemo } from "react";
import { cn } from "@/lib/utils";

export interface RollingNumberProps {
  value: number;
  locales?: Intl.LocalesArgument;
  format?: Format;
  prefix?: string;
  suffix?: string;
  isolate?: boolean;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

function canRenderNumberFlow(): boolean {
  if (typeof window === "undefined" || typeof HTMLElement === "undefined") {
    return false;
  }
  if (/jsdom/i.test(window.navigator?.userAgent ?? "")) {
    return false;
  }
  if (typeof HTMLElement.prototype.animate !== "function") {
    return false;
  }
  if (typeof customElements === "undefined") {
    return false;
  }
  if (typeof window.matchMedia !== "function") {
    return false;
  }
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Tabular-numeric rolling counter backed by `@number-flow/react`.
 * Renders an accessible formatted `<span>` directly in jsdom test environments,
 * SSR, or when `prefers-reduced-motion: reduce` is active so digits never
 * depend on Shadow DOM animations to read accurately.
 */
export function RollingNumber({
  value,
  locales,
  format,
  prefix,
  suffix,
  isolate = false,
  className,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: RollingNumberProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const safeValue = Number.isFinite(value) ? value : 0;

  const formattedFallback = useMemo(() => {
    const formatted = new Intl.NumberFormat(locales, format).format(safeValue);
    return `${prefix ?? ""}${formatted}${suffix ?? ""}`;
  }, [format, locales, prefix, safeValue, suffix]);

  if (prefersReducedMotion || !canRenderNumberFlow()) {
    return (
      <span
        data-testid={dataTestId}
        aria-label={ariaLabel}
        className={cn("font-mono-tabular tabular-nums-strict", className)}
      >
        {formattedFallback}
      </span>
    );
  }

  return (
    <NumberFlow
      value={safeValue}
      locales={locales}
      format={format}
      prefix={prefix}
      suffix={suffix}
      isolate={isolate}
      respectMotionPreference
      aria-label={ariaLabel}
      data-testid={dataTestId}
      className={cn("font-mono-tabular tabular-nums-strict", className)}
    />
  );
}
