import { ArrowCounterClockwise, ArrowRight, FloppyDisk } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { LedgerErrorRecovery, LedgerTableSkeleton } from "@/components/ui/AsyncStates";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { Switch } from "@/components/ui/Switch";
import { getDomain, type RuleDomainPrefix } from "@/core/rules/ruleRegistry";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { fetchSectionPolicies } from "@/features/admin/services/batchesService";
import {
  fetchTimetableSettings,
  partitionPeriods,
  resolveEffectiveFridayJummahPeriod,
} from "@/features/admin/services/settingsService";
import { useAuth } from "@/features/auth/AuthProvider";
import {
  CalendarRuleFields,
  CourseRuleFields,
  FacultyRuleFields,
  SectionRuleFields,
} from "@/features/scheduling/components/CommitteeRuleFields";
import {
  COMMITTEE_RULE_DEFAULTS,
  DAILY_LOAD_DEFAULTS,
} from "@/features/scheduling/services/committeeRulePolicy";
import {
  DEFAULT_POLICY_SNAPSHOT_FORM,
  readActivePolicySnapshot,
  savePolicySnapshot,
  type PolicySnapshotRecord,
  type SavePolicySnapshotInput,
} from "@/features/scheduling/services/policySnapshotService";
import { cn } from "@/lib/utils";

