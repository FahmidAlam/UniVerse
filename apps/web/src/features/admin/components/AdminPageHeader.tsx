import { useReducedMotion } from "motion/react";
import type { PointerEvent, ReactNode } from "react";
import { RollingNumber } from "@/components/ui/RollingNumber";
import { cn } from "@/lib/utils";
import { isCoarsePointer } from "@/shared/lib/touch";

export interface AdminPageHeaderProps {
  title: string;
  subtitle: string;
  count?: number;
  countLabel?: string;
  meta?: ReactNode;
  actions?: ReactNode;
  tone?: "healthy" | "warning" | "conflict";
  noPrint?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * Shared Theme v3 Observatory header well for admin workspaces.
 * Features rounded-xl surface, 1px top specular highlight, calibrated
 * pointer-tracking `.observatory-sheen`, `<= 24px` IBM Plex Sans h1 (zero
 * trailing period), optional RollingNumber count pill, single right actions
 * slot, and integrated child navigation/stepper separated by a 1px hairline.
 */
export function AdminPageHeader({
  title,
  subtitle,
  count,
  countLabel,
  meta,
  actions,
  tone,
  noPrint = false,
  className,
  children,
}: AdminPageHeaderProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const cleanTitle = title.replace(/\.+$/, "");

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    if (
      prefersReducedMotion ||
      isCoarsePointer() ||
      event.pointerType !== "mouse"
    ) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty(
      "--mx",
      `${Math.round(event.clientX - rect.left)}px`,
    );
    event.currentTarget.style.setProperty(
      "--my",
      `${Math.round(event.clientY - rect.top)}px`,
    );
  };

  return (
    <header
      data-testid="admin-page-header"
      data-tone={tone}
      onPointerMove={handlePointerMove}
      className={cn(
        "observatory-sheen rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-[var(--highlight-top),var(--shadow-sheet)]",
        tone && "state-tone-surface",
        noPrint && "no-print",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4 sm:px-6">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-sans text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-[var(--ink-primary)] sm:text-[24px]">
              {cleanTitle}
            </h1>
            {typeof count === "number" && (
              <span
                data-testid="admin-header-count"
                className="font-mono-tabular inline-flex items-center gap-1 rounded-[var(--r-pill)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink-secondary)]"
              >
                <RollingNumber value={count} />
                {countLabel && <span>{countLabel}</span>}
              </span>
            )}
            {meta}
          </div>
          <p className="max-w-[68ch] text-[13.5px] leading-[1.55] text-[var(--ink-secondary)]">
            {subtitle}
          </p>
        </div>

        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        )}
      </div>

      {children && (
        <div className="border-t border-[var(--border-subtle)] px-5 py-3 sm:px-6">
          {children}
        </div>
      )}
    </header>
  );
}
