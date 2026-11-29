import { Check, CircleNotch, WarningCircle } from "@phosphor-icons/react";
import type { VariantProps } from "class-variance-authority";
import { AnimatePresence, motion, useReducedMotion, type HTMLMotionProps } from "motion/react";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { TOUCH_TAP_CLASS, useCoarsePointerPress } from "@/shared/lib/touch";
import { SPRING_PRESS, SPRING_SWAP } from "@/shared/motion/tokens";

export type StatefulButtonState = "idle" | "loading" | "success" | "error";

export interface StatefulButtonProps
  extends Omit<HTMLMotionProps<"button">, "children">,
    VariantProps<typeof buttonVariants> {
  state?: StatefulButtonState;
  loadingText?: string;
  successText?: string;
  errorText?: string;
  idleIcon?: ReactNode;
  children: ReactNode;
}

/**
 * Tactile async submit button supporting idle -> loading -> success / error
 * transitions with locked loading state, accessible live announcements, and
 * GPU-only opacity + transform physics (zero filter: blur animations).
 */
export function StatefulButton({
  state = "idle",
  loadingText = "Saving...",
  successText = "Saved",
  errorText = "Failed",
  idleIcon,
  children,
  className,
  variant = "primary",
  size = "md",
  type = "button",
  disabled,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onPointerLeave,
  ...props
}: StatefulButtonProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const { isPressed, pressHandlers } = useCoarsePointerPress(150);
  const isLoading = state === "loading";
  const isDisabled = Boolean(disabled || isLoading);

  const label =
    state === "loading"
      ? loadingText
      : state === "success"
        ? successText
        : state === "error"
          ? errorText
          : children;

  const icon =
    state === "loading" ? (
      <CircleNotch
        size={15}
        aria-hidden="true"
        className={cn("shrink-0", !prefersReducedMotion && "animate-spin")}
      />
    ) : state === "success" ? (
      <Check size={15} weight="bold" aria-hidden="true" className="shrink-0" />
    ) : state === "error" ? (
      <WarningCircle size={15} aria-hidden="true" className="shrink-0" />
    ) : (
      idleIcon ?? null
    );

  const liveAnnouncement =
    state === "loading"
      ? loadingText
      : state === "success"
        ? successText
        : state === "error"
          ? errorText
          : "";

  return (
    <motion.button
      type={type}
      disabled={isDisabled}
      aria-disabled={isDisabled}
      aria-busy={isLoading}
      data-state={state}
      layout={!prefersReducedMotion}
      animate={
        !prefersReducedMotion && isPressed && !isDisabled
          ? { scale: 0.97 }
          : { scale: 1 }
      }
      whileTap={prefersReducedMotion || isDisabled ? undefined : { scale: 0.97 }}
      transition={prefersReducedMotion ? { duration: 0 } : SPRING_PRESS}
      onPointerDown={(e) => {
        pressHandlers.onPointerDown(e);
        onPointerDown?.(e);
      }}
      onPointerUp={(e) => {
        pressHandlers.onPointerUp(e);
        onPointerUp?.(e);
      }}
      onPointerCancel={(e) => {
        pressHandlers.onPointerCancel(e);
        onPointerCancel?.(e);
      }}
      onPointerLeave={(e) => {
        pressHandlers.onPointerLeave(e);
        onPointerLeave?.(e);
      }}
      className={cn(
        buttonVariants({ variant, size }),
        TOUCH_TAP_CLASS,
        "relative overflow-hidden",
        state === "error" &&
          variant !== "destructive" &&
          "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] text-[var(--sem-conflict-ink)] hover:bg-[color-mix(in_oklab,var(--sem-conflict-bg)_88%,var(--sem-conflict-bar))]",
        className,
      )}
      {...props}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={state}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
          transition={prefersReducedMotion ? { duration: 0 } : SPRING_SWAP}
          className="inline-flex items-center justify-center gap-1.5"
        >
          {icon}
          <span>{label}</span>
        </motion.span>
      </AnimatePresence>
      <span className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </span>
    </motion.button>
  );
}
