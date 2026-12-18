import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowCounterClockwise,
  ArrowRight,
  LockSimple,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
  UsersFour,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  forwardRef,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
} from "react";
import { Controller, useForm } from "react-hook-form";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import {
  LedgerEmptyState,
  LedgerErrorRecovery,
  LedgerFilterEmpty,
  LedgerTableSkeleton,
} from "@/components/ui/AsyncStates";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { Badge } from "@/components/ui/Badge";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  DataLedgerTable,
  type BulkActionItem,
  type DataLedgerColumn,
} from "@/components/ui/DataLedgerTable";
import { MasterDetailShell } from "@/components/ui/MasterDetailShell";
import { StickyDirtyBar } from "@/components/ui/StickyDirtyBar";
import { Switch } from "@/components/ui/Switch";
import { useNewFromUrl, useOpenFromUrl } from "@/core/hooks/useOpenFromUrl";
import { useWorkspaceShortcuts } from "@/core/hooks/useWorkspaceShortcuts";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { DayChips } from "@/features/admin/components/DayChips";
import {
  CONSECUTIVE_WEEKEND_PAIRS,
  bulkSetAvoidDays,
  bulkSetSectionPoliciesActive,
  createSectionPolicy,
  deleteSectionPolicies,
  fetchSectionPolicies,
  updateSectionPolicy,
  type SectionPolicyRecord,
} from "@/features/admin/services/batchesService";
import {
  fetchTimetableSettings,
  saveSemesterMap,
} from "@/features/admin/services/settingsService";
import { useAuth } from "@/features/auth/AuthProvider";
import { fetchRoutines } from "@/features/routine/services/routineService";
import { cn } from "@/lib/utils";
import {
  COMMITTEE_RULES_LOCKED_REASON,
  ROOM_RULES_LOCKED_REASON,
  useCommitteeRulesSchema,
  useRoomRulesSchema,
} from "@/services/committeeRulesSchema";

type BatchFilter =
  | "all"
  | "bi_semester"
  | "trimester"
  | "avoids"
  | "overridden"
  | "joint";

const NO_SECTIONS: readonly SectionPolicyRecord[] = [];
const sectionKeyOf = (s: SectionPolicyRecord) => `${s.batch}-${s.section}`;

function ordinal(n: number): string {
  const rule = new Intl.PluralRules("en", { type: "ordinal" }).select(n);
  return `${n}${{ one: "st", two: "nd", few: "rd", other: "th", zero: "th", many: "th" }[rule]}`;
}

/** Blank means "last". */
const parseRank = (value: string): number | null =>
  value.trim() ? Number.parseInt(value.trim(), 10) : null;

const isRank = (value: string) =>
  value.trim() === "" || (/^\d{1,2}$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= 98);

const AvoidOrderInput = forwardRef<
  HTMLInputElement,
  { id: string } & ComponentPropsWithoutRef<"input">
>(function AvoidOrderInput({ id, disabled, ...field }, ref) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--ink-secondary)]">
      <label htmlFor={id}>If the day is needed, use this section</label>
      <input
        id={id}
        type="number"
        min={1}
        max={98}
        placeholder="Last"
        ref={ref}
        disabled={disabled}
        {...field}
        className="font-mono-tabular h-[34px] w-20 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] focus:border-[var(--accent-brand)] disabled:opacity-60"
      />
      <span className="text-[var(--ink-muted)]">1 = first, blank = last</span>
    </div>
  );
});

const sectionFormSchema = z.object({
  batch: z.string().trim().min(1, "Batch is required.").max(30),
  section: z.string().trim().min(1, "Section is required.").max(30),
  calendar_system: z.enum(["trimester", "bi_semester"]),
  semester_number: z
    .string()
    .trim()
    .refine(
      (v) => v === "" || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 12),
      "Use 1–12, or leave blank.",
    ),
  has_weekend_override: z.boolean(),
  weekend_pair_key: z.string(),
  student_count: z
    .string()
    .trim()
    .refine(
      (v) =>
        v === "" ||
        (/^\d+$/.test(v) && Number.parseInt(v, 10) >= 1 && Number.parseInt(v, 10) <= 500),
      "Headcount must be 1–500 or blank.",
    ),
  required_off_days: z.array(z.string()).max(5, "Choose at most 5 days."),
  avoid_days: z.array(z.string()).max(5, "Choose at most 5 days."),
  avoid_day_rank: z.string().refine(isRank, "Use 1–98, or leave blank."),
  is_active: z.boolean(),
  notes: z.string().trim().max(400).optional(),
});

type SectionFormValues = z.infer<typeof sectionFormSchema>;

function pairToKey(pair: readonly string[]): string {
  return `${pair[0]}|${pair[1]}`;
}

function keyToPair(key: string): string[] {
  const parts = key.split("|");
  return parts.length === 2 ? parts : ["Friday", "Saturday"];
}

