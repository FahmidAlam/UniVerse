import { ArrowSquareOut, Warning } from "@phosphor-icons/react";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { UploadedAssignments } from "@/features/admin/services/assignmentImport";
import {
  assignmentIssues,
  compareAssignments,
  courseDifferences,
  markSpecialRows,
  unknownInFile,
  type AssignmentReferences,
} from "@/features/admin/services/courseAssignments";
import type { DistributionBoardRow } from "@/features/routine/services/workbookCourseScanner";

const LISTED = 8;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const sectionName = (row: DistributionBoardRow) =>
  `${row.courseCode} · ${[row.batch, row.section].filter(Boolean).join("-") || "no batch"}`;

function ShortList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <details className="text-[12.5px]">
      <summary className="cursor-pointer font-medium text-[var(--ink-primary)]">{title}</summary>
      <ul className="font-mono-tabular mt-1.5 max-h-[160px] space-y-0.5 overflow-y-auto pl-4 text-[12px] text-[var(--ink-secondary)]">
        {items.map((item, i) => (
          <li key={`${item}-${i}`}>{item}</li>
        ))}
      </ul>
    </details>
  );
}

/** One thing the file names that another page owns, with a way to add it there. */
function OwnerRow({ children, to, action }: { children: ReactNode; to: string; action: string }) {
  return (
    <li className="flex items-center justify-between gap-3 py-0.5">
      <span className="min-w-0">{children}</span>
      <Link
        to={to}
        target="_blank"
        rel="noreferrer"
        className="inline-flex shrink-0 items-center gap-1 font-semibold text-[var(--accent-brand)] hover:underline"
      >
        {action}
        <ArrowSquareOut size={13} aria-hidden="true" />
      </Link>
    </li>
  );
}

function Group({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="space-y-1 rounded-[var(--r-control)] border border-[var(--border-control)] px-3 py-2 text-[12.5px] text-[var(--ink-primary)]">
      <h3 className="font-semibold">{title}</h3>
      <p className="text-[12px] text-[var(--ink-secondary)]">{note}</p>
      <ul className="max-h-[170px] overflow-y-auto">{children}</ul>
    </section>
  );
}

const OPENS_FILLED_IN = "Each opens its own page, filled in for you to check and save.";

