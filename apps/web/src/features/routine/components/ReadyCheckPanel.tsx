import {
  ArrowRight,
  ArrowsClockwise,
  CaretDown,
  CheckCircle,
  CircleNotch,
  Info,
  Warning,
  WarningCircle,
} from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { getRuleForConflict } from "@/core/rules/ruleRegistry";
import { fixLinkFor } from "@/features/routine/services/conflictFixes";
import type {
  ReadinessCapacity,
  ReadinessItem,
  ReadinessReport,
} from "@/features/routine/types";
import { cn } from "@/lib/utils";

export interface ReadyItem {
  key: string;
  conflict: ReadinessItem;
  blocking: boolean;
}

/** Teachers missing from the faculty list are added together, so they are one item. */
export function readyItems(report: ReadinessReport): ReadyItem[] {
  const unknown = report.warnings.filter((w) => w.code === "teacher_not_in_faculty_list");
  const warnings = report.warnings.filter((w) => w.code !== "teacher_not_in_faculty_list");
  if (unknown.length > 0) {
    const names = unknown.map((w) => w.entity_id);
    warnings.unshift({
      ...unknown[0]!,
      entity_id: names.join(", "),
      teachers: names,
      message:
        unknown.length === 1
          ? unknown[0]!.message
          : `${unknown.length} teachers have classes but are not on the active faculty list, so their days off and booked slots are unknown. The routine can be made, but not published until you add them.`,
    });
  }
  const toItems = (rows: readonly ReadinessItem[], blocking: boolean): ReadyItem[] =>
    rows.map((conflict) => ({
      key: [
        blocking ? "stop" : "look",
        conflict.code,
        conflict.entity_id,
        conflict.course_code ?? "",
        conflict.message,
      ].join("|"),
      conflict,
      blocking,
    }));
  return [...toItems(report.blockers, true), ...toItems(warnings, false)];
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

function FixActions({ item }: { item: ReadyItem }) {
  const { conflict } = item;
  const link = fixLinkFor(conflict);
  return (
    <Link
      to={link.to}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] no-underline hover:bg-[var(--surface-hover)]"
    >
      <span>{link.label}</span>
      <ArrowRight size={13} aria-hidden="true" />
    </Link>
  );
}

function ItemText({ item }: { item: ReadyItem }) {
  const { conflict } = item;
  const rule = getRuleForConflict(conflict);
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
          {rule?.title ?? "Check this"}
        </span>
        <RuleBadge
          rule={rule ?? conflict.rule}
          tone={item.blocking ? "conflict" : "joint"}
        />
      </div>
      <p className="max-w-[78ch] text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]">
        {conflict.message}
      </p>
      {(conflict.teachers?.length ?? 0) > 1 && (
        <p className="font-mono-tabular text-[11.5px] leading-[1.5] text-[var(--ink-muted)]">
          {conflict.teachers!.join(", ")}
        </p>
      )}
    </div>
  );
}

