import { useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface NumberTickerProps {
  value: number;
  durationMs?: number;
  className?: string;
}

/**
 * Tabular-numeric count-up ticker triggered once on viewport entry.
 * Renders the target value immediately under `prefers-reduced-motion: reduce`.
 */
export function NumberTicker({
  value,
  durationMs = 700,
  className,
}: NumberTickerProps) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const isInView = useInView(ref, { once: true, amount: 0.35 });
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [display, setDisplay] = useState<number>(
    prefersReducedMotion ? value : 0,
  );

  useEffect(() => {
    if (prefersReducedMotion) {
      setDisplay(value);
      return;
    }
    if (!isInView) return;

    let rafId: number | null = null;
    const start = performance.now();

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(eased * value));
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [durationMs, isInView, prefersReducedMotion, value]);

  return (
    <span ref={ref} className={cn("font-mono-tabular", className)}>
      {display}
    </span>
  );
}
