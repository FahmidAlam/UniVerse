import { CheckCircle } from "@phosphor-icons/react";
import { motion, useInView, useReducedMotion } from "motion/react";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { EASE_OUT } from "@/shared/motion/tokens";

export interface BentoChecklistProps {
  items: readonly string[];
  className?: string;
}

/**
 * Cascades verified solver validation checks on viewport entry using GPU-only
 * opacity + translateY. Static when `prefers-reduced-motion: reduce` is active.
 */
export function BentoChecklist({ items, className }: BentoChecklistProps) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const isInView = useInView(listRef, { once: true, amount: 0.2 });
  const prefersReducedMotion = useReducedMotion() ?? false;

  return (
    <ul
      ref={listRef}
      className={cn("divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]", className)}
    >
      {items.map((item, idx) => (
        <motion.li
          key={item}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
          animate={
            prefersReducedMotion || isInView
              ? { opacity: 1, y: 0 }
              : { opacity: 0, y: 8 }
          }
          transition={
            prefersReducedMotion
              ? { duration: 0 }
              : { duration: 0.24, delay: idx * 0.055, ease: EASE_OUT }
          }
          className="flex items-center gap-2.5 py-2.5 text-[13px] text-[var(--ink-primary)]"
        >
          <CheckCircle
            size={16}
            weight="fill"
            className="shrink-0 text-[var(--sem-lab-bar)]"
            aria-hidden="true"
          />
          <span>{item}</span>
        </motion.li>
      ))}
    </ul>
  );
}
