import { X } from "@phosphor-icons/react";

/** A short list chosen from known names: each choice is removable, the rest are in the menu. */
export function ListPicker({
  id,
  value,
  options,
  onChange,
  addLabel,
  disabled = false,
  knownOptions,
  unknownLabel = "not active",
  testId,
}: {
  id: string;
  value: readonly string[];
  options: readonly string[];
  onChange: (next: string[]) => void;
  addLabel: string;
  disabled?: boolean;
  /** When given, a chosen name outside it is marked with `unknownLabel`. */
  knownOptions?: readonly string[];
  unknownLabel?: string;
  testId?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid={testId}>
      {value.map((name) => (
        <span
          key={name}
          className="font-mono-tabular inline-flex h-[30px] items-center gap-1.5 rounded-[5px] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-2.5 pr-1 text-[12px]"
        >
          {name}
          {knownOptions && !knownOptions.includes(name) && (
            <span className="text-[var(--sem-conflict-ink)]">{unknownLabel}</span>
          )}
          <button
            type="button"
            aria-label={`Remove ${name}`}
            disabled={disabled}
            onClick={() => onChange(value.filter((v) => v !== name))}
            className="flex h-5 w-5 items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--sem-conflict-ink)]"
          >
            <X size={11} aria-hidden="true" />
          </button>
        </span>
      ))}
      <select
        id={id}
        value=""
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value) onChange([...value, e.target.value]);
        }}
        className="font-mono-tabular h-[34px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] focus:border-[var(--accent-brand)] disabled:opacity-60"
      >
        <option value="">{addLabel}</option>
        {options
          .filter((name) => !value.includes(name))
          .map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
      </select>
    </div>
  );
}
