import {
  ArrowRight,
  CaretLeft,
  CaretRight,
  CheckCircle,
  MagnifyingGlass,
  Plus,
  Table,
  Trash,
  UploadSimple,
  Warning,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  LedgerEmptyState,
  LedgerErrorRecovery,
  LedgerFilterEmpty,
  LedgerTableSkeleton,
} from "@/components/ui/AsyncStates";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { StickyDirtyBar } from "@/components/ui/StickyDirtyBar";
import { useWorkspaceShortcuts } from "@/core/hooks/useWorkspaceShortcuts";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import {
  clearDistributionBoardSnapshot,
  deriveDistributionEligibilityPlan,
  fetchAvailableSections,
  fetchDistributionBoardSnapshot,
  fetchDynamicCourseOptions,
  fetchEligibilityRecords,
  resetCourseMatrixAndEligibility,
  resolveDistributionPairingsToEligibility,
  saveMatrixAndSyncEligibility,
  type DerivedDistributionPairing,
  type DistributionRowStatus,
} from "@/features/admin/services/eligibilityService";
import { fetchFaculty } from "@/features/admin/services/facultyService";
import { useAuth } from "@/features/auth/AuthProvider";
import {
  isPositiveIntegerBatch,
  normalizeBatchLabel,
  normalizeDistributionSectionKey,
  parseDistributionBoardRowsFromText,
  parseDistributionBoardRowsFromXlsxBytes,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";
import { normalizeTeacherAcronyms } from "@/features/routine/services/workbookFacultyScanner";

const MATRIX_PAGE_SIZE = 30;

interface MatrixRowItemProps {
  row: DistributionBoardRow;
  status: DistributionRowStatus;
  pairings: readonly DerivedDistributionPairing[];
  facultyStatusByAcronym: ReadonlyMap<string, { label: string; isActive: boolean }>;
  facultyOptionElements: ReactNode;
  unblockPending: boolean;
  onUpdateRow: (rowId: string, patch: Partial<DistributionBoardRow>) => void;
  onDeleteRow: (rowId: string) => void;
  onUnblockPairings: (pairings: readonly DerivedDistributionPairing[]) => void;
}

const MatrixRowItem = memo(function MatrixRowItem({
  row,
  status,
  pairings,
  facultyStatusByAcronym,
  facultyOptionElements,
  unblockPending,
  onUpdateRow,
  onDeleteRow,
  onUnblockPairings,
}: MatrixRowItemProps) {
  const normalizedTeacherVal =
    row.teacherAcronyms.length > 0 ? row.teacherAcronyms.join(" / ") : "";
  const isSingleActiveTeacher =
    row.teacherAcronyms.length === 1 &&
    facultyStatusByAcronym.get(row.teacherAcronyms[0]!)?.isActive === true;
  const hasInactiveTeacher = row.teacherAcronyms.some((ac) => {
    const info = facultyStatusByAcronym.get(ac);
    return Boolean(info && !info.isActive);
  });
  const hasUnlistedTeacher = row.teacherAcronyms.some(
    (ac) => !facultyStatusByAcronym.has(ac),
  );

  return (
    <tr className="transition-colors hover:bg-[var(--surface-hover)]">
      <td className="px-2.5 py-1.5">
        <input
          type="text"
          aria-label={`Batch for ${row.courseCode || "row"}`}
          value={row.batch}
          onChange={(e) => onUpdateRow(row.id, { batch: e.target.value })}
          onBlur={(e) =>
            onUpdateRow(row.id, {
              batch: normalizeBatchLabel(e.target.value),
            })
          }
          placeholder="69"
          className="font-mono-tabular h-[30px] w-[66px] rounded-[5px] border border-transparent bg-transparent px-1.5 text-[12.5px] font-medium text-[var(--ink-primary)] hover:border-[var(--border-control)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus:outline-none"
        />
      </td>
      <td className="px-2.5 py-1.5">
        <input
          type="text"
          list="eligibility-section-datalist"
          aria-label={`Section for ${row.courseCode || "row"}`}
          value={row.section}
          onChange={(e) => onUpdateRow(row.id, { section: e.target.value })}
          placeholder="A"
          className="font-mono-tabular h-[30px] w-[68px] rounded-[5px] border border-transparent bg-transparent px-1.5 text-[12.5px] text-[var(--ink-primary)] hover:border-[var(--border-control)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus:outline-none"
        />
      </td>
      <td className="px-2.5 py-1.5">
        <input
          type="text"
          list="eligibility-course-datalist"
          aria-label={`Course code for ${row.batch}-${row.section || "row"}`}
          value={row.courseCode}
          onChange={(e) => onUpdateRow(row.id, { courseCode: e.target.value })}
          onBlur={(e) =>
            onUpdateRow(row.id, {
              courseCode: normalizeCourseCode(e.target.value),
            })
          }
          placeholder="CSE-3111"
          className="font-mono-tabular h-[30px] w-[108px] rounded-[5px] border border-transparent bg-transparent px-1.5 text-[12.5px] font-semibold text-[var(--ink-primary)] uppercase hover:border-[var(--border-control)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus:outline-none"
        />
      </td>
      <td className="min-w-[170px] px-2.5 py-1.5">
        <input
          type="text"
          aria-label={`Course title for ${row.courseCode || "row"}`}
          value={row.courseTitle}
          onChange={(e) => onUpdateRow(row.id, { courseTitle: e.target.value })}
          placeholder="Course title"
          className="h-[30px] w-full min-w-[150px] rounded-[5px] border border-transparent bg-transparent px-1.5 text-[12.5px] text-[var(--ink-secondary)] hover:border-[var(--border-control)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus:text-[var(--ink-primary)] focus:outline-none"
        />
      </td>
      <td className="px-2.5 py-1.5">
        <input
          type="text"
          aria-label={`Department for ${row.courseCode || "row"}`}
          value={row.conductingDept}
          onChange={(e) =>
            onUpdateRow(row.id, {
              conductingDept: e.target.value.toUpperCase(),
            })
          }
          placeholder="CSE"
          className="font-mono-tabular h-[30px] w-[58px] rounded-[5px] border border-transparent bg-transparent px-1.5 text-[12px] text-[var(--ink-secondary)] uppercase hover:border-[var(--border-control)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus:outline-none"
        />
      </td>
      <td className="px-2.5 py-1.5">
        <input
          type="number"
          step="0.5"
          min={0.5}
          max={12}
          aria-label={`Credit for ${row.courseCode || "row"}`}
          value={row.credit ?? ""}
          onChange={(e) => {
            const n = Number.parseFloat(e.target.value);
            onUpdateRow(row.id, {
              credit: Number.isFinite(n) ? n : null,
            });
          }}
          placeholder="3"
          className="font-mono-tabular h-[30px] w-[54px] rounded-[5px] border border-transparent bg-transparent px-1.5 text-[12px] text-[var(--ink-secondary)] hover:border-[var(--border-control)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus:outline-none"
        />
      </td>
      <td className="px-2.5 py-1.5">
        <div className="flex flex-col gap-1">
          <select
            aria-label={`Teacher for ${row.courseCode || "row"} ${normalizeBatchLabel(row.batch)}-${row.section}`}
            value={normalizedTeacherVal}
            onChange={(e) =>
              onUpdateRow(row.id, {
                teacherRaw: e.target.value,
              })
            }
            className="font-mono-tabular h-[30px] w-[160px] rounded-[5px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-2 text-[12px] font-semibold text-[var(--ink-primary)] focus:border-[var(--accent-brand)] focus:outline-none"
          >
            <option value="">Unassigned (TBA)</option>
            {normalizedTeacherVal && !isSingleActiveTeacher && (
              <option value={normalizedTeacherVal}>
                {normalizedTeacherVal}
                {hasUnlistedTeacher
                  ? " (Unlisted)"
                  : hasInactiveTeacher
                    ? " (Inactive)"
                    : ""}
              </option>
            )}
            {facultyOptionElements}
          </select>
          {(hasUnlistedTeacher || hasInactiveTeacher) && (
            <span className="text-[11px] text-[var(--sem-conflict-ink)]">
              {hasUnlistedTeacher
                ? "Not in Faculty list — reassign or add in Faculty"
                : "Inactive in Faculty — reassign or reactivate"}
            </span>
          )}
        </div>
      </td>
      <td className="whitespace-nowrap px-2.5 py-1.5">
        {status === "already_saved" && <Badge tone="pine">Saved</Badge>}
        {status === "ready_to_sync" && (
          <Badge tone="neutral">Ready to Save</Badge>
        )}
        {status === "blocked_conflict" && (
          <Badge tone="conflict">
            <Warning size={12} aria-hidden="true" />
            <span className="ml-1">Blocked</span>
          </Badge>
        )}
        {status === "unassigned" && <Badge tone="neutral">Unassigned</Badge>}
      </td>
      <td className="whitespace-nowrap px-2.5 py-1.5 text-right">
        <div className="inline-flex items-center gap-1">
          {status === "blocked_conflict" && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={unblockPending}
              onClick={() => onUnblockPairings(pairings)}
            >
              Unblock
            </Button>
          )}
          <button
            type="button"
            aria-label={`Remove row ${row.courseCode || row.id}`}
            onClick={() => onDeleteRow(row.id)}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-muted)] hover:bg-[var(--sem-conflict-bg)] hover:text-[var(--sem-conflict-ink)]"
          >
            <Trash size={14} aria-hidden="true" />
          </button>
        </div>
      </td>
    </tr>
  );
});

