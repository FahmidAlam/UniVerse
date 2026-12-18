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
import { ListPicker } from "@/components/ui/ListPicker";
import { MasterDetailShell } from "@/components/ui/MasterDetailShell";
import { StickyDirtyBar } from "@/components/ui/StickyDirtyBar";
import { Switch } from "@/components/ui/Switch";
import { useNewFromUrl, useOpenFromUrl } from "@/core/hooks/useOpenFromUrl";
import { useWorkspaceShortcuts } from "@/core/hooks/useWorkspaceShortcuts";
import { TO_BE_APPOINTED_LABEL } from "@/core/utils/teacherPlaceholders";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import {
  DaySlotMatrixPicker,
  type SlotMatrixEntry,
} from "@/features/admin/components/DaySlotMatrixPicker";
import {
  ACADEMIC_WEEK_DAYS,
  bulkConfirmEmploymentType,
  bulkSetEmploymentDept,
  bulkSetFacultyActive,
  createFaculty,
  deleteFacultyRecords,
  evaluateR7FacultyPolicy,
  FACULTY_DESIGNATIONS,
  fetchFaculty,
  INSTITUTIONAL_DEPARTMENTS,
  isFacultyExtendedSchemaLive,
  isGuestTeacher,
  isR7OffDayHardConflict,
  isR7OffDayOutsideBounds,
  plainOldDepartment,
  updateFaculty,
  type FacultyEmploymentType,
  type FacultyPendingAvailabilityMode,
  type TimetableFacultyRecord,
} from "@/features/admin/services/facultyService";
import {
  fetchTimetableSettings,
  resolveEffectiveFridayJummahPeriod,
} from "@/features/admin/services/settingsService";
import { FacultyAssignments } from "@/features/admin/components/FacultyAssignments";
import { fetchSectionPolicies } from "@/features/admin/services/batchesService";
import {
  assignmentIssues,
  assignmentsByTeacher,
  NO_ASSIGNMENTS,
} from "@/features/admin/services/courseAssignments";
import { fetchCatalogCourses } from "@/features/admin/services/coursesService";
import { semesterOf } from "@/features/admin/services/semesterReviewService";
import { fetchDistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import { fetchRooms } from "@/features/admin/services/roomsService";
import { useAuth } from "@/features/auth/AuthProvider";
import { cn } from "@/lib/utils";
import {
  COMMITTEE_RULES_LOCKED_REASON,
  ROOM_RULES_LOCKED_REASON,
  useCommitteeRulesSchema,
  useRoomRulesSchema,
} from "@/services/committeeRulesSchema";

type FacultyFilter =
  | "all"
  | "active"
  | "inactive"
  | "r7-advisory"
  | "type-unconfirmed"
  | "other-departments";

const isTypeUnconfirmed = (f: TimetableFacultyRecord) =>
  f.is_active && f.employment_type_confirmed === false;

const acronymOf = (f: TimetableFacultyRecord) => f.acronym;

const NOT_RECORDED = "Not recorded";
const departmentOf = (f: TimetableFacultyRecord) => f.employment_dept?.trim() || NOT_RECORDED;

/** "CE, EEE": the other departments of these assignments, each once. */
const otherDepartmentNames = (items: readonly { otherDepartment: boolean; batch: string }[]) =>
  [...new Set(items.filter((a) => a.otherDepartment).map((a) => a.batch))].sort().join(", ");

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
  employment_dept: z.string().trim().max(80).optional(),
  education_dept: z.string().trim().max(80).optional(),
  education_degree: z.string().trim().max(120).optional(),
  education_institution: z.string().trim().max(120).optional(),
  designation: z.string().trim().max(60).optional(),
  off_days: z.array(z.string()),
  is_active: z.boolean(),
  employment_type: z.enum(["permanent", "adjunct", "contractual", "guest"]),
  allow_three_off_days: z.boolean(),
  is_sust_adjunct: z.boolean(),
  external_blocked_slots: z.array(slotEntrySchema),
  available_slots: z.array(slotEntrySchema),
  preferred_slots: z.array(slotEntrySchema),
  avoided_slots: z.array(slotEntrySchema),
  preferred_slots_mode: z.enum(["inherit", "soft", "strict", "strict_days"]),
  max_classes_per_day: z
    .string()
    .trim()
    .refine(
      (v) => v === "" || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 12),
      "Use 1–12, or leave blank.",
    ),
  pending_availability_mode: z.enum([
    "inherit",
    "strict_whitelist",
    "open_until_declared",
  ]),
  required_rooms_theory: z.array(z.string()).max(20),
  required_rooms_lab: z.array(z.string()).max(20),
});