/** Shows what a file changes before it replaces the saved Course Assignments. */
export function ImportAssignmentsDialog({
  upload,
  saved,
  references,
  semesterNote = null,
  isSaving,
  onCancel,
  onConfirm,
}: {
  upload: UploadedAssignments;
  saved: readonly DistributionBoardRow[];
  references: AssignmentReferences;
  semesterNote?: string | null;
  isSaving: boolean;
  onCancel: () => void;
  /** The rows to save, with Special courses marked. */
  onConfirm: (rows: DistributionBoardRow[]) => void;
}) {
  const rows = useMemo(
    () => markSpecialRows(upload.rows, references.courses),
    [upload.rows, references.courses],
  );
  const unknown = useMemo(() => unknownInFile(rows, references), [rows, references]);
  const differences = useMemo(
    () => courseDifferences(rows, references.courses),
    [rows, references.courses],
  );
  const diff = useMemo(() => compareAssignments(saved, rows), [saved, rows]);
  const issues = useMemo(() => {
    // What is missing on another page has its own list above.
    const listed = new Set(["unknown_course", "unknown_section", "unlisted_teacher"]);
    return new Map(
      [...assignmentIssues(rows, references)]
        .map(([id, all]) => [id, all.filter((i) => !listed.has(i.code))] as const)
        .filter(([, left]) => left.length > 0),
    );
  }, [rows, references]);
  const review = useMemo(
    () =>
      rows
        .filter((r) => issues.has(r.id))
        .map((r) => `${sectionName(r)}: ${issues.get(r.id)!.map((i) => i.message).join("; ")}`),
    [rows, issues],
  );
  const withoutTeacher = rows.filter((r) => r.teacherAcronyms.length === 0).length;
  const replacing = saved.length > 0;

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open && !isSaving) onCancel();
      }}
      title={replacing ? "Replace Course Assignments?" : "Save Course Assignments?"}
      description={
        replacing
          ? `${upload.fileName} has ${plural(rows.length, "row")}. It replaces the ${plural(saved.length, "saved row")}, including edits made in the app.`
          : `${upload.fileName} has ${plural(rows.length, "row")}. They become the Course Assignments.`
      }
      confirmLabel={replacing ? "Replace Assignments" : "Save Assignments"}
      isPending={isSaving}
      onConfirm={() => onConfirm(rows)}
    >
      <div data-testid="import-assignments-summary" className="space-y-2.5">
        {semesterNote && (
          <p className="flex items-start gap-1.5 text-[12.5px] font-medium text-[var(--sem-joint-ink)]">
            <Warning size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{semesterNote}</span>
          </p>
        )}
        {replacing && (
          <>
            <p className="font-mono-tabular text-[12.5px] text-[var(--ink-primary)]">
              {diff.added.length + diff.removed.length + diff.reassigned.length === 0
                ? "Same courses, sections and teachers as now."
                : `${diff.added.length} added · ${diff.removed.length} removed · ${diff.reassigned.length} with another teacher · ${diff.unchanged} unchanged`}
            </p>
            <ShortList title={`Added (${diff.added.length})`} items={diff.added.map(sectionName)} />
            <ShortList
              title={`Removed (${diff.removed.length})`}
              items={diff.removed.map(sectionName)}
            />
            <ShortList
              title={`Another teacher (${diff.reassigned.length})`}
              items={diff.reassigned.map(
                ({ row, before, now }) =>
                  `${sectionName(row)}: ${before.join(" / ") || "none"} → ${now.join(" / ") || "none"}`,
              )}
            />
          </>
        )}
        {unknown.courses.length > 0 && (
          <Group title={`Not in Courses (${unknown.courses.length})`} note={OPENS_FILLED_IN}>
            {unknown.courses.map((c) => (
              <OwnerRow
                key={c.code}
                action="Add"
                to={`/admin/timetable/courses?${new URLSearchParams({
                  new: c.code,
                  title: c.title,
                  credit: c.credit === null ? "" : String(c.credit),
                  dept: c.dept,
                  ...(c.special ? { special: "1" } : {}),
                })}`}
              >
                <span className="font-mono-tabular font-semibold">{c.code}</span> {c.title}
              </OwnerRow>
            ))}
          </Group>
        )}
        {unknown.sections.length > 0 && (
          <Group
            title={`Not in Batches & Sections (${unknown.sections.length})`}
            note={OPENS_FILLED_IN}
          >
            {unknown.sections.map((s) => (
              <OwnerRow
                key={`${s.batch}-${s.section}`}
                action="Add"
                to={`/admin/timetable/batches?${new URLSearchParams({
                  new: `${s.batch}-${s.section}`,
                  batch: s.batch,
                  section: s.section,
                })}`}
              >
                <span className="font-mono-tabular font-semibold">{`${s.batch}-${s.section}`}</span>
              </OwnerRow>
            ))}
          </Group>
        )}
        {unknown.teachers.length > 0 && (
          <Group title={`Not in Faculty (${unknown.teachers.length})`} note={OPENS_FILLED_IN}>
            {unknown.teachers.map((t) => (
              <OwnerRow key={t} action="Add" to={`/admin/timetable/faculty?new=${encodeURIComponent(t)}`}>
                <span className="font-mono-tabular font-semibold">{t}</span>
              </OwnerRow>
            ))}
          </Group>
        )}
        {differences.length > 0 && (
          <Group
            title={`Different in Courses (${differences.length})`}
            note="The routine uses what Courses says. Change it there if the file is right."
          >
            {differences.map((d) => (
              <OwnerRow
                key={d.code}
                action="Open"
                to={`/admin/timetable/courses?edit=${encodeURIComponent(d.code)}`}
              >
                <span className="font-mono-tabular font-semibold">{d.code}</span>
                <span className="block text-[12px] text-[var(--ink-secondary)]">
                  {`Courses: ${d.inCourses} · File: ${d.inFile}`}
                </span>
              </OwnerRow>
            ))}
          </Group>
        )}
        {upload.withoutCode.length > 0 && (
          <Group
            title={`Rows without a course code (${upload.withoutCode.length})`}
            note="They are left out. Complete them in the file, or ignore them."
          >
            {upload.withoutCode.map((r) => (
              <li key={r.rowNumber} className="py-0.5">
                {`Row ${r.rowNumber}: ${[r.title, r.teacher].filter(Boolean).join(", ")}`}
              </li>
            ))}
          </Group>
        )}
        {withoutTeacher > 0 && (
          <p className="text-[12.5px] text-[var(--ink-secondary)]">
            {`${plural(withoutTeacher, "row")} without a teacher, left unassigned.`}
          </p>
        )}
        {review.length > 0 && (
          <div
            role="status"
            className="space-y-1 rounded-[var(--r-control)] border border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] px-3 py-2 text-[12px] text-[var(--sem-joint-ink)]"
          >
            <p className="font-semibold">
              {`${plural(review.length, "row")} to review after saving. Nothing is corrected automatically.`}
            </p>
            <ul className="max-h-[160px] list-disc space-y-0.5 overflow-y-auto pl-4">
              {review.slice(0, LISTED).map((line, i) => (
                <li key={`${line}-${i}`}>{line}</li>
              ))}
            </ul>
            {review.length > LISTED && (
              <p>{`And ${review.length - LISTED} more, listed in Course Assignments under Needs Review.`}</p>
            )}
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
}
