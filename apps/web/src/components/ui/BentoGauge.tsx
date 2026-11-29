import { motion, useReducedMotion } from "motion/react";
import { useId, useRef, useState, type CSSProperties } from "react";
import { RollingNumber } from "@/components/ui/RollingNumber";
import { cn } from "@/lib/utils";
import { useSafeInView } from "@/shared/hooks/useSafeInView";

export interface BentoGaugeProps {
  /** Current value (or percentage when `max=100`), or `null` when unavailable. */
  value: number | null;
  /** Maximum scale value (defaults to `100`). */
  max?: number;
  label: string;
  subCaption?: string;
  unit?: string;
  size?: "md" | "compact";
  /** CSS color or token for active ticks, arc, and needle (defaults to Theme v3 X-Azure). */
  accentColor?: string;
  className?: string;
  "data-testid"?: string;
}

const TOTAL_TICKS = 48;
const SWEEP_DEG = 240;
const START_DEG = -120;
const CX = 100;
const CY = 106;
const ARC_RADIUS = 62;
const TICK_OUTER_RADIUS = 83;
const ARC_PATH = "M 46.306 137 A 62 62 0 1 1 153.694 137";

function polarToCartesian(cx: number, cy: number, r: number, angleDegFromTop: number) {
  const rad = ((angleDegFromTop - 90) * Math.PI) / 180;
  return {
    x: Number((cx + r * Math.cos(rad)).toFixed(2)),
    y: Number((cy + r * Math.sin(rad)).toFixed(2)),
  };
}

/**
 * Theme v3 tactile radial instrument dial:
 * - 240° sweep (-120° to +120°) with 48+1 calibrated tick marks
 * - Non-blur semi-transparent underlay stroke + crisp motion.path arc sweep
 * - Pivoting machined needle with +6° hover rev (disabled on reduced motion)
 * - Integrated RollingNumber tabular readout
 */
