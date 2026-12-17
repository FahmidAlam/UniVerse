import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight,
  BookOpen,
  LockSimple,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Link } from "react-router-dom";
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
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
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
import { useNewFromUrl, useOpenFromUrl } from "@/core/hooks/useOpenFromUrl";
import { useWorkspaceShortcuts } from "@/core/hooks/useWorkspaceShortcuts";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import {
  describeWeeklyClasses,
  MAX_CLASSES_PER_WEEK,
  weeklyClassesOf,
} from "@/core/utils/classesPerWeek";
import { isSpecialBatch } from "@/core/utils/specialCourses";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import {
  placedAt,
  SpecialCoursePlacement,
} from "@/features/admin/components/SpecialCoursePlacement";
import { fetchTimetableSettings } from "@/features/admin/services/settingsService";
import {
  bulkSetCatalogCoursesActive,
  createCatalogCourse,
  deleteCatalogCourses,
  fetchCatalogCourses,
  updateCatalogCourse,
  type CatalogCourseRecord,
  type CourseLabLayout,
} from "@/features/admin/services/coursesService";
import { INSTITUTIONAL_DEPARTMENTS } from "@/features/admin/services/facultyService";
import { fetchRooms } from "@/features/admin/services/roomsService";
import { useAuth } from "@/features/auth/AuthProvider";
import { fetchRoutines } from "@/features/routine/services/routineService";
import { isLabCourseCode } from "@/features/routine/services/distributionXlsxBuilder";
import { cn } from "@/lib/utils";
import {
  COMMITTEE_RULES_LOCKED_REASON,
  useCommitteeRulesSchema,
} from "@/services/committeeRulesSchema";

type CourseFilter =
  | "all"
  | "theory"
  | "lab"
  | "service"
  | "physics_lab"
  | "special"
  | "inactive";

const codeOf = (c: CatalogCourseRecord) => c.code;

const LAB_LAYOUTS: ReadonlyArray<{ value: CourseLabLayout; label: string }> = [
  { value: "inherit", label: "Follow Policy" },
  { value: "one_beside_one_other_day", label: "1 Beside + 1 Other Day" },
  { value: "off", label: "No Rule" },
];

const THEORY_MODES = [
  { value: "default", label: "Off" },
  { value: "consecutive_pair", label: "2 in a Row" },
] as const;

const courseFormSchema = z.object({
  code: z.string().trim().min(2, "Course code is required.").max(30),
  title: z.string().trim().min(2, "Course title is required.").max(160),
  dept_code: z.string().trim().min(1, "Department is required.").max(20),
  credit: z
    .string()
    .trim()
    .refine(
      (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 && n <= 12;
      },
      "Credit must be between 0.5 and 12.",
    ),
  class_type: z.enum(["theory", "lab"]),
  is_service: z.boolean(),
  is_physics_lab: z.boolean(),
  default_weekly_sessions: z
    .string()
    .trim()
    .refine(
      (v) =>
        v === "" ||
        (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= MAX_CLASSES_PER_WEEK),
      `Classes per week must be 1–${MAX_CLASSES_PER_WEEK}, or blank.`,
    ),
  theory_slot_mode: z.enum(["default", "consecutive_pair"]),
  fixed_rooms: z.array(z.string()).max(20),
  lab_layout: z.enum(["inherit", "off", "one_beside_one_other_day"]),
  is_special: z.boolean(),
  is_active: z.boolean(),
  notes: z.string().trim().max(400).optional(),
});

type CourseFormValues = z.infer<typeof courseFormSchema>;

function toFormValues(course: CatalogCourseRecord | null): CourseFormValues {
  if (!course) {
    return {
      code: "",
      title: "",
      dept_code: "CSE",
      credit: "3.0",
      class_type: "theory",
      is_service: false,
      is_physics_lab: false,
      default_weekly_sessions: "",
      theory_slot_mode: "default",
      fixed_rooms: [],
      lab_layout: "inherit",
      is_special: false,
      is_active: true,
      notes: "",
    };
  }
  return {
    code: course.code,
    title: course.title,
    dept_code: course.dept_code,
    credit: String(course.credit),
    class_type: course.class_type,
    is_service: course.is_service,
    is_physics_lab: course.is_physics_lab,
    default_weekly_sessions:
      course.default_weekly_sessions !== null
        ? String(course.default_weekly_sessions)
        : // An older way to say one class a week.
          course.theory_slot_mode === "single_slot"
          ? "1"
          : "",
    theory_slot_mode:
      course.theory_slot_mode === "consecutive_pair" ? "consecutive_pair" : "default",
    fixed_rooms: [...(course.fixed_rooms ?? [])],
    lab_layout: course.lab_layout ?? "inherit",
    is_special: Boolean(course.is_special),
    is_active: course.is_active,
    notes: course.notes ?? "",
  };
}

