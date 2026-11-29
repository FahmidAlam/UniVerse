import { motion, useInView, useReducedMotion } from "motion/react";
import { useEffect, useId, useState, type RefObject } from "react";
import { cn } from "@/lib/utils";

export interface AnimatedBeamProps {
  containerRef: RefObject<HTMLElement | null>;
  fromRef: RefObject<HTMLElement | null>;
  toRef: RefObject<HTMLElement | null>;
  curvature?: number;
  reverse?: boolean;
  duration?: number;
  delay?: number;
  pathWidth?: number;
  pathColor?: string;
  gradientStartColor?: string;
  gradientStopColor?: string;
  active?: boolean;
  dimmed?: boolean;
  className?: string;
}

/**
 * Responsive SVG connecting beam driven by ResizeObserver, paused when off-screen
 * via useInView, and rendered as a crisp static stroke under reduced motion.
 */
export function AnimatedBeam({
  containerRef,
  fromRef,
  toRef,
  curvature = 0,
  reverse = false,
  duration = 5.2,
  delay = 0,
  pathWidth = 1.75,
  pathColor = "var(--border-default)",
  gradientStartColor = "var(--accent-brand)",
  gradientStopColor = "var(--sem-lab-bar, #0D9488)",
  active = false,
  dimmed = false,
  className,
}: AnimatedBeamProps) {
  const gradientId = useId();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const isInView = useInView(containerRef, { amount: 0.05 });

  const [svgSize, setSvgSize] = useState({ width: 0, height: 0 });
  const [pathD, setPathD] = useState("");

  useEffect(() => {
    const updatePath = () => {
      const container = containerRef.current;
      const fromEl = fromRef.current;
      const toEl = toRef.current;
      if (!container || !fromEl || !toEl) return;

      const cRect = container.getBoundingClientRect();
      const fRect = fromEl.getBoundingClientRect();
      const tRect = toEl.getBoundingClientRect();

      if (cRect.width === 0 || cRect.height === 0) return;

      setSvgSize({ width: cRect.width, height: cRect.height });

      const startX = fRect.left - cRect.left + fRect.width / 2;
      const startY = fRect.top - cRect.top + fRect.height / 2;
      const endX = tRect.left - cRect.left + tRect.width / 2;
      const endY = tRect.top - cRect.top + tRect.height / 2;

      const midX = (startX + endX) / 2;
      const controlY = (startY + endY) / 2 - curvature;
      setPathD(
        `M ${startX.toFixed(1)},${startY.toFixed(1)} Q ${midX.toFixed(1)},${controlY.toFixed(1)} ${endX.toFixed(1)},${endY.toFixed(1)}`,
      );
    };

    updatePath();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      resizeObserver = new ResizeObserver(updatePath);
      resizeObserver.observe(containerRef.current);
      if (fromRef.current) resizeObserver.observe(fromRef.current);
      if (toRef.current) resizeObserver.observe(toRef.current);
    }

    window.addEventListener("resize", updatePath);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updatePath);
    };
  }, [containerRef, curvature, fromRef, toRef]);

  const shouldAnimate = isInView && !prefersReducedMotion;
  const xCoords = reverse
    ? { x1: ["90%", "-10%"], x2: ["100%", "0%"] }
    : { x1: ["-10%", "110%"], x2: ["0%", "120%"] };

  return (
    <svg
      width={svgSize.width}
      height={svgSize.height}
      viewBox={`0 0 ${Math.max(1, svgSize.width)} ${Math.max(1, svgSize.height)}`}
      fill="none"
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-200",
        dimmed ? "opacity-25" : "opacity-100",
        className,
      )}
    >
      <path
        d={pathD}
        stroke={active ? gradientStartColor : pathColor}
        strokeWidth={active ? pathWidth + 0.5 : pathWidth}
        strokeOpacity={active ? 0.55 : 0.75}
        strokeLinecap="round"
      />
      {pathD && (
        <path
          d={pathD}
          stroke={`url(#${gradientId})`}
          strokeWidth={active ? pathWidth + 0.75 : pathWidth}
          strokeOpacity={prefersReducedMotion ? (active ? 0.85 : 0.45) : 0.95}
          strokeLinecap="round"
        />
      )}
      <defs>
        {shouldAnimate ? (
          <motion.linearGradient
            id={gradientId}
            gradientUnits="userSpaceOnUse"
            initial={{ x1: "0%", x2: "0%", y1: "0%", y2: "0%" }}
            animate={{
              x1: xCoords.x1,
              x2: xCoords.x2,
              y1: ["0%", "0%"],
              y2: ["0%", "0%"],
            }}
            transition={{
              delay,
              duration,
              ease: "linear",
              repeat: Infinity,
              repeatDelay: 0.4,
            }}
          >
            <stop stopColor={gradientStartColor} stopOpacity="0" />
            <stop offset="35%" stopColor={gradientStartColor} stopOpacity="1" />
            <stop offset="65%" stopColor={gradientStopColor} stopOpacity="1" />
            <stop offset="100%" stopColor={gradientStopColor} stopOpacity="0" />
          </motion.linearGradient>
        ) : (
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={gradientStartColor} stopOpacity="0.65" />
            <stop offset="100%" stopColor={gradientStopColor} stopOpacity="0.65" />
          </linearGradient>
        )}
      </defs>
    </svg>
  );
}
