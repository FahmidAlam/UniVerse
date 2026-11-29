import { Check, Desktop, Moon, Sun } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useId, useRef, type KeyboardEvent, type MouseEvent } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/Tooltip";
import { cn } from "@/lib/utils";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";
import { SPRING_LAYOUT } from "@/shared/motion/tokens";
import {
  useTheme,
  type ThemePreference,
  type ThemeTransitionOrigin,
} from "@/shared/theme/ThemeProvider";

const ALL_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
  Icon: typeof Sun;
}[] = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Desktop },
];

function getElementCenter(el: HTMLElement | null): ThemeTransitionOrigin | undefined {
  if (!el) return undefined;
  const rect = el.getBoundingClientRect();
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

function getClickOrigin(
  event: MouseEvent<HTMLElement>,
  fallbackEl: HTMLElement | null,
): ThemeTransitionOrigin | undefined {
  if (event.clientX !== 0 || event.clientY !== 0) {
    return { x: event.clientX, y: event.clientY };
  }
  return getElementCenter(fallbackEl ?? event.currentTarget);
}

export interface ThemeSwitcherProps {
  compact?: boolean;
  variant?: "dropdown" | "segmented" | "glass-segmented";
  includeSystem?: boolean;
  className?: string;
}

export function ThemeSwitcher({
  compact = false,
  variant = "dropdown",
  includeSystem = false,
  className,
}: ThemeSwitcherProps) {
  const { preference, resolvedTheme, setPreference } = useTheme();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const thumbId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([]);

  if (variant === "segmented" || variant === "glass-segmented") {
    const options = includeSystem
      ? ALL_OPTIONS
      : ALL_OPTIONS.filter((opt) => opt.value !== "system");
    const activeValue: ThemePreference =
      !includeSystem && preference === "system" ? resolvedTheme : preference;

    const handleRadioKeyDown = (
      event: KeyboardEvent<HTMLButtonElement>,
      index: number,
    ) => {
      let nextIndex = -1;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        nextIndex = (index + 1) % options.length;
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        nextIndex = (index - 1 + options.length) % options.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = options.length - 1;
      }
      if (nextIndex === -1) return;

      event.preventDefault();
      const targetOption = options[nextIndex];
      const targetButton = radioRefs.current[nextIndex] ?? null;
      if (targetOption) {
        targetButton?.focus();
        setPreference(targetOption.value, getElementCenter(targetButton));
      }
    };

    return (
      <div
        role="radiogroup"
        aria-label="Color theme"
        data-testid="theme-switcher-trigger"
        className={cn(
          "inline-flex h-[34px] items-center gap-0.5 rounded-[var(--r-control)] border p-0.5",
          variant === "glass-segmented"
            ? "border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--bg-elevated)_76%,transparent)] backdrop-blur-md"
            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]",
          className,
        )}
      >
        {options.map(({ value, label, Icon }, index) => {
          const checked = activeValue === value;
          return (
            <button
              key={value}
              ref={(el) => {
                radioRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={`Switch to ${label} theme`}
              data-testid={`theme-option-${value}`}
              tabIndex={checked ? 0 : -1}
              onClick={(event) =>
                setPreference(value, getClickOrigin(event, event.currentTarget))
              }
              onKeyDown={(event) => handleRadioKeyDown(event, index)}
              className={cn(
                TOUCH_TAP_CLASS,
                "relative inline-flex h-[28px] cursor-pointer items-center justify-center gap-1.5 rounded-[calc(var(--r-control)-2px)] px-2 text-[12px] font-medium transition-colors sm:px-2.5",
                compact && "w-[28px] px-0 sm:w-[28px] sm:px-0",
                checked
                  ? "text-[var(--ink-primary)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
              )}
            >
              {checked && (
                <motion.span
                  layoutId={`theme-switcher-thumb-${thumbId}`}
                  transition={prefersReducedMotion ? { duration: 0 } : SPRING_LAYOUT}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-[calc(var(--r-control)-2px)] border border-[var(--border-strong)] bg-[var(--bg-raised)] shadow-[var(--highlight-top)]"
                />
              )}
              <Icon
                size={14}
                aria-hidden="true"
                className={cn(
                  "relative z-10 shrink-0",
                  checked && "text-[var(--accent-brand)]",
                )}
              />
              {!compact && (
                <span
                  className="reserved-bold relative z-10 hidden sm:inline-grid"
                  data-label={label}
                >
                  {label}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  const ActiveIcon =
    preference === "system"
      ? Desktop
      : resolvedTheme === "dark"
        ? Moon
        : Sun;

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              ref={triggerRef}
              type="button"
              data-testid="theme-switcher-trigger"
              aria-label={`Theme: ${preference} (${resolvedTheme} active)`}
              className={cn(
                TOUCH_TAP_CLASS,
                "inline-flex h-[34px] cursor-pointer items-center justify-center gap-1.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] active:scale-[0.97] motion-reduce:active:scale-100",
                compact && "w-[34px] px-0",
                className,
              )}
            >
              <ActiveIcon size={15} aria-hidden="true" />
              {!compact && (
                <span className="hidden capitalize sm:inline">{preference}</span>
              )}
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          Appearance: {preference} ({resolvedTheme})
        </TooltipContent>
      </Tooltip>

      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-[156px]"
      >
        {ALL_OPTIONS.map(({ value, label, Icon }) => {
          const selected = preference === value;
          return (
            <DropdownMenuItem
              key={value}
              data-testid={`theme-option-${value}`}
              onSelect={() => setPreference(value, getElementCenter(triggerRef.current))}
              className="flex items-center justify-between gap-2"
            >
              <span className="flex items-center gap-2">
                <Icon size={14} aria-hidden="true" />
                <span>{label}</span>
              </span>
              {selected && (
                <Check
                  size={13}
                  className="text-[var(--accent-brand)]"
                  aria-hidden="true"
                />
              )}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
