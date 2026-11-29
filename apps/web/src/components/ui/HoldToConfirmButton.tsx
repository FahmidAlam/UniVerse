import { Check, ShieldCheck } from "@phosphor-icons/react";
import { useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { buttonVariants } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";

export interface HoldToConfirmButtonProps {
  children?: ReactNode;
  label?: string;
  holdingLabel?: string;
  confirmedLabel?: string;
  cancelHint?: string;
  holdDurationMs?: number;
  variant?: "primary" | "secondary" | "destructive";
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  icon?: ReactNode;
  onConfirm: () => void | Promise<void>;
  className?: string;
  "data-testid"?: string;
}

const RING_RADIUS = 8;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Tactile press-and-hold confirmation button for high-stakes actions (e.g., atomic Publish).
 * - Pointer press-and-hold fills an inline SVG circular ring via requestAnimationFrame.
 * - Releasing early cancels cleanly with a polite hint.
 * - Keyboard Enter / Space (or clicking when `prefers-reduced-motion: reduce` is active)
 *   triggers confirmation directly so keyboard and assistive-tech users are never blocked.
 */
export function HoldToConfirmButton({
  children,
  label,
  holdingLabel = "Keep holding…",
  confirmedLabel = "Confirmed",
  cancelHint = "Hold to confirm",
  holdDurationMs = 800,
  variant = "primary",
  size = "lg",
  disabled = false,
  icon,
  onConfirm,
  className,
  "data-testid": dataTestId,
}: HoldToConfirmButtonProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [status, setStatus] = useState<"idle" | "holding" | "hint" | "confirmed">("idle");
  const [progress, setProgress] = useState(0);

  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const holdingRef = useRef(false);
  const resetTimerRef = useRef<number | null>(null);

  const idleContent = children ?? label ?? "Confirm";

  const clearTimers = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const completeHold = useCallback(() => {
    clearTimers();
    holdingRef.current = false;
    setProgress(1);
    setStatus("confirmed");
    void onConfirm();
    resetTimerRef.current = window.setTimeout(() => {
      setStatus("idle");
      setProgress(0);
    }, 1400);
  }, [clearTimers, onConfirm]);

  const cancelHold = useCallback(() => {
    if (!holdingRef.current) return;
    clearTimers();
    holdingRef.current = false;
    setProgress(0);
    setStatus("hint");
    resetTimerRef.current = window.setTimeout(() => {
      setStatus("idle");
    }, 1200);
  }, [clearTimers]);

  const startHold = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      if (disabled || status === "confirmed") return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      if (prefersReducedMotion || holdDurationMs <= 0) {
        completeHold();
        return;
      }

      clearTimers();
      holdingRef.current = true;
      startTimeRef.current = performance.now();
      setStatus("holding");
      setProgress(0);

      const tick = (now: number) => {
        if (!holdingRef.current) return;
        const elapsed = now - startTimeRef.current;
        const next = Math.min(1, elapsed / holdDurationMs);
        setProgress(next);
        if (next >= 1) {
          completeHold();
          return;
        }
        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    },
    [clearTimers, completeHold, disabled, holdDurationMs, prefersReducedMotion, status],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      if (disabled || status === "confirmed") return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        completeHold();
      }
    },
    [completeHold, disabled, status],
  );

  const dashOffset = RING_CIRCUMFERENCE * (1 - progress);
  const currentText =
    status === "holding"
      ? holdingLabel
      : status === "confirmed"
        ? confirmedLabel
        : status === "hint"
          ? cancelHint
          : idleContent;

  return (
    <button
      type="button"
      disabled={disabled}
      data-testid={dataTestId ?? "hold-to-confirm-button"}
      data-hold-status={status}
      title={cancelHint}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
      onKeyDown={handleKeyDown}
      className={cn(
        buttonVariants({ variant, size }),
        TOUCH_TAP_CLASS,
        "relative gap-2.5",
        className,
      )}
    >
      <span className="relative inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center">
        <svg
          width="20"
          height="20"
          viewBox="0 0 20 20"
          className="-rotate-90"
          aria-hidden="true"
        >
          <circle
            cx="10"
            cy="10"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="2"
          />
          <circle
            data-testid="hold-progress-ring"
            cx="10"
            cy="10"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center">
          {status === "confirmed" ? (
            <Check size={11} weight="bold" aria-hidden="true" />
          ) : (
            (icon ?? <ShieldCheck size={11} weight="bold" aria-hidden="true" />)
          )}
        </span>
      </span>

      <span>{currentText}</span>

      <span className="sr-only" aria-live="polite">
        {status === "holding"
          ? holdingLabel
          : status === "confirmed"
            ? confirmedLabel
            : status === "hint"
              ? cancelHint
              : ""}
      </span>
    </button>
  );
}
