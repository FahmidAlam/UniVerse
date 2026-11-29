import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { SPRING_SWAP } from "@/shared/motion/tokens";

export interface DigitPopInProps {
  value: number | string;
  className?: string;
}

/**
 * Diff-aware tabular numeric display. Compares previous vs. current value
 * on real hydration/Refresh updates and animates ONLY changed characters with
 * GPU-safe `translateY(6px -> 0)` + `opacity` (zero `filter: blur`).
 */
export function DigitPopIn({ value, className }: DigitPopInProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const currentStr = String(value);
  const prevStrRef = useRef<string>(currentStr);
  const revisionRef = useRef<number>(0);

  const prevStr = prevStrRef.current;
  if (prevStr !== currentStr) {
    revisionRef.current += 1;
  }

  useEffect(() => {
    prevStrRef.current = currentStr;
  }, [currentStr]);

  const chars = Array.from(currentStr);
  const prevChars = Array.from(prevStr.padStart(chars.length, " "));

  return (
    <span
      className={cn(
        "font-mono-tabular inline-flex items-baseline leading-none",
        className,
      )}
    >
      {chars.map((char, idx) => {
        const changed = prevChars[idx] !== char && prevStr !== currentStr;
        const charKey = changed
          ? `${idx}-${char}-${revisionRef.current}`
          : `${idx}-${char}-static`;

        if (prefersReducedMotion || !changed) {
          return (
            <span key={`${idx}-static`} className="inline-block">
              {char}
            </span>
          );
        }

        return (
          <motion.span
            key={charKey}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING_SWAP}
            className="inline-block"
          >
            {char}
          </motion.span>
        );
      })}
    </span>
  );
}
