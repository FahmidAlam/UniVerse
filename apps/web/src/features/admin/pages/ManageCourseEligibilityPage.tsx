import { zodResolver } from "@hookform/resolvers/zod";
import {
  CheckCircle,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Table,
  Trash,
  UploadSimple,
  Warning,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { useSearchParams } from "react-router-dom";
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
import { Button } from "@/components/ui/Button";
import {
  CommandCombobox,
  type ComboboxOption,
} from "@/components/ui/CommandCombobox";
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
  batchSaveFacultyEligibility,
  bulkSetEligibilityStatus,
  clearDistributionBoardSnapshot,
  deleteEligibilityRecords,
  deriveDistributionEligibilityPlan,
  fetchAvailableSections,
  fetchDistributionBoardSnapshot,
  fetchDynamicCourseOptions,
  fetchEligibilityRecords,
  resolveDistributionPairingsToEligibility,
  saveDistributionBoardSnapshot,
  upsertEligibilityRecord,
  type CourseEligibilityRecord,
  type DerivedDistributionPairing,
  type DistributionRowStatus,
  type FacultyCourseAssignmentDraft,
  type SectionConstraintMode,
} from "@/features/admin/services/eligibilityService";
import { fetchFaculty } from "@/features/admin/services/facultyService";
import { useAuth } from "@/features/auth/AuthProvider";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import {
  parseDistributionBoardRowsFromText,
  parseDistributionBoardRowsFromXlsxBytes,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";
import { cn } from "@/lib/utils";

type EligibilityFilter =
  | "all"
  | "eligible"
  | "blocked"
  | "prioritized"
  | "section-ruled";

type FacultyCourseDraftState = {
  status: "default" | "allowed" | "blocked";
  priority: number | null;
  preferredSections: string[];
  sectionConstraintMode: SectionConstraintMode;
};

const eligibilitySchema = z.object({
  acronym: z
    .string()
    .trim()
    .min(1, "Select or enter a faculty acronym.")
    .max(24, "Acronym is too long."),
  course_code: z
    .string()
    .trim()
    .min(1, "Select or enter a course code (e.g. CSE-2101).")
    .max(40, "Course code is too long."),
  is_eligible: z.boolean(),
  preferred_sections: z.array(z.string()),
  section_constraint_mode: z.enum(["none", "preferred", "required"]),
  priority: z
    .string()
    .trim()
    .refine(
      (v) =>
        v === "" ||
        (/^\d+$/.test(v) && Number.parseInt(v, 10) >= 1 && Number.parseInt(v, 10) <= 99),
      "Priority must be a whole number from 1 to 99, or left blank.",
    ),
}).superRefine((values, context) => {
    if (
      values.is_eligible &&
      values.section_constraint_mode !== "none" &&
      values.preferred_sections.length === 0
    ) {
      context.addIssue({
        code: "custom",
        path: ["preferred_sections"],
        message: "Select at least one active section for this section rule.",
      });
    }
});

type EligibilityFormValues = z.infer<typeof eligibilitySchema>;

function toFormValues(record: CourseEligibilityRecord | null): EligibilityFormValues {
  if (!record) {
    return {
      acronym: "",
      course_code: "",
      is_eligible: true,
      priority: "",
      preferred_sections: [],
      section_constraint_mode: "none",
    };
  }
  return {
    acronym: record.acronym,
    course_code: record.course_code,
    is_eligible: record.is_eligible,
    priority: record.priority !== null ? String(record.priority) : "",
    preferred_sections: record.preferred_sections,
    section_constraint_mode: record.section_constraint_mode,
  };
}

export function ManageCourseEligibilityPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchParams] = useSearchParams();
  const facultyFromUrl = (searchParams.get("faculty") ?? "").trim().toUpperCase();
  const courseFromUrl = normalizeCourseCode(searchParams.get("course"));
  const urlSelectionApplied = useRef(false);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<EligibilityFilter>("all");
  const [viewMode, setViewMode] = useState<
    "ledger" | "by-faculty" | "distribution"
  >(facultyFromUrl ? "by-faculty" : "ledger");
  const distributionFileInputRef = useRef<HTMLInputElement>(null);
  const [boardSearch, setBoardSearch] = useState("");
  const [boardBatchFilter, setBoardBatchFilter] = useState<string>("all");
  const [boardDeptFilter, setBoardDeptFilter] = useState<string>("all");
  const [boardStatusFilter, setBoardStatusFilter] = useState<
    "all" | DistributionRowStatus
  >("all");
  const [assignFacultyAcronym, setAssignFacultyAcronym] =
    useState(facultyFromUrl);
  const [assignCourseSearch, setAssignCourseSearch] = useState(courseFromUrl);
  const [customCourses, setCustomCourses] = useState<string[]>([]);
  const [newCustomCourse, setNewCustomCourse] = useState("");
  const [assignDrafts, setAssignDrafts] = useState<
    Record<string, FacultyCourseDraftState>
  >({});
  const [assignDirty, setAssignDirty] = useState(false);
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [pendingSelectId, setPendingSelectId] = useState<
    string | "new" | null | undefined
  >(undefined);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);

  const {
    data: records = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["admin-timetable-eligibility", isDevPreview],
    queryFn: () => fetchEligibilityRecords(isDevPreview),
    retry: false,
  });

  const { data: facultyList = [] } = useQuery({
    queryKey: ["admin-timetable-faculty", isDevPreview],
    queryFn: () => fetchFaculty(isDevPreview),
    retry: false,
  });

  const sectionsQuery = useQuery({
    queryKey: ["admin-eligibility-sections", isDevPreview],
    queryFn: () => fetchAvailableSections(isDevPreview),
    retry: false,
  });
  const availableSections = sectionsQuery.data ?? [];

  const boardQuery = useQuery({
    queryKey: ["admin-distribution-board", isDevPreview],
    queryFn: () => fetchDistributionBoardSnapshot(isDevPreview),
    retry: false,
  });
  const boardSnapshot = boardQuery.data ?? null;
  const boardRows = boardSnapshot?.rows ?? [];

  const facultyCoursesUnion = useMemo(() => {
    const all = new Set<string>();
    for (const f of facultyList) {
      for (const c of f.courses) {
        const clean = c.trim().toUpperCase();
        if (clean) all.add(clean);
      }
    }
    return Array.from(all);
  }, [facultyList]);

  const { data: courseOptionsRaw = [] } = useQuery({
    queryKey: [
      "admin-dynamic-courses",
      isDevPreview,
      records.map((r) => r.course_code).join(","),
      facultyCoursesUnion.join(","),
    ],
    queryFn: () =>
      fetchDynamicCourseOptions(isDevPreview, records, facultyCoursesUnion),
    retry: false,
  });

  const facultyByAcronym = useMemo(() => {
    const map = new Map<
      string,
      { label: string; isActive: boolean }
    >();
    for (const f of facultyList) {
      map.set(f.acronym.toUpperCase(), {
        label: f.full_name?.trim() || f.dept || "Faculty",
        isActive: f.is_active !== false,
      });
    }
    return map;
  }, [facultyList]);

  const facultyNameByAcronym = useMemo(() => {
    const map = new Map<string, string>();
    for (const [acronym, info] of facultyByAcronym.entries()) {
      map.set(acronym, info.label);
    }
    return map;
  }, [facultyByAcronym]);

  const facultyComboboxOptions = useMemo<ComboboxOption[]>(() => {
    const map = new Map<string, { option: ComboboxOption; isActive: boolean }>();
    for (const f of facultyList) {
      const code = f.acronym.toUpperCase();
      const subtitleBase = f.dept ?? f.designation ?? undefined;
      map.set(code, {
        isActive: f.is_active !== false,
        option: {
          value: code,
          label: f.full_name?.trim() || code,
          subtitle:
            f.is_active === false
              ? `${subtitleBase ? `${subtitleBase} · ` : ""}(Inactive)`
              : subtitleBase,
        },
      });
    }
    for (const r of records) {
      const code = r.acronym.toUpperCase();
      if (!map.has(code)) {
        map.set(code, {
          isActive: false,
          option: {
            value: code,
            label: code,
            subtitle: "Existing rule · (Removed)",
          },
        });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return a.option.value.localeCompare(b.option.value);
      })
      .map((entry) => entry.option);
  }, [facultyList, records]);

  const courseTitleByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of courseOptionsRaw) {
      map.set(c.code.toUpperCase(), c.title);
    }
    return map;
  }, [courseOptionsRaw]);

  const courseComboboxOptions = useMemo<ComboboxOption[]>(
    () =>
      courseOptionsRaw.map((c) => ({
        value: c.code,
        label: c.title !== c.code ? c.title : "Detected in catalog / faculty",
      })),
    [courseOptionsRaw],
  );

  const selectedRecord = useMemo(
    () =>
      selectedId && selectedId !== "new"
        ? records.find((r) => r.id === selectedId) ?? null
        : null,
    [records, selectedId],
  );

  const form = useForm<EligibilityFormValues>({
    resolver: zodResolver(eligibilitySchema),
    defaultValues: toFormValues(null),
  });

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isDirty },
  } = form;

  const isEligibleValue = watch("is_eligible");

  const openInspector = (target: string | "new" | null) => {
    if (isDirty && target !== selectedId) {
      setPendingSelectId(target);
      return;
    }
    setSelectedId(target);
    if (target === "new") {
      reset(toFormValues(null));
    } else if (target) {
      const rec = records.find((r) => r.id === target) ?? null;
      reset(toFormValues(rec));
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
    mutationFn: async (values: EligibilityFormValues) => {
      const parsedPriority =
        values.priority.trim() !== ""
          ? Number.parseInt(values.priority.trim(), 10)
          : null;
      return upsertEligibilityRecord(
        {
          acronym: values.acronym,
          course_code: values.course_code,
          is_eligible: values.is_eligible,
          priority: parsedPriority,
          preferred_sections: values.preferred_sections,
          section_constraint_mode: values.section_constraint_mode,
        },
        isDevPreview,
      );
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({
        queryKey: ["admin-timetable-eligibility"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-dashboard-counts"],
      });
      setSelectedId(saved.id);
      reset(toFormValues(saved));
      toast.success(
        `Saved rule: ${saved.acronym} -> ${saved.course_code}`,
      );
    },
    onError: (err) => {
      toast.error("Could not save eligibility rule", {
        description:
          err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({
      ids,
      isEligible,
    }: {
      ids: string[];
      isEligible: boolean;
    }) => bulkSetEligibilityStatus(ids, isEligible, isDevPreview),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({
        queryKey: ["admin-timetable-eligibility"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-dashboard-counts"],
      });
      toast.success(
        `${vars.ids.length} rule(s) marked ${vars.isEligible ? "eligible" : "blocked"}`,
      );
    },
    onError: (err) => {
      toast.error("Bulk status update failed", {
        description:
          err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (ids: string[]) => deleteEligibilityRecords(ids, isDevPreview),
    onSuccess: (_data, ids) => {
      void queryClient.invalidateQueries({
        queryKey: ["admin-timetable-eligibility"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-dashboard-counts"],
      });
      if (selectedId && ids.includes(selectedId)) {
        setSelectedId(null);
        reset(toFormValues(null));
      }
      setDeleteIds(null);
      toast.success(`Removed ${ids.length} eligibility rule(s)`);
    },
    onError: (err) => {
      toast.error("Could not remove eligibility rules", {
        description:
          err instanceof Error ? err.message : "Database delete failed.",
      });
    },
  });

  const counts = useMemo(
    () => ({
      all: records.length,
      eligible: records.filter((r) => r.is_eligible).length,
      blocked: records.filter((r) => !r.is_eligible).length,
      prioritized: records.filter((r) => r.priority !== null).length,
      sectionRuled: records.filter(
        (r) => r.section_constraint_mode !== "none",
      ).length,
    }),
    [records],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((row) => {
      if (filter === "eligible" && !row.is_eligible) return false;
      if (filter === "blocked" && row.is_eligible) return false;
      if (filter === "prioritized" && row.priority === null) return false;
      if (filter === "section-ruled" && row.section_constraint_mode === "none") {
        return false;
      }
      if (!q) return true;
      const facultyName = (
        facultyNameByAcronym.get(row.acronym.toUpperCase()) ?? ""
      ).toLowerCase();
      const courseTitle = (
        courseTitleByCode.get(row.course_code.toUpperCase()) ?? ""
      ).toLowerCase();
      return (
        row.acronym.toLowerCase().includes(q) ||
        row.course_code.toLowerCase().includes(q) ||
        facultyName.includes(q) ||
        courseTitle.includes(q)
      );
    });
  }, [records, filter, search, facultyNameByAcronym, courseTitleByCode]);

  const columns = useMemo<DataLedgerColumn<CourseEligibilityRecord>[]>(
    () => [
      {
        id: "acronym",
        header: "Faculty",
        accessor: (r) => r.acronym,
        cell: (r) => {
          const info = facultyByAcronym.get(r.acronym.toUpperCase());
          return (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
                  {r.acronym}
                </span>
                {info ? (
                  !info.isActive && (
                    <Badge tone="neutral">Inactive</Badge>
                  )
                ) : (
                  facultyList.length > 0 && (
                    <Badge tone="conflict">Removed</Badge>
                  )
                )}
              </div>
              {info?.label && (
                <div className="truncate text-[11.5px] text-[var(--ink-muted)]">
                  {info.label}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "course_code",
        header: "Course",
        accessor: (r) => r.course_code,
        cell: (r) => {
          const title = courseTitleByCode.get(r.course_code.toUpperCase());
          return (
            <div className="min-w-0">
              <div className="flex items-center gap-1">
                <span className="font-mono-tabular font-medium text-[var(--ink-primary)]">
                  {r.course_code}
                </span>
                <HoverCopyButton
                  value={r.course_code}
                  label={`course code ${r.course_code}`}
                />
              </div>
              {title && title !== r.course_code && (
                <div className="truncate text-[11.5px] text-[var(--ink-muted)]">
                  {title}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "is_eligible",
        header: "Status",
        accessor: (r) => (r.is_eligible ? "Eligible" : "Blocked"),
        cell: (r) => (
          <Badge tone={r.is_eligible ? "pine" : "conflict"}>
            {r.is_eligible ? "Eligible" : "Blocked"}
          </Badge>
        ),
      },
      {
        id: "priority",
        header: "Priority",
        accessor: (r) => r.priority ?? 999,
        align: "right",
        cell: (r) => (
          <span className="font-mono-tabular text-[var(--ink-primary)]">
            {r.priority !== null ? `#${r.priority}` : "—"}
          </span>
        ),
      },
      {
        id: "sections",
        header: "Section rule",
        accessor: (r) =>
          r.section_constraint_mode === "none"
            ? "None"
            : `${r.section_constraint_mode}: ${r.preferred_sections.join(", ")}`,
        cell: (r) =>
          r.section_constraint_mode === "none" ? (
            <span className="text-[var(--ink-muted)]">No restriction</span>
          ) : (
            <div className="min-w-0">
              <Badge tone="neutral">
                {r.section_constraint_mode === "required"
                  ? "Must teach"
                  : "Preferred"}
              </Badge>
              <div className="mt-1 max-w-[220px] truncate text-[11.5px] text-[var(--ink-secondary)]">
                {r.preferred_sections.join(", ")}
              </div>
            </div>
          ),
      },
    ],
    [facultyByAcronym, facultyList.length, courseTitleByCode],
  );

  const bulkActions = useMemo<BulkActionItem[]>(
    () => [
      {
        id: "mark-eligible",
        label: "Mark Eligible",
        tone: "pine",
        disabled: bulkStatusMutation.isPending,
        onAction: (ids) =>
          bulkStatusMutation.mutate({ ids, isEligible: true }),
      },
      {
        id: "mark-blocked",
        label: "Mark Blocked",
        tone: "secondary",
        disabled: bulkStatusMutation.isPending,
        onAction: (ids) =>
          bulkStatusMutation.mutate({ ids, isEligible: false }),
      },
      {
        id: "delete",
        label: "Delete",
        tone: "destructive",
        disabled: deleteMutation.isPending,
        onAction: (ids) => setDeleteIds(ids),
      },
    ],
    [bulkStatusMutation, deleteMutation.isPending],
  );

  const coverageSummary = useMemo(() => {
    const activeFaculty = facultyList.filter((f) => f.is_active);
    const eligibleAcronyms = new Set(
      records.filter((r) => r.is_eligible).map((r) => r.acronym.toUpperCase()),
    );
    const eligibleFacultyCount = activeFaculty.filter((f) =>
      eligibleAcronyms.has(f.acronym.toUpperCase()),
    ).length;

    const coveredCourseCodes = new Set(
      records.filter((r) => r.is_eligible).map((r) => r.course_code.toUpperCase()),
    );
    const totalCoursesCount = courseOptionsRaw.length;
    const coveredCoursesCount = courseOptionsRaw.filter((c) =>
      coveredCourseCodes.has(c.code.toUpperCase()),
    ).length;

    return {
      eligibleFacultyCount,
      activeFacultyCount: activeFaculty.length,
      coveredCoursesCount,
      totalCoursesCount,
    };
  }, [courseOptionsRaw, facultyList, records]);

  const allAssignableCourses = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of courseOptionsRaw) {
      map.set(c.code.toUpperCase(), c.title);
    }
    for (const raw of customCourses) {
      const code = raw.trim().toUpperCase();
      if (code && !map.has(code)) map.set(code, code);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, title]) => ({ code, title }));
  }, [courseOptionsRaw, customCourses]);

  const selectFacultyForBatch = useCallback(
    (acronym: string) => {
      const clean = acronym.trim().toUpperCase();
      setAssignFacultyAcronym(clean);
      const nextDrafts: Record<string, FacultyCourseDraftState> = {};
      for (const r of records) {
        if (r.acronym.toUpperCase() === clean) {
          nextDrafts[r.course_code.toUpperCase()] = {
            status: r.is_eligible ? "allowed" : "blocked",
            priority: r.priority,
            preferredSections: r.preferred_sections,
            sectionConstraintMode: r.section_constraint_mode,
          };
        }
      }
      setAssignDrafts(nextDrafts);
      setAssignDirty(false);
    },
    [records],
  );

  useEffect(() => {
    if (urlSelectionApplied.current || isLoading) return;
    if (!facultyFromUrl && !courseFromUrl) return;
    urlSelectionApplied.current = true;
    if (facultyFromUrl) {
      setViewMode("by-faculty");
      selectFacultyForBatch(facultyFromUrl);
    } else {
      setSearch(courseFromUrl);
    }
    if (courseFromUrl) {
      setAssignCourseSearch(courseFromUrl);
      if (
        !courseOptionsRaw.some(
          (c) => c.code.toUpperCase() === courseFromUrl.toUpperCase(),
        )
      ) {
        setCustomCourses((prev) =>
          prev.includes(courseFromUrl) ? prev : [...prev, courseFromUrl],
        );
      }
    }
  }, [
    courseFromUrl,
    courseOptionsRaw,
    facultyFromUrl,
    isLoading,
    selectFacultyForBatch,
  ]);

  const batchAssignMutation = useMutation({
    mutationFn: async () => {
      if (!assignFacultyAcronym) return;
      const existingForFaculty = records.filter(
        (r) => r.acronym.toUpperCase() === assignFacultyAcronym.toUpperCase(),
      );
      const drafts: FacultyCourseAssignmentDraft[] =
        allAssignableCourses.map(({ code }) => ({
          courseCode: code,
          ...(assignDrafts[code] ?? {
            status: "default" as const,
            priority: null,
            preferredSections: [],
            sectionConstraintMode: "none" as const,
          }),
        }));
      await batchSaveFacultyEligibility(
        assignFacultyAcronym,
        drafts,
        existingForFaculty,
        isDevPreview,
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-eligibility"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-engine-baseline-config"] });
      setAssignDirty(false);
      toast.success(`Saved eligibility assignments for ${assignFacultyAcronym}`);
    },
    onError: (err) => {
      toast.error("Batch eligibility save failed", {
        description: err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const distributionPlan = useMemo(
    () => deriveDistributionEligibilityPlan(boardRows, records),
    [boardRows, records],
  );

  const boardBatches = useMemo(
    () =>
      Array.from(
        new Set(boardRows.map((r) => r.batch.trim()).filter(Boolean)),
      ).sort((a, b) => {
        const na = Number(a);
        const nb = Number(b);
        return Number.isFinite(na) && Number.isFinite(nb)
          ? nb - na
          : a.localeCompare(b);
      }),
    [boardRows],
  );

  const boardDepartments = useMemo(
    () =>
      Array.from(
        new Set(boardRows.map((r) => r.conductingDept.trim()).filter(Boolean)),
      ).sort((a, b) => a.localeCompare(b)),
    [boardRows],
  );

  const boardRowCounts = useMemo(() => {
    let ready = 0;
    let saved = 0;
    let blocked = 0;
    let unassigned = 0;
    for (const c of distributionPlan.rowClassifications.values()) {
      if (c.status === "ready_to_sync") ready += 1;
      else if (c.status === "already_saved") saved += 1;
      else if (c.status === "blocked_conflict") blocked += 1;
      else unassigned += 1;
    }
    return {
      all: boardRows.length,
      ready_to_sync: ready,
      already_saved: saved,
      blocked_conflict: blocked,
      unassigned,
    };
  }, [boardRows.length, distributionPlan.rowClassifications]);

  const filteredBoardRows = useMemo(() => {
    const q = boardSearch.trim().toLowerCase();
    return boardRows.filter((row) => {
      const classification = distributionPlan.rowClassifications.get(row.id);
      if (
        boardStatusFilter !== "all" &&
        classification?.status !== boardStatusFilter
      ) {
        return false;
      }
      if (boardBatchFilter !== "all" && row.batch.trim() !== boardBatchFilter) {
        return false;
      }
      if (
        boardDeptFilter !== "all" &&
        row.conductingDept.trim() !== boardDeptFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        row.courseCode.toLowerCase().includes(q) ||
        row.courseTitle.toLowerCase().includes(q) ||
        row.batch.toLowerCase().includes(q) ||
        row.section.toLowerCase().includes(q) ||
        row.conductingDept.toLowerCase().includes(q) ||
        row.teacherRaw.toLowerCase().includes(q) ||
        row.teacherAcronyms.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [
    boardBatchFilter,
    boardDeptFilter,
    boardRows,
    boardSearch,
    boardStatusFilter,
    distributionPlan.rowClassifications,
  ]);

  const uploadBoardMutation = useMutation({
    mutationFn: async ({
      fileName,
      rows,
      sourceHash,
    }: {
      fileName: string;
      rows: DistributionBoardRow[];
      sourceHash: string | null;
    }) =>
      saveDistributionBoardSnapshot(
        {
          id: boardSnapshot?.id ?? null,
          sourceName: fileName,
          sourceHash,
          sheetName: "Course Distribution",
          rows,
          resolvedAt: null,
        },
        isDevPreview,
      ),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({
        queryKey: ["admin-distribution-board"],
      });
      setBoardBatchFilter("all");
      setBoardDeptFilter("all");
      setBoardStatusFilter("all");
      toast.success(
        `Imported ${saved.rowCount} distribution row(s) from ${saved.sourceName}`,
      );
    },
    onError: (err) => {
      toast.error("Could not save distribution board", {
        description:
          err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const resolveBoardMutation = useMutation({
    mutationFn: async ({
      pairings,
      includeBlockedOverrides = false,
    }: {
      pairings: readonly DerivedDistributionPairing[];
      includeBlockedOverrides?: boolean;
    }) => {
      const result = await resolveDistributionPairingsToEligibility(
        pairings,
        isDevPreview,
        { includeBlockedOverrides },
      );
      if (boardSnapshot && (result.upsertedCount > 0 || result.mergedCount > 0)) {
        await saveDistributionBoardSnapshot(
          {
            id: boardSnapshot.id,
            sourceName: boardSnapshot.sourceName,
            sourceHash: boardSnapshot.sourceHash,
            sheetName: boardSnapshot.sheetName,
            rows: boardSnapshot.rows,
            resolvedAt: new Date().toISOString(),
          },
          isDevPreview,
        );
      }
      return result;
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: ["admin-timetable-eligibility"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-dashboard-counts"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-distribution-board"],
      });
      const totalSaved = result.upsertedCount + result.mergedCount;
      if (totalSaved === 0 && result.skippedBlockedCount > 0) {
        toast.info(
          `Skipped ${result.skippedBlockedCount} blocked conflict(s). Unblock individual pairings explicitly if needed.`,
        );
      } else {
        toast.success(
          `Resolved ${result.upsertedCount} new rule(s) and merged ${result.mergedCount} section rule(s)` +
            (result.skippedBlockedCount > 0
              ? ` (${result.skippedBlockedCount} blocked skipped)`
              : ""),
        );
      }
    },
    onError: (err) => {
      toast.error("Could not resolve distribution into eligibility", {
        description:
          err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const clearBoardMutation = useMutation({
    mutationFn: () => clearDistributionBoardSnapshot(isDevPreview),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["admin-distribution-board"],
      });
      toast.success(
        "Cleared distribution board view. Saved eligibility rules were kept.",
      );
    },
    onError: (err) => {
      toast.error("Could not clear distribution board", {
        description:
          err instanceof Error ? err.message : "Database delete failed.",
      });
    },
  });

  const handleDistributionFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const lowerName = file.name.toLowerCase();
      let parsedRows: DistributionBoardRow[] = [];
      let sourceHash: string | null = null;

      if (lowerName.endsWith(".csv") || lowerName.endsWith(".tsv") || lowerName.endsWith(".txt")) {
        const text = await file.text();
        parsedRows = parseDistributionBoardRowsFromText(text);
      } else {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (typeof crypto !== "undefined" && crypto.subtle) {
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          sourceHash = Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
        }
        parsedRows = await parseDistributionBoardRowsFromXlsxBytes(bytes);
      }

      if (parsedRows.length === 0) {
        toast.error("No course distribution rows found", {
          description:
            "Check that the workbook has a Course Distribution sheet with Batch, Section, Course Code, and Teacher columns.",
        });
        return;
      }

      uploadBoardMutation.mutate({
        fileName: file.name,
        rows: parsedRows,
        sourceHash,
      });
    } catch (err) {
      toast.error("Could not read distribution file", {
        description:
          err instanceof Error ? err.message : "Unsupported or corrupted file.",
      });
    }
  };

  const filterChips: Array<{ id: EligibilityFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: counts.all },
    { id: "eligible", label: "Eligible", count: counts.eligible },
    { id: "blocked", label: "Blocked", count: counts.blocked },
    { id: "prioritized", label: "Prioritized", count: counts.prioritized },
    { id: "section-ruled", label: "Section rules", count: counts.sectionRuled },
  ];

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Course Eligibility"
        subtitle="Set who may teach each course, preferred assignments, and section-specific requirements."
        count={records.length}
        countLabel="rules"
        actions={
          <>
            <div
              role="group"
              aria-label="Eligibility view mode"
              className="inline-flex h-[36px] items-center rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-surface)] p-0.5"
            >
              <button
                type="button"
                aria-pressed={viewMode === "ledger"}
                onClick={() => setViewMode("ledger")}
                className={cn(
                  "h-[30px] cursor-pointer rounded-[5px] border px-3 text-[12.5px] font-medium transition-colors",
                  viewMode === "ledger"
                    ? "border-[var(--border-strong)] bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                    : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                )}
              >
                All Rules
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "by-faculty"}
                data-testid="eligibility-assign-by-faculty-tab"
                onClick={() => setViewMode("by-faculty")}
                className={cn(
                  "h-[30px] cursor-pointer rounded-[5px] border px-3 text-[12.5px] font-medium transition-colors",
                  viewMode === "by-faculty"
                    ? "border-[var(--border-strong)] bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                    : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                )}
              >
                By Teacher
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "distribution"}
                data-testid="eligibility-distribution-board-tab"
                onClick={() => setViewMode("distribution")}
                className={cn(
                  "h-[30px] cursor-pointer rounded-[5px] border px-3 text-[12.5px] font-medium transition-colors",
                  viewMode === "distribution"
                    ? "border-[var(--border-strong)] bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                    : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                )}
              >
                Distribution Board
              </button>
            </div>

            <Button
              variant={viewMode === "distribution" ? "secondary" : "primary"}
              size="md"
              onClick={() => {
                setViewMode("ledger");
                openInspector("new");
              }}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Add Rule</span>
            </Button>
          </>
        }
      />

      {/* Live Coverage Summary Strip */}
      <div
        data-testid="eligibility-coverage-strip"
        className="ledger-card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5 text-[12px]"
      >
        <span className="font-mono-tabular text-[var(--ink-primary)]">
          <strong>Eligible faculty:</strong>{" "}
          {coverageSummary.eligibleFacultyCount} /{" "}
          {coverageSummary.activeFacultyCount} active
        </span>
        <span className="font-mono-tabular text-[var(--ink-primary)]">
          <strong>Courses covered:</strong>{" "}
          {coverageSummary.coveredCoursesCount} /{" "}
          {coverageSummary.totalCoursesCount} derived courses
        </span>
      </div>

      {viewMode === "distribution" ? (
        <section
          data-testid="eligibility-distribution-board-panel"
          className="space-y-4"
        >
          <input
            ref={distributionFileInputRef}
            type="file"
            accept=".xlsx,.csv,.tsv"
            aria-label="Upload course distribution file"
            data-testid="distribution-board-file-input"
            className="sr-only"
            onChange={(e) => void handleDistributionFileChange(e)}
          />

          {/* Persisted Board & Upload Header */}
          <div className="ledger-card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Table size={16} className="text-[var(--ink-secondary)]" aria-hidden="true" />
                <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  {boardSnapshot
                    ? boardSnapshot.sourceName
                    : "Course Distribution Board"}
                </span>
                {boardSnapshot && (
                  <Badge tone={boardSnapshot.resolvedAt ? "pine" : "neutral"}>
                    {boardSnapshot.resolvedAt ? "Persisted & Resolved" : "Saved Draft"}
                  </Badge>
                )}
              </div>
              <p className="text-[12px] text-[var(--ink-secondary)]">
                {boardSnapshot
                  ? `${boardSnapshot.rowCount} offering(s) stored in database. Resolved eligibility rules apply automatically to future routine runs without re-uploading.`
                  : "Upload an offered-courses workbook (.xlsx, .csv, or .tsv) to inspect pairings and resolve them into Course Eligibility once."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {boardRows.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={clearBoardMutation.isPending}
                  onClick={() => clearBoardMutation.mutate()}
                >
                  <Trash size={14} aria-hidden="true" />
                  <span>Clear Board</span>
                </Button>
              )}
              <Button
                type="button"
                variant={boardRows.length === 0 ? "primary" : "secondary"}
                size="md"
                disabled={uploadBoardMutation.isPending}
                onClick={() => distributionFileInputRef.current?.click()}
              >
                <UploadSimple size={15} aria-hidden="true" />
                <span>
                  {uploadBoardMutation.isPending
                    ? "Importing..."
                    : boardRows.length > 0
                      ? "Replace File"
                      : "Upload Distribution"}
                </span>
              </Button>
              {boardRows.length > 0 && (
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  data-testid="resolve-distribution-button"
                  disabled={
                    resolveBoardMutation.isPending ||
                    distributionPlan.summary.resolvablePairings === 0
                  }
                  onClick={() =>
                    resolveBoardMutation.mutate({
                      pairings: distributionPlan.pairings,
                    })
                  }
                >
                  <CheckCircle size={15} aria-hidden="true" />
                  <span>
                    {resolveBoardMutation.isPending
                      ? "Saving..."
                      : distributionPlan.summary.resolvablePairings > 0
                        ? `Resolve & Save to Eligibility (${distributionPlan.summary.resolvablePairings})`
                        : "All Pairings Saved"}
                  </span>
                </Button>
              )}
            </div>
          </div>

          {boardQuery.isLoading ? (
            <LedgerTableSkeleton label="Loading persisted distribution board" />
          ) : boardRows.length === 0 ? (
            <LedgerEmptyState
              icon={<Table size={20} aria-hidden="true" />}
              title="No distribution workbook loaded yet"
              description="Upload your semester course distribution (.xlsx or .csv). Once resolved into Course Eligibility, future sessions and routine runs will use the saved database rules automatically."
              actionLabel="Upload Distribution"
              onAction={() => distributionFileInputRef.current?.click()}
            />
          ) : (
            <>
              {/* Dynamic Resolution Summary Strip */}
              <div
                data-testid="distribution-resolution-summary"
                className="ledger-card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5 text-[12px]"
              >
                <span className="font-mono-tabular text-[var(--ink-primary)]">
                  <strong>Ready to sync:</strong>{" "}
                  {distributionPlan.summary.resolvablePairings}
                </span>
                <span className="font-mono-tabular text-[var(--ink-primary)]">
                  <strong>Already saved:</strong>{" "}
                  {distributionPlan.summary.alreadySavedPairings}
                </span>
                <span className="font-mono-tabular text-[var(--ink-primary)]">
                  <strong>Blocked conflicts:</strong>{" "}
                  {distributionPlan.summary.blockedConflictPairings}
                </span>
                <span className="font-mono-tabular text-[var(--ink-muted)]">
                  <strong>Unassigned (TBA):</strong>{" "}
                  {distributionPlan.summary.unassignedRows}
                </span>
              </div>

              {/* Dynamic Filters & Search */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <AnimatedTabs<"all" | DistributionRowStatus>
                  value={boardStatusFilter}
                  onValueChange={setBoardStatusFilter}
                  ariaLabel="Filter distribution board rows"
                  idPrefix="distribution-board-status"
                  variant="pill"
                  tabs={[
                    { value: "all", label: "All", badge: boardRowCounts.all },
                    {
                      value: "ready_to_sync",
                      label: "Ready to Sync",
                      badge: boardRowCounts.ready_to_sync,
                    },
                    {
                      value: "already_saved",
                      label: "Already Saved",
                      badge: boardRowCounts.already_saved,
                    },
                    {
                      value: "blocked_conflict",
                      label: "Blocked Conflict",
                      badge: boardRowCounts.blocked_conflict,
                    },
                    {
                      value: "unassigned",
                      label: "Unassigned",
                      badge: boardRowCounts.unassigned,
                    },
                  ]}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter by batch"
                    value={boardBatchFilter}
                    onChange={(e) => setBoardBatchFilter(e.target.value)}
                    className="h-[36px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--ink-primary)]"
                  >
                    <option value="all">All batches</option>
                    {boardBatches.map((b) => (
                      <option key={b} value={b}>
                        Batch {b}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter by department"
                    value={boardDeptFilter}
                    onChange={(e) => setBoardDeptFilter(e.target.value)}
                    className="h-[36px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--ink-primary)]"
                  >
                    <option value="all">All departments</option>
                    {boardDepartments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>

                  <div className="relative w-full sm:w-[240px]">
                    <MagnifyingGlass
                      size={15}
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={boardSearch}
                      onChange={(e) => setBoardSearch(e.target.value)}
                      placeholder="Search course, teacher, section..."
                      aria-label="Search distribution board"
                      className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-8 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--ink-primary)] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {filteredBoardRows.length === 0 ? (
                <LedgerFilterEmpty
                  message="No distribution rows match your active search or filters."
                  onReset={() => {
                    setBoardSearch("");
                    setBoardBatchFilter("all");
                    setBoardDeptFilter("all");
                    setBoardStatusFilter("all");
                  }}
                />
              ) : (
                <div className="ledger-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table
                      data-testid="distribution-board-table"
                      className="w-full border-collapse text-left text-[12.5px]"
                    >
                      <thead>
                        <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11.5px] font-semibold text-[var(--ink-secondary)]">
                          <th className="px-3.5 py-2.5">Batch</th>
                          <th className="px-3.5 py-2.5">Section</th>
                          <th className="px-3.5 py-2.5">Course</th>
                          <th className="px-3.5 py-2.5">Dept / Cr</th>
                          <th className="px-3.5 py-2.5">Teacher</th>
                          <th className="px-3.5 py-2.5">Eligibility Status</th>
                          <th className="px-3.5 py-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                        {filteredBoardRows.map((row) => {
                          const classification =
                            distributionPlan.rowClassifications.get(row.id);
                          const status = classification?.status ?? "unassigned";
                          const pairings = classification?.pairings ?? [];
                          const hasRequired = pairings.some(
                            (p) =>
                              p.existingRecord?.section_constraint_mode ===
                              "required",
                          );

                          return (
                            <tr
                              key={row.id}
                              className="transition-colors hover:bg-[var(--surface-hover)]"
                            >
                              <td className="font-mono-tabular whitespace-nowrap px-3.5 py-2.5 font-medium text-[var(--ink-primary)]">
                                {row.batch || "—"}
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-3.5 py-2.5 text-[var(--ink-primary)]">
                                {row.sectionKey ?? (row.section || "—")}
                              </td>
                              <td className="min-w-[200px] px-3.5 py-2.5">
                                <div className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
                                  {row.courseCode}
                                </div>
                                {row.courseTitle &&
                                  row.courseTitle !== row.courseCode && (
                                    <div className="max-w-[260px] truncate text-[11.5px] text-[var(--ink-muted)]">
                                      {row.courseTitle}
                                    </div>
                                  )}
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5 text-[var(--ink-secondary)]">
                                <span className="font-mono-tabular">
                                  {row.conductingDept || "—"}
                                  {row.credit !== null ? ` · ${row.credit} cr` : ""}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5">
                                {row.teacherAcronyms.length > 0 ? (
                                  <span className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
                                    {row.teacherAcronyms.join(" / ")}
                                  </span>
                                ) : (
                                  <Badge tone="neutral">
                                    {row.teacherRaw || "TBA"}
                                  </Badge>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5">
                                {status === "already_saved" && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge tone="pine">Already Saved</Badge>
                                    {hasRequired && (
                                      <Badge tone="neutral">Must teach</Badge>
                                    )}
                                  </div>
                                )}
                                {status === "ready_to_sync" && (
                                  <Badge tone="neutral">
                                    {pairings.some(
                                      (p) => p.status === "needs_section_merge",
                                    )
                                      ? "Merge Sections"
                                      : "Ready to Sync"}
                                  </Badge>
                                )}
                                {status === "blocked_conflict" && (
                                  <div className="flex items-center gap-1.5">
                                    <Badge tone="conflict">
                                      <Warning size={12} aria-hidden="true" />
                                      <span className="ml-1">Blocked Conflict</span>
                                    </Badge>
                                  </div>
                                )}
                                {status === "unassigned" && (
                                  <Badge tone="neutral">Unassigned</Badge>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                                {status === "ready_to_sync" && (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled={resolveBoardMutation.isPending}
                                    onClick={() =>
                                      resolveBoardMutation.mutate({
                                        pairings,
                                      })
                                    }
                                  >
                                    Save
                                  </Button>
                                )}
                                {status === "blocked_conflict" && (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled={resolveBoardMutation.isPending}
                                    onClick={() =>
                                      resolveBoardMutation.mutate({
                                        pairings,
                                        includeBlockedOverrides: true,
                                      })
                                    }
                                  >
                                    Unblock & Allow
                                  </Button>
                                )}
                                {status === "already_saved" && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      setSearch(row.courseCode);
                                      setViewMode("ledger");
                                    }}
                                  >
                                    View Rule
                                  </Button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      ) : viewMode === "by-faculty" ? (
        <section
          data-testid="eligibility-by-faculty-panel"
          className="ledger-card space-y-4 p-5"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[300px_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <label
                htmlFor="assign-faculty-combobox"
                className="block text-[12.5px] font-semibold text-[var(--ink-primary)]"
              >
                Select Faculty Member
              </label>
              <CommandCombobox
                id="assign-faculty-combobox"
                value={assignFacultyAcronym}
                onChange={selectFacultyForBatch}
                options={facultyComboboxOptions}
                placeholder="Choose faculty..."
                searchPlaceholder="Search faculty acronym or name..."
                emptyLabel="No faculty found."
              />
              <p className="text-[12px] text-[var(--ink-secondary)]">
                Set each course to Default, Allowed, or Blocked. Lower priority
                numbers are preferred when the engine assigns pending faculty.
              </p>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <MagnifyingGlass
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={assignCourseSearch}
                    onChange={(e) => setAssignCourseSearch(e.target.value)}
                    placeholder="Filter derived courses..."
                    aria-label="Filter derived courses"
                    className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-8 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)]"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newCustomCourse}
                    onChange={(e) => setNewCustomCourse(e.target.value)}
                    placeholder="Add code (e.g. CSE-4101)"
                    aria-label="Add custom course code"
                    className="font-mono-tabular h-[36px] w-[170px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--ink-primary)] uppercase focus:border-[var(--accent-brand)]"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      const code = newCustomCourse.trim().toUpperCase();
                      if (!code) return;
                      setCustomCourses((prev) =>
                        prev.includes(code) ? prev : [...prev, code],
                      );
                      if (assignFacultyAcronym) {
                        setAssignDrafts((prev) => {
                          const existing = prev[code];
                          return {
                            ...prev,
                            [code]: {
                              status: "allowed",
                              priority: existing?.priority ?? null,
                              preferredSections:
                                existing?.preferredSections ?? [],
                              sectionConstraintMode:
                                existing?.sectionConstraintMode ?? "none",
                            },
                          };
                        });
                        setAssignDirty(true);
                      }
                      setNewCustomCourse("");
                    }}
                  >
                    Add
                  </Button>
                </div>
              </div>

              {!assignFacultyAcronym ? (
                <div className="rounded-[var(--r-control)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-8 text-center text-[13px] text-[var(--ink-muted)]">
                  Choose a faculty member on the left to batch-assign course
                  eligibility.
                </div>
              ) : allAssignableCourses.length === 0 ? (
                <div className="rounded-[var(--r-control)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-8 text-center text-[13px] text-[var(--ink-muted)]">
                  No derived courses yet. Add a custom course code above to
                  begin.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  {allAssignableCourses
                    .filter((c) => {
                      const q = assignCourseSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        c.code.toLowerCase().includes(q) ||
                        c.title.toLowerCase().includes(q)
                      );
                    })
                    .map((c) => {
                      const draft = assignDrafts[c.code] ?? {
                        status: "default" as const,
                        priority: null,
                        preferredSections: [],
                        sectionConstraintMode: "none" as const,
                      };
                      return (
                        <div
                          key={c.code}
                          className="space-y-2 px-3.5 py-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <span className="font-mono-tabular text-[12.5px] font-semibold text-[var(--ink-primary)]">
                                {c.code}
                              </span>
                              {c.title !== c.code && (
                                <span className="truncate text-[12.5px] text-[var(--ink-secondary)]">
                                  {c.title}
                                </span>
                              )}
                            </div>
                            <label className="sr-only" htmlFor={`status-${c.code}`}>
                              {c.code} eligibility status
                            </label>
                            <select
                              id={`status-${c.code}`}
                              value={draft.status}
                              onChange={(e) => {
                                const status = e.target.value as FacultyCourseDraftState["status"];
                                setAssignDrafts((prev) => ({
                                  ...prev,
                                  [c.code]: {
                                    ...draft,
                                    ...prev[c.code],
                                    status,
                                  },
                                }));
                                setAssignDirty(true);
                              }}
                              className="h-[32px] rounded-[5px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-2 text-[12px] text-[var(--ink-primary)]"
                              aria-label={`${c.code} eligibility status`}
                            >
                              <option value="default">Default</option>
                              <option value="allowed">Allowed</option>
                              <option value="blocked">Blocked</option>
                            </select>
                            <div className="flex items-center gap-2">
                              <label
                                htmlFor={`prio-${c.code}`}
                                className="text-[11.5px] text-[var(--ink-muted)]"
                              >
                                Priority
                              </label>
                              <input
                                id={`prio-${c.code}`}
                                type="number"
                                min={1}
                                max={99}
                                disabled={draft.status !== "allowed"}
                                value={draft.priority ?? ""}
                                placeholder="—"
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  const parsed =
                                    raw === "" ? null : Number.parseInt(raw, 10);
                                  setAssignDrafts((prev) => ({
                                    ...prev,
                                    [c.code]: {
                                      ...draft,
                                      ...prev[c.code],
                                      priority:
                                        parsed !== null && Number.isFinite(parsed)
                                          ? Math.min(99, Math.max(1, parsed))
                                          : null,
                                    },
                                  }));
                                  setAssignDirty(true);
                                }}
                                className="font-mono-tabular h-[30px] w-[58px] rounded-[5px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-2 text-center text-[12px] text-[var(--ink-primary)] disabled:opacity-50"
                              />
                            </div>
                          </div>
                          {draft.status === "allowed" && (
                            <details className="pl-1">
                              <summary className="cursor-pointer text-[11.5px] text-[var(--ink-secondary)]">
                                Section preferences and requirements
                              </summary>
                              <div className="mt-2 grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)]">
                                <label className="sr-only" htmlFor={`section-mode-${c.code}`}>
                                  {c.code} section rule
                                </label>
                                <select
                                  id={`section-mode-${c.code}`}
                                  value={draft.sectionConstraintMode}
                                  onChange={(e) => {
                                    const mode = e.target.value as SectionConstraintMode;
                                    setAssignDrafts((prev) => ({
                                      ...prev,
                                      [c.code]: {
                                        ...draft,
                                        ...prev[c.code],
                                        sectionConstraintMode: mode,
                                        preferredSections:
                                          mode === "none"
                                            ? []
                                            : (prev[c.code]?.preferredSections ??
                                              draft.preferredSections),
                                      },
                                    }));
                                    setAssignDirty(true);
                                  }}
                                  className="h-[32px] rounded-[5px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--ink-primary)]"
                                >
                                  <option value="none">No section rule</option>
                                  <option value="preferred">Prefer sections</option>
                                  <option value="required">Must teach sections</option>
                                </select>
                                {draft.sectionConstraintMode === "none" ? (
                                  <p className="self-center text-[11.5px] text-[var(--ink-muted)]">
                                    No section constraint is applied.
                                  </p>
                                ) : sectionsQuery.isError ? (
                                  <p className="self-center text-[11.5px] text-[var(--sem-conflict-ink)]">
                                    Sections could not be loaded:{" "}
                                    {sectionsQuery.error instanceof Error
                                      ? sectionsQuery.error.message
                                      : "refresh to try again"}
                                  </p>
                                ) : availableSections.length === 0 ? (
                                  <p className="self-center text-[11.5px] text-[var(--ink-muted)]">
                                    No active sections are available yet.
                                  </p>
                                ) : (
                                  <div className="flex max-h-24 flex-wrap gap-x-3 gap-y-1 overflow-y-auto rounded-[5px] border border-[var(--border-subtle)] p-2">
                                    {availableSections.map((section) => (
                                      <label
                                        key={section}
                                        className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-secondary)]"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={draft.preferredSections.includes(section)}
                                          onChange={(e) => {
                                            const selected = e.target.checked
                                              ? [...new Set([...draft.preferredSections, section])]
                                              : draft.preferredSections.filter(
                                                  (value) => value !== section,
                                                );
                                            setAssignDrafts((prev) => ({
                                              ...prev,
                                              [c.code]: {
                                                ...draft,
                                                ...prev[c.code],
                                                preferredSections: selected,
                                              },
                                            }));
                                            setAssignDirty(true);
                                          }}
                                          className="accent-[var(--accent-brand)]"
                                        />
                                        <span className="font-mono-tabular">{section}</span>
                                      </label>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </details>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>

          <StickyDirtyBar
            isDirty={assignDirty && Boolean(assignFacultyAcronym)}
            isSaving={batchAssignMutation.isPending}
            message={`Unsaved eligibility assignments for ${assignFacultyAcronym}`}
            onDiscard={() => selectFacultyForBatch(assignFacultyAcronym)}
            onSave={() => batchAssignMutation.mutate()}
          />
        </section>
      ) : (
        <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AnimatedTabs<EligibilityFilter>
          value={filter}
          onValueChange={setFilter}
          ariaLabel="Filter eligibility rules"
          idPrefix="eligibility-filter"
          variant="pill"
          tabs={filterChips.map((chip) => ({
            value: chip.id,
            label: chip.label,
            badge: chip.count,
          }))}
        />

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
            placeholder="Search faculty or course... (/)"
            aria-label="Search eligibility rules"
            className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-8 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--ink-primary)] focus:outline-none"
          />
        </div>
      </div>

      <MasterDetailShell
        detailOpen={selectedId !== null}
        onRequestClose={() => openInspector(null)}
        detailTitle={
          selectedId === "new"
            ? "New Eligibility Rule"
            : selectedRecord
              ? `${selectedRecord.acronym} · ${selectedRecord.course_code}`
              : "Eligibility Rule"
        }
        detailSubtitle={
          selectedId === "new"
            ? "Upsert against unique pair (acronym, course_code)."
            : "Update pairing eligibility or departmental priority."
        }
        master={
          isLoading ? (
            <LedgerTableSkeleton label="Loading course eligibility rules" />
          ) : isError ? (
            <LedgerErrorRecovery
              title="Could not load course eligibility"
              message={
                error instanceof Error
                  ? error.message
                  : "Supabase query failed."
              }
              onRetry={() => void refetch()}
            />
          ) : records.length === 0 ? (
            <LedgerEmptyState
              icon={<CheckCircle size={20} aria-hidden="true" />}
              title="No eligibility rules configured yet"
              description="Pair faculty acronyms with course codes from published routines or teaching allocations to guide pre-publish scheduling checks."
              actionLabel="Add First Rule"
              onAction={() => openInspector("new")}
            />
          ) : filtered.length === 0 ? (
            <LedgerFilterEmpty
              message="No eligibility rules match your active search or filter."
              onReset={() => {
                setSearch("");
                setFilter("all");
              }}
            />
          ) : (
            <DataLedgerTable
              data={filtered}
              columns={columns}
              getRowId={(r) => r.id}
              selectedRowId={selectedId}
              onRowClick={(row) => openInspector(row.id)}
              isInactiveRow={(row) => !row.is_eligible}
              bulkActions={bulkActions}
              ariaLabel="Course eligibility matrix"
              renderRowActions={(row) => (
                <>
                  <button
                    type="button"
                    aria-label={`Edit rule ${row.acronym} ${row.course_code}`}
                    onClick={() => openInspector(row.id)}
                    className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                  >
                    <PencilSimple size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete rule ${row.acronym} ${row.course_code}`}
                    onClick={() => setDeleteIds([row.id])}
                    className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--sem-conflict-bg)] hover:text-[var(--sem-conflict-ink)]"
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
            id="eligibility-inspector-form"
            onSubmit={handleSubmit((values) => saveMutation.mutate(values))}
            className="space-y-4"
            noValidate
          >
            <div>
              <label
                htmlFor="elig-acronym"
                className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-primary)]"
              >
                Faculty Acronym
              </label>
              <Controller
                control={control}
                name="acronym"
                render={({ field }) => (
                  <CommandCombobox
                    id="elig-acronym"
                    value={field.value}
                    onChange={field.onChange}
                    options={facultyComboboxOptions}
                    placeholder="Select or type acronym..."
                    searchPlaceholder="Filter faculty by acronym or name..."
                    emptyLabel="No matching faculty found."
                    allowCustom
                    normalizeValue={(raw) => raw.toUpperCase()}
                    aria-invalid={Boolean(errors.acronym)}
                  />
                )}
              />
              {errors.acronym && (
                <p className="mt-1 text-[12px] text-[var(--sem-conflict-ink)]">
                  {errors.acronym.message}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="elig-course-code"
                className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-primary)]"
              >
                Course Code
              </label>
              <Controller
                control={control}
                name="course_code"
                render={({ field }) => (
                  <CommandCombobox
                    id="elig-course-code"
                    value={field.value}
                    onChange={field.onChange}
                    options={courseComboboxOptions}
                    placeholder="Select or enter course code..."
                    searchPlaceholder="Filter dynamic courses..."
                    emptyLabel="No catalog course matches. Type to add custom code."
                    allowCustom
                    normalizeValue={(raw) => raw.toUpperCase()}
                    aria-invalid={Boolean(errors.course_code)}
                  />
                )}
              />
              <p className="mt-1 text-[11.5px] text-[var(--ink-muted)]">
                Course suggestions merge published routines, saved faculty allocations,
                and existing eligibility rules.
              </p>
              {errors.course_code && (
                <p className="mt-1 text-[12px] text-[var(--sem-conflict-ink)]">
                  {errors.course_code.message}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-3.5 py-2.5">
              <div>
                <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                  Pairing Status
                </div>
                <div className="text-[11.5px] text-[var(--ink-secondary)]">
                  {isEligibleValue
                    ? "Permitted to teach this course during allocation checks."
                    : "Explicitly blocked from taking this course."}
                </div>
              </div>
              <Controller
                control={control}
                name="is_eligible"
                render={({ field }) => (
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    aria-label="Course eligibility status"
                  />
                )}
              />
            </div>

            <div className="space-y-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 p-3">
              <div>
                <h3 className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  Section assignment
                </h3>
                <p className="mt-0.5 text-[11.5px] text-[var(--ink-secondary)]">
                  Prefer selected sections when assigning a pending course, or
                  require this faculty member for those sections.
                </p>
              </div>
              <Controller
                control={control}
                name="section_constraint_mode"
                render={({ field }) => (
                  <select
                    value={field.value}
                    onChange={field.onChange}
                    disabled={!isEligibleValue}
                    aria-label="Section assignment rule"
                    className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--ink-primary)] disabled:opacity-50"
                  >
                    <option value="none">No section rule</option>
                    <option value="preferred">Prefer these sections</option>
                    <option value="required">Must teach these sections</option>
                  </select>
                )}
              />
              {watch("section_constraint_mode") !== "none" && (
                sectionsQuery.isError ? (
                  <p className="text-[12px] text-[var(--sem-conflict-ink)]">
                    Active sections could not be loaded:{" "}
                    {sectionsQuery.error instanceof Error
                      ? sectionsQuery.error.message
                      : "refresh to try again"}
                  </p>
                ) : availableSections.length === 0 ? (
                  <p className="text-[12px] text-[var(--ink-muted)]">
                    No active sections are available yet.
                  </p>
                ) : (
                  <Controller
                    control={control}
                    name="preferred_sections"
                    render={({ field }) => (
                      <div className="flex max-h-36 flex-wrap gap-x-4 gap-y-2 overflow-y-auto rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
                        {availableSections.map((section) => (
                          <label
                            key={section}
                            className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]"
                          >
                            <input
                              type="checkbox"
                              checked={field.value.includes(section)}
                              disabled={!isEligibleValue}
                              onChange={(event) => {
                                field.onChange(
                                  event.target.checked
                                    ? [...new Set([...field.value, section])]
                                    : field.value.filter(
                                        (value) => value !== section,
                                      ),
                                );
                              }}
                              className="accent-[var(--accent-brand)]"
                            />
                            <span className="font-mono-tabular">{section}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  />
                )
              )}
            </div>

            <div>
              <label
                htmlFor="elig-priority"
                className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-primary)]"
              >
                Priority Order (optional)
              </label>
              <input
                id="elig-priority"
                type="text"
                inputMode="numeric"
                placeholder="Blank or 1, 2, 3..."
                aria-invalid={Boolean(errors.priority)}
                disabled={!isEligibleValue}
                {...register("priority")}
                className="font-mono-tabular h-[40px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--ink-primary)] focus:outline-none disabled:opacity-50"
              />
              {errors.priority && (
                <p className="mt-1 text-[12px] text-[var(--sem-conflict-ink)]">
                  {errors.priority.message}
                </p>
              )}
            </div>

            <p className="rounded-[var(--r-control)] bg-[var(--bg-canvas)] px-3 py-2 text-[11.5px] text-[var(--ink-secondary)]">
              “Default” means no faculty-course rule. Delete this row to restore
              the default state. An Allowed list enables teacher selection for
              pending course assignments.
            </p>

            {selectedRecord && (
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDeleteIds([selectedRecord.id])}
                  className="text-[var(--sem-conflict-ink)] hover:bg-[var(--sem-conflict-bg)]"
                >
                  <Trash size={14} aria-hidden="true" />
                  <span>Delete Rule</span>
                </Button>
              </div>
            )}

            <StickyDirtyBar
              isDirty={isDirty || selectedId === "new"}
              isSaving={saveMutation.isPending}
              message={
                selectedId === "new"
                  ? "Ready to save new eligibility rule"
                  : "Unsaved rule changes"
              }
              saveLabel={selectedId === "new" ? "Save Rule" : "Save Changes"}
              formId="eligibility-inspector-form"
              onDiscard={() => {
                if (selectedId === "new") {
                  setSelectedId(null);
                  reset(toFormValues(null));
                } else {
                  reset(toFormValues(selectedRecord));
                }
              }}
            />
          </form>
        }
      />
        </>
      )}

      <ConfirmDialog
        open={pendingSelectId !== undefined}
        onOpenChange={(open) => {
          if (!open) setPendingSelectId(undefined);
        }}
        title="Discard unsaved rule changes?"
        description="Your edits to this eligibility rule have not been saved yet."
        confirmLabel="Discard Changes"
        tone="destructive"
        onConfirm={() => {
          const target = pendingSelectId ?? null;
          setPendingSelectId(undefined);
          setSelectedId(target);
          if (target === "new") {
            reset(toFormValues(null));
          } else if (target) {
            const rec = records.find((r) => r.id === target) ?? null;
            reset(toFormValues(rec));
          }
        }}
      />

      <ConfirmDialog
        open={deleteIds !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteIds(null);
        }}
        title={`Delete ${deleteIds?.length ?? 0} eligibility rule(s)?`}
        description="This immediately removes the selected faculty-course pairing rules from `timetable_course_eligibility`."
        confirmLabel="Delete Rules"
        tone="destructive"
        isPending={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteIds) deleteMutation.mutate(deleteIds);
        }}
      />
    </div>
  );
}