function CapacityTable({ capacity }: { capacity: readonly ReadinessCapacity[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] border-collapse text-left text-[12.5px]">
        <thead className="text-[11.5px] text-[var(--ink-muted)]">
          <tr>
            <th scope="col" className="py-1.5 pr-4 font-medium">Classes a week</th>
            <th scope="col" className="py-1.5 pr-4 text-right font-medium">Needed</th>
            <th scope="col" className="py-1.5 pr-4 text-right font-medium">Open slots</th>
            <th scope="col" className="py-1.5 pr-4 text-right font-medium">Spare</th>
            <th scope="col" className="py-1.5 font-medium">Rooms counted</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-subtle)]">
          {capacity.map((row) => (
            <tr key={row.kind}>
              <th scope="row" className="py-2 pr-4 font-medium text-[var(--ink-primary)]">
                {row.label}
              </th>
              <td className="font-mono-tabular py-2 pr-4 text-right">{row.needed}</td>
              <td className="font-mono-tabular py-2 pr-4 text-right">{row.available}</td>
              <td
                className={cn(
                  "font-mono-tabular py-2 pr-4 text-right font-semibold",
                  row.spare < 0
                    ? "text-[var(--sem-conflict-ink)]"
                    : "text-[var(--ink-primary)]",
                )}
              >
                {row.spare}
              </td>
              <td className="font-mono-tabular py-2 text-[11.5px] text-[var(--ink-secondary)]">
                {row.rooms.map((r) => `${r.name} (${r.slots})`).join(", ") || "None"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {capacity.some((row) => row.may_use_labs > 0) && (
        <p className="pt-2 text-[11.5px] text-[var(--ink-muted)]">
          When classrooms are full,{" "}
          {capacity.reduce((n, row) => n + row.may_use_labs, 0)} of the theory classes may
          use a spare computer lab.
        </p>
      )}
    </div>
  );
}

function StepByStep({
  items,
  isChecking,
  onClose,
}: {
  items: readonly ReadyItem[];
  isChecking: boolean;
  onClose: () => void;
}) {
  const [current, setCurrent] = useState(items[0]?.key ?? "");
  // A fixed item disappears from the list; the next one takes its place.
  const [lastIndex, setLastIndex] = useState(0);
  const found = items.findIndex((i) => i.key === current);
  const index = found === -1 ? Math.min(lastIndex, items.length - 1) : found;
  const item = items[index];
  const go = (to: number) => {
    setLastIndex(to);
    setCurrent(items[to]?.key ?? "");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-[16px] font-semibold text-[var(--ink-primary)]">
          {item ? `Step ${index + 1} of ${items.length}` : "Everything is fixed"}
        </DialogTitle>
        <DialogDescription className="mt-1 text-[12.5px] text-[var(--ink-secondary)]">
          {!item
            ? "You can make the routine now."
            : item.blocking
              ? "The routine cannot be made until this is fixed."
              : "The routine can be made, but look at this first."}
        </DialogDescription>
        {item && (
          <div key={item.key} className="mt-4 space-y-3" aria-live="polite">
            <ItemText item={item} />
            <FixActions item={item} />
          </div>
        )}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
            {isChecking && (
              <>
                <CircleNotch size={13} className="animate-spin" aria-hidden="true" />
                Checking again
              </>
            )}
          </span>
          <div className="flex gap-2">
            {item && (
              <Button
                variant="secondary"
                disabled={index === 0}
                onClick={() => go(index - 1)}
              >
                Back
              </Button>
            )}
            {item && index < items.length - 1 ? (
              <Button variant="primary" onClick={() => go(index + 1)}>
                {item.blocking ? "Skip for Now" : "Next"}
              </Button>
            ) : (
              <Button variant="primary" onClick={onClose}>
                Done
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group border-t border-[var(--border-subtle)] px-4">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-2.5 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] [&::-webkit-details-marker]:hidden">
        <CaretDown
          size={12}
          className="-rotate-90 transition-transform group-open:rotate-0 motion-reduce:transition-none"
          aria-hidden="true"
        />
        {label}
      </summary>
      <div className="pb-3.5">{children}</div>
    </details>
  );
}

/** The worst come first, so a long list still starts with what matters. */
const SHOWN_FIRST = 6;

/** Everything that would stop or weaken a routine, before any solving (GOV-03). */
export function ReadyCheckPanel({
  report,
  isChecking,
  error,
  canRunAnyway = true,
  onRecheck,
}: {
  report: ReadinessReport | null;
  isChecking: boolean;
  error: string | null;
  /** False when the saved rules themselves could not be read. */
  canRunAnyway?: boolean;
  onRecheck: () => void;
}) {
  const [stepping, setStepping] = useState(false);
  const [showAll, setShowAll] = useState(false);

  if (!report) {
    if (!isChecking && !error) return null;
    return (
      <section
        role="status"
        data-testid="ready-check-panel"
        data-state={error ? "unavailable" : "checking"}
        className="ledger-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[12.5px] text-[var(--ink-secondary)]"
      >
        {error ? (
          <>
            <span>
              The Ready check could not run. {error}
              {canRunAnyway &&
                " You can still make the routine: the solver makes the same checks first."}
            </span>
            <Button variant="secondary" size="sm" disabled={isChecking} onClick={onRecheck}>
              Try Again
            </Button>
          </>
        ) : (
          <span className="inline-flex items-center gap-2">
            <CircleNotch size={15} className="animate-spin" aria-hidden="true" />
            Checking the distribution and the rules
          </span>
        )}
      </section>
    );
  }

  const items = readyItems(report);
  const problems = items.filter((i) => i.blocking).length;
  const looks = items.length - problems;
  const { courses, classes, teachers } = report.totals;
  const size = [
    plural(courses, "course"),
    `${plural(classes, "class", "classes")} a week`,
    plural(teachers, "teacher"),
  ].join(" · ");
  const Icon = problems > 0 ? WarningCircle : looks > 0 ? Warning : CheckCircle;

  return (
    <section
      aria-label="Ready check"
      data-testid="ready-check-panel"
      data-state={problems > 0 ? "blocked" : looks > 0 ? "warnings" : "ready"}
      className="ledger-card overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <Icon
            size={18}
            weight="fill"
            aria-hidden="true"
            className={cn(
              "mt-0.5 shrink-0",
              problems > 0
                ? "text-[var(--sem-conflict-ink)]"
                : looks > 0
                  ? "text-[var(--sem-joint-ink)]"
                  : "text-[var(--sem-lab-ink)]",
            )}
          />
          <div role="status">
            <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
              {problems > 0
                ? `${plural(problems, "problem")} to fix first`
                : looks > 0
                  ? `Ready, with ${plural(looks, "thing")} to look at`
                  : "Ready to make the routine"}
            </p>
            <p className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">{size}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {items.length > 1 && (
            <Button variant="secondary" size="sm" onClick={() => setStepping(true)}>
              Fix Step by Step
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={isChecking}
            onClick={onRecheck}
            aria-label="Check again"
            title="Check again"
          >
            <ArrowsClockwise
              size={14}
              className={isChecking ? "animate-spin" : undefined}
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>

      {items.length > 0 && (
        <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
          {items.slice(0, showAll ? undefined : SHOWN_FIRST).map((item) => (
            <li
              key={item.key}
              data-testid={`ready-item-${item.conflict.code}`}
              className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
            >
              <ItemText item={item} />
              <FixActions item={item} />
            </li>
          ))}
          {items.length > SHOWN_FIRST && (
            <li className="px-4 py-2">
              <Button variant="ghost" size="sm" onClick={() => setShowAll(!showAll)}>
                {showAll ? "Show Fewer" : `Show All ${items.length}`}
              </Button>
            </li>
          )}
        </ul>
      )}

      {report.capacity.length > 0 && (
        <Disclosure label="Room space">
          <CapacityTable capacity={report.capacity} />
        </Disclosure>
      )}
      {report.notes.length > 0 && (
        <Disclosure label={plural(report.notes.length, "note")}>
          <ul className="space-y-2">
            {report.notes.map((note) => (
              <li
                key={`${note.code}-${note.entity_id}-${note.message}`}
                className="flex items-start gap-2 text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]"
              >
                <Info
                  size={14}
                  className="mt-0.5 shrink-0 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <div>
                  <p>{note.message}</p>
                </div>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}

      {stepping && (
        <StepByStep
          items={items}
          isChecking={isChecking}
          onClose={() => setStepping(false)}
        />
      )}
    </section>
  );
}
