import confetti from "canvas-confetti";

export type MilestoneVariant = "validation" | "publish" | "playground";

const THEME_V3_COLORS_LIGHT = ["#0066CC", "#0F766E", "#0F1419", "#D97706"];
const THEME_V3_COLORS_DARK = ["#1D9BF0", "#0D9488", "#E2E8F0", "#F59E0B"];

const VARIANT_PRESETS: Record<
  MilestoneVariant,
  { particleCount: number; spread: number; startVelocity: number; ticks: number; scalar: number }
> = {
  playground: {
    particleCount: 38,
    spread: 56,
    startVelocity: 26,
    ticks: 140,
    scalar: 0.85,
  },
  validation: {
    particleCount: 44,
    spread: 62,
    startVelocity: 30,
    ticks: 160,
    scalar: 0.9,
  },
  publish: {
    particleCount: 54,
    spread: 70,
    startVelocity: 34,
    ticks: 180,
    scalar: 0.95,
  },
};

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Fires a restrained Theme v3 confetti burst strictly for genuine user wins
 * (playground conflict-free resolution, 20/20 validation pass, or routine publish).
 * Returns `false` and skips firing under `prefers-reduced-motion: reduce` or
 * non-DOM environments.
 */
export function celebrateMilestone(
  variant: MilestoneVariant,
  origin?: { x: number; y: number },
): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return false;
  }
  if (prefersReducedMotion()) {
    return false;
  }

  const isDark = document.documentElement?.dataset?.theme === "dark";
  const colors = isDark ? THEME_V3_COLORS_DARK : THEME_V3_COLORS_LIGHT;
  const preset = VARIANT_PRESETS[variant];

  try {
    const maybePromise = confetti({
      ...preset,
      colors,
      origin: origin ?? { x: 0.5, y: 0.62 },
      disableForReducedMotion: true,
    });
    if (maybePromise && typeof maybePromise.catch === "function") {
      maybePromise.catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}
