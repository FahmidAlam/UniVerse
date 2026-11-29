import { useCallback, type KeyboardEvent } from "react";

function getStepPrecision(step: number): number {
  const str = String(step);
  const dot = str.indexOf(".");
  return dot === -1 ? 0 : str.length - dot - 1;
}

export function clampAndSnapSliderValue(
  raw: number,
  min: number,
  max: number,
  step: number,
): number {
  const safeStep = step > 0 ? step : 1;
  const clamped = Math.min(max, Math.max(min, raw));
  const stepsFromMin = Math.round((clamped - min) / safeStep);
  const snapped = min + stepsFromMin * safeStep;
  const precision = getStepPrecision(safeStep);
  const rounded = Number(snapped.toFixed(precision));
  return Math.min(max, Math.max(min, rounded));
}

export interface UseSliderOptions {
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (next: number) => void;
}

export function useSlider({
  value,
  min,
  max,
  step = 1,
  disabled = false,
  onChange,
}: UseSliderOptions) {
  const commit = useCallback(
    (nextRaw: number) => {
      if (disabled || !Number.isFinite(nextRaw)) return;
      const snapped = clampAndSnapSliderValue(nextRaw, min, max, step);
      if (snapped !== value) {
        onChange(snapped);
      }
    },
    [disabled, max, min, onChange, step, value],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (disabled) return;
      let next: number | null = null;
      const bigStep = step * 5;

      if (event.key === "ArrowRight" || event.key === "ArrowUp") {
        next = value + step;
      } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
        next = value - step;
      } else if (event.key === "PageUp") {
        next = value + bigStep;
      } else if (event.key === "PageDown") {
        next = value - bigStep;
      } else if (event.key === "Home") {
        next = min;
      } else if (event.key === "End") {
        next = max;
      }

      if (next === null) return;
      event.preventDefault();
      commit(next);
    },
    [commit, disabled, max, min, step, value],
  );

  return {
    commit,
    handleKeyDown,
  };
}
