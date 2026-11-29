import { motion, useReducedMotion } from "motion/react";
import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";
import { SPRING_LAYOUT } from "@/shared/motion/tokens";

export interface AnimatedTabItem<T extends string = string> {
  value: T;
  label: string;
  icon?: ReactNode;
  badge?: string | number;
  disabled?: boolean;
  panelId?: string;
  testId?: string;
}

export interface AnimatedTabsProps<T extends string = string> {
  tabs: readonly AnimatedTabItem<T>[];
  value: T;
  onValueChange: (value: T) => void;
  variant?: "underline" | "pill" | "segment";
  ariaLabel?: string;
  idPrefix?: string;
  className?: string;
}

/**
 * In-page panel switcher strictly adhering to W3C WAI-ARIA Tabs Pattern
 * (`role="tablist"` / `role="tab"` / `aria-selected` + ArrowLeft/ArrowRight/Home/End).
 *
 * IMPORTANT: Use ONLY for local in-page panel switches. Never use for URL/route
 * navigation (use `<nav>` + React Router `<NavLink aria-current="page">` instead).
 */
export function AnimatedTabs<T extends string>({
  tabs,
  value,
  onValueChange,
  variant = "pill",
  ariaLabel = "View tabs",
  idPrefix,
  className,
}: AnimatedTabsProps<T>) {
  const uid = useId();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const layoutKey = `animated-tabs-${idPrefix ?? uid}`;

  const findEnabledIndex = (start: number, step: 1 | -1): number => {
    if (tabs.length === 0) return -1;
    for (let offset = 0; offset < tabs.length; offset++) {
      const idx = (start + offset * step + tabs.length) % tabs.length;
      if (!tabs[idx]?.disabled) return idx;
    }
    return -1;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let targetIndex = -1;
    if (event.key === "ArrowRight") {
      targetIndex = findEnabledIndex(index + 1, 1);
    } else if (event.key === "ArrowLeft") {
      targetIndex = findEnabledIndex(index - 1, -1);
    } else if (event.key === "Home") {
      targetIndex = findEnabledIndex(0, 1);
    } else if (event.key === "End") {
      targetIndex = findEnabledIndex(tabs.length - 1, -1);
    }

    if (targetIndex === -1) return;
    event.preventDefault();
    const targetTab = tabs[targetIndex];
    if (!targetTab) return;
    tabRefs.current[targetIndex]?.focus();
    onValueChange(targetTab.value);
  };

  const isUnderline = variant === "underline";

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex max-w-full flex-wrap items-center",
        isUnderline
          ? "gap-1 border-b border-[var(--border-subtle)]"
          : "gap-1 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1",
        className,
      )}
    >
      {tabs.map((tab, index) => {
        const isActive = tab.value === value;
        const tabId = idPrefix ? `${idPrefix}-tab-${tab.value}` : undefined;
        return (
          <button
            key={tab.value}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            id={tabId}
            type="button"
            role="tab"
            data-testid={tab.testId}
            aria-selected={isActive}
            aria-controls={tab.panelId}
            tabIndex={isActive ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => {
              if (!tab.disabled) onValueChange(tab.value);
            }}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              TOUCH_TAP_CLASS,
              "relative inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-45",
              isUnderline
                ? "h-[36px] px-3 pb-0.5"
                : "h-[30px] rounded-[calc(var(--r-control)-2px)] px-3",
              isActive
                ? "font-semibold text-[var(--ink-primary)]"
                : "font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
            )}
          >
            {isActive && (
              <motion.span
                layoutId={layoutKey}
                transition={prefersReducedMotion ? { duration: 0 } : SPRING_LAYOUT}
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute",
                  isUnderline
                    ? "inset-x-1 -bottom-[1px] h-[2px] rounded-full bg-[var(--accent-brand)]"
                    : "inset-0 rounded-[calc(var(--r-control)-2px)] border border-[var(--border-strong)] bg-[var(--bg-raised)] shadow-[var(--highlight-top)]",
                )}
              />
            )}
            {tab.icon && (
              <span className="relative z-10 inline-flex shrink-0 items-center" aria-hidden="true">
                {tab.icon}
              </span>
            )}
            <span
              className="reserved-bold relative z-10"
              data-label={tab.label}
            >
              {tab.label}
            </span>
            {tab.badge !== undefined && (
              <span className="font-mono-tabular relative z-10 rounded-[var(--r-pill)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.2 text-[10.5px] font-medium text-[var(--ink-secondary)]">
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