type FacultyFormValues = z.infer<typeof facultySchema>;

function toFormValues(fac: TimetableFacultyRecord | null): FacultyFormValues {
  if (!fac) {
    return {
      acronym: "",
      full_name: "",
      employment_dept: "",
      education_dept: "",
      education_degree: "",
      education_institution: "",
      designation: "Lecturer",
      off_days: [],
      is_active: true,
      employment_type: "permanent",
      allow_three_off_days: false,
      is_sust_adjunct: false,
      external_blocked_slots: [],
      available_slots: [],
      preferred_slots: [],
      avoided_slots: [],
      preferred_slots_mode: "inherit",
      max_classes_per_day: "",
      pending_availability_mode: "inherit",
      required_rooms_theory: [],
      required_rooms_lab: [],
    };
  }
  return {
    acronym: fac.acronym,
    full_name: fac.full_name ?? "",
    employment_dept: fac.employment_dept ?? "",
    education_dept: fac.education_dept ?? "",
    education_degree: fac.education_degree ?? "",
    education_institution: fac.education_institution ?? "",
    designation: fac.designation ?? "",
    off_days: [...fac.off_days],
    is_active: fac.is_active,
    employment_type: fac.employment_type ?? "permanent",
    allow_three_off_days: Boolean(fac.allow_three_off_days),
    is_sust_adjunct: Boolean(fac.is_sust_adjunct),
    external_blocked_slots: [...(fac.external_blocked_slots ?? [])],
    available_slots: [...(fac.available_slots ?? [])],
    preferred_slots: [...(fac.preferred_slots ?? [])],
    avoided_slots: [...(fac.avoided_slots ?? [])],
    preferred_slots_mode: fac.preferred_slots_mode ?? "soft",
    max_classes_per_day: fac.max_classes_per_day
      ? String(fac.max_classes_per_day)
      : "",
    pending_availability_mode: fac.pending_availability_mode ?? "inherit",
    required_rooms_theory: [...(fac.required_rooms_theory ?? [])],
    required_rooms_lab: [...(fac.required_rooms_lab ?? [])],
  };
}