/** One card per rule domain, titled from the canonical registry. */
function DomainSection({
  prefix,
  action,
  children,
}: {
  prefix: RuleDomainPrefix;
  action?: ReactNode;
  children: ReactNode;
}) {
  const domain = getDomain(prefix);
  return (
    <section
      aria-label={domain.title}
      data-testid={`policy-domain-${prefix}`}
      className="ledger-card space-y-5 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
        <div className="space-y-0.5">
          <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
            {domain.title}
          </h2>
          <p className="text-[12px] leading-[1.45] text-[var(--ink-secondary)]">
            {domain.description}
          </p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function toDraft(snap: PolicySnapshotRecord | null): SavePolicySnapshotInput {
  if (!snap) return structuredClone(DEFAULT_POLICY_SNAPSHOT_FORM);
  return {
    scopeId: snap.scheduling_scope_id,
    label: snap.label,
    defaultSectionWeekend: [...snap.default_section_weekend],
    batchMaxOffDaySpread: snap.batch_max_off_day_spread,
    maxSectionInternalGap: snap.max_section_internal_gap,
    allowSessionalAcrossBreak: snap.allow_sessional_across_break,
    policyPayload: structuredClone(snap.policy_payload),
  };
}

/** Equal no matter in which order the keys were saved. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return a === b;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((k) => sameValue(left[k], right[k]));
}

const COUNTED_PAYLOAD_KEYS = [
  "auto_resolve_undeclared_off_days",
  "faculty_preference_weight",
  "sust_adjunct_max_gap",
  "sust_adjunct_single_half_day",
  ...Object.keys(COMMITTEE_RULE_DEFAULTS),
  ...Object.keys(DAILY_LOAD_DEFAULTS),
];

/** How many rules differ from the committee's starting values. */
export function countChangedRules(draft: SavePolicySnapshotInput): number {
  const base = DEFAULT_POLICY_SNAPSHOT_FORM;
  const changed = [
    draft.batchMaxOffDaySpread !== base.batchMaxOffDaySpread,
    draft.maxSectionInternalGap !== base.maxSectionInternalGap,
    draft.allowSessionalAcrossBreak !== base.allowSessionalAcrossBreak,
    ...COUNTED_PAYLOAD_KEYS.map(
      (key) => !sameValue(draft.policyPayload[key], base.policyPayload[key]),
    ),
  ];
  return changed.filter(Boolean).length;
}

const SNAPSHOT_KEY = "committee-rules";

/**
 * The only place to change the Routine Committee's rules. Slot times, the
 * break, online classes and classes per week belong to Timetable Settings;
 * anything about one course, section, teacher or room to its own page.
 */
export function CommitteeRulesPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const snapshotQuery = useQuery({
    queryKey: [SNAPSHOT_KEY, isDevPreview],
    queryFn: () => (isDevPreview ? null : readActivePolicySnapshot({})),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const sectionsQuery = useQuery({
    queryKey: ["admin-section-policies", isDevPreview],
    queryFn: () => fetchSectionPolicies(isDevPreview),
    retry: false,
  });
  const settingsQuery = useQuery({
    queryKey: ["admin-timetable-settings", isDevPreview],
    queryFn: () => fetchTimetableSettings(isDevPreview),
    retry: false,
  });

  // `null` until something is changed, so a refetch never overwrites edits.
  const [edited, setEdited] = useState<SavePolicySnapshotInput | null>(null);
  const saved = useMemo(
    () => toDraft(snapshotQuery.data ?? null),
    [snapshotQuery.data],
  );
  const draft = edited ?? saved;
  const isDirty = edited !== null && !sameValue(edited, saved);
  const setDraft = (
    next: (previous: SavePolicySnapshotInput) => SavePolicySnapshotInput,
  ) => setEdited((previous) => next(previous ?? saved));

  const saveMutation = useMutation({
    mutationFn: async (input: SavePolicySnapshotInput) =>
      isDevPreview ? null : savePolicySnapshot(input),
    onSuccess: (record) => {
      if (!record) {
        toast.success("Rules checked", {
          description: "Preview only. Nothing was saved.",
        });
        return;
      }
      queryClient.setQueryData([SNAPSHOT_KEY, isDevPreview], record);
      setEdited(null);
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      toast.success(`Committee rules saved (version ${record.version})`, {
        description: "The next routine uses them. The published routine does not change.",
      });
    },
    onError: (err) => {
      toast.error("The rules could not be saved", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const sectionOverrideCount = (sectionsQuery.data?.sections ?? []).filter((s) =>
    Boolean(s.weekend_override_days),
  ).length;
  const changedCount = countChangedRules(draft);
  const unsavedRules = snapshotQuery.data?.unsaved_rules.length ?? 0;
  const jummah = useMemo(() => {
    const settings = settingsQuery.data;
    const slot = settings ? resolveEffectiveFridayJummahPeriod(settings) : null;
    if (!settings || !slot) return undefined;
    const slots = partitionPeriods(settings)
      .regularPeriods.map((p) => p.idx)
      .filter((idx) => !settings.excluded_periods.includes(idx));
    return {
      slot,
      before: slots.filter((s) => s < slot).length,
      after: slots.filter((s) => s > slot).length,
    };
  }, [settingsQuery.data]);
  const ruleFields = {
    policy: draft.policyPayload,
    onChange: (patch: Partial<typeof draft.policyPayload>) =>
      setDraft((p) => ({
        ...p,
        policyPayload: { ...p.policyPayload, ...patch },
      })),
  };
  const ready = snapshotQuery.isSuccess;

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Committee Rules"
        subtitle="What the solver must keep, and what it tries to keep. The next routine uses the saved rules."
        meta={
          ready && (
            <span className="inline-flex flex-wrap items-center gap-2">
              <Badge tone="neutral" mono data-testid="policy-snapshot-provenance">
                {snapshotQuery.data
                  ? `Version ${snapshotQuery.data.version}`
                  : "Committee defaults, not saved yet"}
              </Badge>
              {changedCount > 0 && (
                <Badge tone="joint" mono data-testid="changed-rule-count">
                  {changedCount} {changedCount === 1 ? "rule differs" : "rules differ"} from
                  the defaults
                </Badge>
              )}
            </span>
          )
        }
        actions={
          ready && (
            <div className="flex flex-wrap items-center gap-2">
              {isDirty && (
                <Button variant="secondary" size="sm" onClick={() => setEdited(null)}>
                  Undo Changes
                </Button>
              )}
              {changedCount > 0 && (
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="reset-committee-rules-btn"
                  onClick={() =>
                    setDraft((p) => ({
                      ...structuredClone(DEFAULT_POLICY_SNAPSHOT_FORM),
                      scopeId: p.scopeId,
                    }))
                  }
                >
                  <ArrowCounterClockwise size={13} aria-hidden="true" />
                  <span>Use Committee Defaults</span>
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                data-testid="save-policy-snapshot-btn"
                disabled={
                  saveMutation.isPending ||
                  (!isDirty && Boolean(snapshotQuery.data) && unsavedRules === 0)
                }
                onClick={() => saveMutation.mutate(draft)}
              >
                <FloppyDisk size={14} aria-hidden="true" />
                <span>{saveMutation.isPending ? "Saving…" : "Save Rules"}</span>
              </Button>
            </div>
          )
        }
      />

      {snapshotQuery.isLoading && (
        <LedgerTableSkeleton rows={5} label="Loading the committee rules" />
      )}
      {snapshotQuery.isError && (
        <LedgerErrorRecovery
          title="The committee rules could not be read"
          message={
            snapshotQuery.error instanceof Error
              ? snapshotQuery.error.message
              : "Please try again."
          }
          onRetry={() => void snapshotQuery.refetch()}
        />
      )}
      {ready && (
      <div className="space-y-4" data-testid="committee-rules">
        {unsavedRules > 0 && (
          <p
            role="status"
            data-testid="unsaved-built-in-rules"
            className="rounded-[var(--r-control)] border border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)]/35 px-4 py-3 text-[12.5px] leading-[1.5] text-[var(--ink-primary)]"
          >
            {unsavedRules === 1
              ? "1 rule uses its built-in value and is not saved yet."
              : `${unsavedRules} rules use their built-in values and are not saved yet.`}{" "}
            Check them below and press Save Rules once, so they stay the same until you
            change them.
          </p>
        )}
        <DomainSection
          prefix="CAL"
          action={
            <Link
              to="/admin/timetable/settings"
              className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold text-[var(--accent-brand)] no-underline hover:underline"
            >
              <span>Slot times, break and Jummah in Settings</span>
              <ArrowRight size={12} aria-hidden="true" />
            </Link>
          }
        >
          <CalendarRuleFields
            {...ruleFields}
            onlineAllowed={settingsQuery.data?.allow_online_periods}
            jummah={jummah}
          />
        </DomainSection>

        <DomainSection
          prefix="SEC"
          action={
            <Link
              to="/admin/timetable/batches"
              className="font-mono-tabular inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold text-[var(--accent-brand)] no-underline hover:underline"
            >
              <span>{sectionOverrideCount} {sectionOverrideCount === 1 ? "section has" : "sections have"} their own days off</span>
              <ArrowRight size={12} aria-hidden="true" />
            </Link>
          }
        >
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2 lg:grid-cols-3">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="live-r2-spread"
                  className="block text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Batch Max Off-Day Spread (0–3)
                </label>
                <RuleBadge rule="SEC-02" />
              </div>
              <input
                id="live-r2-spread"
                type="number"
                min={0}
                max={3}
                value={draft.batchMaxOffDaySpread}
                onChange={(e) => {
                  const val = Math.max(0, Math.min(3, Number(e.target.value) || 0));
                  setDraft((p) => ({ ...p, batchMaxOffDaySpread: val }));
                }}
                className="font-mono-tabular block h-[36px] w-32 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--ink-primary)]"
              />
              <p className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">
                Max difference in weekly off-days between sections of the same batch (1 = fair ±1 day spread).
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="live-total-gaps"
                  className="block text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Maximum total gaps between classes for a cohort
                </label>
                <RuleBadge rule="SEC-11" />
              </div>
              <input
                id="live-total-gaps"
                type="number"
                min={0}
                max={5}
                value={draft.policyPayload.section_max_total_gaps ?? 5}
                onChange={(e) =>
                  ruleFields.onChange({
                    section_max_total_gaps: Math.max(
                      0,
                      Math.min(5, Math.trunc(Number(e.target.value)) || 0),
                    ),
                  })
                }
                className="font-mono-tabular block h-[36px] w-32 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--ink-primary)]"
              />
              <p className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">
                All empty slots between a section&rsquo;s first and last class, added up for the day. With 1, slots 1 and 3 are fine; 1, 3 and 5 are not. The midday break does not count.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="live-r3-gap"
                  className="block text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Longest wait in a row (0–2 slots)
                </label>
                <RuleBadge rule="SEC-03" />
              </div>
              <input
                id="live-r3-gap"
                type="number"
                min={0}
                max={2}
                value={draft.maxSectionInternalGap}
                onChange={(e) => {
                  const val = Math.max(0, Math.min(2, Number(e.target.value) || 0));
                  setDraft((p) => ({ ...p, maxSectionInternalGap: val }));
                }}
                className="font-mono-tabular block h-[36px] w-32 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--ink-primary)]"
              />
              <p className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">
                Most empty slots back to back between two classes of a section.
              </p>
            </div>
          </div>
          <SectionRuleFields {...ruleFields} />
        </DomainSection>

        <DomainSection prefix="FAC">
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-control)] border p-3.5 transition-colors",
              draft.policyPayload.auto_resolve_undeclared_off_days
                ? "border-[var(--sem-lab-border)] bg-[var(--sem-lab-bg)]/35"
                : "border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)]/35",
            )}
          >
            <div>
              <div className="flex items-center gap-2">
                <Badge
                  tone={
                    draft.policyPayload.auto_resolve_undeclared_off_days
                      ? "lab"
                      : "joint"
                  }
                  mono
                >
                  Hybrid Resolution
                </Badge>
                <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
                  Auto-Resolve Undeclared Faculty Off-Days
                </span>
                <RuleBadge rule="FAC-04" />
              </div>
              <p className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
                {draft.policyPayload.auto_resolve_undeclared_off_days
                  ? "Hybrid Default (ON): Permanent faculty with 0 or 1 declared off-days have remaining off-day(s) resolved automatically to 2; explicit declarations & unauthorized 3-day limits stay enforced."
                  : "Strict Explicit Mode (OFF): Every assigned permanent faculty must pre-declare 2 (or authorized 3) off-days before solving."}
              </p>
            </div>
            <Switch
              id="live-auto-resolve-off-days"
              data-testid="auto-resolve-off-days-switch"
              checked={draft.policyPayload.auto_resolve_undeclared_off_days}
              onCheckedChange={(checked) => {
                setDraft((p) => ({
                  ...p,
                  policyPayload: {
                    ...p.policyPayload,
                    auto_resolve_undeclared_off_days: checked,
                  },
                }));
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="live-r8-pref-weight"
                  className="block text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Weight of Avoided Slots
                </label>
                <RuleBadge rule="FAC-05" />
              </div>
              <input
                id="live-r8-pref-weight"
                type="number"
                min={0}
                max={200}
                value={draft.policyPayload.faculty_preference_weight}
                onChange={(e) => {
                  const v = Math.max(0, Math.min(200, Number(e.target.value) || 0));
                  setDraft((p) => ({
                    ...p,
                    policyPayload: {
                      ...p.policyPayload,
                      faculty_preference_weight: v,
                    },
                  }));
                }}
                className="font-mono-tabular block h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--ink-primary)]"
              />
              <p className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">
                How hard the solver tries to keep teachers out of the slots they avoid (0–200). Preferred slots do not need it; they always come first.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="live-r9-max-gap"
                  className="block text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Guest Teacher: Longest Wait (slots)
                </label>
                <RuleBadge rule="FAC-06" />
              </div>
              <input
                id="live-r9-max-gap"
                type="number"
                min={0}
                max={4}
                value={draft.policyPayload.sust_adjunct_max_gap}
                onChange={(e) => {
                  const v = Math.max(0, Math.min(4, Number(e.target.value) || 0));
                  setDraft((p) => ({
                    ...p,
                    policyPayload: {
                      ...p.policyPayload,
                      sust_adjunct_max_gap: v,
                    },
                  }));
                }}
                className="font-mono-tabular block h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--ink-primary)]"
              />
              <p className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">
                Most empty slots between two classes of a visiting guest teacher on one day.
              </p>
            </div>
          </div>
          <div className="flex items-start justify-between gap-4 border-t border-[var(--border-subtle)] pt-4">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="live-guest-half-day"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Keep a visiting guest&rsquo;s classes on one side of the break
                </label>
                <RuleBadge rule="FAC-06" />
              </div>
              <p className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">
                Tried first, so they travel for half a day. Never blocks a routine.
              </p>
            </div>
            <Switch
              id="live-guest-half-day"
              data-testid="guest-half-day-switch"
              checked={draft.policyPayload.sust_adjunct_single_half_day}
              onCheckedChange={(sust_adjunct_single_half_day) =>
                ruleFields.onChange({ sust_adjunct_single_half_day })
              }
            />
          </div>
          <FacultyRuleFields {...ruleFields} />
        </DomainSection>

        <DomainSection prefix="CRS">
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-control)] border p-3.5 transition-colors",
              draft.allowSessionalAcrossBreak
                ? "border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)]/35"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)]",
            )}
          >
            <div>
              <div className="flex items-center gap-2">
                <Badge
                  tone={draft.allowSessionalAcrossBreak ? "joint" : "neutral"}
                  mono
                >
                  Break Rule
                </Badge>
                <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
                  Allow 2-Credit Sessional Labs Across Midday Break
                </span>
                <RuleBadge rule="CRS-01" />
              </div>
              <p className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
                {draft.allowSessionalAcrossBreak
                  ? "Explicitly enabled: consecutive 2-credit lab pairs may span the break."
                  : "Disabled (Committee Default): sessional pairs never span the midday break."}
              </p>
            </div>
            <Switch
              id="live-allow-sessional-across-break"
              data-testid="allow-sessional-across-break-switch"
              checked={draft.allowSessionalAcrossBreak}
              onCheckedChange={(checked) => {
                setDraft((p) => ({ ...p, allowSessionalAcrossBreak: checked }));
              }}
            />
          </div>
          <CourseRuleFields {...ruleFields} />
        </DomainSection>

      </div>
      )}
    </div>
  );
}
