import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

export interface IntersectingRingsProps {
  active?: boolean;
  size?: number;
  className?: string;
}

/**
 * Compact active-solver dual-ring indicator (28-32px scale) for live FastAPI
 * CP-SAT status cards. Halts immediately when inactive or under reduced motion.
 */
export function IntersectingRings({
  active = true,
  size = 30,
  className,
}: IntersectingRingsProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const shouldSpin = active && !prefersReducedMotion;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      data-active={active ? "true" : "false"}
      className={cn("shrink-0", className)}
    >
      <circle
        cx="16"
        cy="16"
        r="12"
        stroke="var(--border-strong)"
        strokeWidth="1.5"
        strokeOpacity="0.65"
      />
      <motion.g
        style={{ originX: "16px", originY: "16px" }}
        animate={shouldSpin ? { rotate: 360 } : { rotate: 0 }}
        transition={
          shouldSpin
            ? { duration: 2.2, ease: "linear", repeat: Infinity }
            : { duration: 0 }
        }
      >
        <ellipse
          cx="16"
          cy="16"
          rx="12"
          ry="6.5"
          stroke="var(--accent-brand)"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <ellipse
          cx="16"
          cy="16"
          rx="6.5"
          ry="12"
          stroke="var(--border-strong)"
          strokeWidth="1.35"
          strokeDasharray="3.5 3.5"
          strokeLinecap="round"
        />
      </motion.g>
    </svg>
  );
}
