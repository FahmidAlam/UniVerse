import { cn } from "@/lib/utils";

export interface Choice<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

/** One choice out of a few, in the workspace's segmented style. */
export function ChoiceGroup<T extends string>({
  value,
  choices,
  onChange,
  ariaLabel,
  testId,
  disabled = false,
  className,
}: {
  value: T;
  choices: readonly Choice<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  testId?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-testid={testId}
      className={cn(
        "inline-flex min-h-[36px] w-fit max-w-full flex-wrap rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-surface)] p-0.5",
        disabled && "opacity-60",
        className,
      )}
    >
      {choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          title={choice.hint}
          disabled={disabled}
          aria-pressed={value === choice.value}
          onClick={() => onChange(choice.value)}
          className={cn(
            "min-h-[30px] rounded-[5px] px-3 text-[12px] font-medium transition-colors disabled:cursor-not-allowed",
            value === choice.value
              ? "bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
              : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
          )}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}