export function BentoGauge({
  value,
  max = 100,
  label,
  subCaption,
  unit = "%",
  size = "md",
  accentColor = "var(--accent-brand)",
  className,
  "data-testid": dataTestId,
}: BentoGaugeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inView = useSafeInView(containerRef, { once: true, threshold: 0.25 });
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [hovered, setHovered] = useState(false);
  const uid = useId();

  const safeMax = max > 0 && Number.isFinite(max) ? max : 100;
  const isAvailable = value !== null && Number.isFinite(value);
  const clampedValue = isAvailable
    ? Math.max(0, Math.min(safeMax, Math.round(value)))
    : 0;
  const pct = isAvailable ? Math.max(0, Math.min(100, Math.round((clampedValue / safeMax) * 100))) : 0;
  const litTickCount = isAvailable ? Math.round((pct / 100) * TOTAL_TICKS) : -1;
  const baseAngle = START_DEG + (pct / 100) * SWEEP_DEG;
  const activeAngle =
    hovered && !prefersReducedMotion && isAvailable
      ? Math.min(126, baseAngle + 6)
      : baseAngle;
  const activeRatio = isAvailable ? (inView || prefersReducedMotion ? pct / 100 : 0) : 0;

  const isCompact = size === "compact";

  return (
    <div
      ref={containerRef}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={isAvailable ? clampedValue : undefined}
      aria-valuetext={isAvailable ? `${clampedValue}${unit}` : "Unavailable"}
      data-testid={dataTestId ?? "bento-gauge"}
      data-size={size}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={{ "--gauge": accentColor } as CSSProperties}
      className={cn(
        "group relative flex flex-col items-center select-none",
        isCompact ? "gap-1.5" : "gap-2",
        className,
      )}
    >
      <div
        className={cn(
          "relative flex items-center justify-center",
          isCompact ? "w-[172px]" : "w-[210px]",
        )}
      >
        <svg
          viewBox="0 0 200 164"
          className="h-auto w-full overflow-visible"
          aria-hidden="true"
        >
          {/* 48 + 1 Calibrated Radial Tick Marks */}
          <g>
            {Array.from({ length: TOTAL_TICKS + 1 }, (_, index) => {
              const deg = START_DEG + (index / TOTAL_TICKS) * SWEEP_DEG;
              const isMajor = index % 12 === 0;
              const innerRadius = isMajor ? TICK_OUTER_RADIUS - 9 : TICK_OUTER_RADIUS - 5;
              const p1 = polarToCartesian(CX, CY, innerRadius, deg);
              const p2 = polarToCartesian(CX, CY, TICK_OUTER_RADIUS, deg);
              const isLit = isAvailable && index <= litTickCount && (inView || prefersReducedMotion);

              return (
                <line
                  key={`${uid}-tick-${index}`}
                  data-gauge-tick="true"
                  data-tick-index={index}
                  data-lit={isLit ? "true" : "false"}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={isLit ? "var(--gauge)" : "var(--border-strong)"}
                  strokeWidth={isMajor ? 1.75 : 1.2}
                  strokeLinecap="round"
                  opacity={isLit ? 0.95 : isMajor ? 0.85 : 0.68}
                />
              );
            })}
          </g>

          {/* Track Arc */}
          <path
            d={ARC_PATH}
            fill="none"
            stroke="var(--bg-raised)"
            strokeWidth={7}
            strokeLinecap="round"
          />

          {/* Non-blur Luminous Underlay (semi-transparent wider stroke, zero filter: blur) */}
          {isAvailable && pct > 0 && (
            <motion.path
              d={ARC_PATH}
              fill="none"
              stroke="var(--gauge)"
              strokeWidth={13}
              strokeLinecap="round"
              opacity={0.22}
              initial={prefersReducedMotion ? { pathLength: pct / 100 } : { pathLength: 0 }}
              animate={{ pathLength: activeRatio }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { duration: 0.72, ease: [0.16, 1, 0.3, 1] }
              }
            />
          )}

          {/* Active Gauge Arc */}
          {isAvailable && pct > 0 && (
            <motion.path
              d={ARC_PATH}
              fill="none"
              stroke="var(--gauge)"
              strokeWidth={7}
              strokeLinecap="round"
              initial={prefersReducedMotion ? { pathLength: pct / 100 } : { pathLength: 0 }}
              animate={{ pathLength: activeRatio }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { duration: 0.72, ease: [0.16, 1, 0.3, 1] }
              }
            />
          )}

          {/* Pivoting Machined Needle (symmetric transparent circle locks motion's 50% 50% fill-box origin strictly at 0,0) */}
          <g transform={`translate(${CX}, ${CY})`}>
            <motion.g
              data-testid="bento-gauge-needle"
              initial={
                prefersReducedMotion
                  ? { rotate: baseAngle }
                  : { rotate: START_DEG }
              }
              animate={{
                rotate: inView || prefersReducedMotion ? activeAngle : START_DEG,
              }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: "spring", stiffness: 260, damping: 24, mass: 0.75 }
              }
            >
              <circle cx={0} cy={0} r={ARC_RADIUS - 10} fill="transparent" />
              <line
                x1={0}
                y1={8}
                x2={0}
                y2={-(ARC_RADIUS - 12)}
                stroke="var(--ink-hero)"
                strokeWidth={2.25}
                strokeLinecap="round"
              />
              <circle
                cx={0}
                cy={0}
                r={5.5}
                fill="var(--bg-elevated)"
                stroke="var(--gauge)"
                strokeWidth={2.25}
              />
            </motion.g>
          </g>
        </svg>

        {/* Integrated Tabular Readout */}
        <div className="pointer-events-none absolute inset-x-0 bottom-[6px] flex flex-col items-center text-center">
          <div
            className={cn(
              "font-mono-tabular leading-none font-semibold tracking-[-0.03em] text-[var(--ink-hero)]",
              isCompact ? "text-[22px]" : "text-[26px]",
            )}
          >
            {isAvailable ? (
              <RollingNumber value={clampedValue} suffix={unit} />
            ) : (
              <span>—</span>
            )}
          </div>
        </div>
      </div>

      <div className="text-center">
        <div
          className={cn(
            "font-medium text-[var(--ink-primary)]",
            isCompact ? "text-[12.5px]" : "text-[13.5px]",
          )}
        >
          {label}
        </div>
        {subCaption && (
          <div className="font-mono-tabular mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
            {subCaption}
          </div>
        )}
      </div>
    </div>
  );
}
