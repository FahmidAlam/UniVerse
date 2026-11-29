import { Check, Copy } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";
import { SPRING_SWAP } from "@/shared/motion/tokens";

export interface ActionSwapCascadeProps {
  activeKey: string;
  icon?: ReactNode;
  label: string;
  className?: string;
}

/**
 * Crisp icon + label swap transition for inline mode toggles and copy triggers.
 * Uses GPU-only opacity + y transform (zero filter: blur animations).
 */
export function ActionSwapCascade({
  activeKey,
  icon,
  label,
  className,
}: ActionSwapCascadeProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={activeKey}
        initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
        transition={prefersReducedMotion ? { duration: 0 } : SPRING_SWAP}
        className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}
      >
        {icon && (
          <span className="inline-flex shrink-0 items-center" aria-hidden="true">
            {icon}
          </span>
        )}
        <span>{label}</span>
      </motion.span>
    </AnimatePresence>
  );
}

export interface ActionCopyButtonProps {
  value: string;
  idleLabel?: string;
  copiedLabel?: string;
  revertMs?: number;
  ariaLabel?: string;
  className?: string;
}

export function ActionCopyButton({
  value,
  idleLabel = "Copy",
  copiedLabel = "Copied",
  revertMs = 1400,
  ariaLabel,
  className,
}: ActionCopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      }
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, revertMs);
    } catch {
      // Clipboard denied — fail silently without breaking UI state
    }
  }, [revertMs, value]);

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={ariaLabel ?? `${idleLabel} ${value}`}
      data-copied={copied ? "true" : "false"}
      className={cn(
        TOUCH_TAP_CLASS,
        "group inline-flex h-[28px] cursor-pointer items-center gap-1.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
        copied && "border-[var(--accent-brand-border)] text-[var(--accent-brand)]",
        className,
      )}
    >
      <ActionSwapCascade
        activeKey={copied ? "copied" : "idle"}
        icon={
          copied ? (
            <Check size={13} weight="bold" />
          ) : (
            <Copy size={13} className="icon-action-copy" />
          )
        }
        label={copied ? copiedLabel : idleLabel}
      />
      <span className="sr-only" aria-live="polite">
        {copied ? `${copiedLabel} ${value}` : ""}
      </span>
    </button>
  );
}
