import {
  CaretLeft,
  CaretRight,
  DownloadSimple,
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
  type ChangeEvent,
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
import { RuleBadge } from "@/components/ui/RuleBadge";
import { StickyDirtyBar } from "@/components/ui/StickyDirtyBar";
import { useWorkspaceShortcuts } from "@/core/hooks/useWorkspaceShortcuts";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import {
  isToBeAppointed,
  nextPlaceholder,
  TO_BE_APPOINTED_LABEL,
} from "@/core/utils/teacherPlaceholders";
import { isSpecialBatch } from "@/core/utils/specialCourses";
import { AddAssignmentDialog } from "@/features/admin/components/AddAssignmentDialog";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { AppointTeacherDialog } from "@/features/admin/components/AppointTeacherDialog";
import { ImportAssignmentsDialog } from "@/features/admin/components/ImportAssignmentsDialog";
import { NEW_TEACHER, TeacherSelect } from "@/features/admin/components/TeacherSelect";
import {
  readAssignmentFile,
  type UploadedAssignments,
} from "@/features/admin/services/assignmentImport";
import { fetchSectionPolicies } from "@/features/admin/services/batchesService";
import {
  activeSectionsByBatch,
  assignmentIssues,
  assignmentsByTeacher,
  countAssignments,
  changedRowIds,
  withTeachers,
  type AssignmentIssue,
  type AssignmentReferences,
} from "@/features/admin/services/courseAssignments";
import {
  clearDistributionBoardSnapshot,
  fetchDistributionBoardSnapshot,
  type DistributionBoardSnapshot,
} from "@/features/admin/services/courseAssignmentsService";
import {
  fetchCatalogCourses,
  type CatalogCourseRecord,
} from "@/features/admin/services/coursesService";
import {
  fetchFaculty,
  type TimetableFacultyRecord,
} from "@/features/admin/services/facultyService";
import { saveAssignments } from "@/features/admin/services/saveAssignments";
import { otherSemesterNote, savedOn } from "@/features/admin/services/semesterReviewService";
import { fetchTimetableSettings } from "@/features/admin/services/settingsService";
import { useAuth } from "@/features/auth/AuthProvider";
import {
  distributionWorkbook,
  savedMatrixLabel,
  savedMatrixOfferings,
} from "@/features/routine/services/savedDistribution";
import { triggerBrowserDownload } from "@/features/routine/services/timetableEngineService";
import {
  isPositiveIntegerBatch,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";

const PAGE_SIZE = 30;
const NO_ISSUES: readonly AssignmentIssue[] = [];
const COLUMNS = ["Batch", "Section", "Course", "Title", "Credit", "Teacher", "Status"];

type StatusFilter = "all" | "review" | "no_teacher" | "unsaved";

const FILTER_CONTROL =
  "h-[36px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--ink-primary)]";

const OWNER_LINK =
  "font-mono-tabular font-semibold text-[var(--ink-primary)] underline decoration-[var(--border-strong)] underline-offset-[3px] hover:text-[var(--accent-brand)]";

interface AssignmentRowProps {
  row: DistributionBoardRow;
  /** Null when Courses does not have it. */
  course: CatalogCourseRecord | null;
  issues: readonly AssignmentIssue[];
  unsaved: boolean;
  /** With unsaved changes the owning pages open in a new tab, so nothing is lost. */
  newTab: boolean;
  teachers: readonly TimetableFacultyRecord[];
  placeholders: readonly string[];
  onTeacher: (id: string, teacher: string) => void;
  onRemove: (id: string) => void;
}

/** Everything but the teacher belongs to another page, so here it is plain text. */
const AssignmentRow = memo(function AssignmentRow({
  row,
  course,
  issues,
  unsaved,
  newTab,
  teachers,
  placeholders,
  onTeacher,
  onRemove,
}: AssignmentRowProps) {
  const special = isSpecialBatch(row.batch);
  const group = special ? "" : [row.batch, row.section].filter(Boolean).join("-");
  const name = [row.courseCode, group].filter(Boolean).join(" ") || "new row";
  const teacher = row.teacherAcronyms.join(" / ");
  const target = newTab ? { target: "_blank", rel: "noreferrer" } : {};
  const inBatches = !special && !row.isService && Boolean(row.section);
  const section = row.section || "None";
  return (
    <tr className="align-top transition-colors hover:bg-[var(--surface-hover)]">
      <td className="font-mono-tabular px-2.5 py-2 pt-3.5 text-[var(--ink-primary)]">
        {special ? <Badge>Special</Badge> : row.batch || "None"}
      </td>
      <td className="px-2.5 py-2 pt-3.5">
        {inBatches ? (
          <Link
            to={`/admin/timetable/batches?edit=${encodeURIComponent(`${row.batch}-${row.section.split("+")[0]}`)}`}
            title="Open in Batches & Sections"
            className={OWNER_LINK}
            {...target}
          >
            {section}
          </Link>
        ) : (
          <span className="font-mono-tabular text-[var(--ink-primary)]">
            {special ? "–" : section}
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-2.5 py-2 pt-3.5">
        <Link
          to={`/admin/timetable/courses?${course ? "edit" : "new"}=${encodeURIComponent(row.courseCode)}`}
          title="Open in Courses"
          className={OWNER_LINK}
          {...target}
        >
          {row.courseCode || "No course"}
        </Link>
      </td>
      <td className="min-w-[170px] px-2.5 py-2 pt-3.5 text-[12.5px] text-[var(--ink-secondary)]">
        {course?.title || row.courseTitle || "No title"}
        {row.isService && row.batch && (
          <Badge className="ml-2">{`For ${row.batch}`}</Badge>
        )}
      </td>
      <td className="font-mono-tabular px-2.5 py-2 pt-3.5 text-[var(--ink-secondary)]">
        {course?.credit ?? row.credit ?? "–"}
      </td>
      <td className="px-2.5 py-2">
        <TeacherSelect
          label={`Teacher for ${name}`}
          value={teacher}
          teachers={teachers}
          placeholders={placeholders}
          onChange={(next) => onTeacher(row.id, next)}
          className="font-mono-tabular h-[32px] w-[190px] rounded-[5px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-1.5 text-[12px] font-semibold text-[var(--ink-primary)] focus:border-[var(--accent-brand)] focus:outline-none"
        />
      </td>
      <td className="min-w-[220px] max-w-[260px] px-2.5 py-2 pt-3 text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {unsaved && <Badge tone="joint">Unsaved</Badge>}
          {row.teacherAcronyms.some(isToBeAppointed) && <Badge>{TO_BE_APPOINTED_LABEL}</Badge>}
          {issues.map((issue) => (
            <span
              key={issue.code + issue.message}
              className="flex items-start gap-1 text-[var(--sem-conflict-ink)]"
            >
              <Warning size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{issue.message}</span>
            </span>
          ))}
          {issues.length === 0 && !unsaved && !row.teacherAcronyms.some(isToBeAppointed) && (
            <span className="text-[var(--ink-muted)]">
              {teacher ? "Assigned" : "No teacher yet"}
            </span>
          )}
        </div>
      </td>
      <td className="px-2.5 py-2 text-right">
        <button
          type="button"
          aria-label={`Remove ${name}`}
          onClick={() => onRemove(row.id)}
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-muted)] hover:bg-[var(--sem-conflict-bg)] hover:text-[var(--sem-conflict-ink)]"
        >
          <Trash size={14} aria-hidden="true" />
        </button>
      </td>
    </tr>
  );
});

export function ManageCourseAssignmentsPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [searchParams] = useSearchParams();
  const teacherFromUrl = (searchParams.get("faculty") ?? "").trim().toUpperCase();

  const [rows, setRows] = useState<DistributionBoardRow[]>([]);
  // What the edits started from. A background refresh must not move it, or a
  // save could overwrite someone else's work without noticing.
  const [base, setBase] = useState<DistributionBoardSnapshot | null>(null);
  const [edited, setEdited] = useState(false);
  const [upload, setUpload] = useState<UploadedAssignments | null>(null);
  const [adding, setAdding] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [appointing, setAppointing] = useState<string | null>(null);

  const [search, setSearch] = useState(() => normalizeCourseCode(searchParams.get("course")));
  const deferredSearch = useDeferredValue(search);
  const [batchFilter, setBatchFilter] = useState("all");
  const [teacherFilter, setTeacherFilter] = useState(teacherFromUrl || "all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);

  useWorkspaceShortcuts({ searchInputRef });

  const boardQuery = useQuery({
    queryKey: ["admin-distribution-board", isDevPreview],
    queryFn: () => fetchDistributionBoardSnapshot(isDevPreview),
    retry: false,
  });
  const facultyQuery = useQuery({
    queryKey: ["admin-timetable-faculty", isDevPreview],
    queryFn: () => fetchFaculty(isDevPreview),
    retry: false,
  });
  const coursesQuery = useQuery({
    queryKey: ["admin-catalog-courses", isDevPreview],
    queryFn: () => fetchCatalogCourses(isDevPreview),
    retry: false,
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

  useEffect(() => {
    if (edited || boardQuery.data === undefined) return;
    setBase(boardQuery.data);
    setRows(boardQuery.data?.rows ?? []);
  }, [boardQuery.data, edited]);

  const references = useMemo<AssignmentReferences>(
    () => ({
      courses: coursesQuery.data?.live ? coursesQuery.data.courses : null,
      sections: sectionsQuery.data?.live ? sectionsQuery.data.sections : null,
      faculty: facultyQuery.data ?? null,
    }),
    [coursesQuery.data, sectionsQuery.data, facultyQuery.data],
  );

  const activeTeachers = useMemo(
    () =>
      (facultyQuery.data ?? [])
        .filter((f) => f.is_active && !isToBeAppointed(f.acronym))
        .sort((a, b) => a.acronym.localeCompare(b.acronym)),
    [facultyQuery.data],
  );
  const teacherCodes = useMemo(() => activeTeachers.map((f) => f.acronym), [activeTeachers]);
  const activeCourses = useMemo(
    () => (coursesQuery.data?.courses ?? []).filter((c) => c.is_active),
    [coursesQuery.data],
  );
  const courseCodes = useMemo(
    () => activeCourses.map((c) => normalizeCourseCode(c.code)),
    [activeCourses],
  );
  const coursesByCode = useMemo(
    () => new Map((coursesQuery.data?.courses ?? []).map((c) => [normalizeCourseCode(c.code), c])),
    [coursesQuery.data],
  );

  const sectionsByBatch = useMemo(
    () => activeSectionsByBatch(sectionsQuery.data?.sections ?? []),
    [sectionsQuery.data],
  );

  const savedRows = useMemo(() => base?.rows ?? [], [base]);
  const issues = useMemo(() => assignmentIssues(rows, references), [rows, references]);
  const unsavedIds = useMemo(() => changedRowIds(savedRows, rows), [savedRows, rows]);
  const removedCount = useMemo(() => {
    const kept = new Set(rows.map((r) => r.id));
    return savedRows.filter((r) => !kept.has(r.id)).length;
  }, [savedRows, rows]);
  const isDirty = unsavedIds.size + removedCount > 0;
  /** Problems this save would add. Older ones are shown but never stop an unrelated edit. */
  const toCorrect = useMemo(
    () => rows.filter((r) => unsavedIds.has(r.id) && issues.has(r.id)),
    [rows, unsavedIds, issues],
  );

  const teaching = useMemo(() => assignmentsByTeacher(rows), [rows]);
  /** N1, N2 … with the number of rows each has. */
  const placeholders = useMemo(() => {
    const found = new Map<string, number>();
    for (const f of facultyQuery.data ?? []) {
      if (isToBeAppointed(f.acronym)) found.set(f.acronym, 0);
    }
    for (const t of rows.flatMap((r) => r.teacherAcronyms)) {
      if (isToBeAppointed(t)) found.set(t, (found.get(t) ?? 0) + 1);
    }
    return [...found].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  }, [rows, facultyQuery.data]);
  const placeholderCodes = useMemo(() => placeholders.map(([code]) => code), [placeholders]);
  const summary = useMemo(() => {
    const used = new Set(rows.map((r) => r.courseCode));
    return {
      assignments: countAssignments(rows),
      teachers: teacherCodes.filter((t) => (teaching.get(t)?.assignments.length ?? 0) > 0).length,
      courses: courseCodes.filter((c) => used.has(c)).length,
    };
  }, [rows, teaching, teacherCodes, courseCodes]);

  const batchOptions = useMemo(() => {
    const all = [...new Set(rows.map((r) => r.batch).filter(Boolean))];
    return [
      ...all.filter(isPositiveIntegerBatch).sort((a, b) => Number(b) - Number(a)),
      ...all.filter((b) => !isPositiveIntegerBatch(b)).sort((a, b) => a.localeCompare(b)),
    ];
  }, [rows]);
  const teacherFilterOptions = useMemo(
    () =>
      [
        ...new Set([...teaching.keys(), ...(teacherFilter === "all" ? [] : [teacherFilter])]),
      ].sort((a, b) => a.localeCompare(b)),
    [teaching, teacherFilter],
  );

  const matchesStatus = useCallback(
    (row: DistributionBoardRow, wanted: StatusFilter) =>
      wanted === "all" ||
      (wanted === "review" && issues.has(row.id)) ||
      (wanted === "no_teacher" && row.teacherAcronyms.length === 0) ||
      (wanted === "unsaved" && unsavedIds.has(row.id)),
    [issues, unsavedIds],
  );
  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return rows.filter(
      (row) =>
        matchesStatus(row, status) &&
        (batchFilter === "all" || row.batch === batchFilter) &&
        (teacherFilter === "all" || row.teacherAcronyms.includes(teacherFilter)) &&
        (!q ||
          [
            row.courseCode,
            row.courseTitle,
            `${row.batch}-${row.section}`,
            row.teacherRaw,
            row.conductingDept,
          ].some((text) => text.toLowerCase().includes(q))),
    );
  }, [rows, deferredSearch, matchesStatus, status, batchFilter, teacherFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const visible = filtered.slice(pageStart, pageStart + PAGE_SIZE);
  useEffect(() => setPage(1), [deferredSearch, status, batchFilter, teacherFilter]);

  const resetFilters = () => {
    setSearch("");
    setBatchFilter("all");
    setTeacherFilter("all");
    setStatus("all");
  };

  // ── Editing ──
  const onTeacher = useCallback(
    (id: string, choice: string) => {
      const teacher = choice === NEW_TEACHER ? nextPlaceholder(placeholderCodes) : choice;
      setRows((prev) =>
        prev.map((row) => (row.id === id ? withTeachers(row, teacher.split(" / ")) : row)),
      );
      setEdited(true);
    },
    [placeholderCodes],
  );
  const onRemove = useCallback((id: string) => {
    setRows((prev) => prev.filter((row) => row.id !== id));
    setEdited(true);
  }, []);

  // ── Saving ──
  const showSaved = (snapshot: DistributionBoardSnapshot | null) => {
    queryClient.setQueryData(["admin-distribution-board", isDevPreview], snapshot);
    setBase(snapshot);
    setRows(snapshot?.rows ?? []);
    setEdited(false);
    for (const key of [
      "admin-distribution-board",
      "admin-engine-baseline-config",
      "admin-dashboard-counts",
      "admin-timetable-faculty",
      "admin-routines",
    ]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const failed = (title: string) => (err: unknown) => {
    toast.error(title, {
      description: err instanceof Error ? err.message : "The database did not accept it.",
    });
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      saveAssignments(
        {
          id: base?.id ?? null,
          sourceName: base?.sourceName ?? "Course Assignments",
          sourceHash: base?.sourceHash ?? null,
          sheetName: base?.sheetName ?? null,
          rows,
          basedOn: base?.updatedAt ?? null,
        },
        isDevPreview,
      ),
    onSuccess: (snapshot) => {
      showSaved(snapshot);
      toast.success("Course Assignments saved.");
    },
    onError: failed("Could not save Course Assignments"),
  });

  const importMutation = useMutation({
    mutationFn: ({ file, rows }: { file: UploadedAssignments; rows: DistributionBoardRow[] }) =>
      saveAssignments(
        {
          id: base?.id ?? null,
          sourceName: file.fileName,
          sourceHash: file.sourceHash,
          sheetName: "Course Distribution",
          rows,
          basedOn: base?.updatedAt ?? null,
        },
        isDevPreview,
      ),
    onSuccess: (snapshot) => {
      showSaved(snapshot);
      setUpload(null);
      resetFilters();
      toast.success(`Saved ${snapshot.rowCount} rows from ${snapshot.sourceName}.`);
    },
    onError: failed("Could not save the file"),
  });

  const clearMutation = useMutation({
    mutationFn: () => clearDistributionBoardSnapshot(isDevPreview),
    onSuccess: () => {
      showSaved(null);
      setClearing(false);
      toast.success("Course Assignments cleared.");
    },
    onError: failed("Could not clear Course Assignments"),
  });

  const save = () => {
    if (saveMutation.isPending) return;
    if (toCorrect.length > 0) {
      setStatus("unsaved");
      toast.error(
        `${toCorrect.length} changed ${toCorrect.length === 1 ? "row needs" : "rows need"} a correction before saving.`,
        { description: issues.get(toCorrect[0]!.id)?.[0]?.message },
      );
      return;
    }
    saveMutation.mutate();
  };

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setUpload(await readAssignmentFile(file.name, new Uint8Array(await file.arrayBuffer())));
    } catch (err) {
      failed("Could not read the file")(err);
    }
  };

  const exportFile = () => {
    const settings = settingsQuery.data;
    const book = distributionWorkbook(
      savedMatrixOfferings(base, settings, coursesQuery.data?.courses ?? []),
      savedMatrixLabel(base, settings),
    );
    if (book) triggerBrowserDownload(book.file, book.file.name);
  };

  const semesterLabel = settingsQuery.data?.semester_label ?? null;
  const savedSemesterNote = otherSemesterNote(base?.sourceName, semesterLabel);
  const count = (wanted: StatusFilter) => rows.filter((r) => matchesStatus(r, wanted)).length;
  const blocked = boardQuery.isLoading || boardQuery.isError;

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Course Assignments"
        subtitle="Who teaches which course in which section. The teacher is chosen here; courses, batches and teachers themselves are changed on their own pages."
        count={rows.length}
        countLabel="rows"
      />

      {boardQuery.isError && (
        <LedgerErrorRecovery
          title="Could not load Course Assignments"
          message={
            boardQuery.error instanceof Error ? boardQuery.error.message : "Database query failed."
          }
          onRetry={() => void boardQuery.refetch()}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.csv,.tsv"
        aria-label="Upload course distribution file"
        data-testid="distribution-board-file-input"
        className="sr-only"
        onChange={(e) => void chooseFile(e)}
      />

      <section aria-label="Saved assignments" className="ledger-card space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
              {base ? base.sourceName : "Nothing saved yet"}
            </p>
            <p
              data-testid="assignments-saved-info"
              className="font-mono-tabular text-[12px] text-[var(--ink-muted)]"
            >
              {[semesterLabel, base && `${base.rowCount} rows saved ${savedOn(base.updatedAt)}`]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {savedSemesterNote && (
              <p
                role="status"
                data-testid="assignments-semester-mismatch"
                className="flex items-start gap-1.5 text-[12px] font-medium text-[var(--sem-joint-ink)]"
              >
                <Warning size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{`${savedSemesterNote} Import the right file or change the semester in Settings.`}</span>
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {savedRows.length > 0 && (
              <>
                <Button type="button" variant="ghost" size="sm" onClick={() => setClearing(true)}>
                  <Trash size={14} aria-hidden="true" />
                  <span>Clear</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isDirty}
                  title={isDirty ? "Save or discard your changes first" : undefined}
                  onClick={exportFile}
                >
                  <DownloadSimple size={14} aria-hidden="true" />
                  <span>Export .xlsx</span>
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={blocked}
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadSimple size={15} aria-hidden="true" />
              <span>Import File</span>
            </Button>
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={blocked}
              onClick={() => setAdding(true)}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Add Assignment</span>
            </Button>
          </div>
        </div>

        {rows.length > 0 && (
          <div
            data-testid="assignments-summary"
            className="font-mono-tabular flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-[var(--border-subtle)] pt-3 text-[12px] text-[var(--ink-primary)]"
          >
            <RuleBadge rule="CRS-05" />
            <span>
              <strong>Section assignments:</strong> {summary.assignments}
            </span>
            <span>
              <strong>Active teachers with one:</strong> {summary.teachers} / {teacherCodes.length}
            </span>
            <span>
              <strong>Active courses used:</strong> {summary.courses} / {courseCodes.length}
            </span>
          </div>
        )}
      </section>

      {placeholders.some(([, count]) => count > 0) && (
        <section
          aria-labelledby="to-be-appointed"
          data-testid="to-be-appointed"
          className="ledger-card flex flex-wrap items-center gap-x-5 gap-y-2.5 p-4"
        >
          <div className="min-w-[240px] flex-1 space-y-0.5">
            <h2
              id="to-be-appointed"
              className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]"
            >
              {TO_BE_APPOINTED_LABEL}
              <RuleBadge rule="FAC-11" />
            </h2>
            <p className="text-[12.5px] text-[var(--ink-secondary)]">
              Each number is one future teacher with the adjunct rules. It disappears once it has no
              classes left.
            </p>
          </div>
          <ul className="flex flex-wrap gap-2">
            {placeholders
              .filter(([, count]) => count > 0)
              .map(([code, count]) => (
                <li
                  key={code}
                  className="flex items-center gap-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] py-1 pl-3 pr-1 text-[12.5px]"
                >
                  <span className="font-mono-tabular text-[var(--ink-primary)]">
                    <strong>{code}</strong> {`${count} ${count === 1 ? "row" : "rows"}`}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isDirty || !settingsQuery.data}
                    title={isDirty ? "Save or discard your changes first" : undefined}
                    aria-label={`Appoint a teacher for ${code}`}
                    onClick={() => setAppointing(code)}
                  >
                    Appoint Teacher
                  </Button>
                </li>
              ))}
          </ul>
        </section>
      )}

      {boardQuery.isLoading && <LedgerTableSkeleton label="Loading Course Assignments" />}
      {!blocked && rows.length === 0 && (
        <LedgerEmptyState
          icon={<Table size={20} aria-hidden="true" />}
          title="No course assignments yet"
          description="Import the semester's course distribution file, or add assignments one by one. Both fill the same list."
          actionLabel="Import File"
          onAction={() => fileInputRef.current?.click()}
        />
      )}
      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AnimatedTabs<StatusFilter>
              value={status}
              onValueChange={(next) => startTransition(() => setStatus(next))}
              ariaLabel="Filter course assignments"
              idPrefix="assignment-status"
              variant="pill"
              tabs={[
                { value: "all", label: "All", badge: count("all") },
                { value: "review", label: "Needs Review", badge: count("review") },
                { value: "no_teacher", label: "No Teacher", badge: count("no_teacher") },
                { value: "unsaved", label: "Unsaved", badge: count("unsaved") },
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by batch"
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value)}
                className={FILTER_CONTROL}
              >
                <option value="all">All batches</option>
                {batchOptions.map((b) => (
                  <option key={b} value={b}>
                    {isPositiveIntegerBatch(b) ? `Batch ${b}` : b}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by teacher"
                value={teacherFilter}
                onChange={(e) => setTeacherFilter(e.target.value)}
                className={FILTER_CONTROL}
              >
                <option value="all">All teachers</option>
                {teacherFilterOptions.map((t) => (
                  <option key={t} value={t}>
                    {t}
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
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Course, title, section, teacher"
                  aria-label="Search course assignments"
                  className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-8 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--ink-primary)] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {filtered.length === 0 ? (
            <LedgerFilterEmpty
              message="No course assignments match your search or filters."
              onReset={resetFilters}
            />
          ) : (
            <div className="ledger-card overflow-hidden">
              <div className="overflow-x-auto">
                <table
                  data-testid="course-assignments-table"
                  className="w-full border-collapse text-left text-[12.5px]"
                >
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11.5px] font-semibold text-[var(--ink-secondary)]">
                      {COLUMNS.map((h) => (
                        <th key={h} scope="col" className="px-2.5 py-2.5">
                          {h}
                        </th>
                      ))}
                      <th scope="col" className="px-2.5 py-2.5">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    {visible.map((row) => (
                      <AssignmentRow
                        key={row.id}
                        row={row}
                        course={coursesByCode.get(normalizeCourseCode(row.courseCode)) ?? null}
                        issues={issues.get(row.id) ?? NO_ISSUES}
                        unsaved={unsavedIds.has(row.id)}
                        newTab={isDirty}
                        teachers={activeTeachers}
                        placeholders={placeholderCodes}
                        onTeacher={onTeacher}
                        onRemove={onRemove}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              {filtered.length > PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-[12px] text-[var(--ink-secondary)]">
                  <span className="font-mono-tabular">
                    {`Showing ${pageStart + 1}–${Math.min(pageStart + PAGE_SIZE, filtered.length)} of ${filtered.length}`}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={safePage <= 1}
                      onClick={() => setPage(safePage - 1)}
                    >
                      <CaretLeft size={13} aria-hidden="true" />
                      <span>Previous</span>
                    </Button>
                    <span className="font-mono-tabular px-1.5 font-semibold text-[var(--ink-primary)]">
                      {`Page ${safePage} / ${totalPages}`}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage(safePage + 1)}
                    >
                      <span>Next</span>
                      <CaretRight size={13} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <StickyDirtyBar
        isDirty={isDirty}
        isSaving={saveMutation.isPending}
        message={[
          unsavedIds.size > 0 && `${unsavedIds.size} changed`,
          removedCount > 0 && `${removedCount} removed`,
          toCorrect.length > 0 && `${toCorrect.length} to correct first`,
        ]
          .filter(Boolean)
          .join(" · ")}
        saveLabel="Save Assignments"
        onDiscard={() => {
          setRows(savedRows);
          setEdited(false);
        }}
        onSave={save}
      />

      {adding && (
        <AddAssignmentDialog
          semester={semesterLabel}
          courses={activeCourses}
          teachers={activeTeachers}
          placeholders={placeholderCodes}
          sectionsByBatch={sectionsByBatch}
          existing={rows}
          references={references}
          initialTeacher={teacherCodes.includes(teacherFilter) ? teacherFilter : ""}
          onClose={() => setAdding(false)}
          onAdd={(added) => {
            setRows((prev) => [...added, ...prev]);
            setEdited(true);
            setAdding(false);
            resetFilters();
          }}
        />
      )}
      {upload && (
        <ImportAssignmentsDialog
          upload={upload}
          saved={savedRows}
          references={references}
          semesterNote={otherSemesterNote(upload.fileName, semesterLabel)}
          isSaving={importMutation.isPending}
          onCancel={() => setUpload(null)}
          onConfirm={(fileRows) => importMutation.mutate({ file: upload, rows: fileRows })}
        />
      )}
      {appointing && base && settingsQuery.data && (
        <AppointTeacherDialog
          placeholder={appointing}
          board={base}
          teachers={activeTeachers}
          settings={settingsQuery.data}
          isDevPreview={isDevPreview}
          onClose={() => setAppointing(null)}
          onDone={(saved) => {
            showSaved(saved);
            setAppointing(null);
          }}
        />
      )}
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="Clear Course Assignments?"
        description={`This removes all ${savedRows.length} saved rows for everyone. Export a copy first if you may need them again. Faculty, courses, batches and published routines stay as they are.`}
        confirmLabel="Clear Assignments"
        tone="destructive"
        isPending={clearMutation.isPending}
        onConfirm={() => clearMutation.mutate()}
      />
    </div>
  );
}
