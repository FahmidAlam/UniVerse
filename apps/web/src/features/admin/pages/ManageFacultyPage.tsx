import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight,
  CaretDown,
  ChalkboardTeacher,
  Info,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import {
  LedgerEmptyState,
  LedgerErrorRecovery,
  LedgerFilterEmpty,
  LedgerTableSkeleton,
  StagedFeatureNotice,
} from "@/components/ui/AsyncStates";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { Badge } from "@/components/ui/Badge";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  DataLedgerTable,
  HoverCopyButton,
  type BulkActionItem,
  type DataLedgerColumn,
} from "@/components/ui/DataLedgerTable";
import { MasterDetailShell } from "@/components/ui/MasterDetailShell";
import { StickyDirtyBar } from "@/components/ui/StickyDirtyBar";
import { Switch } from "@/components/ui/Switch";
import { useWorkspaceShortcuts } from "@/core/hooks/useWorkspaceShortcuts";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import {
  DaySlotMatrixPicker,
  type SlotMatrixEntry,
} from "@/features/admin/components/DaySlotMatrixPicker";
import {
  ACADEMIC_WEEK_DAYS,
  bulkSetFacultyActive,
  createFaculty,
  deleteFacultyRecords,
  evaluateR7FacultyPolicy,
  FACULTY_DESIGNATIONS,
  fetchFaculty,
  INSTITUTIONAL_DEPARTMENTS,
  isFacultyExtendedSchemaLive,
  isR7OffDayHardConflict,
  isR7OffDayOutsideBounds,
  updateFaculty,
  type FacultyEmploymentType,
  type FacultyPendingAvailabilityMode,
  type FacultyPreferredSlotsMode,
  type TimetableFacultyRecord,
} from "@/features/admin/services/facultyService";
import {
  fetchTimetableSettings,
  resolveEffectiveFridayJummahPeriod,
} from "@/features/admin/services/settingsService";
import { useAuth } from "@/features/auth/AuthProvider";
import { cn } from "@/lib/utils";

type FacultyFilter = "all" | "active" | "inactive" | "r7-advisory";

const slotEntrySchema = z.object({
  day: z.string(),
  period_idx: z.number().int().min(1).max(12).optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  priority: z.number().int().min(1).optional(),
});

const facultySchema = z.object({
  acronym: z
    .string()
    .trim()
    .min(2, "Acronym must be 2–10 characters.")
    .max(10, "Acronym must be 2–10 characters."),
  full_name: z.string().trim().max(120).optional(),
  dept: z.string().trim().max(40).optional(),
  designation: z.string().trim().max(60).optional(),
  off_days: z.array(z.string()),
  courses: z.array(z.string()),
  is_active: z.boolean(),
  employment_type: z.enum(["permanent", "adjunct", "contractual", "guest"]),
  allow_three_off_days: z.boolean(),
  is_sust_adjunct: z.boolean(),
  external_blocked_slots: z.array(slotEntrySchema),
  available_slots: z.array(slotEntrySchema),
  preferred_slots: z.array(slotEntrySchema),
  avoided_slots: z.array(slotEntrySchema),
  preferred_slots_mode: z.enum(["soft", "strict"]),
  pending_availability_mode: z.enum([
    "inherit",
    "strict_whitelist",
    "open_until_declared",
  ]),
});

type FacultyFormValues = z.infer<typeof facultySchema>;

function toFormValues(fac: TimetableFacultyRecord | null): FacultyFormValues {
  if (!fac) {
    return {
      acronym: "",
      full_name: "",
      dept: "CSE",
      designation: "Lecturer",
      off_days: ["Thursday", "Friday"],
      courses: [],
      is_active: true,
      employment_type: "permanent",
      allow_three_off_days: false,
      is_sust_adjunct: false,
      external_blocked_slots: [],
      available_slots: [],
      preferred_slots: [],
      avoided_slots: [],
      preferred_slots_mode: "soft",
      pending_availability_mode: "inherit",
    };
  }
  return {
    acronym: fac.acronym,
    full_name: fac.full_name ?? "",
    dept: fac.dept ?? "",
    designation: fac.designation ?? "",
    off_days: [...fac.off_days],
    courses: [...fac.courses],
    is_active: fac.is_active,
    employment_type: fac.employment_type ?? "permanent",
    allow_three_off_days: Boolean(fac.allow_three_off_days),
    is_sust_adjunct: Boolean(fac.is_sust_adjunct),
    external_blocked_slots: [...(fac.external_blocked_slots ?? [])],
    available_slots: [...(fac.available_slots ?? [])],
    preferred_slots: [...(fac.preferred_slots ?? [])],
    avoided_slots: [...(fac.avoided_slots ?? [])],
    preferred_slots_mode: fac.preferred_slots_mode ?? "soft",
    pending_availability_mode: fac.pending_availability_mode ?? "inherit",
  };
}

