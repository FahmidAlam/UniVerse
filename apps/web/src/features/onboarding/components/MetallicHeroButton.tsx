import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";
import { EASE_OUT, SPRING_PRESS } from "@/shared/motion/tokens";

export interface MetallicHeroButtonProps {
  to: string;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
}

/**
 * Engineered obsidian-silver / daylight-steel rim primary CTA scoped strictly
 * to the single Act I Hero primary link. Uses transform and opacity only.
 */
export function MetallicHeroButton({
  to,
  children,
  icon,
  className,
}: MetallicHeroButtonProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;

  return (
    <motion.div
      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
      transition={prefersReducedMotion ? { duration: 0 } : SPRING_PRESS}
      className="inline-flex"
    >
      <Link
        to={to}
        className={cn(
          "metallic-hero-btn group inline-flex h-[42px] items-center justify-center gap-2 px-5 text-[13.5px] font-semibold no-underline",
          TOUCH_TAP_CLASS,
          className,
        )}
      >
        {!prefersReducedMotion && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent opacity-0 transition-[transform,opacity] duration-500 group-hover:translate-x-full group-hover:opacity-100"
            style={{ transitionTimingFunction: `cubic-bezier(${EASE_OUT.join(",")})` }}
          />
        )}
        {icon && (
          <span className="relative z-10 inline-flex shrink-0 items-center" aria-hidden="true">
            {icon}
          </span>
        )}
        <span className="relative z-10 whitespace-nowrap">{children}</span>
      </Link>
    </motion.div>
  );
}
