import { useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface AnnotatedTextProps {
  children: ReactNode;
  variant?: "underline" | "highlight";
  seed?: number;
  className?: string;
}

function seededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

/**
 * Seeded editorial annotation mark triggered once on viewport entry via WAAPI
 * and IntersectionObserver. Respects `prefers-reduced-motion: reduce`.
 */
export function AnnotatedText({
  children,
  variant = "underline",
  seed = 1128,
  className,
}: AnnotatedTextProps) {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const pathRef = useRef<SVGPathElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;

  const pathD = useMemo(() => {
    const rand = seededPrng(seed);
    if (variant === "highlight") {
      const yMid = 10 + (rand() - 0.5) * 1.6;
      return `M 2 ${yMid.toFixed(1)} Q 60 ${(yMid - 1.5).toFixed(1)} 118 ${(yMid + 0.8).toFixed(1)}`;
    }
    const y1 = 9.2 + (rand() - 0.5) * 1.4;
    const y2 = 5.4 + (rand() - 0.5) * 1.4;
    const y3 = 7.6 + (rand() - 0.5) * 1.2;
    return `M 1.5 ${y1.toFixed(1)} C 38 ${y2.toFixed(1)}, 82 ${(y2 + 2.8).toFixed(1)}, 118.5 ${y3.toFixed(1)}`;
  }, [seed, variant]);

  useEffect(() => {
    const el = containerRef.current;
    const path = pathRef.current;
    if (!el || !path) return;

    const length = 140;
    if (prefersReducedMotion || typeof IntersectionObserver === "undefined") {
      path.style.strokeDasharray = "none";
      path.style.strokeDashoffset = "0";
      return;
    }

    path.style.strokeDasharray = `${length}`;
    path.style.strokeDashoffset = `${length}`;

    let hasAnimated = false;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting || hasAnimated) return;
        hasAnimated = true;
        observer.disconnect();
        if (typeof path.animate === "function") {
          path.animate(
            [
              { strokeDashoffset: `${length}` },
              { strokeDashoffset: "0" },
            ],
            {
              duration: 680,
              easing: "cubic-bezier(0.16, 1, 0.3, 1)",
              fill: "forwards",
            },
          );
        } else {
          path.style.strokeDashoffset = "0";
        }
      },
      { threshold: 0.35 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [prefersReducedMotion]);

  return (
    <span
      ref={containerRef}
      className={cn("relative inline-block whitespace-nowrap", className)}
    >
      <span className="relative z-10">{children}</span>
      <svg
        viewBox="0 0 120 14"
        preserveAspectRatio="none"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute left-0 right-0 w-full overflow-visible",
          variant === "highlight"
            ? "inset-y-0 h-full opacity-25"
            : "-bottom-1 h-[9px]",
        )}
      >
        <path
          ref={pathRef}
          d={pathD}
          fill="none"
          stroke="var(--accent-brand)"
          strokeWidth={variant === "highlight" ? 12 : 2.1}
          strokeLinecap="round"
          strokeOpacity={variant === "highlight" ? 0.28 : 0.78}
        />
      </svg>
    </span>
  );
}