function toFormValues(
  sec: SectionPolicyRecord | null,
  semesterMap: Record<string, number> = {},
): SectionFormValues {
  if (!sec) {
    return {
      batch: "",
      section: "A",
      calendar_system: "bi_semester",
      semester_number: "",
      has_weekend_override: false,
      weekend_pair_key: "Friday|Saturday",
      student_count: "",
      required_off_days: [],
      avoid_days: [],
      avoid_day_rank: "",
      is_active: true,
      notes: "",
    };
  }
  return {
    batch: sec.batch,
    section: sec.section,
    calendar_system: sec.calendar_system,
    semester_number: semesterMap[sec.batch] ? String(semesterMap[sec.batch]) : "",
    has_weekend_override: Boolean(sec.weekend_override_days),
    weekend_pair_key: sec.weekend_override_days
      ? pairToKey(sec.weekend_override_days)
      : "Friday|Saturday",
    student_count: sec.student_count !== null ? String(sec.student_count) : "",
    required_off_days: [...(sec.required_off_days ?? [])],
    avoid_days: [...(sec.avoid_days ?? [])],
    avoid_day_rank: sec.avoid_day_rank ? String(sec.avoid_day_rank) : "",
    is_active: sec.is_active,
    notes: sec.notes ?? "",
  };
}

