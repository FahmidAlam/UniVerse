import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { EASE_OUT } from "@/shared/motion/tokens";

export interface ChromaticTextRevealProps {
  words?: readonly string[];
  duration?: number;
  pauseDuration?: number;
  className?: string;
}

const DEFAULT_WORDS = ["schedule", "classroom", "instructor", "semester"] as const;

/**
 * Editorial 3-stop Theme v3 text reveal for Act I Hero.
 * Locks width via invisible CSS-grid clones (0px CLS), uses [contain:paint]
 * and opacity + translateY ONLY (zero filter: blur animations), and remains
 * static under `prefers-reduced-motion: reduce`.
 */
export function ChromaticTextReveal({
  words = DEFAULT_WORDS,
  duration = 1.0,
  pauseDuration = 3.0,
  className,
}: ChromaticTextRevealProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (prefersReducedMotion || words.length <= 1) return;
    const intervalMs = Math.max(1200, (duration + pauseDuration) * 1000);
    const id = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % words.length);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [duration, pauseDuration, prefersReducedMotion, words.length]);

  const activeWord = words[index] ?? words[0] ?? "schedule";

  if (prefersReducedMotion) {
    return (
      <span className={cn("text-[var(--accent-brand)]", className)}>
        {words[0] ?? "schedule"}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "relative inline-grid align-baseline [contain:paint]",
        className,
      )}
    >
      {/* Invisible widest-word width reservation for 0px CLS */}
      {words.map((word) => (
        <span
          key={`reserve-${word}`}
          aria-hidden="true"
          className="invisible col-start-1 row-start-1 select-none pointer-events-none"
        >
          {word}
        </span>
      ))}

      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={activeWord}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: Math.min(0.42, duration * 0.42), ease: EASE_OUT }}
          className="col-start-1 row-start-1 bg-clip-text text-transparent"
          style={{
            backgroundImage:
              "linear-gradient(105deg, var(--accent-brand) 0%, var(--sem-lab-bar, #0D9488) 48%, var(--ink-hero) 100%)",
          }}
        >
          {activeWord}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