export function ManageCoursesPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CourseFilter>("all");
  const [legacyTypeFilter, setLegacyTypeFilter] = useState<"all" | "cse" | "service">("all");
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [pendingSelectId, setPendingSelectId] = useState<
    string | "new" | null | undefined
  >(undefined);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);

  const catalogQuery = useQuery({
    queryKey: ["admin-catalog-courses", isDevPreview],
    queryFn: () => fetchCatalogCourses(isDevPreview),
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

  const rulesLive = useCommitteeRulesSchema(isDevPreview) ?? false;
  const roomsQuery = useQuery({
    queryKey: ["admin-timetable-rooms", isDevPreview],
    queryFn: () => fetchRooms(isDevPreview),
    enabled: selectedId !== null,
    retry: false,
  });
  const activeRoomNames = useMemo(
    () => (roomsQuery.data ?? []).filter((r) => r.is_active).map((r) => r.name),
    [roomsQuery.data],
  );

  const isLiveCatalog = catalogQuery.data?.live ?? false;
  const courses = useMemo(
    () => catalogQuery.data?.courses ?? [],
    [catalogQuery.data?.courses],
  );

  const selectedCourse = useMemo(
    () =>
      selectedId && selectedId !== "new"
        ? courses.find((c) => c.id === selectedId) ?? null
        : null,
    [courses, selectedId],
  );

  const form = useForm<CourseFormValues>({
    resolver: zodResolver(courseFormSchema),
    defaultValues: toFormValues(null),
  });

  const {
    register,
    control,
    watch,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isDirty },
  } = form;

  const watchedClassType = watch("class_type");
  const watchedCredit = watch("credit");
  const watchedSessions = watch("default_weekly_sessions");
  const watchedTheoryMode = watch("theory_slot_mode");
  const watchedSpecial = watch("is_special");
  const classesTable = settingsQuery.data?.classes_per_week;
  const weeklyText = describeWeeklyClasses(
    weeklyClassesOf(
      {
        credit: Number.parseFloat(watchedCredit) || null,
        class_type: watchedClassType,
        default_weekly_sessions: Number.parseInt(watchedSessions, 10) || null,
        theory_slot_mode: watchedTheoryMode,
      },
      classesTable,
    ),
  );
  const placedByCode = useMemo(() => {
    const found = new Map<string, string[]>();
    for (const r of routinesQuery.data ?? []) {
      if (!isSpecialBatch(r.batch)) continue;
      const code = normalizeCourseCode(r.subject_code);
      found.set(code, [...(found.get(code) ?? []), placedAt(r)]);
    }
    return found;
  }, [routinesQuery.data]);

  const openInspector = (target: string | "new" | null) => {
    if (isDirty && target !== selectedId) {
      setPendingSelectId(target);
      return;
    }
    setSelectedId(target);
    if (target === "new") {
      reset(toFormValues(null));
    } else if (target) {
      const rec = courses.find((c) => c.id === target) ?? null;
      reset(toFormValues(rec));
    }
  };

  useOpenFromUrl(courses, codeOf, (c) => openInspector(c.id));
  useNewFromUrl(
    catalogQuery.isSuccess && isLiveCatalog,
    courses,
    codeOf,
    (c) => openInspector(c.id),
    (params) => {
      const code = normalizeCourseCode(params.get("new"));
      const title = params.get("title")?.trim() ?? "";
      const credit = params.get("credit")?.trim() ?? "";
      const isLab = isLabCourseCode(code, title, Number.parseFloat(credit) || null);
      const fill = { shouldDirty: true } as const;
      setSelectedId("new");
      reset(toFormValues(null));
      setValue("code", code, fill);
      setValue("title", title, fill);
      setValue("credit", credit, fill);
      setValue("dept_code", params.get("dept")?.trim() || code.split("-")[0] || "CSE", fill);
      setValue("class_type", isLab ? "lab" : "theory", fill);
      setValue("is_special", params.get("special") === "1", fill);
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
    mutationFn: async (values: CourseFormValues) => {
      const input = {
        code: values.code,
        title: values.title,
        dept_code: values.dept_code,
        credit: Number.parseFloat(values.credit),
        class_type: values.class_type,
        is_service: values.is_service,
        is_physics_lab:
          values.class_type === "lab" ? values.is_physics_lab : false,
        default_weekly_sessions: values.default_weekly_sessions.trim()
          ? Number.parseInt(values.default_weekly_sessions.trim(), 10)
          : null,
        theory_slot_mode:
          values.class_type === "theory"
            ? values.theory_slot_mode
            : ("default" as const),
        is_special: values.is_special,
        fixed_rooms: values.fixed_rooms,
        lab_layout: values.lab_layout,
        is_active: values.is_active,
        notes: values.notes ?? null,
      };
      if (selectedId === "new" || !selectedId) {
        return createCatalogCourse(input, isDevPreview);
      }
      return updateCatalogCourse(selectedId, input, isDevPreview);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<{ live: boolean; courses: CatalogCourseRecord[] }>(
        ["admin-catalog-courses", isDevPreview],
        (prev) => {
          const list = prev?.courses ?? [];
          const idx = list.findIndex((c) => c.id === saved.id);
          const next =
            idx === -1
              ? [...list, saved].sort((a, b) => a.code.localeCompare(b.code))
              : list
                  .map((c, i) => (i === idx ? saved : c))
                  .sort((a, b) => a.code.localeCompare(b.code));
          return { live: prev?.live ?? true, courses: next };
        },
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-catalog-courses"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      void queryClient.invalidateQueries({ queryKey: ["admin-dynamic-courses"] });
      setSelectedId(saved.id);
      reset(toFormValues(saved));
      toast.success(`Saved course ${saved.code}`);
    },
    onError: (err) => {
      toast.error("Could not save course", {
        description: err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({ ids, isActive }: { ids: string[]; isActive: boolean }) =>
      bulkSetCatalogCoursesActive(ids, isActive, isDevPreview),
    onSuccess: (_, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-catalog-courses"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      void queryClient.invalidateQueries({ queryKey: ["admin-dynamic-courses"] });
      toast.success(
        `${vars.ids.length} course(s) marked ${vars.isActive ? "active" : "inactive"}`,
      );
    },
    onError: (err) => {
      toast.error("Bulk update failed", {
        description: err instanceof Error ? err.message : "Update failed.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (ids: string[]) => deleteCatalogCourses(ids, isDevPreview),
    onSuccess: (_, ids) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-catalog-courses"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      void queryClient.invalidateQueries({ queryKey: ["admin-dynamic-courses"] });
      if (selectedId && ids.includes(selectedId)) {
        setSelectedId(null);
        reset(toFormValues(null));
      }
      setDeleteIds(null);
      toast.success(`Removed ${ids.length} course(s)`);
    },
    onError: (err) => {
      toast.error("Could not delete courses", {
        description: err instanceof Error ? err.message : "Delete failed.",
      });
    },
  });

  const filterCounts = useMemo(
    () => ({
      all: courses.length,
      theory: courses.filter((c) => c.class_type === "theory").length,
      lab: courses.filter((c) => c.class_type === "lab").length,
      service: courses.filter((c) => c.is_service).length,
      physics_lab: courses.filter((c) => c.is_physics_lab).length,
      special: courses.filter((c) => c.is_special).length,
      inactive: courses.filter((c) => !c.is_active).length,
    }),
    [courses],
  );

  const filteredLive = useMemo(() => {
    const q = search.trim().toLowerCase();
    return courses.filter((c) => {
      if (filter === "theory" && c.class_type !== "theory") return false;
      if (filter === "lab" && c.class_type !== "lab") return false;
      if (filter === "service" && !c.is_service) return false;
      if (filter === "physics_lab" && !c.is_physics_lab) return false;
      if (filter === "special" && !c.is_special) return false;
      if (filter === "inactive" && c.is_active) return false;
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.dept_code.toLowerCase().includes(q)
      );
    });
  }, [courses, filter, search]);

  const columns: DataLedgerColumn<CatalogCourseRecord>[] = [
    {
      id: "code",
      header: "Code",
      accessor: (c) => c.code,
      cell: (c) => (
        <div className="flex items-center gap-1.5">
          <span className="font-mono-tabular font-semibold whitespace-nowrap">
            {c.code}
          </span>
          <HoverCopyButton value={c.code} label="course code" />
        </div>
      ),
    },
    {
      id: "title",
      header: "Course Title",
      accessor: (c) => c.title,
      cell: (c) => (
        <div className="min-w-0">
          <div className="truncate font-medium text-[var(--ink-primary)]">
            {c.title}
          </div>
          {c.is_physics_lab && (
            <span className="font-mono-tabular text-[11px] font-medium text-[var(--sem-joint-ink)]">
              Physics Lab Bound
            </span>
          )}
          {(c.fixed_rooms ?? []).length > 0 && (
            <span className="font-mono-tabular block text-[11px] font-medium text-[var(--ink-secondary)]">
              Only in {(c.fixed_rooms ?? []).join(", ")}
            </span>
          )}
        </div>
      ),
    },
    {
      id: "dept_code",
      header: "Dept",
      accessor: (c) => c.dept_code,
      cell: (c) => (
        <span className="font-mono-tabular text-[12px]">{c.dept_code}</span>
      ),
    },
    {
      id: "credit",
      header: "Cr",
      align: "right",
      accessor: (c) => c.credit,
      cell: (c) => (
        <span className="font-mono-tabular">{c.credit.toFixed(1)}</span>
      ),
    },
    {
      id: "class_type",
      header: "Type",
      accessor: (c) => c.class_type,
      cell: (c) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={c.class_type === "lab" ? "lab" : "theory"} mono>
            {c.class_type === "lab" ? "Lab" : "Theory"}
          </Badge>
          {c.is_service && (
            <Badge tone="joint" mono>
              Service
            </Badge>
          )}
          {c.is_special && <Badge mono>Special</Badge>}
          {c.class_type === "theory" &&
            c.theory_slot_mode === "consecutive_pair" && (
              <Badge tone="joint" mono>
                2 in a Row
              </Badge>
            )}
        </div>
      ),
    },
    {
      id: "default_weekly_sessions",
      header: "Classes/Wk",
      align: "right",
      accessor: (c) => (c.is_special ? 0 : weeklyClassesOf(c, classesTable).count),
      cell: (c) => {
        if (c.is_special) return <span className="text-[var(--ink-muted)]">–</span>;
        const weekly = weeklyClassesOf(c, classesTable);
        return (
          <span
            title={describeWeeklyClasses(weekly)}
            className="font-mono-tabular whitespace-nowrap text-[12px] text-[var(--ink-secondary)]"
          >
            {weekly.count}
            {weekly.from === "course" && " · set here"}
            {weekly.from === "missing" && " · not in Settings"}
          </span>
        );
      },
    },
    {
      id: "is_active",
      header: "Status",
      accessor: (c) => (c.is_active ? "Active" : "Inactive"),
      cell: (c) =>
        c.is_active && c.is_special ? (
          <span className="font-mono-tabular text-[12px] text-[var(--ink-secondary)]">
            {placedByCode.get(normalizeCourseCode(c.code))?.join("; ") ?? "Not placed"}
          </span>
        ) : c.is_active ? (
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

  // Fallback derived reference rows when connected DB is pre-Stage-5A
  const derivedCourses = useMemo(() => {
    const active = (routinesQuery.data ?? []).filter((r) => r.is_active !== false);
    const byCode = new Map<
      string,
      {
        subjectCode: string;
        subject: string;
        semesters: Set<number>;
        isService: boolean;
        faculty: Set<string>;
        count: number;
      }
    >();
    for (const r of active) {
      const code = r.subject_code.trim().toUpperCase();
      if (!code) continue;
      let entry = byCode.get(code);
      if (!entry) {
        entry = {
          subjectCode: code,
          subject: r.subject,
          semesters: new Set<number>(),
          isService: Boolean(r.is_service),
          faculty: new Set<string>(),
          count: 0,
        };
        byCode.set(code, entry);
      }
      entry.semesters.add(r.semester);
      if (r.is_service) entry.isService = true;
      if (r.teacher_code) entry.faculty.add(r.teacher_code);
      for (const t of r.teachers ?? []) {
        if (t) entry.faculty.add(t);
      }
      entry.count += 1;
    }
    return Array.from(byCode.values())
      .map((e) => ({
        subjectCode: e.subjectCode,
        subject: e.subject,
        semesters: Array.from(e.semesters).sort((a, b) => a - b),
        isService: e.isService,
        facultyAcronyms: Array.from(e.faculty).sort(),
        weeklySlotCount: e.count,
      }))
      .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
  }, [routinesQuery.data]);

  const filteredLegacy = useMemo(() => {
    const q = search.trim().toLowerCase();
    return derivedCourses.filter((c) => {
      if (legacyTypeFilter === "cse" && c.isService) return false;
      if (legacyTypeFilter === "service" && !c.isService) return false;
      if (!q) return true;
      return (
        c.subjectCode.toLowerCase().includes(q) ||
        c.subject.toLowerCase().includes(q) ||
        c.facultyAcronyms.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [derivedCourses, legacyTypeFilter, search]);

  if (catalogQuery.isLoading) {
    return <LedgerTableSkeleton rows={6} label="Checking course catalog schema" />;
  }

  if (catalogQuery.isError) {
    return (
      <LedgerErrorRecovery
        title="Could not load course catalog"
        message={
          catalogQuery.error instanceof Error
            ? catalogQuery.error.message
            : "Supabase catalog_courses query failed."
        }
        onRetry={() => void catalogQuery.refetch()}
      />
    );
  }

  // Graceful read-only fallback when connected DB is pre-Stage-5A
  if (!isLiveCatalog) {
    return (
      <div className="space-y-4">
        <div
          role="status"
          data-testid="staged-courses-banner"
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
                Read-Only Course Reference · Derived From Active Published Routine
              </strong>
              <p className="mt-0.5 text-[12px]">
                Course catalog editing is not enabled on this environment. Entries
                below are derived read-only from the published schedule.
              </p>
            </div>
          </div>
          <Badge tone="neutral" mono>
            Read-Only
          </Badge>
        </div>

        <AdminPageHeader
          title="Courses Reference"
          subtitle="Active courses, conducting classification, assigned faculty acronyms, and weekly slot counts derived from the currently published routine."
          count={derivedCourses.length}
          countLabel="courses"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `All (${derivedCourses.length})` },
                {
                  id: "cse",
                  label: `CSE (${derivedCourses.filter((c) => !c.isService).length})`,
                },
                {
                  id: "service",
                  label: `Service (${derivedCourses.filter((c) => c.isService).length})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={legacyTypeFilter === opt.id}
                onClick={() => setLegacyTypeFilter(opt.id)}
                className={
                  legacyTypeFilter === opt.id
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
              placeholder="Search course or faculty... (/)"
              aria-label="Search derived courses"
              className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-8 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)]"
            />
          </div>
        </div>

        {routinesQuery.isLoading ? (
          <LedgerTableSkeleton rows={6} label="Loading derived courses" />
        ) : filteredLegacy.length === 0 ? (
          <LedgerEmptyState
            icon={<BookOpen size={20} aria-hidden="true" />}
            title="No active routine courses published yet"
            description="Publish or add slots in Routine Operations to see active courses derived here."
          />
        ) : (
          <div className="ledger-card overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-semibold tracking-[0.04em] text-[var(--ink-muted)] uppercase">
                <tr>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Course Title</th>
                  <th className="px-4 py-2.5">Semester</th>
                  <th className="px-4 py-2.5">Scope</th>
                  <th className="px-4 py-2.5">Faculty</th>
                  <th className="px-4 py-2.5 text-right">Weekly Slots</th>
                  <th className="px-4 py-2.5 text-right">Matrix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                {filteredLegacy.map((course) => (
                  <tr key={course.subjectCode} className="hover:bg-[var(--surface-hover)]">
                    <td className="font-mono-tabular px-4 py-2.5 font-semibold text-[var(--ink-primary)] whitespace-nowrap">
                      {course.subjectCode}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--ink-secondary)]">
                      {course.subject}
                    </td>
                    <td className="font-mono-tabular px-4 py-2.5 text-[var(--ink-primary)]">
                      {course.semesters.map((s) => `S${s}`).join(", ")}
                    </td>
                    <td className="px-4 py-2.5">
                      {course.isService ? (
                        <Badge tone="joint" mono>
                          Service
                        </Badge>
                      ) : (
                        <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                          CSE
                        </span>
                      )}
                    </td>
                    <td className="font-mono-tabular px-4 py-2.5 text-[12px] text-[var(--ink-primary)]">
                      {course.facultyAcronyms.length > 0
                        ? course.facultyAcronyms.join(", ")
                        : "TBA"}
                    </td>
                    <td className="font-mono-tabular px-4 py-2.5 text-right font-semibold text-[var(--ink-primary)]">
                      {course.weeklySlotCount}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        to={`/admin/timetable/grid?search=${encodeURIComponent(course.subjectCode)}&from=courses`}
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
    <div className="flex flex-col gap-5" data-testid="live-catalog-courses-page">
      <AdminPageHeader
        title="Courses Catalog"
        subtitle="Code, title, credit, type and room rules of every course. Every other page reads them from here."
        count={courses.length}
        countLabel="courses"
        actions={
            <Button
              variant="primary"
              size="md"
              data-testid="add-catalog-course-btn"
              onClick={() => openInspector("new")}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Add Course</span>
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
              placeholder="Search course code or title (/)"
              aria-label="Search catalog courses"
              className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-9 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)]"
            />
          </div>

          <AnimatedTabs
            value={filter}
            onValueChange={setFilter}
            ariaLabel="Filter catalog courses"
            idPrefix="courses-filter"
            variant="pill"
            tabs={[
              { value: "all", label: `All (${filterCounts.all})` },
              { value: "theory", label: `Theory (${filterCounts.theory})` },
              { value: "lab", label: `Lab (${filterCounts.lab})` },
              { value: "service", label: `Service (${filterCounts.service})` },
              { value: "physics_lab", label: `Physics Lab (${filterCounts.physics_lab})` },
              { value: "special", label: `Special (${filterCounts.special})` },
              { value: "inactive", label: `Inactive (${filterCounts.inactive})` },
            ]}
          />
        </div>
      </div>

      <MasterDetailShell
        detailOpen={selectedId !== null}
        onRequestClose={() => openInspector(null)}
        detailTitle={
          selectedId === "new"
            ? "Add Course to Catalog"
            : selectedCourse
              ? `Edit ${selectedCourse.code}`
              : "Course Details"
        }
        detailSubtitle="Course credit, theory/lab pattern, service & Physics lab classification"
        master={
          courses.length === 0 ? (
            <LedgerEmptyState
              icon={<BookOpen size={20} aria-hidden="true" />}
              title="No courses in canonical catalog yet"
              description="Add a course here, or import a distribution file in Course Assignments and add the courses it lists."
              actionLabel="Add Course"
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
              ariaLabel="Persistent course catalog"
              data={filteredLive}
              columns={columns}
              getRowId={(c) => c.id}
              selectedRowId={selectedId}
              onRowClick={(c) => openInspector(c.id)}
              isInactiveRow={(c) => !c.is_active}
              bulkActions={bulkActions}
              renderRowActions={(c) => (
                <>
                  <button
                    type="button"
                    aria-label={`Edit ${c.code}`}
                    onClick={() => openInspector(c.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-active)] hover:text-[var(--ink-primary)]"
                  >
                    <PencilSimple size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${c.code}`}
                    onClick={() => setDeleteIds([c.id])}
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
            id="course-inspector-form"
            onSubmit={handleSubmit((vals) => {
              if (saveMutation.isPending) return;
              saveMutation.mutate(vals);
            })}
            className="flex flex-col gap-4"
            noValidate
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="course-code"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Course Code
                </label>
                <input
                  id="course-code"
                  type="text"
                  placeholder="CSE-3101"
                  {...register("code")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] uppercase focus:border-[var(--accent-brand)]"
                />
                {errors.code && (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    {errors.code.message}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="course-title"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Course Title
                </label>
                <input
                  id="course-title"
                  type="text"
                  placeholder="Database Management Systems"
                  {...register("title")}
                  className="h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] focus:border-[var(--accent-brand)]"
                />
                {errors.title && (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    {errors.title.message}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="course-dept"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Dept Code
                </label>
                <input
                  id="course-dept"
                  list="course-dept-list"
                  {...register("dept_code")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] uppercase focus:border-[var(--accent-brand)]"
                />
                <datalist id="course-dept-list">
                  {INSTITUTIONAL_DEPARTMENTS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                  <option value="PHY" />
                  <option value="MAT" />
                </datalist>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="course-credit"
                    className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                  >
                    Credits
                  </label>
                  <RuleBadge rule="CRS-01" />
                  <RuleBadge rule="CRS-02" />
                </div>
                <input
                  id="course-credit"
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="12"
                  {...register("credit")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] focus:border-[var(--accent-brand)]"
                />
                {errors.credit && (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    {errors.credit.message}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="course-sessions"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Classes per Week <RuleBadge rule="CRS-08" />
                </label>
                <input
                  id="course-sessions"
                  type="number"
                  min="1"
                  max={MAX_CLASSES_PER_WEEK}
                  placeholder="From Settings"
                  disabled={watchedSpecial || watchedTheoryMode === "consecutive_pair"}
                  {...register("default_weekly_sessions")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] focus:border-[var(--accent-brand)] disabled:opacity-60"
                />
                {errors.default_weekly_sessions ? (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    {errors.default_weekly_sessions.message}
                  </p>
                ) : (
                  !watchedSpecial && (
                    <p
                      data-testid="course-weekly-classes"
                      className="text-[11.5px] text-[var(--ink-muted)]"
                    >
                      {weeklyText}
                    </p>
                  )
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                Class Type
              </span>
              <Controller
                name="class_type"
                control={control}
                render={({ field }) => (
                  <div
                    role="group"
                    aria-label="Course class type"
                    className="inline-flex h-[36px] w-fit rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-surface)] p-0.5"
                  >
                    {(["theory", "lab"] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={field.value === t}
                        onClick={() => field.onChange(t)}
                        className={cn(
                          "rounded-[5px] px-3 text-[12.5px] font-medium transition-colors",
                          field.value === t
                            ? "bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                            : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                        )}
                      >
                        {t === "theory" ? "Theory" : "Lab / Sessional"}
                      </button>
                    ))}
                  </div>
                )}
              />
            </div>

            <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5">
              <label
                htmlFor="course-is-special"
                className="flex cursor-pointer items-center justify-between gap-3 py-3 text-[13px]"
              >
                <div>
                  <div className="font-medium text-[var(--ink-primary)]">
                    Special Course <RuleBadge rule="CRS-09" />
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)]">
                    {rulesLive
                      ? "Such as ACM. It has no batch, the solver never places it, and it counts in nothing until you place it yourself."
                      : COMMITTEE_RULES_LOCKED_REASON}
                  </div>
                </div>
                <Controller
                  name="is_special"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      id="course-is-special"
                      checked={field.value}
                      disabled={!rulesLive}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </label>

              <label
                htmlFor="course-is-service"
                className="flex cursor-pointer items-center justify-between gap-3 py-3 text-[13px]"
              >
                <div>
                  <div className="font-medium text-[var(--ink-primary)]">
                    Service Course
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)]">
                    Conducted for external departments (resource-reserved)
                  </div>
                </div>
                <Controller
                  name="is_service"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      id="course-is-service"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </label>

              {watchedClassType === "theory" && !watchedSpecial && (
                <div className="flex flex-col gap-2 py-3">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                      Two Classes in a Row{" "}
                      <RuleBadge rule="CRS-02" />
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)]">
                      Both classes of the week back to back in one room, such as Machine
                      Learning. Off means they meet on different days.
                    </div>
                  </div>
                  <Controller
                    name="theory_slot_mode"
                    control={control}
                    render={({ field }) => (
                      <ChoiceGroup
                        ariaLabel="Two classes in a row"
                        testId="course-theory-mode"
                        value={field.value}
                        choices={THEORY_MODES}
                        onChange={(next) => {
                          field.onChange(next);
                          // Two in a row is two a week, so a separate number would contradict it.
                          if (next === "consecutive_pair") {
                            setValue("default_weekly_sessions", "", { shouldDirty: true });
                          }
                        }}
                      />
                    )}
                  />
                </div>
              )}

              {watchedClassType === "theory" &&
                watchedTheoryMode === "consecutive_pair" && (
                  <div className="flex flex-col gap-2 py-3">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                        Its Lab Classes <RuleBadge rule="CRS-07" />
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-muted)]">
                        {rulesLive
                          ? "One lab class right beside this double class, and the other on another day."
                          : COMMITTEE_RULES_LOCKED_REASON}
                      </div>
                    </div>
                    <Controller
                      name="lab_layout"
                      control={control}
                      render={({ field }) => (
                        <ChoiceGroup
                          ariaLabel="Placement of the lab classes"
                          testId="course-lab-layout"
                          value={field.value}
                          choices={LAB_LAYOUTS}
                          onChange={field.onChange}
                          disabled={!rulesLive}
                        />
                      )}
                    />
                  </div>
                )}

              <div className="flex flex-col gap-2 py-3">
                <div>
                  <label
                    htmlFor="course-fixed-room"
                    className="text-[13px] font-medium text-[var(--ink-primary)]"
                  >
                    Fixed Rooms <RuleBadge rule="RM-09" />
                  </label>
                  <div className="text-[11.5px] text-[var(--ink-muted)]">
                    {rulesLive
                      ? "Optional. This course then uses only these rooms. Leave empty for the normal room rules."
                      : COMMITTEE_RULES_LOCKED_REASON}
                  </div>
                </div>
                <Controller
                  name="fixed_rooms"
                  control={control}
                  render={({ field }) => (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {field.value.map((room) => (
                        <span
                          key={room}
                          className="font-mono-tabular inline-flex h-[30px] items-center gap-1.5 rounded-[5px] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-2.5 pr-1 text-[12px]"
                        >
                          {room}
                          {roomsQuery.isSuccess && !activeRoomNames.includes(room) && (
                            <span className="text-[var(--sem-conflict-ink)]">
                              not active
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={`Remove ${room}`}
                            disabled={!rulesLive}
                            onClick={() =>
                              field.onChange(field.value.filter((r) => r !== room))
                            }
                            className="flex h-5 w-5 items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--sem-conflict-ink)]"
                          >
                            <X size={11} aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                      <select
                        id="course-fixed-room"
                        value=""
                        disabled={!rulesLive || roomsQuery.isLoading}
                        onChange={(e) => {
                          if (e.target.value) {
                            field.onChange([...field.value, e.target.value]);
                          }
                        }}
                        className="font-mono-tabular h-[34px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] focus:border-[var(--accent-brand)] disabled:opacity-60"
                      >
                        <option value="">
                          {roomsQuery.isError ? "Rooms could not be loaded" : "Add a room"}
                        </option>
                        {activeRoomNames
                          .filter((name) => !field.value.includes(name))
                          .map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                />
              </div>

              {watchedClassType === "lab" && (
                <label
                  htmlFor="course-is-physics-lab"
                  className="flex cursor-pointer items-center justify-between gap-3 py-3 text-[13px]"
                >
                  <div>
                    <div className="font-medium text-[var(--ink-primary)]">
                      Physics Lab Course <RuleBadge rule="RM-04" />
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)]">
                      Bind exclusively to Physics Lab rooms during preflight &amp; solve
                    </div>
                  </div>
                  <Controller
                    name="is_physics_lab"
                    control={control}
                    render={({ field }) => (
                      <Switch
                        id="course-is-physics-lab"
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    )}
                  />
                </label>
              )}

              <label
                htmlFor="course-is-active"
                className="flex cursor-pointer items-center justify-between gap-3 py-3 text-[13px]"
              >
                <div>
                  <div className="font-medium text-[var(--ink-primary)]">
                    Active in Catalog
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)]">
                    Inactive courses remain archived
                  </div>
                </div>
                <Controller
                  name="is_active"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      id="course-is-active"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </label>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="course-notes"
                className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
              >
                Committee Notes
              </label>
              <textarea
                id="course-notes"
                rows={2}
                {...register("notes")}
                className="rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] p-2.5 text-[12.5px] focus:border-[var(--accent-brand)]"
              />
            </div>

            {selectedCourse?.is_special && rulesLive && (
              <SpecialCoursePlacement
                key={selectedCourse.id}
                course={selectedCourse}
                isDevPreview={isDevPreview}
              />
            )}

            <StickyDirtyBar
              docked
              isDirty={isDirty}
              isSaving={saveMutation.isPending}
              formId="course-inspector-form"
              saveLabel={selectedId === "new" ? "Create Course" : "Save Course"}
              onDiscard={() => {
                if (selectedId === "new") {
                  setSelectedId(null);
                  reset(toFormValues(null));
                } else {
                  reset(toFormValues(selectedCourse));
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
        title="Discard unsaved course edits?"
        description="You have unsaved changes in the Course Inspector. Discard them?"
        confirmLabel="Discard Changes"
        tone="destructive"
        onConfirm={() => {
          const target = pendingSelectId ?? null;
          setPendingSelectId(undefined);
          setSelectedId(target);
          if (target === "new") {
            reset(toFormValues(null));
          } else if (target) {
            const rec = courses.find((c) => c.id === target) ?? null;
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
        title={`Delete ${deleteIds?.length ?? 0} course(s)?`}
        description="Removes the selected course entries from the persistent catalog."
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

export const StagedCoursesReferencePage = ManageCoursesPage;
