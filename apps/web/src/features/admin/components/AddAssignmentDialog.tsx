import { Plus } from "@phosphor-icons/react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import { NEW_TEACHER, TeacherSelect } from "@/features/admin/components/TeacherSelect";
import { SPECIAL_BATCH } from "@/core/utils/specialCourses";
import { nextPlaceholder } from "@/core/utils/teacherPlaceholders";
import {
  assignmentIssues,
  emptyAssignment,
  withCourse,
  withSection,
  withTeachers,
  type AssignmentReferences,
} from "@/features/admin/services/courseAssignments";
import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import type { DistributionBoardRow } from "@/features/routine/services/workbookCourseScanner";

const CONTROL =
  "h-[40px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)] focus:outline-none";
const OTHER = "__other_department__";

const newRowId = () =>
  `assignment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[12.5px] font-semibold text-[var(--ink-primary)]">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-[12px] text-[var(--ink-muted)]">{hint}</p>}
    </div>
  );
}

/**
 * One course for one or more sections of a batch. Course, section and teacher are
 * chosen from Courses, Batches and Faculty, so a typing slip cannot create a new one.
 */
export function AddAssignmentDialog({
  semester,
  courses,
  teachers,
  placeholders,
  sectionsByBatch,
  existing,
  references,
  initialTeacher = "",
  onClose,
  onAdd,
}: {
  semester: string | null;
  /** Active courses only. */
  courses: readonly CatalogCourseRecord[];
  /** Active teachers only. */
  teachers: readonly TimetableFacultyRecord[];
  /** The N numbers already in use. */
  placeholders: readonly string[];
  sectionsByBatch: ReadonlyMap<string, readonly string[]>;
  existing: readonly DistributionBoardRow[];
  references: AssignmentReferences;
  initialTeacher?: string;
  onClose: () => void;
  onAdd: (rows: DistributionBoardRow[]) => void;
}) {
  const [courseCode, setCourseCode] = useState("");
  const [batch, setBatch] = useState("");
  const [sections, setSections] = useState<string[]>([]);
  const [together, setTogether] = useState(false);
  const [otherDept, setOtherDept] = useState("");
  const [otherSection, setOtherSection] = useState("");
  const [teacher, setTeacher] = useState(initialTeacher);
  const [tried, setTried] = useState(false);

  const isOther = batch === OTHER;
  const course = courses.find((c) => c.code === courseCode);
  /** A Special course belongs to no batch (CRS-09). */
  const special = Boolean(course?.is_special);
  const missing = [
    !course && "a course",
    !special && !batch && "a batch",
    !special && isOther && !otherDept.trim() && "the department",
    !special && !isOther && batch && sections.length === 0 && "a section",
  ].filter((m): m is string => Boolean(m));
  const isComplete = missing.length === 0;
  const canJoin = sections.length > 1 && !sections.some((s) => s.includes("+"));

  const rows = useMemo(() => {
    if (!course || !isComplete) return [];
    const code = teacher === NEW_TEACHER ? nextPlaceholder(placeholders) : teacher;
    const groups = special
      ? [""]
      : isOther
      ? [otherSection]
      : together && canJoin
        ? [sections.join("+")]
        : sections;
    return groups.map((section) => {
      const chosen = withTeachers(
        withCourse(emptyAssignment(newRowId()), course),
        code ? [code] : [],
      );
      if (special) return withSection(chosen, SPECIAL_BATCH, "");
      return isOther
        ? { ...withSection(chosen, otherDept.toUpperCase(), section), isService: true }
        : withSection(chosen, batch, section);
    });
  }, [course, isComplete, isOther, otherSection, special, together, canJoin, sections, teacher, placeholders, otherDept, batch]);

  const problems = useMemo(() => {
    if (rows.length === 0) return [];
    const issues = assignmentIssues([...existing, ...rows], references);
    return [...new Set(rows.flatMap((r) => (issues.get(r.id) ?? []).map((i) => i.message)))];
  }, [rows, existing, references]);

  const submit = () => {
    setTried(true);
    if (rows.length > 0 && problems.length === 0) onAdd(rows);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="add-assignment-dialog">
        <DialogTitle className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
          Add Assignment
        </DialogTitle>
        <DialogDescription className="mt-1 text-[13px] leading-[1.5] text-[var(--ink-secondary)]">
          {semester
            ? `Choose who teaches which course in which section in ${semester}.`
            : "Choose who teaches which course in which section."}
        </DialogDescription>

        <form
          className="mt-4 space-y-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label="Course"
            hint={
              courses.length === 0 ? (
                <>
                  No active courses yet.{" "}
                  <Link to="/admin/timetable/courses" className="text-[var(--accent-brand)]">
                    Add them in Courses
                  </Link>
                </>
              ) : course ? (
                special ? (
                  "A Special course has no batch. Place it in a free slot from Courses."
                ) : (
                  `${course.credit} credit · ${course.dept_code}`
                )
              ) : undefined
            }
          >
            {(id) => (
              <select
                id={id}
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value)}
                className={CONTROL}
              >
                <option value="">Choose a course</option>
                {courses.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.title && c.title !== c.code ? `${c.code} · ${c.title}` : c.code}
                  </option>
                ))}
              </select>
            )}
          </Field>

          {!special && (
          <Field label="Batch">
            {(id) => (
              <select
                id={id}
                value={batch}
                onChange={(e) => {
                  setBatch(e.target.value);
                  setSections([]);
                }}
                className={CONTROL}
              >
                <option value="">Choose a batch</option>
                {[...sectionsByBatch.keys()].map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
                <option value={OTHER}>Another department…</option>
              </select>
            )}
          </Field>
          )}

          {!special && isOther && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Department" hint="Such as CE or EEE.">
                {(id) => (
                  <input
                    id={id}
                    value={otherDept}
                    onChange={(e) => setOtherDept(e.target.value)}
                    className={`${CONTROL} font-mono-tabular uppercase`}
                  />
                )}
              </Field>
              <Field label="Section (optional)">
                {(id) => (
                  <input
                    id={id}
                    value={otherSection}
                    onChange={(e) => setOtherSection(e.target.value)}
                    className={`${CONTROL} font-mono-tabular`}
                  />
                )}
              </Field>
            </div>
          )}

          {!special && !isOther && batch && (
            <fieldset className="space-y-2">
              <legend className="mb-1.5 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                Sections
              </legend>
              <div className="flex flex-wrap gap-2">
                {(sectionsByBatch.get(batch) ?? []).map((s) => (
                  <label
                    key={s}
                    className="font-mono-tabular inline-flex h-[36px] min-w-[48px] cursor-pointer items-center gap-1.5 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] has-[:checked]:border-[var(--accent-brand)] has-[:checked]:bg-[var(--accent-brand-soft)]"
                  >
                    <input
                      type="checkbox"
                      checked={sections.includes(s)}
                      onChange={(e) =>
                        setSections((prev) =>
                          e.target.checked
                            ? [...prev, s].sort((a, b) => a.localeCompare(b))
                            : prev.filter((x) => x !== s),
                        )
                      }
                    />
                    {s}
                  </label>
                ))}
              </div>
              {canJoin && (
                <label className="flex cursor-pointer items-start gap-2 text-[12.5px] text-[var(--ink-secondary)]">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={together}
                    onChange={(e) => setTogether(e.target.checked)}
                  />
                  <span>
                    {`Taught together as one class (${sections.join("+")}). Otherwise each section is its own assignment.`}
                  </span>
                </label>
              )}
            </fieldset>
          )}

          <Field label="Teacher" hint="Only active teachers are listed. You can choose one later.">
            {(id) => (
              <TeacherSelect
                id={id}
                value={teacher}
                teachers={teachers}
                placeholders={placeholders}
                className={CONTROL}
                onChange={setTeacher}
              />
            )}
          </Field>

          {(problems.length > 0 || (tried && !isComplete)) && (
            <div
              role="alert"
              className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2 text-[12.5px] text-[var(--sem-conflict-ink)]"
            >
              {problems.length > 0
                ? problems.map((p) => <p key={p}>{p}</p>)
                : `Choose ${missing.join(", ")}.`}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="md" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="md" disabled={problems.length > 0}>
              <Plus size={15} aria-hidden="true" />
              <span>{rows.length > 1 ? `Add ${rows.length} Assignments` : "Add Assignment"}</span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
