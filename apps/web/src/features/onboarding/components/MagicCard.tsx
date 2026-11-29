import { useReducedMotion } from "motion/react";
import { useState, type PointerEvent, type ReactNode, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { isCoarsePointer } from "@/shared/lib/touch";
import { useTheme } from "@/shared/theme/ThemeProvider";

export interface MagicCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "onPointerMove"> {
  children: ReactNode;
  className?: string;
  gradientSize?: number;
  /** "medium" (20%/14%) for Landing Bento; "subtle" (16%/11%) for Admin Observatory. */
  intensity?: "subtle" | "medium";
  onPointerMove?: (event: PointerEvent<HTMLDivElement>) => void;
}

/**
 * Theme v3 MagicCard (`mode="gradient"` border + subtle inner spotlight).
 * Zero `mode="orb"`, zero `next-themes`, zero blur, and disabled on coarse pointers
 * or `prefers-reduced-motion: reduce`.
 */
export function MagicCard({
  children,
  className,
  gradientSize = 260,
  intensity = "medium",
  onPointerMove,
  ...rest
}: MagicCardProps) {
  const { resolvedTheme } = useTheme();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [coords, setCoords] = useState<{ x: number; y: number } | null>(null);

  const allowSpotlight = !prefersReducedMotion && !isCoarsePointer();

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    onPointerMove?.(event);
    if (!allowSpotlight || event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    setCoords({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
  };

  const handlePointerLeave = () => {
    setCoords(null);
  };

  const isDark = resolvedTheme === "dark";
  const borderMixPct =
    intensity === "subtle" ? (isDark ? 16 : 11) : isDark ? 20 : 14;
  const sheenMixPct =
    intensity === "subtle" ? (isDark ? 7 : 5) : isDark ? 9 : 6;

  return (
    <div
      {...rest}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={cn(
        "tactile-card-lift relative rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-[var(--highlight-top),var(--shadow-sheet)] transition-colors",
        className,
      )}
    >
      {allowSpotlight && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-px rounded-[inherit] transition-opacity duration-200"
            style={{
              opacity: coords ? 1 : 0,
              background: coords
                ? `radial-gradient(${gradientSize}px circle at ${coords.x}px ${coords.y}px, color-mix(in oklab, var(--accent-brand) ${borderMixPct}%, var(--border-strong)), transparent 72%)`
                : undefined,
              mask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
              WebkitMask:
                "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
              maskComposite: "exclude",
              WebkitMaskComposite: "xor",
              padding: "1.5px",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-200"
            style={{
              opacity: coords ? 1 : 0,
              background: coords
                ? `radial-gradient(${gradientSize}px circle at ${coords.x}px ${coords.y}px, color-mix(in oklab, var(--accent-brand) ${sheenMixPct}%, transparent), transparent 72%)`
                : undefined,
            }}
          />
        </>
      )}
      {children}
    </div>
  );
}