export function ManageBatchesPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [searchParams] = useSearchParams();
  const [filter, setFilter] = useState<BatchFilter>(() => {
    const wanted = searchParams.get("filter");
    return wanted === "trimester" || wanted === "avoids" ? wanted : "all";
  });
  const [legacyFilter, setLegacyFilter] = useState<"all" | "joint">("all");
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [pendingSelectId, setPendingSelectId] = useState<
    string | "new" | null | undefined
  >(undefined);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const [avoidDialog, setAvoidDialog] = useState<{
    ids: string[];
    days: string[];
    rank: string;
  } | null>(null);
  const rulesLive = useCommitteeRulesSchema(isDevPreview) ?? false;
  const roomRulesLive = useRoomRulesSchema(isDevPreview) ?? false;

  const sectionsQuery = useQuery({
    queryKey: ["admin-section-policies", isDevPreview],
    queryFn: () => fetchSectionPolicies(isDevPreview),
    retry: false,
  });

  const routinesQuery = useQuery({
    queryKey: ["admin-routines", isDevPreview],
    queryFn: () => fetchRoutines(isDevPreview),
    retry: false,
  });

  const settingsQuery = useQuery({
    queryKey: ["admin-timetable-settings", isDevPreview],
    queryFn: () => fetchTimetableSettings(isDevPreview),
    retry: false,
  });
  const semesterMap = settingsQuery.data?.semester_map;

  const isLiveSections = sectionsQuery.data?.live ?? false;
  const sections = useMemo(
    () => sectionsQuery.data?.sections ?? [],
    [sectionsQuery.data?.sections],
  );

  const selectedSection = useMemo(
    () =>
      selectedId && selectedId !== "new"
        ? sections.find((s) => s.id === selectedId) ?? null
        : null,
    [sections, selectedId],
  );

  const form = useForm<SectionFormValues>({
    resolver: zodResolver(sectionFormSchema),
    defaultValues: toFormValues(null),
  });

  const {
    register,
    control,
    watch,
    setValue,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = form;

  const watchedHasOverride = watch("has_weekend_override");
  const watchedAvoidDays = watch("avoid_days");
  const watchedBatch = watch("batch");
  const batchSize = sections.filter(
    (s) => s.batch.toLowerCase() === watchedBatch.trim().toLowerCase(),
  ).length;

  const openInspector = (target: string | "new" | null) => {
    if (isDirty && target !== selectedId) {
      setPendingSelectId(target);
      return;
    }
    setSelectedId(target);
    if (target === "new") {
      reset(toFormValues(null));
    } else if (target) {
      const rec = sections.find((s) => s.id === target) ?? null;
      reset(toFormValues(rec, semesterMap));
    }
  };

  const ready = sectionsQuery.isSuccess && !settingsQuery.isLoading;
  useOpenFromUrl(ready ? sections : NO_SECTIONS, sectionKeyOf, (s) => openInspector(s.id));
  useNewFromUrl(
    ready && isLiveSections,
    sections,
    sectionKeyOf,
    (s) => openInspector(s.id),
    (params) => {
      const batch = params.get("batch")?.trim() ?? "";
      const sibling = sections.find((s) => s.batch === batch);
      const fill = { shouldDirty: true } as const;
      setSelectedId("new");
      reset(toFormValues(null));
      setValue("batch", batch, fill);
      setValue("section", params.get("section")?.trim() ?? "", fill);
      if (sibling) setValue("calendar_system", sibling.calendar_system, fill);
      if (semesterMap?.[batch]) setValue("semester_number", String(semesterMap[batch]), fill);
    },
  );

  useWorkspaceShortcuts({
    searchInputRef,
    onEscape: () => {
      if (
        selectedId !== null &&
        pendingSelectId === undefined &&
        deleteIds === null
      ) {
        openInspector(null);
      }
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: SectionFormValues) => {
      const input = {
        batch: values.batch,
        section: values.section,
        calendar_system: values.calendar_system,
        weekend_override_days: values.has_weekend_override
          ? keyToPair(values.weekend_pair_key)
          : null,
        student_count: values.student_count.trim()
          ? Number.parseInt(values.student_count.trim(), 10)
          : null,
        required_off_days: values.required_off_days,
        avoid_days: values.avoid_days,
        avoid_day_rank: parseRank(values.avoid_day_rank),
        is_active: values.is_active,
        notes: values.notes ?? null,
      };
      const saved =
        selectedId === "new" || !selectedId
          ? await createSectionPolicy(input, isDevPreview)
          : await updateSectionPolicy(selectedId, input, isDevPreview);
      // One number for the whole batch, so it is kept once and not with every section.
      const settings = await fetchTimetableSettings(isDevPreview);
      const nextMap = { ...settings.semester_map };
      const number = Number(values.semester_number);
      // A new section says nothing about the batch when the field is left blank.
      if (number) nextMap[saved.batch] = number;
      else if (selectedId !== "new") delete nextMap[saved.batch];
      if (nextMap[saved.batch] !== settings.semester_map[saved.batch]) {
        await saveSemesterMap(nextMap, isDevPreview);
      }
      return { saved, nextMap };
    },
    onSuccess: ({ saved, nextMap }) => {
      queryClient.setQueryData<{ live: boolean; sections: SectionPolicyRecord[] }>(
        ["admin-section-policies", isDevPreview],
        (prev) => {
          const list = prev?.sections ?? [];
          const idx = list.findIndex((s) => s.id === saved.id);
          const next =
            idx === -1
              ? [...list, saved].sort(
                  (a, b) =>
                    a.batch.localeCompare(b.batch, undefined, { numeric: true }) ||
                    a.section.localeCompare(b.section),
                )
              : list.map((s, i) => (i === idx ? saved : s));
          return { live: prev?.live ?? true, sections: next };
        },
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-section-policies"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      setSelectedId(saved.id);
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-settings"] });
      reset(toFormValues(saved, nextMap));
      toast.success(`Saved Batch ${saved.batch}-${saved.section}`);
    },
    onError: (err) => {
      toast.error("Could not save section policy", {
        description: err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const resetWeekendMutation = useMutation({
    mutationFn: async (sec: SectionPolicyRecord) =>
      updateSectionPolicy(
        sec.id,
        {
          batch: sec.batch,
          section: sec.section,
          calendar_system: sec.calendar_system,
          weekend_override_days: null,
          student_count: sec.student_count,
          is_active: sec.is_active,
          notes: sec.notes,
        },
        isDevPreview,
      ),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-section-policies"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      if (selectedId === saved.id) {
        reset(toFormValues(saved, semesterMap));
      }
      toast.success(`Reset ${saved.batch}-${saved.section} to committee weekend`);
    },
    onError: (err) => {
      toast.error("Could not reset weekend override", {
        description: err instanceof Error ? err.message : "Update failed.",
      });
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({ ids, isActive }: { ids: string[]; isActive: boolean }) =>
      bulkSetSectionPoliciesActive(ids, isActive, isDevPreview),
    onSuccess: (_, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-section-policies"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      toast.success(
        `${vars.ids.length} section(s) marked ${vars.isActive ? "active" : "inactive"}`,
      );
    },
  });

  const avoidMutation = useMutation({
    mutationFn: (change: { ids: string[]; days: string[]; rank: string }) =>
      bulkSetAvoidDays(
        change.ids,
        { avoid_days: change.days, avoid_day_rank: parseRank(change.rank) },
        isDevPreview,
      ),
    onSuccess: (_, change) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-section-policies"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      setAvoidDialog(null);
      toast.success(
        change.days.length > 0
          ? `${change.ids.length} section(s) now avoid ${change.days.join(", ")}`
          : `Cleared the days to avoid for ${change.ids.length} section(s)`,
      );
    },
    onError: (err) => {
      toast.error("Could not save the days to avoid", {
        description: err instanceof Error ? err.message : "Update failed.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (ids: string[]) => deleteSectionPolicies(ids, isDevPreview),
    onSuccess: (_, ids) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-section-policies"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      if (selectedId && ids.includes(selectedId)) {
        setSelectedId(null);
        reset(toFormValues(null));
      }
      setDeleteIds(null);
      toast.success(`Removed ${ids.length} section(s)`);
    },
  });

  const filterCounts = useMemo(
    () => ({
      all: sections.length,
      bi_semester: sections.filter((s) => s.calendar_system === "bi_semester").length,
      trimester: sections.filter((s) => s.calendar_system === "trimester").length,
      overridden: sections.filter((s) => Boolean(s.weekend_override_days)).length,
      joint: sections.filter((s) => s.section.includes("+")).length,
      avoids: sections.filter((s) => (s.avoid_days ?? []).length > 0).length,
    }),
    [sections],
  );

  const filteredLive = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sections.filter((s) => {
      if (filter === "bi_semester" && s.calendar_system !== "bi_semester") return false;
      if (filter === "trimester" && s.calendar_system !== "trimester") return false;
      if (filter === "overridden" && !s.weekend_override_days) return false;
      if (filter === "avoids" && !(s.avoid_days ?? []).length) return false;
      if (filter === "joint" && !s.section.includes("+")) return false;
      if (!q) return true;
      return (
        s.batch.toLowerCase().includes(q) ||
        s.section.toLowerCase().includes(q) ||
        `${s.batch}-${s.section}`.toLowerCase().includes(q)
      );
    });
  }, [filter, search, sections]);

  const columns: DataLedgerColumn<SectionPolicyRecord>[] = [
    {
      id: "batch",
      header: "Batch",
      accessor: (s) => s.batch,
      cell: (s) => (
        <span className="font-mono-tabular font-semibold">Batch {s.batch}</span>
      ),
    },
    {
      id: "section",
      header: "Section",
      accessor: (s) => s.section,
      cell: (s) =>
        s.section.includes("+") ? (
          <Badge tone="joint" mono>
            {s.section}
          </Badge>
        ) : (
          <span className="font-mono-tabular font-medium">{s.section}</span>
        ),
    },
    {
      id: "calendar_system",
      header: "Calendar",
      accessor: (s) => s.calendar_system,
      cell: (s) => (
        <span className="font-mono-tabular text-[12px] text-[var(--ink-secondary)]">
          {s.calendar_system === "trimester" ? "Tri-Semester" : "Bi-Semester"}
        </span>
      ),
    },
    {
      id: "student_count",
      header: "Students",
      align: "right",
      accessor: (s) => s.student_count ?? 0,
      cell: (s) => (
        <span className="font-mono-tabular">
          {s.student_count !== null ? s.student_count : "—"}
        </span>
      ),
    },
    {
      id: "weekend",
      header: "Weekend",
      accessor: (s) =>
        s.weekend_override_days ? s.weekend_override_days.join(" + ") : "Inherit",
      cell: (s) =>
        s.weekend_override_days ? (
          <div
            className="flex items-center gap-1.5"
            onClick={(e) => e.stopPropagation()}
          >
            <Badge tone="joint" mono>
              {s.weekend_override_days.map((d) => d.slice(0, 3)).join(" + ")}
            </Badge>
            <button
              type="button"
              title="Reset to Committee Weekend"
              aria-label={`Reset weekend override for ${s.batch}-${s.section}`}
              onClick={() => resetWeekendMutation.mutate(s)}
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            >
              <ArrowCounterClockwise size={12} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
            Inherit Committee Weekend
          </span>
        ),
    },
    ...(rulesLive
      ? [
          {
            id: "avoid_days",
            header: "Days Off & Avoided",
            accessor: (s: SectionPolicyRecord) =>
              [...(s.required_off_days ?? []), ...(s.avoid_days ?? [])].join(" "),
            cell: (s: SectionPolicyRecord) => (
              <span className="font-mono-tabular text-[12px] text-[var(--ink-secondary)]">
                {(s.required_off_days ?? []).length > 0 && (
                  <span className="font-semibold text-[var(--ink-primary)]">
                    {`${s.required_off_days!.map((d) => d.slice(0, 3)).join(", ")} off`}
                    {(s.avoid_days ?? []).length > 0 && " · "}
                  </span>
                )}
                {(s.avoid_days ?? []).length > 0
                  ? `${(s.avoid_days ?? []).map((d) => d.slice(0, 3)).join(", ")} · ${
                      s.avoid_day_rank ? `used ${ordinal(s.avoid_day_rank)}` : "used last"
                    }`
                  : (s.required_off_days ?? []).length > 0
                    ? ""
                    : "—"}
              </span>
            ),
          },
        ]
      : []),
    {
      id: "is_active",
      header: "Status",
      accessor: (s) => (s.is_active ? "Active" : "Inactive"),
      cell: (s) =>
        s.is_active ? (
          <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
            —
          </span>
        ) : (
          <Badge tone="neutral" mono>
            Inactive
          </Badge>
        ),
    },
  ];

  const bulkActions: BulkActionItem[] = [
    {
      id: "activate",
      label: "Activate",
      tone: "pine",
      disabled: bulkStatusMutation.isPending,
      onAction: (ids) => bulkStatusMutation.mutate({ ids, isActive: true }),
    },
    {
      id: "deactivate",
      label: "Deactivate",
      tone: "secondary",
      disabled: bulkStatusMutation.isPending,
      onAction: (ids) => bulkStatusMutation.mutate({ ids, isActive: false }),
    },
    ...(rulesLive
      ? [
          {
            id: "avoid-days",
            label: "Days to Avoid",
            tone: "secondary" as const,
            onAction: (ids: string[]) =>
              setAvoidDialog({ ids, days: ["Friday"], rank: "" }),
          },
        ]
      : []),
    {
      id: "delete",
      label: "Delete",
      tone: "destructive",
      disabled: deleteMutation.isPending,
      onAction: (ids) => setDeleteIds(ids),
    },
  ];

  const derivedCohorts = useMemo(() => {
    const active = (routinesQuery.data ?? []).filter((r) => r.is_active !== false);
    const byKey = new Map<
      string,
      { batch: string; section: string; semesters: Set<number>; count: number }
    >();
    for (const r of active) {
      const batch = r.batch.trim();
      const section = r.section.trim() || "A";
      const key = `${batch}|${section}`;
      let entry = byKey.get(key);
      if (!entry) {
        entry = { batch, section, semesters: new Set<number>(), count: 0 };
        byKey.set(key, entry);
      }
      entry.semesters.add(r.semester);
      entry.count += 1;
    }
    return Array.from(byKey.entries())
      .map(([key, e]) => ({
        key,
        batch: e.batch,
        section: e.section,
        semesters: Array.from(e.semesters).sort((a, b) => a - b),
        weeklySlotCount: e.count,
        isJoint: e.section.includes("+"),
      }))
      .sort(
        (a, b) =>
          a.batch.localeCompare(b.batch, undefined, { numeric: true }) ||
          a.section.localeCompare(b.section),
      );
  }, [routinesQuery.data]);

  const filteredLegacy = useMemo(() => {
    const q = search.trim().toLowerCase();
    return derivedCohorts.filter((c) => {
      if (legacyFilter === "joint" && !c.isJoint) return false;
      if (!q) return true;
      return (
        c.batch.toLowerCase().includes(q) ||
        c.section.toLowerCase().includes(q) ||
        `batch ${c.batch} ${c.section}`.toLowerCase().includes(q)
      );
    });
  }, [derivedCohorts, legacyFilter, search]);

  if (sectionsQuery.isLoading) {
    return <LedgerTableSkeleton rows={6} label="Checking section policy schema" />;
  }

  if (sectionsQuery.isError) {
    return (
      <LedgerErrorRecovery
        title="Could not load batches & section policies"
        message={
          sectionsQuery.error instanceof Error
            ? sectionsQuery.error.message
            : "Supabase section_policies query failed."
        }
        onRetry={() => void sectionsQuery.refetch()}
      />
    );
  }

  if (!isLiveSections) {
    return (
      <div className="space-y-4">
        <div
          role="status"
          data-testid="staged-batches-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 text-[12.5px] text-[var(--ink-secondary)]"
        >
          <div className="flex items-start gap-2.5">
            <LockSimple
              size={16}
              className="mt-0.5 shrink-0 text-[var(--ink-primary)]"
              aria-hidden="true"
            />
            <div>
              <strong className="font-semibold text-[var(--ink-primary)]">
                Read-Only Batch &amp; Section Reference · Derived From Active Published Routine
              </strong>
              <p className="mt-0.5 text-[12px]">
                Batch and section editing is not enabled on this environment. Entries
                below are derived read-only from published schedules.
              </p>
            </div>
          </div>
          <Badge tone="neutral" mono>
            Read-Only
          </Badge>
        </div>

        <AdminPageHeader
          title="Batches & Sections Reference"
          subtitle="Active student batches, single and joint (B+C) sections, semesters, and weekly slot totals derived from published schedules."
          count={derivedCohorts.length}
          countLabel="sections"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `All (${derivedCohorts.length})` },
                {
                  id: "joint",
                  label: `Joint B+C (${derivedCohorts.filter((c) => c.isJoint).length})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={legacyFilter === opt.id}
                onClick={() => setLegacyFilter(opt.id)}
                className={
                  legacyFilter === opt.id
                    ? "font-mono-tabular h-[34px] rounded-[var(--r-control)] border border-[var(--border-strong)] bg-[var(--bg-raised)] px-3 text-[12px] font-semibold text-[var(--ink-primary)] shadow-[inset_0_-2px_0_var(--accent-brand)]"
                    : "font-mono-tabular h-[34px] rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[12px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                }
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-[270px]">
            <MagnifyingGlass
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search batch or section... (/)"
              aria-label="Search derived cohorts"
              className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-8 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)]"
            />
          </div>
        </div>

        {routinesQuery.isLoading ? (
          <LedgerTableSkeleton rows={6} label="Loading derived batches" />
        ) : filteredLegacy.length === 0 ? (
          <LedgerEmptyState
            icon={<UsersFour size={20} aria-hidden="true" />}
            title="No active routine cohorts published yet"
            description="Publish or add slots in Routine Operations to see active batches and sections derived here."
          />
        ) : (
          <div className="ledger-card overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-semibold tracking-[0.04em] text-[var(--ink-muted)] uppercase">
                <tr>
                  <th className="px-4 py-2.5">Batch</th>
                  <th className="px-4 py-2.5">Section</th>
                  <th className="px-4 py-2.5">Semester</th>
                  <th className="px-4 py-2.5 text-right">Weekly Slots</th>
                  <th className="px-4 py-2.5 text-right">Matrix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                {filteredLegacy.map((cohort) => (
                  <tr key={cohort.key} className="hover:bg-[var(--surface-hover)]">
                    <td className="font-mono-tabular px-4 py-2.5 font-semibold text-[var(--ink-primary)]">
                      Batch {cohort.batch}
                    </td>
                    <td className="px-4 py-2.5">
                      {cohort.isJoint ? (
                        <Badge tone="joint" mono>
                          {cohort.section}
                        </Badge>
                      ) : (
                        <span className="font-mono-tabular text-[12.5px] font-medium text-[var(--ink-primary)]">
                          {cohort.section}
                        </span>
                      )}
                    </td>
                    <td className="font-mono-tabular px-4 py-2.5 text-[var(--ink-secondary)]">
                      {cohort.semesters.map((s) => `Sem ${s}`).join(", ")}
                    </td>
                    <td className="font-mono-tabular px-4 py-2.5 text-right font-semibold text-[var(--ink-primary)]">
                      {cohort.weeklySlotCount}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        to={`/admin/timetable/grid?lens=section&entity=${encodeURIComponent(cohort.key)}&from=batches`}
                        className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--accent-brand)] no-underline hover:underline whitespace-nowrap"
                      >
                        <span>Inspect in Matrix</span>
                        <ArrowRight size={12} aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5" data-testid="live-section-policies-page">
      <AdminPageHeader
        title="Batches & Sections"
        subtitle="Every batch and section with its calendar, semester number and days. Every other page reads them from here."
        count={sections.length}
        countLabel="sections"
        actions={
            <Button
              variant="primary"
              size="md"
              data-testid="add-section-policy-btn"
              onClick={() => openInspector("new")}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Add Section</span>
            </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="relative flex w-full max-w-[260px] items-center">
            <MagnifyingGlass
              size={15}
              className="pointer-events-none absolute left-3 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search batch or section (/)"
              aria-label="Search batches and sections"
              className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-9 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)]"
            />
          </div>

          <AnimatedTabs
            value={filter}
            onValueChange={setFilter}
            ariaLabel="Filter sections"
            idPrefix="sections-filter"
            variant="pill"
            tabs={[
              { value: "all", label: `All (${filterCounts.all})` },
              { value: "bi_semester", label: `Bi-Sem (${filterCounts.bi_semester})` },
              { value: "trimester", label: `Tri-Sem (${filterCounts.trimester})` },
              ...(rulesLive
                ? [{ value: "avoids" as const, label: `Avoids a Day (${filterCounts.avoids})` }]
                : []),
              { value: "overridden", label: `Custom Weekend (${filterCounts.overridden})` },
              { value: "joint", label: `Joint B+C (${filterCounts.joint})` },
            ]}
          />
        </div>
      </div>

      <MasterDetailShell
        detailOpen={selectedId !== null}
        onRequestClose={() => openInspector(null)}
        detailTitle={
          selectedId === "new"
            ? "Add Batch & Section"
            : selectedSection
              ? `Batch ${selectedSection.batch}-${selectedSection.section}`
              : "Section Details"
        }
        detailSubtitle="Calendar, semester number, headcount and days"
        master={
          sections.length === 0 ? (
            <LedgerEmptyState
              icon={<UsersFour size={20} aria-hidden="true" />}
              title="No batch or section policies configured yet"
              description="Add a section here, or import a distribution file in Course Assignments and add the sections it lists."
              actionLabel="Add Section"
              onAction={() => openInspector("new")}
            />
          ) : filteredLive.length === 0 ? (
            <LedgerFilterEmpty
              onReset={() => {
                setSearch("");
                setFilter("all");
              }}
            />
          ) : (
            <DataLedgerTable
              ariaLabel="Batches and section policies"
              data={filteredLive}
              columns={columns}
              getRowId={(s) => s.id}
              selectedRowId={selectedId}
              onRowClick={(s) => openInspector(s.id)}
              isInactiveRow={(s) => !s.is_active}
              bulkActions={bulkActions}
              renderRowActions={(s) => (
                <>
                  <button
                    type="button"
                    aria-label={`Edit ${s.batch}-${s.section}`}
                    onClick={() => openInspector(s.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-active)] hover:text-[var(--ink-primary)]"
                  >
                    <PencilSimple size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${s.batch}-${s.section}`}
                    onClick={() => setDeleteIds([s.id])}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--sem-conflict-ink)] hover:bg-[var(--sem-conflict-bg)]"
                  >
                    <Trash size={14} aria-hidden="true" />
                  </button>
                </>
              )}
            />
          )
        }
        detail={
          <form
            id="section-inspector-form"
            onSubmit={handleSubmit((vals) => {
              if (saveMutation.isPending) return;
              saveMutation.mutate(vals);
            })}
            className="flex flex-col gap-4"
            noValidate
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="section-batch"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Batch
                </label>
                <input
                  id="section-batch"
                  type="text"
                  placeholder="61"
                  {...register("batch")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] focus:border-[var(--accent-brand)]"
                />
                {errors.batch && (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    {errors.batch.message}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="section-code"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Section
                </label>
                <input
                  id="section-code"
                  type="text"
                  placeholder="A or B+C"
                  {...register("section")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] uppercase focus:border-[var(--accent-brand)]"
                />
                {errors.section && (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    {errors.section.message}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <span className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  Calendar System
                  <RuleBadge rule="RM-07" />
                </span>
                <Controller
                  name="calendar_system"
                  control={control}
                  render={({ field }) => (
                    <div
                      role="group"
                      aria-label="Calendar system"
                      className="inline-flex h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-surface)] p-0.5"
                    >
                      {(
                        [
                          { id: "bi_semester", label: "Bi-Semester" },
                          { id: "trimester", label: "Tri-Semester" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={field.value === opt.id}
                          onClick={() => field.onChange(opt.id)}
                          className={cn(
                            "flex-1 rounded-[5px] px-2.5 text-[12px] font-medium transition-colors",
                            field.value === opt.id
                              ? "bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                              : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                />
                {batchSize > 1 && rulesLive && (
                  <p className="text-[11.5px] text-[var(--ink-muted)]">
                    Applies to all {batchSize} sections of batch {watchedBatch.trim()}.
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="section-semester-number"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Semester Number
                </label>
                <input
                  id="section-semester-number"
                  type="number"
                  min={1}
                  max={12}
                  placeholder="e.g. 5"
                  {...register("semester_number")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] focus:border-[var(--accent-brand)]"
                />
                <p className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">
                  The same for every section of the batch. Shown in the routine file.
                </p>
                {errors.semester_number && (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    {errors.semester_number.message}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="section-student-count"
                    className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                  >
                    Student Headcount
                  </label>
                  <RuleBadge rule="RM-08" />
                </div>
                <input
                  id="section-student-count"
                  type="number"
                  min={1}
                  max={500}
                  placeholder="Optional"
                  {...register("student_count")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] focus:border-[var(--accent-brand)]"
                />
                {errors.student_count && (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    {errors.student_count.message}
                  </p>
                )}
              </div>
            </div>

            {/* Weekend Override with Checkbox Off = Gray */}
            <div
              className={cn(
                "flex flex-col gap-3 rounded-[var(--r-control)] border p-3.5 transition-colors",
                watchedHasOverride
                  ? "border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)]/35"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)]",
              )}
            >
              <label
                htmlFor="section-weekend-override-toggle"
                className="flex cursor-pointer items-center justify-between gap-3 text-[13px]"
              >
                <div>
                  <div className="font-medium text-[var(--ink-primary)]">
                    Override Committee Weekend <RuleBadge rule="SEC-01" />
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)]">
                    {watchedHasOverride
                      ? "Section uses an explicit 2-day consecutive weekend"
                      : "Inherit Committee Weekend (neutral baseline)"}
                  </div>
                </div>
                <Controller
                  name="has_weekend_override"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      id="section-weekend-override-toggle"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </label>

              {watchedHasOverride && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Consecutive 2-day weekend override"
                    {...register("weekend_pair_key")}
                    className="font-mono-tabular h-[36px] flex-1 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] focus:border-[var(--accent-brand)]"
                  >
                    {CONSECUTIVE_WEEKEND_PAIRS.map((pair) => {
                      const key = pairToKey(pair);
                      return (
                        <option key={key} value={key}>
                          {pair[0]} + {pair[1]}
                        </option>
                      );
                    })}
                  </select>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setValue("has_weekend_override", false, { shouldDirty: true });
                      setValue("weekend_pair_key", "Friday|Saturday", {
                        shouldDirty: true,
                      });
                    }}
                  >
                    <ArrowCounterClockwise size={12} aria-hidden="true" />
                    <span>Reset</span>
                  </Button>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2.5">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  Days Off (Required)
                  <RuleBadge rule="SEC-10" />
                </div>
                <p className="text-[11.5px] text-[var(--ink-muted)]">
                  {roomRulesLive ? "No classes on these days, ever." : ROOM_RULES_LOCKED_REASON}
                </p>
              </div>
              <Controller
                name="required_off_days"
                control={control}
                render={({ field }) => (
                  <DayChips
                    ariaLabel="Required days off"
                    value={field.value}
                    onChange={(days) => {
                      field.onChange(days);
                      // A day is either never used or only avoided, not both.
                      setValue(
                        "avoid_days",
                        watchedAvoidDays.filter((d) => !days.includes(d)),
                        { shouldDirty: true },
                      );
                    }}
                    disabled={!roomRulesLive}
                  />
                )}
              />
              {errors.required_off_days && (
                <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                  {errors.required_off_days.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2.5">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  Days to Avoid
                  <RuleBadge rule="SEC-08" />
                </div>
                <p className="text-[11.5px] text-[var(--ink-muted)]">
                  {rulesLive
                    ? "Kept free when possible. Used only when the classes cannot fit otherwise."
                    : COMMITTEE_RULES_LOCKED_REASON}
                </p>
              </div>
              <Controller
                name="avoid_days"
                control={control}
                render={({ field }) => (
                  <DayChips
                    ariaLabel="Days to avoid"
                    value={field.value}
                    onChange={(days) => {
                      field.onChange(days);
                      setValue(
                        "required_off_days",
                        watch("required_off_days").filter((d) => !days.includes(d)),
                        { shouldDirty: true },
                      );
                    }}
                    disabled={!rulesLive}
                  />
                )}
              />
              {watchedAvoidDays.length > 0 && (
                <AvoidOrderInput
                  id="section-avoid-rank"
                  disabled={!rulesLive}
                  {...register("avoid_day_rank")}
                />
              )}
              {(errors.avoid_days ?? errors.avoid_day_rank) && (
                <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                  {errors.avoid_days?.message ?? errors.avoid_day_rank?.message}
                </p>
              )}
            </div>

            <label
              htmlFor="section-is-active"
              className="flex cursor-pointer items-center justify-between gap-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-3 text-[13px]"
            >
              <div>
                <div className="font-medium text-[var(--ink-primary)]">
                  Active Cohort / Section
                </div>
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  Inactive sections are excluded from preflight &amp; solve
                </div>
              </div>
              <Controller
                name="is_active"
                control={control}
                render={({ field }) => (
                  <Switch
                    id="section-is-active"
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                )}
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="section-notes"
                className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
              >
                Notes
              </label>
              <textarea
                id="section-notes"
                rows={2}
                {...register("notes")}
                className="rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] p-2.5 text-[12.5px] focus:border-[var(--accent-brand)]"
              />
            </div>

            <StickyDirtyBar
              docked
              isDirty={isDirty}
              isSaving={saveMutation.isPending}
              formId="section-inspector-form"
              saveLabel={selectedId === "new" ? "Create Section" : "Save Section"}
              onDiscard={() => {
                if (selectedId === "new") {
                  setSelectedId(null);
                  reset(toFormValues(null));
                } else {
                  reset(toFormValues(selectedSection, semesterMap));
                }
              }}
            />
          </form>
        }
      />

      <ConfirmDialog
        open={pendingSelectId !== undefined}
        onOpenChange={(open) => {
          if (!open) setPendingSelectId(undefined);
        }}
        title="Discard unsaved section edits?"
        description="You have unsaved changes in the Section Inspector. Discard them?"
        confirmLabel="Discard Changes"
        tone="destructive"
        onConfirm={() => {
          const target = pendingSelectId ?? null;
          setPendingSelectId(undefined);
          setSelectedId(target);
          if (target === "new") {
            reset(toFormValues(null));
          } else if (target) {
            const rec = sections.find((s) => s.id === target) ?? null;
            reset(toFormValues(rec, semesterMap));
          } else {
            reset(toFormValues(null));
          }
        }}
      />

      <ConfirmDialog
        open={avoidDialog !== null}
        onOpenChange={(open) => {
          if (!open) setAvoidDialog(null);
        }}
        title={`Days to avoid for ${avoidDialog?.ids.length ?? 0} section(s)`}
        description="Replaces the days already set on the selected sections. Choose no day to clear them."
        confirmLabel="Save"
        isPending={avoidMutation.isPending || !isRank(avoidDialog?.rank ?? "")}
        onConfirm={() => {
          if (avoidDialog) avoidMutation.mutate(avoidDialog);
        }}
      >
        {avoidDialog && (
          <div className="flex flex-col gap-3">
            <DayChips
              ariaLabel="Days to avoid for the selected sections"
              value={avoidDialog.days}
              onChange={(days) => setAvoidDialog({ ...avoidDialog, days })}
            />
            <AvoidOrderInput
              id="bulk-avoid-rank"
              value={avoidDialog.rank}
              onChange={(e) =>
                setAvoidDialog({ ...avoidDialog, rank: e.target.value })
              }
            />
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteIds !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteIds(null);
        }}
        title={`Delete ${deleteIds?.length ?? 0} section policy(s)?`}
        description="Removes the selected batch/section policies."
        confirmLabel="Delete"
        tone="destructive"
        isPending={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteIds) deleteMutation.mutate(deleteIds);
        }}
      />
    </div>
  );
}

export const StagedBatchesReferencePage = ManageBatchesPage;
