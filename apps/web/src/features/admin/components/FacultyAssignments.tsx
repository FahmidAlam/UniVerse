import { ArrowRight, Warning } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { RuleBadge } from "@/components/ui/RuleBadge";
import type {
  AssignmentIssue,
  SectionAssignment,
  TeacherAssignments,
} from "@/features/admin/services/courseAssignments";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";

const HEADINGS = ["Course", "Title", "Batch", "Section", "Semester", "Status"];

const sections = (n: number) => `${n} section ${n === 1 ? "assignment" : "assignments"}`;

/**
 * Every section this teacher has in Course Assignments, read only. One line is one
 * teacher, course, batch and section, so the lines always add up to the count.
 */
export function FacultyAssignments({
  teacher,
  teaching,
  issues,
  semester,
  schedulesOtherDepartments,
  isLoading,
  isError,
}: {
  teacher: Pick<TimetableFacultyRecord, "acronym" | "is_active" | "employment_type">;
  teaching: TeacherAssignments;
  issues: ReadonlyMap<string, readonly AssignmentIssue[]>;
  semester: string | null;
  schedulesOtherDepartments: boolean;
  isLoading: boolean;
  isError: boolean;
}) {
  const { assignments, incomplete } = teaching;
  const leftOut = (a: SectionAssignment) =>
    a.noClasses || (a.otherDepartment && !schedulesOtherDepartments);
  // The day limit (FAC-03) looks at the classes the routine has to place.
  const inRoutine = assignments.filter((a) => !leftOut(a)).length;

  return (
    <section
      aria-label="Section assignments"
      data-testid="faculty-section-assignments"
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
          Section Assignments
          <span className="font-mono-tabular" data-testid="faculty-section-assignments-count">
            {isLoading || isError ? "—" : assignments.length}
          </span>
          <RuleBadge rule="CRS-05" />
        </h3>
        <Link
          to={`/admin/timetable/course-assignments?faculty=${encodeURIComponent(teacher.acronym)}`}
          className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--accent-brand)] no-underline hover:underline"
        >
          <span>Change in Course Assignments</span>
          <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>

      {isLoading || isError ? (
        <p role="status" className="text-[12px] text-[var(--ink-muted)]">
          {isError ? "Course Assignments could not be loaded." : "Loading Course Assignments"}
        </p>
      ) : assignments.length === 0 ? (
        <p className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12px] text-[var(--ink-secondary)]">
          No section assigned yet.
        </p>
      ) : (
        <div className="max-h-[320px] overflow-auto rounded-[var(--r-control)] border border-[var(--border-subtle)]">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead className="sticky top-0 bg-[var(--bg-surface)] text-[11px] text-[var(--ink-muted)]">
              <tr>
                {HEADINGS.map((h) => (
                  <th key={h} scope="col" className="px-2.5 py-1.5 font-medium whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]">
              {assignments.map((a) => {
                const problem = issues.get(a.rowId)?.map((i) => i.message).join("; ");
                return (
                  <tr key={a.key} data-testid="faculty-section-assignment">
                    <td className="font-mono-tabular px-2.5 py-1.5 font-semibold whitespace-nowrap text-[var(--ink-primary)]">
                      {a.courseCode}
                    </td>
                    <td className="min-w-[120px] px-2.5 py-1.5">
                      {a.courseTitle === a.courseCode ? "No title" : a.courseTitle}
                    </td>
                    <td className="font-mono-tabular px-2.5 py-1.5">{a.batch}</td>
                    <td className="font-mono-tabular px-2.5 py-1.5">{a.section || "None"}</td>
                    <td className="font-mono-tabular px-2.5 py-1.5 whitespace-nowrap">
                      {semester ?? "Not set"}
                    </td>
                    <td className="min-w-[220px] px-2.5 py-1.5">
                      {problem ? (
                        <span className="inline-flex items-start gap-1 text-[var(--sem-conflict-ink)]">
                          <Warning size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                          {problem}
                        </span>
                      ) : a.noClasses ? (
                        "No weekly class"
                      ) : a.otherDepartment ? (
                        schedulesOtherDepartments ? (
                          "Other department"
                        ) : (
                          "Other department, not in the routine"
                        )
                      ) : (
                        "Assigned"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {incomplete.length > 0 && (
        <p className="flex items-start gap-1.5 text-[12px] text-[var(--sem-joint-ink)]">
          <Warning size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {`Not counted: ${incomplete.length} ${incomplete.length === 1 ? "row" : "rows"} without a course, batch or section (${incomplete
              .map((r) => r.courseCode || r.courseTitle || "no course")
              .join(", ")}).`}
          </span>
        </p>
      )}
      {teacher.employment_type === "adjunct" && inRoutine !== assignments.length && (
        <p className="text-[11.5px] text-[var(--ink-muted)]">
          {`The adjunct day limit uses the ${sections(inRoutine)} that the routine places.`}
        </p>
      )}
      {!teacher.is_active && assignments.length > 0 && (
        <p className="text-[11.5px] text-[var(--ink-muted)]">
          Inactive teachers keep these, but cannot be given new ones.
        </p>
      )}
    </section>
  );
}
