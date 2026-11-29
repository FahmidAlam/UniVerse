import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

/**
 * Prevents accidental browser text-selection and horizontal gesture hijacking
 * while preserving vertical page scroll on interactive sliders & scrub surfaces.
 */
export const TOUCH_GESTURE_CLASS =
  "touch-pan-y select-none [-webkit-tap-highlight-color:transparent]";

/**
 * Eliminates 300ms tap delay and iOS/Android tap flash on interactive buttons.
 */
export const TOUCH_TAP_CLASS =
  "touch-manipulation select-none [-webkit-tap-highlight-color:transparent]";

export function isCoarsePointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(pointer: coarse)").matches;
}

/**
 * Provides a minimum visual press-hold duration (default 150ms) for touch/pen
 * coarse pointers so quick taps still register tactile scale feedback cleanly
 * without interfering with desktop mouse hover or keyboard interaction.
 */
export function useCoarsePointerPress(holdMs = 150) {
  const [isPressed, setIsPressed] = useState(false);
  const pressStartRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      clearTimer();
      pressStartRef.current = performance.now();
      setIsPressed(true);
    },
    [clearTimer],
  );

  const release = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const coarse =
        event.pointerType === "touch" ||
        event.pointerType === "pen" ||
        isCoarsePointer();

      if (!coarse) {
        setIsPressed(false);
        return;
      }

      const elapsed = performance.now() - pressStartRef.current;
      const remaining = Math.max(0, holdMs - elapsed);
      if (remaining === 0) {
        setIsPressed(false);
        return;
      }

      clearTimer();
      timerRef.current = window.setTimeout(() => {
        setIsPressed(false);
        timerRef.current = null;
      }, remaining);
    },
    [clearTimer, holdMs],
  );

  return {
    isPressed,
    pressHandlers: {
      onPointerDown,
      onPointerUp: release,
      onPointerCancel: release,
      onPointerLeave: release,
    },
  };
}