export function ManageFacultyPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FacultyFilter>(() =>
    searchParams.get("filter") === "r7"
      ? "r7-advisory"
      : searchParams.get("filter") === "type"
        ? "type-unconfirmed"
        : searchParams.get("filter") === "other-departments"
          ? "other-departments"
          : "all",
  );
  const [availabilityOpen, setAvailabilityOpen] = useState(true);
  const [deptFilter, setDeptFilter] = useState<string>("all");

  useEffect(() => {
    if (searchParams.get("filter") === "r7") {
      setFilter("r7-advisory");
    }
  }, [searchParams]);
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [pendingSelectId, setPendingSelectId] = useState<
    string | "new" | null | undefined
  >(undefined);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);

  const {
    data: faculty = [],
    isLoading,
    isError,
    isSuccess,
    error,
    refetch,
  } = useQuery({
    queryKey: ["admin-timetable-faculty", isDevPreview],
    queryFn: () => fetchFaculty(isDevPreview),
    retry: false,
  });

  // Who teaches what is decided in Course Assignments. This page only shows it.
  const boardQuery = useQuery({
    queryKey: ["admin-distribution-board", isDevPreview],
    queryFn: () => fetchDistributionBoardSnapshot(isDevPreview),
    retry: false,
  });
  const extendedLiveQuery = useQuery({
    queryKey: ["admin-faculty-extended-live", isDevPreview],
    queryFn: () => isFacultyExtendedSchemaLive(isDevPreview),
    retry: false,
  });
  const isExtendedLive = extendedLiveQuery.data ?? false;
  const rulesLive = useCommitteeRulesSchema(isDevPreview) ?? false;
  const roomRulesLive = useRoomRulesSchema(isDevPreview) ?? false;
  const roomsQuery = useQuery({
    queryKey: ["admin-timetable-rooms", isDevPreview],
    queryFn: () => fetchRooms(isDevPreview),
    retry: false,
  });
  const activeRooms = (roomsQuery.data ?? []).filter((r) => r.is_active);

  // Slot pickers mark the configured Jummah period, not a fixed one.
  const settingsQuery = useQuery({
    queryKey: ["admin-timetable-settings", isDevPreview],
    queryFn: () => fetchTimetableSettings(isDevPreview),
    retry: false,
  });
  const catalogQuery = useQuery({
    queryKey: ["admin-catalog-courses", isDevPreview],
    queryFn: () => fetchCatalogCourses(isDevPreview),
    retry: false,
  });
  const sectionsQuery = useQuery({
    queryKey: ["admin-section-policies", isDevPreview],
    queryFn: () => fetchSectionPolicies(isDevPreview),
    retry: false,
  });
  const boardRows = boardQuery.data?.rows;
  const teaching = useMemo(() => assignmentsByTeacher(boardRows ?? []), [boardRows]);
  const rowIssues = useMemo(
    () =>
      assignmentIssues(boardRows ?? [], {
        courses: catalogQuery.data?.live ? catalogQuery.data.courses : null,
        sections: sectionsQuery.data?.live ? sectionsQuery.data.sections : null,
        faculty,
      }),
    [boardRows, catalogQuery.data, sectionsQuery.data, faculty],
  );
  const teachingOf = (f: TimetableFacultyRecord) =>
    teaching.get(f.acronym.toUpperCase()) ?? NO_ASSIGNMENTS;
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
  const watchedEmploymentType = watch("employment_type");
  const watchedAllowThreeOffDays = watch("allow_three_off_days");
  const watchedExternalSlots = watch("external_blocked_slots");
  const watchedAvailableSlots = watch("available_slots");
  const watchedPreferredSlots = watch("preferred_slots");
  const watchedAvoidedSlots = watch("avoided_slots");
  const watchedPreferredSlotsMode = watch("preferred_slots_mode");
  const watchedPendingAvailabilityMode = watch("pending_availability_mode");

  const isGuest = isGuestTeacher({
    employment_type: watchedEmploymentType,
    is_sust_adjunct: watch("is_sust_adjunct"),
  });
  /** Classes never leave the preferred slots. Always so for a guest. */
  const onlyTheseSlots = isGuest || watchedPreferredSlotsMode === "strict";
  const semesterGuestRule =
    settingsQuery.data?.guest_pending_availability_mode === "open_until_declared"
      ? "open_until_declared"
      : "strict_whitelist";
  const waitsForSlots =
    (watchedPendingAvailabilityMode === "inherit"
      ? semesterGuestRule
      : watchedPendingAvailabilityMode) === "strict_whitelist";

  const openInspector = (target: string | "new" | null) => {
    if (isDirty && target !== selectedId) {
      setPendingSelectId(target);
      return;
    }
    setSelectedId(target);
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

  useOpenFromUrl(faculty, acronymOf, (f) => openInspector(f.id));
  useNewFromUrl(
    isSuccess,
    faculty,
    acronymOf,
    (f) => openInspector(f.id),
    (params) => {
      setSelectedId("new");
      reset(toFormValues(null));
      setValue("acronym", params.get("new")?.trim().toUpperCase() ?? "", { shouldDirty: true });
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
    mutationFn: async (values: FacultyFormValues) => {
      const input = {
        acronym: values.acronym,
        full_name: values.full_name ?? null,
        employment_dept: values.employment_dept ?? null,
        education_dept: values.education_dept ?? null,
        education_degree: values.education_degree ?? null,
        education_institution: values.education_institution ?? null,
        designation: values.designation ?? null,
        off_days: values.off_days,
        is_active: values.is_active,
        employment_type: values.employment_type as FacultyEmploymentType,
        allow_three_off_days: values.allow_three_off_days,
        is_sust_adjunct: values.is_sust_adjunct,
        external_blocked_slots: values.external_blocked_slots as SlotMatrixEntry[],
        available_slots: values.available_slots as SlotMatrixEntry[],
        preferred_slots: values.preferred_slots as SlotMatrixEntry[],
        avoided_slots: values.avoided_slots as SlotMatrixEntry[],
        preferred_slots_mode: values.preferred_slots_mode,
        max_classes_per_day: values.max_classes_per_day
          ? Number(values.max_classes_per_day)
          : null,
        // The type is on this form, so saving it is the admin's decision.
        employment_type_confirmed: true,
        pending_availability_mode:
          values.pending_availability_mode as FacultyPendingAvailabilityMode,
        required_rooms_theory: values.required_rooms_theory,
        required_rooms_lab: values.required_rooms_lab,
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

  const confirmTypeMutation = useMutation({
    mutationFn: ({ ids, type }: { ids: string[]; type: FacultyEmploymentType | null }) =>
      bulkConfirmEmploymentType(ids, type, isDevPreview),
    onSuccess: (_, { ids, type }) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-faculty"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      toast.success(
        type === "adjunct"
          ? `Marked ${ids.length} teacher(s) as adjunct`
          : `Confirmed the type of ${ids.length} teacher(s)`,
      );
    },
    onError: (err) => {
      toast.error("Could not confirm the type", {
        description: err instanceof Error ? err.message : "Update failed.",
      });
    },
  });

  const departmentMutation = useMutation({
    mutationFn: ({ ids, department }: { ids: string[]; department: string | null }) =>
      bulkSetEmploymentDept(
        faculty.filter((f) => ids.includes(f.id)),
        department,
        isDevPreview,
      ),
    onSuccess: (changed, { ids }) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-faculty"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      const skipped = ids.length - changed;
      toast.success(
        `Department set for ${changed} ${changed === 1 ? "teacher" : "teachers"}`,
        skipped > 0
          ? {
              description: `${skipped} left as they were: already set, or the earlier value is not one department.`,
            }
          : undefined,
      );
    },
    onError: (err) => {
      toast.error("Could not set the department", {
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
      const d = departmentOf(f);
      counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(([a], [b]) =>
      a === NOT_RECORDED ? 1 : b === NOT_RECORDED ? -1 : a.localeCompare(b),
    );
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
      unconfirmed: faculty.filter(isTypeUnconfirmed).length,
      elsewhere: faculty.filter((f) =>
        teaching.get(f.acronym.toUpperCase())?.assignments.some((a) => a.otherDepartment),
      ).length,
    };
  }, [faculty, teaching]);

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
      if (filter === "type-unconfirmed" && !isTypeUnconfirmed(f)) return false;
      const assigned = teaching.get(f.acronym.toUpperCase())?.assignments ?? [];
      if (filter === "other-departments" && !assigned.some((a) => a.otherDepartment)) {
        return false;
      }
      if (deptFilter !== "all") {
        const d = departmentOf(f);
        if (d !== deptFilter) return false;
      }
      if (!q) return true;
      return (
        f.acronym.toLowerCase().includes(q) ||
        (f.full_name?.toLowerCase().includes(q) ?? false) ||
        (f.employment_dept?.toLowerCase().includes(q) ?? false) ||
        assigned.some(
          (a) =>
            a.courseCode.toLowerCase().includes(q) ||
            a.courseTitle.toLowerCase().includes(q) ||
            `${a.batch}-${a.section}`.toLowerCase().includes(q),
        )
      );
    });
  }, [deptFilter, faculty, filter, search, teaching]);

  const oldDepartment = selectedFaculty ? plainOldDepartment(selectedFaculty) : null;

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
            {f.to_be_appointed && f.full_name !== TO_BE_APPOINTED_LABEL && (
              <Badge mono>{TO_BE_APPOINTED_LABEL}</Badge>
            )}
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
            {f.is_sust_adjunct && f.employment_type !== "guest" && (
              <Badge tone="lab" mono>
                Guest, SUST
              </Badge>
            )}
            {(isGuestTeacher(f) || f.preferred_slots_mode === "strict") &&
              (f.preferred_slots?.length ?? 0) > 0 && (
                <Badge tone="theory" mono>
                  Only {f.preferred_slots?.length} slots
                </Badge>
              )}
            {[...(f.required_rooms_theory ?? []), ...(f.required_rooms_lab ?? [])].length >
              0 && (
              <Badge tone="neutral" mono>
                Only in{" "}
                {[...(f.required_rooms_theory ?? []), ...(f.required_rooms_lab ?? [])].join(", ")}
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
      header: "Department",
      accessor: (f) => f.employment_dept ?? "",
      cell: (f) =>
        f.employment_dept ? (
          <span className="font-mono-tabular text-[12.5px]">{f.employment_dept}</span>
        ) : (
          <span className="text-[12px] text-[var(--ink-muted)]">{NOT_RECORDED}</span>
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
      id: "assignments",
      header: "Section Assignments",
      align: "right",
      accessor: (f) => teachingOf(f).assignments.length,
      cell: (f) => {
        const { assignments } = teachingOf(f);
        const departments = otherDepartmentNames(assignments);
        const outside = assignments.filter((a) => a.otherDepartment).length;
        return (
          <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
            {departments && (
              <span
                title={`${outside} of these ${outside === 1 ? "is" : "are"} for other departments: ${departments}`}
              >
                <Badge tone="neutral" mono data-testid={`assignments-elsewhere-${f.acronym}`}>
                  {`${outside} for ${departments}`}
                </Badge>
              </span>
            )}
            <span
              data-testid={`section-assignments-${f.acronym}`}
              className="font-mono-tabular font-semibold"
            >
              {boardQuery.isSuccess ? assignments.length : "—"}
            </span>
          </span>
        );
      },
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
    ...(rulesLive
      ? [
          {
            id: "confirm-type",
            label: "Confirm Type",
            tone: "pine" as const,
            disabled: confirmTypeMutation.isPending,
            onAction: (ids: string[]) =>
              confirmTypeMutation.mutate({ ids, type: null }),
          },
          {
            id: "mark-adjunct",
            label: "Mark as Adjunct",
            tone: "secondary" as const,
            disabled: confirmTypeMutation.isPending,
            onAction: (ids: string[]) =>
              confirmTypeMutation.mutate({ ids, type: "adjunct" }),
          },
          {
            id: "confirm-department",
            label: "Use Earlier Department",
            tone: "secondary" as const,
            disabled: departmentMutation.isPending,
            onAction: (ids: string[]) =>
              departmentMutation.mutate({ ids, department: null }),
          },
        ]
      : []),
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
              placeholder="Search teacher, course or section (/)"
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
              ...(filterCounts.unconfirmed > 0 || filter === "type-unconfirmed"
                ? [
                    {
                      value: "type-unconfirmed" as const,
                      label: `Type Not Confirmed (${filterCounts.unconfirmed})`,
                    },
                  ]
                : []),
              ...(filterCounts.elsewhere > 0 || filter === "other-departments"
                ? [
                    {
                      value: "other-departments" as const,
                      label: `Other Departments (${filterCounts.elsewhere})`,
                    },
                  ]
                : []),
            ]}
          />

          <select
            aria-label="Filter by department"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="h-[36px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
          >
            <option value="all">All departments ({faculty.length})</option>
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
              description="Add teachers with their acronym, designation and weekly off-days before making a routine."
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
                  placeholder={NOT_RECORDED}
                  disabled={!rulesLive}
                  {...register("employment_dept")}
                  className="h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)] disabled:opacity-60"
                />
                <datalist id="faculty-dept-list">
                  {INSTITUTIONAL_DEPARTMENTS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
                <p className="text-[11.5px] text-[var(--ink-muted)]">
                  {rulesLive ? "Where the teacher works now." : COMMITTEE_RULES_LOCKED_REASON}
                </p>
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

            <fieldset
              disabled={!rulesLive}
              className="flex flex-col gap-2.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 disabled:opacity-60"
            >
              <legend className="sr-only">Educational background</legend>
              <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                Educational Background
              </span>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {(
                  [
                    ["education_degree", "Degree", "M.Sc."],
                    ["education_dept", "Degree Department", "Mathematics"],
                    ["education_institution", "Institution", "SUST"],
                  ] as const
                ).map(([name, label, placeholder]) => (
                  <div key={name} className="flex min-w-0 flex-col gap-1">
                    <label
                      htmlFor={`faculty-${name}`}
                      className="text-[12px] font-medium text-[var(--ink-secondary)]"
                    >
                      {label}
                    </label>
                    <input
                      id={`faculty-${name}`}
                      placeholder={placeholder}
                      {...register(name)}
                      className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)]"
                    />
                  </div>
                ))}
              </div>
              {selectedFaculty?.dept && (
                <div
                  data-testid="faculty-earlier-department"
                  className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] text-[var(--ink-secondary)]"
                >
                  <span>
                    {"Recorded earlier as "}
                    <span className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
                      {selectedFaculty.dept}
                    </span>
                    {", without saying whether it is work or study."}
                  </span>
                  {oldDepartment && rulesLive && (
                    <>
                      {watch("employment_dept") !== oldDepartment && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setValue("employment_dept", oldDepartment, { shouldDirty: true })
                          }
                        >
                          Works There
                        </Button>
                      )}
                      {watch("education_dept") !== oldDepartment && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setValue("education_dept", oldDepartment, { shouldDirty: true })
                          }
                        >
                          Degree Is in It
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )}
            </fieldset>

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

            {selectedFaculty && (
              <FacultyAssignments
                teacher={selectedFaculty}
                teaching={teachingOf(selectedFaculty)}
                issues={rowIssues}
                semester={semesterOf(
                  boardQuery.data?.sourceName,
                  settingsQuery.data?.semester_label,
                )}
                schedulesOtherDepartments={Boolean(settingsQuery.data?.schedule_external_cohorts)}
                isLoading={boardQuery.isLoading}
                isError={boardQuery.isError}
              />
            )}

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
                  {selectedFaculty && isTypeUnconfirmed(selectedFaculty) && (
                    <div
                      data-testid="faculty-type-unconfirmed"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--r-control)] border border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)]/40 px-3 py-2 text-[12px] text-[var(--ink-secondary)]"
                    >
                      <span>
                        Nobody has confirmed this type yet. Adjunct day limits depend
                        on it.
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={confirmTypeMutation.isPending || isDirty}
                        onClick={() =>
                          confirmTypeMutation.mutate({
                            ids: [selectedFaculty.id],
                            type: null,
                          })
                        }
                      >
                        Confirm as Shown
                      </Button>
                    </div>
                  )}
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

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="faculty-daily-max"
                    className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]"
                  >
                    Most Classes a Day
                    <RuleBadge rule="FAC-07" />
                  </label>
                  <input
                    id="faculty-daily-max"
                    type="number"
                    min={1}
                    max={12}
                    placeholder="Use policy"
                    disabled={!rulesLive}
                    {...register("max_classes_per_day")}
                    className="font-mono-tabular h-[36px] w-36 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] focus:border-[var(--accent-brand)] disabled:opacity-60"
                  />
                  <p className="text-[11.5px] text-[var(--ink-muted)]">
                    {errors.max_classes_per_day?.message ??
                      (rulesLive
                        ? "Only for this teacher. Blank uses the limit in Committee Rules."
                        : COMMITTEE_RULES_LOCKED_REASON)}
                  </p>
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
                        The number of teaching days depends on how many section
                        assignments they have. Set the limits in Committee Rules under
                        Faculty.
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <label
                        htmlFor="faculty-is-sust"
                        className="flex cursor-pointer items-center justify-between gap-3 text-[12.5px]"
                      >
                        <div>
                          <div className="font-medium text-[var(--ink-primary)]">
                            Guest teacher <RuleBadge rule="FAC-06" />
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-muted)]">
                            Comes from another university. Classes stay inside their own
                            slots, close together on a day.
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
                  </div>
                )}

                {isGuest &&
                  watchedAvailableSlots.length === 0 &&
                  watchedPreferredSlots.length === 0 && (
                    <div className="flex flex-col gap-1.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor="faculty-pending-availability-mode"
                          className="text-[12px] font-semibold text-[var(--ink-primary)]"
                        >
                          Until their slots are entered
                        </label>
                        <RuleBadge rule="FAC-02" />
                      </div>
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
                              {`Same as Settings (${
                                semesterGuestRule === "strict_whitelist"
                                  ? "Wait for their slots"
                                  : "Treat them as free"
                              })`}
                            </option>
                            <option value="strict_whitelist">Wait for their slots</option>
                            <option value="open_until_declared">Treat them as free</option>
                          </select>
                        )}
                      />
                      <p
                        role="status"
                        className={cn(
                          "text-[11.5px]",
                          waitsForSlots
                            ? "text-[var(--sem-conflict-ink)]"
                            : "text-[var(--ink-muted)]",
                        )}
                      >
                        {waitsForSlots
                          ? "No routine can be made with their courses until slots are entered below."
                          : "The routine is made as if every slot is open, with a warning that names them."}
                      </p>
                    </div>
                  )}

                <div className="space-y-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                      Requested rooms
                      <RuleBadge rule="RM-11" />
                    </div>
                    <p className="text-[11.5px] text-[var(--ink-muted)]">
                      {roomRulesLive
                        ? "This teacher's classes are placed only in these rooms. Leave empty for normal rooms. The rooms stay open to others."
                        : ROOM_RULES_LOCKED_REASON}
                    </p>
                  </div>
                  {(
                    [
                      ["required_rooms_theory", "Theory classes only in", false],
                      ["required_rooms_lab", "Lab classes only in", true],
                    ] as const
                  ).map(([name, label, lab]) => {
                    const names = activeRooms.filter((r) => r.is_lab === lab).map((r) => r.name);
                    return (
                      <div key={name} className="flex flex-col gap-1.5">
                        <label
                          htmlFor={`faculty-${name}`}
                          className="text-[12px] font-medium text-[var(--ink-primary)]"
                        >
                          {label}
                        </label>
                        <Controller
                          name={name}
                          control={control}
                          render={({ field }) => (
                            <ListPicker
                              id={`faculty-${name}`}
                              testId={`faculty-${name}`}
                              value={field.value}
                              options={names}
                              knownOptions={roomsQuery.isSuccess ? names : undefined}
                              disabled={!roomRulesLive || roomsQuery.isLoading}
                              addLabel={
                                roomsQuery.isError ? "Rooms could not be loaded" : "Add a room"
                              }
                              onChange={field.onChange}
                            />
                          )}
                        />
                      </div>
                    );
                  })}
                </div>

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
                        onlyTheseSlots ? " · Only These" : ""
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
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <label
                            htmlFor="faculty-only-these-slots"
                            className="text-[12px] font-semibold text-[var(--ink-primary)]"
                          >
                            Only these slots
                          </label>
                          <p className="text-[11.5px] text-[var(--ink-muted)]">
                            {isGuest
                              ? "Always on for a guest teacher."
                              : "Never place this teacher outside these slots."}
                          </p>
                        </div>
                        <Controller
                          name="preferred_slots_mode"
                          control={control}
                          render={({ field }) => (
                            <Switch
                              id="faculty-only-these-slots"
                              data-testid="faculty-only-these-slots"
                              checked={onlyTheseSlots}
                              disabled={isGuest}
                              onCheckedChange={(on) => field.onChange(on ? "strict" : "inherit")}
                            />
                          )}
                        />
                      </div>

                      <DaySlotMatrixPicker
                        jummahPeriod={jummahPeriod}
                        testId="faculty-preferred-slots"
                        label="Preferred slots"
                        ruleId="FAC-05"
                        description={
                          onlyTheseSlots
                            ? "Classes go only in these slots."
                            : "Classes go here first. Other slots are used only when these are full."
                        }
                        disabledDays={watchedOffDays}
                        value={watchedPreferredSlots}
                        onChange={(next) =>
                          setValue("preferred_slots", next, { shouldDirty: true })
                        }
                        tone={onlyTheseSlots ? "lab" : "brand"}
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