export function ManageFacultyPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FacultyFilter>(() =>
    searchParams.get("filter") === "r7" ? "r7-advisory" : "all",
  );
  const [availabilityOpen, setAvailabilityOpen] = useState(true);
  const [deptFilter, setDeptFilter] = useState<string>("all");

  useEffect(() => {
    if (searchParams.get("filter") === "r7") {
      setFilter("r7-advisory");
    }
  }, [searchParams]);
  const [courseInput, setCourseInput] = useState("");
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [pendingSelectId, setPendingSelectId] = useState<
    string | "new" | null | undefined
  >(undefined);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);

  const {
    data: faculty = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["admin-timetable-faculty", isDevPreview],
    queryFn: () => fetchFaculty(isDevPreview),
    retry: false,
  });

  const extendedLiveQuery = useQuery({
    queryKey: ["admin-faculty-extended-live", isDevPreview],
    queryFn: () => isFacultyExtendedSchemaLive(isDevPreview),
    retry: false,
  });
  const isExtendedLive = extendedLiveQuery.data ?? false;

  // Slot pickers mark the configured Jummah period, not a fixed one.
  const settingsQuery = useQuery({
    queryKey: ["admin-timetable-settings", isDevPreview],
    queryFn: () => fetchTimetableSettings(isDevPreview),
    retry: false,
  });
  const jummahPeriod = settingsQuery.data
    ? resolveEffectiveFridayJummahPeriod(settingsQuery.data)
    : undefined;
  const [showExternalPicker, setShowExternalPicker] = useState(false);
  const [showPreferredPicker, setShowPreferredPicker] = useState(false);
  const [showAvoidedPicker, setShowAvoidedPicker] = useState(false);

  const selectedFaculty = useMemo(
    () =>
      selectedId && selectedId !== "new"
        ? faculty.find((f) => f.id === selectedId) ?? null
        : null,
    [faculty, selectedId],
  );

  const form = useForm<FacultyFormValues>({
    resolver: zodResolver(facultySchema),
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

  const watchedOffDays = watch("off_days");
  const watchedCourses = watch("courses");
  const watchedEmploymentType = watch("employment_type");
  const watchedAllowThreeOffDays = watch("allow_three_off_days");
  const watchedExternalSlots = watch("external_blocked_slots");
  const watchedAvailableSlots = watch("available_slots");
  const watchedPreferredSlots = watch("preferred_slots");
  const watchedAvoidedSlots = watch("avoided_slots");
  const watchedPreferredSlotsMode = watch("preferred_slots_mode");
  const watchedPendingAvailabilityMode = watch("pending_availability_mode");

  const openInspector = (target: string | "new" | null) => {
    if (isDirty && target !== selectedId) {
      setPendingSelectId(target);
      return;
    }
    setSelectedId(target);
    setCourseInput("");
    if (target === "new") {
      reset(toFormValues(null));
      setShowExternalPicker(false);
      setShowPreferredPicker(false);
      setShowAvoidedPicker(false);
    } else if (target) {
      const rec = faculty.find((f) => f.id === target) ?? null;
      reset(toFormValues(rec));
      setShowExternalPicker((rec?.external_blocked_slots?.length ?? 0) > 0);
      setShowPreferredPicker(
        (rec?.preferred_slots?.length ?? 0) > 0 ||
          rec?.preferred_slots_mode === "strict",
      );
      setShowAvoidedPicker((rec?.avoided_slots?.length ?? 0) > 0);
    }
  };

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
    mutationFn: async (values: FacultyFormValues) => {
      const input = {
        acronym: values.acronym,
        full_name: values.full_name ?? null,
        dept: values.dept ?? null,
        designation: values.designation ?? null,
        off_days: values.off_days,
        courses: values.courses,
        is_active: values.is_active,
        employment_type: values.employment_type as FacultyEmploymentType,
        allow_three_off_days: values.allow_three_off_days,
        is_sust_adjunct: values.is_sust_adjunct,
        external_blocked_slots: values.external_blocked_slots as SlotMatrixEntry[],
        available_slots: values.available_slots as SlotMatrixEntry[],
        preferred_slots: values.preferred_slots as SlotMatrixEntry[],
        avoided_slots: values.avoided_slots as SlotMatrixEntry[],
        preferred_slots_mode:
          values.preferred_slots_mode as FacultyPreferredSlotsMode,
        pending_availability_mode:
          values.pending_availability_mode as FacultyPendingAvailabilityMode,
      };
      if (selectedId === "new" || !selectedId) {
        return createFaculty(input, isDevPreview);
      }
      return updateFaculty(selectedId, input, isDevPreview);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<TimetableFacultyRecord[]>(
        ["admin-timetable-faculty", isDevPreview],
        (prev) => {
          if (!prev) return [saved];
          const idx = prev.findIndex((f) => f.id === saved.id);
          if (idx === -1) {
            return [...prev, saved].sort((a, b) =>
              a.acronym.localeCompare(b.acronym),
            );
          }
          const next = [...prev];
          next[idx] = saved;
          return next.sort((a, b) => a.acronym.localeCompare(b.acronym));
        },
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-faculty"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      setSelectedId(saved.id);
      reset(toFormValues(saved));
      toast.success(`Saved faculty profile ${saved.acronym}`);
    },
    onError: (err) => {
      toast.error("Could not save faculty profile", {
        description:
          err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({ ids, isActive }: { ids: string[]; isActive: boolean }) =>
      bulkSetFacultyActive(ids, isActive, isDevPreview),
    onSuccess: (_, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-faculty"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      toast.success(
        `${vars.ids.length} faculty record${vars.ids.length > 1 ? "s" : ""} marked ${vars.isActive ? "active" : "inactive"}`,
      );
    },
    onError: (err) => {
      toast.error("Bulk update failed", {
        description: err instanceof Error ? err.message : "Update failed.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (ids: string[]) => deleteFacultyRecords(ids, isDevPreview),
    onSuccess: (_, ids) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-faculty"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      if (selectedId && ids.includes(selectedId)) {
        setSelectedId(null);
        reset(toFormValues(null));
      }
      setDeleteIds(null);
      toast.success(
        `Removed ${ids.length} faculty profile${ids.length > 1 ? "s" : ""}`,
      );
    },
    onError: (err) => {
      toast.error("Could not delete faculty profiles", {
        description: err instanceof Error ? err.message : "Delete failed.",
      });
    },
  });

  const deptOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of faculty) {
      const d = f.dept?.trim() || "Unspecified";
      counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [faculty]);

  const filterCounts = useMemo(() => {
    const active = faculty.filter((f) => f.is_active).length;
    const inactive = faculty.filter((f) => !f.is_active).length;
    const r7 = faculty.filter(
      (f) => f.is_active && !evaluateR7FacultyPolicy(f).valid,
    ).length;
    return {
      all: faculty.length,
      active,
      inactive,
      r7,
    };
  }, [faculty]);

  const filteredFaculty = useMemo(() => {
    const q = search.trim().toLowerCase();
    return faculty.filter((f) => {
      if (filter === "active" && !f.is_active) return false;
      if (filter === "inactive" && f.is_active) return false;
      if (
        filter === "r7-advisory" &&
        (!f.is_active || evaluateR7FacultyPolicy(f).valid)
      ) {
        return false;
      }
      if (deptFilter !== "all") {
        const d = f.dept?.trim() || "Unspecified";
        if (d !== deptFilter) return false;
      }
      if (!q) return true;
      return (
        f.acronym.toLowerCase().includes(q) ||
        (f.full_name?.toLowerCase().includes(q) ?? false) ||
        (f.dept?.toLowerCase().includes(q) ?? false) ||
        f.courses.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [deptFilter, faculty, filter, search]);

  const addCourseTag = () => {
    const cleaned = courseInput.trim().toUpperCase();
    if (!cleaned) return;
    if (!watchedCourses.includes(cleaned)) {
      setValue("courses", [...watchedCourses, cleaned], { shouldDirty: true });
    }
    setCourseInput("");
  };

  const toggleOffDay = (day: string) => {
    const exists = watchedOffDays.includes(day);
    const next = exists
      ? watchedOffDays.filter((d) => d !== day)
      : ACADEMIC_WEEK_DAYS.filter(
          (d) => d === day || watchedOffDays.includes(d),
        );
    setValue("off_days", [...next], { shouldDirty: true });
  };

  const columns: DataLedgerColumn<TimetableFacultyRecord>[] = [
    {
      id: "acronym",
      header: "Acronym",
      accessor: (f) => f.acronym,
      cell: (f) => (
        <div className="flex items-center gap-1.5">
          <span className="font-mono-tabular font-semibold whitespace-nowrap">
            {f.acronym}
          </span>
          <HoverCopyButton value={f.acronym} label="faculty acronym" />
        </div>
      ),
    },
    {
      id: "full_name",
      header: "Name & Designation",
      accessor: (f) => f.full_name ?? "",
      cell: (f) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-medium">
              {f.full_name ?? "Unnamed Instructor"}
            </span>
            {f.employment_type === "contractual" && (
              <Badge tone="joint" mono>
                Contractual
              </Badge>
            )}
            {f.employment_type === "guest" && (
              <Badge tone="neutral" mono>
                Guest
              </Badge>
            )}
            {f.is_sust_adjunct && (
              <Badge tone="lab" mono>
                SUST
              </Badge>
            )}
            {f.preferred_slots_mode === "strict" &&
              (f.preferred_slots?.length ?? 0) > 0 && (
                <Badge tone="theory" mono>
                  Strict {f.preferred_slots?.length}s
                </Badge>
              )}
          </div>
          {f.designation && (
            <div className="truncate text-[11.5px] text-[var(--ink-muted)]">
              {f.designation}
            </div>
          )}
        </div>
      ),
    },
    {
      id: "dept",
      header: "Dept",
      accessor: (f) => f.dept ?? "",
      cell: (f) => (
        <span className="font-mono-tabular text-[12.5px]">
          {f.dept ?? "—"}
        </span>
      ),
    },
    {
      id: "off_days",
      header: "Weekly Off-Days",
      accessor: (f) => f.off_days.length,
      cell: (f) => {
        const evalPolicy = evaluateR7FacultyPolicy(f);
        const hardConflict = isR7OffDayHardConflict(f);
        const hybridAuto = Boolean(evalPolicy.hybridAutoResolve);
        const offSet = new Set(f.off_days);
        return (
          <div className="flex flex-wrap items-center gap-2">
            <div
              data-testid="faculty-offday-strip"
              role="img"
              aria-label={
                f.off_days.length > 0
                  ? `Off-days: ${f.off_days.join(", ")}`
                  : "No declared off-days (solver assigns them)"
              }
              className={cn(
                "inline-flex items-center gap-0.5 rounded-[5px] p-0.5",
                hardConflict
                  ? "border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)]/40"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-surface)]",
              )}
            >
              {ACADEMIC_WEEK_DAYS.map((day) => {
                const isOff = offSet.has(day);
                return (
                  <span
                    key={day}
                    title={`${day}: ${isOff ? "Off-day" : "Available"}`}
                    className={cn(
                      "font-mono-tabular inline-flex h-[18px] w-[18px] items-center justify-center rounded-[3px] border text-[10px] font-semibold",
                      isOff
                        ? hardConflict
                          ? "border-[var(--sem-conflict-bar)]/45 bg-[var(--sem-conflict-bg)] text-[var(--sem-conflict-ink)]"
                          : "border-[var(--accent-brand)]/35 bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                        : "border-transparent bg-[var(--bg-surface)] text-[var(--ink-muted)]",
                    )}
                  >
                    {day.charAt(0)}
                  </span>
                );
              })}
            </div>
            {hardConflict ? (
              <span
                title={evalPolicy.message}
                className="font-mono-tabular text-[11px] font-medium text-[var(--sem-conflict-ink)]">
                {f.off_days.length} off-days
              </span>
            ) : hybridAuto ? (
              <span
                title={evalPolicy.message}
                className="font-mono-tabular rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-secondary)]"
              >
                Hybrid ({f.off_days.length}/2)
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "courses",
      header: "Courses",
      align: "right",
      accessor: (f) => f.courses.length,
      cell: (f) => <span className="font-mono-tabular">{f.courses.length}</span>,
    },
    {
      id: "is_active",
      header: "Status",
      accessor: (f) => (f.is_active ? "Active" : "Inactive"),
      cell: (f) =>
        f.is_active ? (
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
    {
      id: "delete",
      label: "Delete",
      tone: "destructive",
      disabled: deleteMutation.isPending,
      onAction: (ids) => setDeleteIds(ids),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <AdminPageHeader
        title="Faculty & Off-Day Bounds"
        subtitle="Maintain instructor acronyms, designations, weekly off-day policies, and active teaching availability."
        count={faculty.length}
        countLabel="faculty"
        actions={
          <Button
            variant="primary"
            size="md"
            onClick={() => openInspector("new")}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Add Faculty</span>
          </Button>
        }
      />

      {isDevPreview && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-[var(--r-card)] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] px-4 py-2.5 text-[12.5px] text-[var(--accent-brand)]"
        >
          <Info size={16} className="shrink-0" aria-hidden="true" />
          <span>
            Illustrative preview — disconnected from live Supabase &amp; FastAPI
            backends. Edits remain local to this browser session.
          </span>
        </div>
      )}

      {/* Collapsible Weekly Faculty Availability Strip (Sun-Sat) */}
      {faculty.length > 0 && (
        <section
          data-testid="faculty-weekly-availability-strip"
          className="ledger-card overflow-hidden"
        >
          <button
            type="button"
            onClick={() => setAvailabilityOpen((v) => !v)}
            aria-expanded={availabilityOpen}
            className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-[12px] font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
          >
            <span>
              Weekly Active Faculty Availability (
              {faculty.filter((f) => f.is_active).length} active)
            </span>
            <CaretDown
              size={13}
              aria-hidden="true"
              className={cn(
                "text-[var(--ink-muted)] transition-transform",
                !availabilityOpen && "-rotate-90",
              )}
            />
          </button>
          {availabilityOpen && (
            <div className="grid grid-cols-4 gap-px border-t border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-7">
              {ACADEMIC_WEEK_DAYS.map((day) => {
                const activeFac = faculty.filter((f) => f.is_active);
                const avail = activeFac.filter(
                  (f) => !f.off_days.includes(day),
                ).length;
                return (
                  <div
                    key={day}
                    className="flex flex-col items-center justify-center bg-[var(--bg-elevated)] px-2 py-2"
                  >
                    <span className="font-mono-tabular text-[10.5px] font-semibold text-[var(--ink-muted)] uppercase">
                      {day.slice(0, 3)}
                    </span>
                    <span className="font-mono-tabular text-[13.5px] font-semibold text-[var(--ink-primary)]">
                      {avail}
                      <span className="text-[11px] font-normal text-[var(--ink-muted)]">
                        /{activeFac.length}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Uniform 36px Schema-Backed Toolbar (No non-DB Permanent chip) */}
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
              placeholder="Search faculty or course (/)"
              aria-label="Search faculty"
              className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-9 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)]"
            />
          </div>

          <AnimatedTabs<FacultyFilter>
            value={filter}
            onValueChange={setFilter}
            ariaLabel="Filter faculty roster"
            idPrefix="faculty-filter"
            variant="pill"
            tabs={[
              { value: "all", label: `All (${filterCounts.all})` },
              { value: "active", label: `Active (${filterCounts.active})` },
              { value: "inactive", label: `Inactive (${filterCounts.inactive})` },
              {
                value: "r7-advisory",
                label: `Off-Day Advisory (${filterCounts.r7})`,
              },
            ]}
          />

          <select
            aria-label="Filter by department"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="h-[36px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
          >
            <option value="all">All Depts ({faculty.length})</option>
            {deptOptions.map(([dept, count]) => (
              <option key={dept} value={dept}>
                {dept} ({count})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Master-Detail Workspace */}
      <MasterDetailShell
        detailOpen={selectedId !== null}
        onRequestClose={() => openInspector(null)}
        detailTitle={
          selectedId === "new"
            ? "Add Faculty Profile"
            : selectedFaculty
              ? `Edit ${selectedFaculty.acronym}`
              : "Faculty Details"
        }
        detailSubtitle="Faculty profile attributes & weekly off-day bounds"
        master={
          isLoading ? (
            <LedgerTableSkeleton label="Loading faculty roster" />
          ) : isError ? (
            <LedgerErrorRecovery
              title="Could not load faculty roster"
              message={
                error instanceof Error
                  ? error.message
                  : "Failed to read faculty from Supabase."
              }
              onRetry={() => void refetch()}
            />
          ) : faculty.length === 0 ? (
            <LedgerEmptyState
              icon={<ChalkboardTeacher size={20} aria-hidden="true" />}
              title="No faculty profiles configured yet"
              description="Add instructor acronyms, departments, designations, and weekly off-days prior to routine generation."
              actionLabel="Add First Faculty"
              onAction={() => openInspector("new")}
            />
          ) : filteredFaculty.length === 0 ? (
            <LedgerFilterEmpty
              onReset={() => {
                setSearch("");
                setFilter("all");
                setDeptFilter("all");
              }}
            />
          ) : (
            <DataLedgerTable
              ariaLabel="Faculty roster"
              data={filteredFaculty}
              columns={columns}
              getRowId={(f) => f.id}
              selectedRowId={selectedId}
              onRowClick={(f) => openInspector(f.id)}
              isInactiveRow={(f) => !f.is_active}
              bulkActions={bulkActions}
              renderRowActions={(f) => (
                <>
                  <button
                    type="button"
                    aria-label={`Edit ${f.acronym}`}
                    onClick={() => openInspector(f.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-active)] hover:text-[var(--ink-primary)]"
                  >
                    <PencilSimple size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${f.acronym}`}
                    onClick={() => setDeleteIds([f.id])}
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
            id="faculty-inspector-form"
            onSubmit={handleSubmit((vals) => {
              if (saveMutation.isPending) return;
              saveMutation.mutate(vals);
            })}
            className="flex flex-col gap-4"
            noValidate
          >
            {selectedId && selectedId !== "new" && selectedFaculty && (
              <div className="flex items-center justify-between gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2">
                <span className="font-mono-tabular text-[12px] text-[var(--ink-secondary)]">
                  Inspect weekly teaching slots
                </span>
                <Link
                  to={`/admin/timetable/grid?lens=faculty&entity=${encodeURIComponent(selectedFaculty.acronym)}&from=faculty`}
                  data-testid="view-faculty-schedule-link"
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--accent-brand)] no-underline hover:underline"
                >
                  <span>View Teaching Schedule</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            )}

            {saveMutation.isError && (
              <div
                role="alert"
                className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2.5 text-[12.5px] text-[var(--sem-conflict-ink)]"
              >
                {saveMutation.error instanceof Error
                  ? saveMutation.error.message
                  : "Save failed."}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[120px_minmax(0,1fr)]">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="faculty-acronym"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Acronym
                </label>
                <input
                  id="faculty-acronym"
                  type="text"
                  placeholder="EBH"
                  aria-invalid={Boolean(errors.acronym)}
                  {...register("acronym")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] uppercase focus:border-[var(--accent-brand)]"
                />
                {errors.acronym && (
                  <p className="text-[12px] font-medium text-[var(--sem-conflict-ink)]">
                    {errors.acronym.message}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="faculty-name"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Full Name
                </label>
                <input
                  id="faculty-name"
                  type="text"
                  placeholder="Instructor full name"
                  {...register("full_name")}
                  className="h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="faculty-dept"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Department
                </label>
                <input
                  id="faculty-dept"
                  list="faculty-dept-list"
                  placeholder="CSE"
                  {...register("dept")}
                  className="h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
                />
                <datalist id="faculty-dept-list">
                  {INSTITUTIONAL_DEPARTMENTS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="faculty-designation"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Designation
                </label>
                <input
                  id="faculty-designation"
                  list="faculty-designation-list"
                  placeholder="Assistant Professor"
                  {...register("designation")}
                  className="h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
                />
                <datalist id="faculty-designation-list">
                  {FACULTY_DESIGNATIONS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Off-Day Bounds */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  {watchedEmploymentType === "permanent"
                    ? "Permanent Weekly Off-Days"
                    : "Weekly Off-Days (Hard Exclusion)"}
                  <RuleBadge rule="FAC-04" />
                </span>
                <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
                  {watchedOffDays.length} selected
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {ACADEMIC_WEEK_DAYS.map((day) => {
                  const selected = watchedOffDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleOffDay(day)}
                      className={cn(
                        "h-[34px] rounded-[var(--r-control)] border px-2.5 text-[12px] font-medium transition-colors",
                        selected
                          ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                          : "border-[var(--border-control)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]",
                      )}
                    >
                      {day.slice(0, 3)}
                    </button>
                  );
                })}
              </div>

              {watchedEmploymentType === "permanent" && (() => {
                  const isHard = isR7OffDayHardConflict({
                    employment_type: watchedEmploymentType,
                    off_days: watchedOffDays,
                    allow_three_off_days: watchedAllowThreeOffDays,
                  });
                  if (!isHard && !isR7OffDayOutsideBounds(watchedOffDays)) {
                    return null;
                  }
                  return isHard ? (
                    <div
                      role="status"
                      data-testid="r7-offday-advisory"
                      className="flex items-start gap-2 rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2 text-[12px] text-[var(--sem-conflict-ink)]"
                    >
                      <WarningCircle
                        size={15}
                        className="mt-0.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        {watchedOffDays.length === 3
                          ? "3 off-days selected without authorization. Enable \"Authorize 3 Weekly Off-Days\" below or choose 2 days."
                          : `Permanent faculty cannot exceed 3 off-days (${watchedOffDays.length} selected).`}
                      </span>
                    </div>
                  ) : (
                    <div
                      role="status"
                      data-testid="r7-offday-advisory"
                      className="flex items-start gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--ink-secondary)]"
                    >
                      <Info
                        size={15}
                        className="mt-0.5 shrink-0 text-[var(--accent-brand)]"
                        aria-hidden="true"
                      />
                      <span>
                        Hybrid: Solver will assign remaining off-day(s) ({watchedOffDays.length} of 2 declared).
                      </span>
                    </div>
                  );
                })()}
            </div>

            {/* Courses Array Tag Editor */}
            <div className="flex flex-col gap-2">
              <label
                htmlFor="faculty-course-input"
                className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
              >
                Associated Course Codes
              </label>
              <div className="flex gap-2">
                <input
                  id="faculty-course-input"
                  type="text"
                  value={courseInput}
                  onChange={(e) => setCourseInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCourseTag();
                    }
                  }}
                  placeholder="e.g. CSE-3101"
                  className="font-mono-tabular h-[36px] flex-1 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] uppercase focus:border-[var(--accent-brand)]"
                />
                <Button variant="secondary" size="md" onClick={addCourseTag}>
                  Add
                </Button>
              </div>
              {watchedCourses.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {watchedCourses.map((code) => (
                    <span
                      key={code}
                      className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono-tabular text-[12px] text-[var(--ink-primary)]"
                    >
                      <span>{code}</span>
                      <button
                        type="button"
                        aria-label={`Remove course ${code}`}
                        onClick={() =>
                          setValue(
                            "courses",
                            watchedCourses.filter((c) => c !== code),
                            { shouldDirty: true },
                          )
                        }
                        className="text-[var(--ink-muted)] hover:text-[var(--sem-conflict-ink)]"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <label
              htmlFor="faculty-is-active"
              className="flex cursor-pointer items-center justify-between gap-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-3 text-[13px]"
            >
              <div>
                <div className="font-medium text-[var(--ink-primary)]">
                  Active Teaching Status
                </div>
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  Inactive faculty are retained without solver assignment
                </div>
              </div>
              <Controller
                name="is_active"
                control={control}
                render={({ field }) => (
                  <Switch
                    id="faculty-is-active"
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                )}
              />
            </label>

            {isExtendedLive ? (
              <div className="flex flex-col gap-3">
                {/* Employment Type Segmented Control */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                    Appointment Category
                  </span>
                  <Controller
                    name="employment_type"
                    control={control}
                    render={({ field }) => (
                      <div
                        role="group"
                        aria-label="Faculty employment category"
                        className="grid grid-cols-2 gap-0.5 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-surface)] p-0.5 sm:grid-cols-4"
                      >
                        {(
                          [
                            { id: "permanent", label: "Permanent" },
                            { id: "adjunct", label: "Adjunct" },
                            { id: "contractual", label: "Contractual" },
                            { id: "guest", label: "Guest / Ext" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`faculty-category-${opt.id}`}
                            aria-pressed={field.value === opt.id}
                            onClick={() => field.onChange(opt.id)}
                            className={cn(
                              "h-[30px] rounded-[5px] px-2 text-[11.5px] font-medium transition-colors",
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
                </div>

                {watchedEmploymentType === "permanent" && (
                  <div className="flex flex-col gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                    <label
                      htmlFor="faculty-allow-three-off"
                      className="flex cursor-pointer items-center justify-between gap-3 text-[12.5px]"
                    >
                      <div>
                        <div className="font-medium text-[var(--ink-primary)]">
                          Authorize 3 Weekly Off-Days{" "}
                          <RuleBadge rule="FAC-04" />
                        </div>
                        <div className="text-[11.5px] text-[var(--ink-muted)]">
                          {evaluateR7FacultyPolicy({
                            employment_type: "permanent",
                            off_days: watchedOffDays,
                            allow_three_off_days: watchedAllowThreeOffDays,
                          }).message}
                        </div>
                      </div>
                      <Controller
                        name="allow_three_off_days"
                        control={control}
                        render={({ field }) => (
                          <Switch
                            id="faculty-allow-three-off"
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        )}
                      />
                    </label>
                  </div>
                )}

                {watchedEmploymentType === "adjunct" && (
                  <div className="space-y-2">
                    <div
                      data-testid="faculty-adjunct-r6-info"
                      className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12px]"
                    >
                      <div className="font-medium text-[var(--ink-primary)]">
                        Adjunct Weekly Day-Spread <RuleBadge rule="FAC-03" />
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                        Applies automatically to all adjunct faculty by distinct assigned
                        courses: 2 courses → within 2 working days, 3 courses → 3–4 days,
                        4+ courses → 4–5 days.
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <label
                        htmlFor="faculty-is-sust"
                        className="flex cursor-pointer items-center justify-between gap-3 text-[12.5px]"
                      >
                        <div>
                          <div className="font-medium text-[var(--ink-primary)]">
                            SUST Adjunct Compactness{" "}
                            <RuleBadge rule="FAC-06" />
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-muted)]">
                            Applies only to traveling SUST adjuncts: prefer all daily classes
                            either before or after the break, with at most 2-slot daily gaps.
                          </div>
                        </div>
                        <Controller
                          name="is_sust_adjunct"
                          control={control}
                          render={({ field }) => (
                            <Switch
                              id="faculty-is-sust"
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          )}
                        />
                      </label>
                    </div>
                  </div>
                )}

                {watchedEmploymentType === "contractual" && (
                  <div
                    data-testid="faculty-contractual-info"
                    className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12px]"
                  >
                    <div className="font-medium text-[var(--ink-primary)]">
                      Contractual Faculty Scheduling{" "}
                      <RuleBadge rule="FAC-08" />
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                      Honors declared OFF days, Booked / Busy slot exclusions,
                      and optional Preferred or Avoided slot rules without the
                      permanent off-day count or the guest empty-availability
                      block.
                    </div>
                  </div>
                )}

                {watchedEmploymentType === "guest" && (
                  <div className="space-y-2.5">
                    <div className="flex flex-col gap-1.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <label
                        htmlFor="faculty-pending-availability-mode"
                        className="text-[12px] font-semibold text-[var(--ink-primary)]"
                      >
                        When Available Slots Are Empty (Pending External Schedule)
                      </label>
                      <Controller
                        name="pending_availability_mode"
                        control={control}
                        render={({ field }) => (
                          <select
                            id="faculty-pending-availability-mode"
                            data-testid="faculty-pending-availability-mode"
                            value={field.value}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value as FacultyPendingAvailabilityMode,
                              )
                            }
                            className="h-[34px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
                          >
                            <option value="inherit">
                              Inherit Global Default (Timetable Settings)
                            </option>
                            <option value="strict_whitelist">
                              Strict Whitelist Only (Block If Empty)
                            </option>
                            <option value="open_until_declared">
                              Open Until Declared (Allow Solve Before Slots Filled)
                            </option>
                          </select>
                        )}
                      />
                    </div>

                    <DaySlotMatrixPicker
                      jummahPeriod={jummahPeriod}
                      testId="faculty-guest-available-slots"
                      label="Guest Declared Available Slots"
                      ruleId="FAC-02"
                      description="Select approved teaching slots once provided by the external department."
                      disabledDays={watchedOffDays}
                      value={watchedAvailableSlots}
                      onChange={(next) =>
                        setValue("available_slots", next, { shouldDirty: true })
                      }
                      tone="lab"
                    />
                    {watchedAvailableSlots.length === 0 &&
                      (watchedPendingAvailabilityMode === "open_until_declared" ? (
                        <div
                          role="status"
                          className="flex items-start gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--ink-secondary)]"
                        >
                          <Info size={15} className="mt-0.5 shrink-0 text-[var(--accent-brand)]" aria-hidden="true" />
                          <span>
                            Open Until Declared: this external instructor can be scheduled on non-off, non-booked slots until their specific window is filled in.
                          </span>
                        </div>
                      ) : (
                        <div
                          role="status"
                          className="flex items-start gap-2 rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2 text-[12px] text-[var(--sem-conflict-ink)]"
                        >
                          <WarningCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                          <span>
                            Blocked (Strict Whitelist): Guest faculty with 0 available slots cannot be scheduled unless switched to Open Until Declared.
                          </span>
                        </div>
                      ))}
                  </div>
                )}

                {/* Universal Per-Faculty Booked, Preferred (Soft/Strict) & Avoided Slots (All Categories) */}
                <div className="space-y-2">
                  <label
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-3 rounded-[var(--r-control)] border px-3 py-2 text-[12.5px] transition-colors",
                      showExternalPicker || watchedExternalSlots.length > 0
                        ? "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)]/40 text-[var(--ink-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-muted)]",
                    )}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      Booked / Busy Slots — Hard Exclusion ({watchedExternalSlots.length})
                      <RuleBadge rule="FAC-01" />
                    </span>
                    <input
                      type="checkbox"
                      data-testid="toggle-faculty-booked-slots"
                      checked={showExternalPicker || watchedExternalSlots.length > 0}
                      onChange={(e) => setShowExternalPicker(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--accent-brand)]"
                    />
                  </label>
                  {(showExternalPicker || watchedExternalSlots.length > 0) && (
                    <DaySlotMatrixPicker
                      jummahPeriod={jummahPeriod}
                      testId="faculty-external-blocked-slots"
                      label="Booked / Busy Slots (Hard Exclusion)"
                      ruleId="FAC-01"
                      description="Click cells, day headers (e.g. Sat 1–7), or add a time range (e.g. Mon 13:10–16:10). Solver never places classes here."
                      disabledDays={watchedOffDays}
                      allowTimeRange
                      value={watchedExternalSlots}
                      onChange={(next) =>
                        setValue("external_blocked_slots", next, { shouldDirty: true })
                      }
                      tone="conflict"
                    />
                  )}

                  <label
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-3 rounded-[var(--r-control)] border px-3 py-2 text-[12.5px] transition-colors",
                      showPreferredPicker ||
                        watchedPreferredSlots.length > 0 ||
                        watchedPreferredSlotsMode === "strict"
                        ? "border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)]/50 text-[var(--ink-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-muted)]",
                    )}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      {`Preferred Teaching Slots (${watchedPreferredSlots.length}${
                        watchedPreferredSlotsMode === "strict" ? " · Strict Only" : ""
                      })`}
                      <RuleBadge rule="FAC-05" />
                    </span>
                    <input
                      type="checkbox"
                      data-testid="toggle-faculty-preferred-slots"
                      checked={
                        showPreferredPicker ||
                        watchedPreferredSlots.length > 0 ||
                        watchedPreferredSlotsMode === "strict"
                      }
                      onChange={(e) => setShowPreferredPicker(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--accent-brand)]"
                    />
                  </label>
                  {(showPreferredPicker ||
                    watchedPreferredSlots.length > 0 ||
                    watchedPreferredSlotsMode === "strict") && (
                    <div className="space-y-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex flex-wrap items-center gap-2 text-[11.5px] font-semibold text-[var(--ink-primary)]">
                          Preferred Slot Enforcement Mode
                          <RuleBadge rule="FAC-05" />
                        </span>
                        <Controller
                          name="preferred_slots_mode"
                          control={control}
                          render={({ field }) => (
                            <div
                              role="group"
                              aria-label="Preferred slot enforcement mode"
                              className="inline-flex h-[30px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-surface)] p-0.5"
                            >
                              {(
                                [
                                  { id: "soft", label: "Soft Preference" },
                                  { id: "strict", label: "Strict / Exclusive Window" },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  data-testid={`preferred-mode-${opt.id}`}
                                  aria-pressed={field.value === opt.id}
                                  onClick={() => field.onChange(opt.id)}
                                  className={cn(
                                    "rounded-[4px] px-2 text-[11px] font-medium transition-colors",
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
                      </div>

                      <DaySlotMatrixPicker
                        jummahPeriod={jummahPeriod}
                        testId="faculty-preferred-slots"
                        label={
                          watchedPreferredSlotsMode === "strict"
                            ? "Strict Exclusive Teaching Window (Only These Slots)"
                            : "Preferred Teaching Windows (Soft)"
                        }
                        ruleId="FAC-05"
                        description={
                          watchedPreferredSlotsMode === "strict"
                            ? "Hard constraint: all classes for this instructor will be placed strictly inside the selected slots."
                            : "Soft objective preference: solver prioritizes these slots while preserving feasibility."
                        }
                        disabledDays={watchedOffDays}
                        value={watchedPreferredSlots}
                        onChange={(next) =>
                          setValue("preferred_slots", next, { shouldDirty: true })
                        }
                        tone={watchedPreferredSlotsMode === "strict" ? "lab" : "brand"}
                      />
                    </div>
                  )}

                  <label
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-3 rounded-[var(--r-control)] border px-3 py-2 text-[12.5px] transition-colors",
                      showAvoidedPicker || watchedAvoidedSlots.length > 0
                        ? "border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)]/40 text-[var(--ink-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-muted)]",
                    )}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      Avoided Slots — Soft Negative Preference ({watchedAvoidedSlots.length})
                      <RuleBadge rule="FAC-05" />
                    </span>
                    <input
                      type="checkbox"
                      data-testid="toggle-faculty-avoided-slots"
                      checked={showAvoidedPicker || watchedAvoidedSlots.length > 0}
                      onChange={(e) => setShowAvoidedPicker(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--accent-brand)]"
                    />
                  </label>
                  {(showAvoidedPicker || watchedAvoidedSlots.length > 0) && (
                    <DaySlotMatrixPicker
                      jummahPeriod={jummahPeriod}
                      testId="faculty-avoided-slots"
                      label="Avoided Slots (Soft Negative Preference)"
                      ruleId="FAC-05"
                      description="Click a column header (e.g. P1) to avoid that slot across all active days without causing hard infeasibility."
                      disabledDays={watchedOffDays}
                      value={watchedAvoidedSlots}
                      onChange={(next) =>
                        setValue("avoided_slots", next, { shouldDirty: true })
                      }
                      tone="joint"
                    />
                  )}
                </div>
              </div>
            ) : (
              <StagedFeatureNotice
                title="Extended Faculty Scheduling Preferences"
                description="External service blocks, guest 2-day teaching windows, preferred slots, and half-day compactness preferences are not enabled on this environment."
              />
            )}

            <StickyDirtyBar
              docked
              isDirty={isDirty}
              isSaving={saveMutation.isPending}
              formId="faculty-inspector-form"
              saveLabel={
                selectedId === "new" ? "Create Faculty" : "Save Faculty"
              }
              onDiscard={() => {
                if (selectedId === "new") {
                  setSelectedId(null);
                  reset(toFormValues(null));
                } else {
                  reset(toFormValues(selectedFaculty));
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
        title="Discard unsaved faculty edits?"
        description="You have unsaved changes in the Faculty Inspector. Discard them before switching or closing?"
        confirmLabel="Discard Changes"
        tone="destructive"
        onConfirm={() => {
          const target = pendingSelectId ?? null;
          setPendingSelectId(undefined);
          setSelectedId(target);
          setCourseInput("");
          if (target === "new") {
            reset(toFormValues(null));
          } else if (target) {
            const rec = faculty.find((f) => f.id === target) ?? null;
            reset(toFormValues(rec));
          } else {
            reset(toFormValues(null));
          }
        }}
      />

      <ConfirmDialog
        open={deleteIds !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteIds(null);
        }}
        title={`Delete ${deleteIds?.length ?? 0} faculty profile${(deleteIds?.length ?? 0) === 1 ? "" : "s"}?`}
        description="This permanently removes the selected faculty records from baseline configuration."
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
