import { animate, motion, useMotionValue, useReducedMotion } from "motion/react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { cn } from "@/lib/utils";
import { clampAndSnapSliderValue, useSlider } from "@/shared/hooks/useSlider";
import { TOUCH_GESTURE_CLASS } from "@/shared/lib/touch";
import { SPRING_SNAP } from "@/shared/motion/tokens";

const TICK_GAP_PX = 14;

export interface RulerSliderProps {
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step?: number;
  majorEvery?: number;
  label: string;
  unit?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * Tactile graduated ruler slider paired strictly with a synchronized direct
 * `<input type="number">` for instant keyboard/precision entry.
 */
export function RulerSlider({
  value,
  onChange,
  min,
  max,
  step = 1,
  majorEvery = 5,
  label,
  unit,
  disabled = false,
  id,
  className,
}: RulerSliderProps) {
  const autoId = useId();
  const inputId = id ?? `ruler-input-${autoId}`;
  const prefersReducedMotion = useReducedMotion() ?? false;
  const clampedValue = clampAndSnapSliderValue(value, min, max, step);

  const [draft, setDraft] = useState<string>(String(clampedValue));
  useEffect(() => {
    setDraft(String(clampedValue));
  }, [clampedValue]);

  const { commit, handleKeyDown } = useSlider({
    value: clampedValue,
    min,
    max,
    step,
    disabled,
    onChange,
  });

  const safeStep = step > 0 ? step : 1;
  const totalSteps = Math.max(1, Math.round((max - min) / safeStep));
  const currentStepIndex = Math.round((clampedValue - min) / safeStep);

  const ticks = useMemo(() => {
    const list: { index: number; tickValue: number; isMajor: boolean }[] = [];
    for (let i = 0; i <= totalSteps; i++) {
      const tickValue = clampAndSnapSliderValue(min + i * safeStep, min, max, safeStep);
      list.push({
        index: i,
        tickValue,
        isMajor: i % majorEvery === 0 || i === totalSteps,
      });
    }
    return list;
  }, [majorEvery, max, min, safeStep, totalSteps]);

  const translateX = useMotionValue(-currentStepIndex * TICK_GAP_PX);
  const dragStateRef = useRef<{
    startX: number;
    startValue: number;
    dragging: boolean;
  } | null>(null);

  useEffect(() => {
    const targetX = -currentStepIndex * TICK_GAP_PX;
    if (prefersReducedMotion) {
      translateX.set(targetX);
      return;
    }
    const controls = animate(translateX, targetX, SPRING_SNAP);
    return () => controls.stop();
  }, [currentStepIndex, prefersReducedMotion, translateX]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.currentTarget.focus();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic test events without active pointerId
    }
    dragStateRef.current = {
      startX: event.clientX,
      startValue: clampedValue,
      dragging: true,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state?.dragging || disabled) return;
    const deltaPx = event.clientX - state.startX;
    const deltaSteps = Math.round(-deltaPx / TICK_GAP_PX);
    commit(state.startValue + deltaSteps * safeStep);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current?.dragging) return;
    dragStateRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic pointer release
    }
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const rawStr = event.target.value;
    setDraft(rawStr);
    const parsed = Number(rawStr);
    if (rawStr.trim() !== "" && Number.isFinite(parsed) && parsed >= min && parsed <= max) {
      commit(parsed);
    }
  };

  const commitDraft = () => {
    const parsed = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(parsed)) {
      setDraft(String(clampedValue));
      return;
    }
    const snapped = clampAndSnapSliderValue(parsed, min, max, safeStep);
    setDraft(String(snapped));
    if (snapped !== clampedValue) {
      onChange(snapped);
    }
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      commitDraft();
    }
  };

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-center justify-between gap-3">
        <label
          htmlFor={inputId}
          className="text-[12.5px] font-medium text-[var(--ink-primary)]"
        >
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id={inputId}
            type="number"
            min={min}
            max={max}
            step={safeStep}
            disabled={disabled}
            value={draft}
            aria-label={`${label} numeric input`}
            onChange={handleInputChange}
            onBlur={commitDraft}
            onKeyDown={handleInputKeyDown}
            className="font-mono-tabular h-[32px] w-[82px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2 text-right text-[13px] font-medium text-[var(--ink-primary)] disabled:cursor-not-allowed disabled:opacity-55"
          />
          {unit && (
            <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
              {unit}
            </span>
          )}
        </div>
      </div>

      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clampedValue}
        aria-valuetext={unit ? `${clampedValue} ${unit}` : String(clampedValue)}
        aria-disabled={disabled || undefined}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        className={cn(
          TOUCH_GESTURE_CLASS,
          "relative h-[48px] w-full overflow-hidden rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]",
          disabled ? "cursor-not-allowed opacity-55" : "cursor-ew-resize",
        )}
      >
        {/* Fixed center X-Azure reference needle */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1 bottom-1 left-1/2 z-20 w-[2px] -translate-x-1/2 rounded-full bg-[var(--accent-brand)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1 left-1/2 z-20 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-[var(--accent-brand)]"
        />

        {/* Graduated scale moving smoothly beneath the center needle */}
        <motion.div
          aria-hidden="true"
          style={{ x: translateX }}
          className="pointer-events-none absolute top-0 bottom-0 left-1/2 flex items-end pb-2"
        >
          {ticks.map((tick) => (
            <div
              key={tick.index}
              style={{ left: `${tick.index * TICK_GAP_PX}px` }}
              className="absolute bottom-0 flex -translate-x-1/2 flex-col items-center"
            >
              {tick.isMajor && (
                <span className="font-mono-tabular mb-1 text-[10px] leading-none text-[var(--ink-muted)]">
                  {tick.tickValue}
                </span>
              )}
              <span
                className={cn(
                  "w-[1px] rounded-full",
                  tick.isMajor
                    ? "h-[14px] bg-[var(--border-strong)]"
                    : "h-[8px] bg-[var(--border-subtle)]",
                )}
              />
            </div>
          ))}
        </motion.div>
      </div>
    </div>
  );
}
