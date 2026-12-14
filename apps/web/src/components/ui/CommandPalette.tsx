import { ArrowRight, LockSimple, MagnifyingGlass } from "@phosphor-icons/react";
import { Command } from "cmdk";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/Badge";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/Dialog";
import {
  CAPABILITY_GROUP_LABELS,
  CAPABILITY_REGISTRY,
  resolveLiveCapabilityDescriptor,
  type CapabilityGroup,
} from "@/core/capabilities";
import type { SchedulingGateState } from "@/features/scheduling/types";

const GROUP_ORDER: readonly CapabilityGroup[] = [
  "operations",
  "configuration",
  "directory",
];

const ROUTINE_TAB_JUMP_ITEMS = [
  {
    id: "jump.routine.grid",
    label: "Routine 2D Matrix",
    subtitle: "Inspect & print weekly timetable by section, faculty, or room",
    path: "/admin/timetable/grid",
  },
  {
    id: "jump.routine.generate",
    label: "Generate Routine (CP-SAT)",
    subtitle: "Run solver with preflight guards & time limit",
    path: "/admin/routine?tab=generate",
  },
  {
    id: "jump.routine.archive",
    label: "Routine Archive",
    subtitle: "Download .xlsx archives and restore previous versions",
    path: "/admin/routine?tab=archive",
  },
  {
    id: "jump.routine.distribution",
    label: "Course Eligibility Matrix",
    subtitle: "Edit saved course offerings, teachers, and section assignments",
    path: "/admin/timetable/course-eligibility",
  },
] as const;

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  liveGates?: SchedulingGateState | null;
}

export function CommandPalette({
  open,
  onOpenChange,
  liveGates,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const capabilities = CAPABILITY_REGISTRY.map((cap) =>
    resolveLiveCapabilityDescriptor(cap, liveGates),
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        data-testid="command-palette-dialog"
        overlayClassName="backdrop-blur-[10px]"
        className="popover-origin-motion fixed left-1/2 top-[15%] w-[calc(100%-32px)] max-w-[560px] -translate-x-1/2 overflow-hidden border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0 shadow-[inset_0_1px_0_color-mix(in_oklab,var(--ink-hero)_12%,transparent),0_24px_60px_-12px_rgba(0,0,0,0.45)]"
      >
        <DialogTitle className="sr-only">
          Quick Jump Administrator Routes
        </DialogTitle>
        <Command label="Quick Jump Administrator Routes" shouldFilter>
          <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
            <MagnifyingGlass
              size={16}
              className="shrink-0 text-[var(--accent-brand)]"
              aria-hidden="true"
            />
            <Command.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Jump to dashboard, rooms, faculty, settings, profile..."
              className="w-full bg-transparent text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
            <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-tabular text-[10.5px] text-[var(--ink-muted)]">
              Esc
            </kbd>
          </div>

          <Command.List className="max-h-[360px] overflow-y-auto p-2">
            <Command.Empty className="px-3 py-6 text-center text-[13px] text-[var(--ink-muted)]">
              No matching console views found.
            </Command.Empty>

            {GROUP_ORDER.map((group) => {
              const items = capabilities.filter((c) => c.group === group);
              return (
                <Command.Group
                  key={group}
                  heading={CAPABILITY_GROUP_LABELS[group]}
                  className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-[0.04em] [&_[cmdk-group-heading]]:text-[var(--ink-muted)] [&_[cmdk-group-heading]]:uppercase"
                >
                  {items.map((cap) => (
                    <Command.Item
                      key={cap.id}
                      data-testid={`command-palette-item-${cap.id}`}
                      data-capability-status={cap.status}
                      value={`${cap.label} ${cap.pageTitle} ${cap.path}`}
                      onSelect={() => {
                        onOpenChange(false);
                        navigate(cap.path);
                      }}
                      className="relative flex cursor-pointer items-center justify-between gap-3 rounded-[6px] px-3 py-2 text-[13px] text-[var(--ink-primary)] transition-colors aria-selected:bg-[var(--surface-hover)] aria-selected:before:absolute aria-selected:before:inset-y-1.5 aria-selected:before:left-0 aria-selected:before:w-[2.5px] aria-selected:before:rounded-r aria-selected:before:bg-[var(--accent-brand)]"
                    >
                      <div className="min-w-0">
                        <div className="font-medium">{cap.label}</div>
                        <div className="truncate text-[11.5px] text-[var(--ink-muted)]">
                          {cap.pageTitle}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {cap.sidebarBadge && (
                          <Badge
                            tone={
                              cap.status === "fail-closed-gate"
                                ? "joint"
                                : "neutral"
                            }
                            mono
                            className="text-[10px]"
                          >
                            {cap.status === "fail-closed-gate" && (
                              <LockSimple size={11} aria-hidden="true" />
                            )}
                            <span>{cap.sidebarBadge}</span>
                          </Badge>
                        )}
                        <ArrowRight
                          size={14}
                          className="text-[var(--ink-muted)]"
                          aria-hidden="true"
                        />
                      </div>
                    </Command.Item>
                  ))}
                </Command.Group>
              );
            })}

            <Command.Group
              heading="Routine Workspaces"
              className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-[0.04em] [&_[cmdk-group-heading]]:text-[var(--ink-muted)] [&_[cmdk-group-heading]]:uppercase"
            >
              {ROUTINE_TAB_JUMP_ITEMS.map((item) => (
                <Command.Item
                  key={item.id}
                  value={`${item.label} ${item.subtitle} ${item.path}`}
                  onSelect={() => {
                    onOpenChange(false);
                    navigate(item.path);
                  }}
                  className="relative flex cursor-pointer items-center justify-between gap-3 rounded-[6px] px-3 py-2 text-[13px] text-[var(--ink-primary)] transition-colors aria-selected:bg-[var(--surface-hover)] aria-selected:before:absolute aria-selected:before:inset-y-1.5 aria-selected:before:left-0 aria-selected:before:w-[2.5px] aria-selected:before:rounded-r aria-selected:before:bg-[var(--accent-brand)]"
                >
                  <div className="min-w-0">
                    <div className="font-medium">{item.label}</div>
                    <div className="truncate text-[11.5px] text-[var(--ink-muted)]">
                      {item.subtitle}
                    </div>
                  </div>
                  <ArrowRight
                    size={14}
                    className="shrink-0 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>

          <div
            data-testid="command-palette-hints"
            className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 font-mono-tabular text-[11px] text-[var(--ink-muted)]"
          >
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 text-[10px]">
                  ↑↓
                </kbd>
                <span>Navigate</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 text-[10px]">
                  ↵
                </kbd>
                <span>Open</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 text-[10px]">
                  Esc
                </kbd>
                <span>Close</span>
              </span>
            </div>
            <span>UniVerse Observatory</span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