export function ManageCourseEligibilityPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const distributionFileInputRef = useRef<HTMLInputElement>(null);
  const [searchParams] = useSearchParams();
  const facultyFromUrl = (searchParams.get("faculty") ?? "").trim().toUpperCase();
  const courseFromUrl = normalizeCourseCode(searchParams.get("course"));
  const initialSearch = courseFromUrl || facultyFromUrl;

  const [editableRows, setEditableRows] = useState<DistributionBoardRow[]>([]);
  const [matrixDirty, setMatrixDirty] = useState(false);
  const [resetAllDialogOpen, setResetAllDialogOpen] = useState(false);
  const [boardSearch, setBoardSearch] = useState(initialSearch);
  const deferredBoardSearch = useDeferredValue(boardSearch);
  const [boardBatchFilter, setBoardBatchFilter] = useState<string>("all");
  const [boardDeptFilter, setBoardDeptFilter] = useState<string>("all");
  const [boardStatusFilter, setBoardStatusFilter] = useState<
    "all" | DistributionRowStatus
  >("all");
  const [page, setPage] = useState(1);

  useWorkspaceShortcuts({
    searchInputRef,
  });

  const {
    data: records = [],
    isError: eligibilityError,
    error: eligibilityErrObj,
    refetch: refetchEligibility,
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

  const { data: availableSections = [] } = useQuery({
    queryKey: ["admin-eligibility-sections", isDevPreview],
    queryFn: () => fetchAvailableSections(isDevPreview),
    retry: false,
  });

  const facultyCoursesUnion = useMemo(() => {
    const all = new Set<string>();
    for (const f of facultyList) {
      for (const c of f.courses) {
        const clean = normalizeCourseCode(c);
        if (clean) all.add(clean);
      }
    }
    return Array.from(all);
  }, [facultyList]);

  const recordCodesKey = useMemo(
    () => records.map((r) => r.course_code).join(","),
    [records],
  );
  const facultyCoursesKey = useMemo(
    () => facultyCoursesUnion.join(","),
    [facultyCoursesUnion],
  );

  const { data: courseOptionsRaw = [] } = useQuery({
    queryKey: [
      "admin-dynamic-courses",
      isDevPreview,
      recordCodesKey,
      facultyCoursesKey,
    ],
    queryFn: () =>
      fetchDynamicCourseOptions(isDevPreview, records, facultyCoursesUnion),
    retry: false,
  });

  const boardQuery = useQuery({
    queryKey: ["admin-distribution-board", isDevPreview],
    queryFn: () => fetchDistributionBoardSnapshot(isDevPreview),
    retry: false,
  });
  const boardSnapshot = boardQuery.data ?? null;

  useEffect(() => {
    if (!matrixDirty && boardSnapshot) {
      setEditableRows(boardSnapshot.rows);
    } else if (!matrixDirty && !boardSnapshot) {
      setEditableRows([]);
    }
  }, [boardSnapshot, matrixDirty]);

  const boardRows = editableRows;

  const activeFaculty = useMemo(
    () =>
      facultyList
        .filter((f) => f.is_active !== false)
        .sort((a, b) => a.acronym.localeCompare(b.acronym)),
    [facultyList],
  );

  const facultyOptionElements = useMemo(
    () =>
      activeFaculty.map((f) => {
        const code = f.acronym.trim().toUpperCase();
        const name = f.full_name?.trim();
        return (
          <option key={code} value={code}>
            {name && name !== code ? `${code} · ${name}` : code}
          </option>
        );
      }),
    [activeFaculty],
  );

  const facultyStatusByAcronym = useMemo(() => {
    const map = new Map<string, { label: string; isActive: boolean }>();
    for (const f of facultyList) {
      map.set(f.acronym.trim().toUpperCase(), {
        label: f.full_name?.trim() || f.dept || f.acronym,
        isActive: f.is_active !== false,
      });
    }
    return map;
  }, [facultyList]);

  const sectionLetterSuggestions = useMemo(() => {
    const letters = new Set<string>();
    for (const key of availableSections) {
      const idx = key.indexOf("-");
      if (idx > 0) letters.add(key.slice(idx + 1));
    }
    for (const r of boardRows) {
      if (r.section.trim()) letters.add(r.section.trim().toUpperCase());
    }
    return Array.from(letters).sort((a, b) => a.localeCompare(b));
  }, [availableSections, boardRows]);

  const distributionPlan = useMemo(
    () => deriveDistributionEligibilityPlan(boardRows, records),
    [boardRows, records],
  );

  // Clean positive integer batches first (descending), followed by non-numeric
  // department/service/retake cohort labels (alphabetical, e.g. ARCH, EEE, Retake).
  const boardBatchOptions = useMemo(() => {
    const unique = Array.from(
      new Set(
        boardRows
          .map((r) => normalizeBatchLabel(r.batch))
          .filter(Boolean),
      ),
    );
    const numeric = unique
      .filter((b) => isPositiveIntegerBatch(b))
      .sort((a, b) => Number(b) - Number(a))
      .map((value) => ({ value, label: `Batch ${value}`, isNumeric: true }));
    const nonNumeric = unique
      .filter((b) => !isPositiveIntegerBatch(b))
      .sort((a, b) => a.localeCompare(b))
      .map((value) => ({ value, label: value, isNumeric: false }));
    return [...numeric, ...nonNumeric];
  }, [boardRows]);

  const boardBatches = useMemo(
    () => boardBatchOptions.filter((o) => o.isNumeric).map((o) => o.value),
    [boardBatchOptions],
  );

  const boardDepartments = useMemo(
    () =>
      Array.from(
        new Set(boardRows.map((r) => r.conductingDept.trim()).filter(Boolean)),
      ).sort((a, b) => a.localeCompare(b)),
    [boardRows],
  );

  const coverageSummary = useMemo(() => {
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

    let unlistedOrInactiveRows = 0;
    for (const row of boardRows) {
      if (
        row.teacherAcronyms.some((ac) => {
          const info = facultyStatusByAcronym.get(ac);
          return !info || !info.isActive;
        })
      ) {
        unlistedOrInactiveRows += 1;
      }
    }

    return {
      eligibleFacultyCount,
      activeFacultyCount: activeFaculty.length,
      coveredCoursesCount,
      totalCoursesCount,
      unlistedOrInactiveRows,
    };
  }, [
    activeFaculty,
    boardRows,
    courseOptionsRaw,
    facultyStatusByAcronym,
    records,
  ]);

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
    const q = deferredBoardSearch.trim().toLowerCase();
    return boardRows.filter((row) => {
      const classification = distributionPlan.rowClassifications.get(row.id);
      const normBatch = normalizeBatchLabel(row.batch);
      if (
        boardStatusFilter !== "all" &&
        classification?.status !== boardStatusFilter
      ) {
        return false;
      }
      if (boardBatchFilter !== "all" && normBatch !== boardBatchFilter) {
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
        normBatch.toLowerCase().includes(q) ||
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
    boardStatusFilter,
    deferredBoardSearch,
    distributionPlan.rowClassifications,
  ]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredBoardRows.length / MATRIX_PAGE_SIZE),
  );
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * MATRIX_PAGE_SIZE;
  const visibleBoardRows = useMemo(
    () => filteredBoardRows.slice(pageStart, pageStart + MATRIX_PAGE_SIZE),
    [filteredBoardRows, pageStart],
  );

  useEffect(() => {
    setPage(1);
  }, [boardBatchFilter, boardDeptFilter, boardStatusFilter, deferredBoardSearch]);

  const updateMatrixRow = useCallback(
    (rowId: string, patch: Partial<DistributionBoardRow>) => {
      setEditableRows((prev) =>
        prev.map((row) => {
          if (row.id !== rowId) return row;
          const next = { ...row, ...patch };
          const batch = next.batch;
          const section = next.section.trim().replace(/\s*\+\s*/g, "+");
          return {
            ...next,
            sectionKey: normalizeDistributionSectionKey(batch, section),
            teacherAcronyms: normalizeTeacherAcronyms(next.teacherRaw),
          };
        }),
      );
      setMatrixDirty(true);
    },
    [],
  );

  const handleAddMatrixRow = useCallback(() => {
    const defaultBatch = boardBatches[0] ?? "";
    const defaultDept = boardDepartments[0] ?? "CSE";
    const newRow: DistributionBoardRow = {
      id: `matrix-row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      batch: defaultBatch,
      section: "",
      sectionKey: null,
      courseCode: "",
      courseTitle: "",
      credit: 3,
      conductingDept: defaultDept,
      teacherRaw: "",
      teacherAcronyms: [],
      isService: false,
      students: null,
      classesPerWeek: 2,
    };
    setEditableRows((prev) => [newRow, ...prev]);
    setBoardStatusFilter("all");
    setBoardBatchFilter("all");
    setBoardDeptFilter("all");
    setBoardSearch("");
    setPage(1);
    setMatrixDirty(true);
  }, [boardBatches, boardDepartments]);

  const handleDeleteMatrixRow = useCallback((rowId: string) => {
    setEditableRows((prev) => prev.filter((row) => row.id !== rowId));
    setMatrixDirty(true);
  }, []);

  const invalidateAllRelated = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["admin-distribution-board"] });
    void queryClient.invalidateQueries({
      queryKey: ["admin-timetable-eligibility"],
    });
    void queryClient.invalidateQueries({
      queryKey: ["admin-engine-baseline-config"],
    });
    void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-dynamic-courses"] });
  }, [queryClient]);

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
      saveMatrixAndSyncEligibility(
        {
          id: boardSnapshot?.id ?? null,
          sourceName: fileName,
          sourceHash,
          sheetName: "Course Distribution",
          rows,
        },
        records,
        isDevPreview,
      ),
    onSuccess: async ({ snapshot, resolution }) => {
      queryClient.setQueryData(
        ["admin-distribution-board", isDevPreview],
        snapshot,
      );
      setEditableRows(snapshot.rows);
      setMatrixDirty(false);
      invalidateAllRelated();
      await queryClient.refetchQueries({
        queryKey: ["admin-timetable-eligibility", isDevPreview],
      });
      setBoardBatchFilter("all");
      setBoardDeptFilter("all");
      setBoardStatusFilter("all");
      const changedAssignments =
        resolution.upsertedCount + resolution.mergedCount;
      toast.success(
        changedAssignments > 0
          ? `Imported ${snapshot.rowCount} row(s) from ${snapshot.sourceName} and saved ${changedAssignments} assignment(s).`
          : `Imported ${snapshot.rowCount} row(s) from ${snapshot.sourceName} (all assignments already up to date).`,
      );
    },
    onError: (err) => {
      toast.error("Could not import sheet", {
        description:
          err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const saveMatrixMutation = useMutation({
    mutationFn: async () => {
      const normalizedRows = editableRows
        .map((row) => {
          const courseCode = normalizeCourseCode(row.courseCode);
          const batch = normalizeBatchLabel(row.batch);
          const section = row.section.trim().replace(/\s*\+\s*/g, "+");
          return {
            ...row,
            batch,
            section,
            sectionKey: normalizeDistributionSectionKey(batch, section),
            courseCode,
            courseTitle: row.courseTitle.trim() || courseCode,
            conductingDept: row.conductingDept.trim().toUpperCase(),
            teacherAcronyms: normalizeTeacherAcronyms(row.teacherRaw),
          };
        })
        .filter((row) => Boolean(row.courseCode));

      return saveMatrixAndSyncEligibility(
        {
          id: boardSnapshot?.id ?? null,
          sourceName: boardSnapshot?.sourceName || "Course Matrix",
          sourceHash: boardSnapshot?.sourceHash ?? null,
          sheetName: "Course Distribution",
          rows: normalizedRows,
        },
        records,
        isDevPreview,
      );
    },
    onSuccess: async ({ snapshot, resolution }) => {
      queryClient.setQueryData(
        ["admin-distribution-board", isDevPreview],
        snapshot,
      );
      setEditableRows(snapshot.rows);
      setMatrixDirty(false);
      invalidateAllRelated();
      await queryClient.refetchQueries({
        queryKey: ["admin-timetable-eligibility", isDevPreview],
      });
      const changedAssignments =
        resolution.upsertedCount + resolution.mergedCount;
      toast.success(
        changedAssignments > 0
          ? `Saved ${snapshot.rowCount} matrix row(s) and updated ${changedAssignments} teaching assignment(s).`
          : `Saved ${snapshot.rowCount} matrix row(s) — all teaching assignments are up to date.`,
      );
    },
    onError: (err) => {
      toast.error("Could not save matrix", {
        description:
          err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const unblockPairingMutation = useMutation({
    mutationFn: async (pairings: readonly DerivedDistributionPairing[]) =>
      resolveDistributionPairingsToEligibility(pairings, isDevPreview, {
        includeBlockedOverrides: true,
        sectionRuleMode: "required",
      }),
    onSuccess: () => {
      invalidateAllRelated();
      toast.success("Unblocked and allowed assignment.");
    },
    onError: (err) => {
      toast.error("Could not unblock assignment", {
        description:
          err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const handleUnblockPairings = useCallback(
    (pairings: readonly DerivedDistributionPairing[]) => {
      unblockPairingMutation.mutate(pairings);
    },
    [unblockPairingMutation],
  );

  const clearBoardMutation = useMutation({
    mutationFn: () => clearDistributionBoardSnapshot(isDevPreview),
    onSuccess: () => {
      queryClient.setQueryData(["admin-distribution-board", isDevPreview], null);
      setEditableRows([]);
      setMatrixDirty(false);
      invalidateAllRelated();
      toast.success("Cleared course matrix rows.");
    },
    onError: (err) => {
      toast.error("Could not clear course matrix", {
        description:
          err instanceof Error ? err.message : "Database delete failed.",
      });
    },
  });

  const resetAllMutation = useMutation({
    mutationFn: () => resetCourseMatrixAndEligibility(isDevPreview),
    onSuccess: () => {
      queryClient.setQueryData(["admin-distribution-board", isDevPreview], null);
      queryClient.setQueryData(["admin-timetable-eligibility", isDevPreview], []);
      setEditableRows([]);
      setMatrixDirty(false);
      setResetAllDialogOpen(false);
      invalidateAllRelated();
      toast.success("Cleared course matrix and all eligibility rules for a fresh import.");
    },
    onError: (err) => {
      toast.error("Could not reset matrix & eligibility", {
        description:
          err instanceof Error ? err.message : "Database delete failed.",
      });
    },
  });

  const triggerSaveMatrix = useCallback(() => {
    if (saveMatrixMutation.isPending) return;
    saveMatrixMutation.mutate();
  }, [saveMatrixMutation]);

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

      if (
        lowerName.endsWith(".csv") ||
        lowerName.endsWith(".tsv") ||
        lowerName.endsWith(".txt")
      ) {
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
        toast.error("No course rows found in file", {
          description:
            "Check that the file has Batch, Section, Course Code, and Teacher columns.",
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

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Course Eligibility"
        subtitle="Manage who teaches each course and section. Import a distribution sheet once, then edit directly here for future semesters."
        count={boardRows.length}
        countLabel="rows"
      />

      {/* Live Coverage Summary Strip */}
      <div
        data-testid="eligibility-coverage-strip"
        className="ledger-card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5 text-[12px]"
      >
        <RuleBadge rule="CRS-05" />
        <span className="font-mono-tabular text-[var(--ink-primary)]">
          <strong>Active faculty assigned:</strong>{" "}
          {coverageSummary.eligibleFacultyCount} /{" "}
          {coverageSummary.activeFacultyCount}
        </span>
        <span className="font-mono-tabular text-[var(--ink-primary)]">
          <strong>Courses covered:</strong>{" "}
          {coverageSummary.coveredCoursesCount} /{" "}
          {coverageSummary.totalCoursesCount}
        </span>
        {coverageSummary.unlistedOrInactiveRows > 0 && (
          <span className="font-mono-tabular text-[var(--sem-conflict-ink)]">
            <strong>Needs faculty review:</strong>{" "}
            {coverageSummary.unlistedOrInactiveRows} row(s) with inactive or
            unlisted teacher
          </span>
        )}
      </div>

      {eligibilityError && (
        <LedgerErrorRecovery
          title="Could not load saved eligibility rules"
          message={
            eligibilityErrObj instanceof Error
              ? eligibilityErrObj.message
              : "Database query failed."
          }
          onRetry={() => void refetchEligibility()}
        />
      )}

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

        <datalist id="eligibility-course-datalist">
          {courseOptionsRaw.map((c) => (
            <option key={c.code} value={c.code}>
              {c.title !== c.code ? c.title : c.code}
            </option>
          ))}
        </datalist>

        <datalist id="eligibility-section-datalist">
          {sectionLetterSuggestions.map((sec) => (
            <option key={sec} value={sec} />
          ))}
        </datalist>

        {/* Persisted Matrix & Direct Edit Header */}
        <div className="ledger-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Table
                size={16}
                className="text-[var(--ink-secondary)]"
                aria-hidden="true"
              />
              <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                {boardSnapshot
                  ? boardSnapshot.sourceName
                  : "Course Distribution Matrix"}
              </span>
              {boardSnapshot && (
                <Badge tone={matrixDirty ? "joint" : "pine"}>
                  {matrixDirty ? "Unsaved edits" : "Saved in database"}
                </Badge>
              )}
            </div>
            <p className="text-[12px] text-[var(--ink-secondary)]">
              {boardRows.length > 0
                ? `${boardRows.length} course row(s). Edit teachers, sections, or courses directly below — routine generation uses this saved table without re-uploading a file.`
                : "Import a distribution sheet (.xlsx, .csv, or .tsv) once to populate the table, or add rows directly."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {boardRows.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={clearBoardMutation.isPending || resetAllMutation.isPending}
                onClick={() => clearBoardMutation.mutate()}
              >
                <Trash size={14} aria-hidden="true" />
                <span>Clear</span>
              </Button>
            )}
            {(boardRows.length > 0 || records.length > 0) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="reset-matrix-and-eligibility-button"
                disabled={clearBoardMutation.isPending || resetAllMutation.isPending}
                onClick={() => setResetAllDialogOpen(true)}
              >
                <Trash size={14} aria-hidden="true" />
                <span>Reset All</span>
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="md"
              data-testid="add-matrix-row-button"
              onClick={handleAddMatrixRow}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Add Row</span>
            </Button>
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
                    ? "Import New Sheet"
                    : "Import Sheet"}
              </span>
            </Button>
            {boardRows.length > 0 && (
              <Link
                to="/admin/routine?tab=generate"
                className="btn-secondary !h-[36px] !px-3 !text-[12.5px] no-underline"
              >
                <span>Generate Routine</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            )}
            {boardRows.length > 0 && (
              <Button
                type="button"
                variant="primary"
                size="md"
                data-testid="resolve-distribution-button"
                disabled={
                  saveMatrixMutation.isPending ||
                  (!matrixDirty &&
                    distributionPlan.summary.resolvablePairings === 0)
                }
                onClick={triggerSaveMatrix}
              >
                <CheckCircle size={15} aria-hidden="true" />
                <span>
                  {saveMatrixMutation.isPending
                    ? "Saving..."
                    : matrixDirty ||
                        distributionPlan.summary.resolvablePairings > 0
                      ? "Save Matrix"
                      : "Saved"}
                </span>
              </Button>
            )}
          </div>
        </div>

        {boardQuery.isLoading ? (
          <LedgerTableSkeleton label="Loading saved course matrix" />
        ) : boardRows.length === 0 ? (
          <LedgerEmptyState
            icon={<Table size={20} aria-hidden="true" />}
            title="No course table saved yet"
            description="Import your semester course distribution sheet (.xlsx or .csv) once to seed this table, or click Add Row to start entering courses directly."
            actionLabel="Import Sheet"
            onAction={() => distributionFileInputRef.current?.click()}
          />
        ) : (
          <>
            {/* Dynamic Summary Strip */}
            <div
              data-testid="distribution-resolution-summary"
              className="ledger-card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5 text-[12px]"
            >
              <span className="font-mono-tabular text-[var(--ink-primary)]">
                <strong>Ready to save:</strong>{" "}
                {distributionPlan.summary.resolvablePairings}
              </span>
              <span className="font-mono-tabular text-[var(--ink-primary)]">
                <strong>Saved:</strong>{" "}
                {distributionPlan.summary.alreadySavedPairings}
              </span>
              <span className="font-mono-tabular text-[var(--ink-primary)]">
                <strong>Blocked:</strong>{" "}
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
                onValueChange={(next) =>
                  startTransition(() => setBoardStatusFilter(next))
                }
                ariaLabel="Filter course matrix rows"
                idPrefix="distribution-board-status"
                variant="pill"
                tabs={[
                  { value: "all", label: "All", badge: boardRowCounts.all },
                  {
                    value: "ready_to_sync",
                    label: "Ready to Save",
                    badge: boardRowCounts.ready_to_sync,
                  },
                  {
                    value: "already_saved",
                    label: "Saved",
                    badge: boardRowCounts.already_saved,
                  },
                  {
                    value: "blocked_conflict",
                    label: "Blocked",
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
                  onChange={(e) => {
                    const val = e.target.value;
                    startTransition(() => setBoardBatchFilter(val));
                  }}
                  className="h-[36px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--ink-primary)]"
                >
                  <option value="all">All batches / cohorts</option>
                  {boardBatchOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by department"
                  value={boardDeptFilter}
                  onChange={(e) => {
                    const val = e.target.value;
                    startTransition(() => setBoardDeptFilter(val));
                  }}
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
                    ref={searchInputRef}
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
                message="No course rows match your search or filters."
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
                        <th className="px-2.5 py-2.5">Batch</th>
                        <th className="px-2.5 py-2.5">Section</th>
                        <th className="px-2.5 py-2.5">Course Code</th>
                        <th className="px-2.5 py-2.5">Course Title</th>
                        <th className="px-2.5 py-2.5">Dept</th>
                        <th className="px-2.5 py-2.5">Cr</th>
                        <th className="px-2.5 py-2.5">Teacher</th>
                        <th className="px-2.5 py-2.5">Status</th>
                        <th className="px-2.5 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                      {visibleBoardRows.map((row) => {
                        const classification =
                          distributionPlan.rowClassifications.get(row.id);
                        return (
                          <MatrixRowItem
                            key={row.id}
                            row={row}
                            status={classification?.status ?? "unassigned"}
                            pairings={classification?.pairings ?? []}
                            facultyStatusByAcronym={facultyStatusByAcronym}
                            facultyOptionElements={facultyOptionElements}
                            unblockPending={unblockPairingMutation.isPending}
                            onUpdateRow={updateMatrixRow}
                            onDeleteRow={handleDeleteMatrixRow}
                            onUnblockPairings={handleUnblockPairings}
                          />
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {filteredBoardRows.length > MATRIX_PAGE_SIZE && (
                  <div
                    data-testid="matrix-pagination-bar"
                    className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-[12px] text-[var(--ink-secondary)]"
                  >
                    <span className="font-mono-tabular">
                      Showing {pageStart + 1}–
                      {Math.min(
                        pageStart + MATRIX_PAGE_SIZE,
                        filteredBoardRows.length,
                      )}{" "}
                      of {filteredBoardRows.length} rows
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={safePage <= 1}
                        onClick={() =>
                          startTransition(() =>
                            setPage((p) => Math.max(1, p - 1)),
                          )
                        }
                      >
                        <CaretLeft size={13} aria-hidden="true" />
                        <span>Previous</span>
                      </Button>
                      <span className="font-mono-tabular px-1.5 font-semibold text-[var(--ink-primary)]">
                        Page {safePage} / {totalPages}
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={safePage >= totalPages}
                        onClick={() =>
                          startTransition(() =>
                            setPage((p) => Math.min(totalPages, p + 1)),
                          )
                        }
                      >
                        <span>Next</span>
                        <CaretRight size={13} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <StickyDirtyBar
              isDirty={matrixDirty}
              isSaving={saveMatrixMutation.isPending}
              message="You have unsaved changes in the Course Matrix."
              saveLabel="Save Matrix"
              onDiscard={() => {
                setEditableRows(boardSnapshot?.rows ?? []);
                setMatrixDirty(false);
              }}
              onSave={triggerSaveMatrix}
            />
          </>
        )}
      </section>

      <ConfirmDialog
        open={resetAllDialogOpen}
        onOpenChange={setResetAllDialogOpen}
        title="Reset Course Matrix & Eligibility Rules?"
        description="This removes all saved course matrix rows and clears stale course-eligibility pairings so you can import a fresh semester workbook cleanly. Faculty, rooms, courses, and routine archives are untouched."
        confirmLabel="Reset Matrix & Eligibility"
        tone="destructive"
        isPending={resetAllMutation.isPending}
        onConfirm={() => {
          if (resetAllMutation.isPending) return;
          resetAllMutation.mutate();
        }}
      />
    </div>
  );
}
