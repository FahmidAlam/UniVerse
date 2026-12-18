import { Warning } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import { teacherLabel } from "@/features/admin/components/TeacherSelect";
import {
  appointmentProblems,
  appointTeacher,
  classLabel,
  handOver,
  publishedClassesOf,
  routineChanges,
} from "@/features/admin/services/appointTeacher";
import { fetchCatalogCourses } from "@/features/admin/services/coursesService";
import type { DistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import type { TimetableSettingsRecord } from "@/features/admin/services/settingsService";
import { fetchRoutines } from "@/features/routine/services/routineService";
import {
  readCommitteeRules,
  readDailyLoad,
} from "@/features/scheduling/services/committeeRulePolicy";
import { readActivePolicySnapshot } from "@/features/scheduling/services/policySnapshotService";

const CONTROL =
  "h-[40px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)] focus:outline-none";
const LINK = "font-semibold text-[var(--accent-brand)] hover:underline";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Hands some or all classes of N1, N2 … to the person who was appointed (FAC-11). */
export function AppointTeacherDialog({
  placeholder,
  board,
  teachers,
  settings,
  isDevPreview,
  onClose,
  onDone,
}: {
  placeholder: string;
  /** The saved Course Assignments. */
  board: DistributionBoardSnapshot;
  /** Active people, without the N numbers. */
  teachers: readonly TimetableFacultyRecord[];
  settings: TimetableSettingsRecord;
  isDevPreview: boolean;
  onClose: () => void;
  onDone: (saved: DistributionBoardSnapshot) => void;
}) {
  const teacherId = useId();
  const mine = useMemo(
    () => board.rows.filter((r) => r.teacherAcronyms.includes(placeholder)),
    [board.rows, placeholder],
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(mine.map((r) => r.id)));
  const [code, setCode] = useState("");
  const teacher = teachers.find((f) => f.acronym === code);

  const checks = useQuery({
    queryKey: ["appointment-checks", isDevPreview],
    queryFn: async () => {
      const [routine, catalog, policy] = await Promise.all([
        fetchRoutines(isDevPreview),
        fetchCatalogCourses(isDevPreview),
        isDevPreview ? null : readActivePolicySnapshot({}),
      ]);
      const payload = { ...(policy?.policy_payload ?? {}) } as Record<string, unknown>;
      return {
        routine,
        labCodes: new Set(
          catalog.courses
            .filter((c) => c.class_type === "lab")
            .map((c) => normalizeCourseCode(c.code)),
        ),
        policy: { ...readCommitteeRules(payload), ...readDailyLoad(payload) },
      };
    },
    // The answer decides what is saved, so it is always read again.
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const rowsAfter = useMemo(
    () => (teacher ? handOver(board.rows, chosen, placeholder, teacher.acronym) : board.rows),
    [board.rows, chosen, placeholder, teacher],
  );
  const classes = useMemo(
    () =>
      checks.data ? publishedClassesOf(checks.data.routine, board.rows, chosen, placeholder) : [],
    [checks.data, board.rows, chosen, placeholder],
  );
  const problems = useMemo(
    () =>
      teacher && checks.data
        ? appointmentProblems({
            classes,
            routine: checks.data.routine,
            teacher,
            rowsAfter,
            periods: settings.periods,
            workingDays: settings.working_days,
            policy: checks.data.policy,
            labCodes: checks.data.labCodes,
          })
        : [],
    [teacher, checks.data, classes, rowsAfter, settings],
  );

  const save = useMutation({
    mutationFn: () =>
      appointTeacher(
        {
          board,
          rows: rowsAfter,
          changes: routineChanges(classes, placeholder, teacher!),
          placeholder,
        },
        isDevPreview,
      ),
    onSuccess: (saved) => {
      toast.success(
        classes.length > 0
          ? `${teacher!.acronym} now teaches ${plural(classes.length, "published class", "published classes")}.`
          : `${teacher!.acronym} has ${placeholder}'s assignments.`,
      );
      onDone(saved);
    },
    onError: (err) =>
      toast.error("Nothing was changed", {
        description: err instanceof Error ? err.message : "The database did not accept it.",
      }),
  });

  const ready = Boolean(teacher) && chosen.size > 0 && checks.isSuccess && !checks.isFetching;

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        data-testid="appoint-teacher-dialog"
        className="max-h-[88vh] max-w-[560px] overflow-y-auto"
      >
        <DialogTitle className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
          {`Appoint a Teacher for ${placeholder}`}
        </DialogTitle>
        <DialogDescription className="mt-1 text-[13px] leading-[1.5] text-[var(--ink-secondary)]">
          Course Assignments and the published routine change together. Choose only some classes to
          share them between two people.
        </DialogDescription>

        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && problems.length === 0) save.mutate();
          }}
        >
          <div className="space-y-1.5">
            <label
              htmlFor={teacherId}
              className="block text-[12.5px] font-semibold text-[var(--ink-primary)]"
            >
              Teacher
            </label>
            <select
              id={teacherId}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={CONTROL}
            >
              <option value="">Choose a teacher</option>
              {teachers.map((f) => (
                <option key={f.acronym} value={f.acronym}>
                  {teacherLabel(f)}
                </option>
              ))}
            </select>
            <p className="text-[12px] text-[var(--ink-muted)]">
              Not in the list?{" "}
              <Link to="/admin/timetable/faculty" className={LINK}>
                Add the teacher in Faculty
              </Link>{" "}
              first, with their days off and slots.
            </p>
          </div>

          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-[12.5px] font-semibold text-[var(--ink-primary)]">
              {`Classes to hand over (${chosen.size} of ${mine.length})`}
            </legend>
            {mine.map((row) => (
              <label
                key={row.id}
                className="flex cursor-pointer items-start gap-2 rounded-[var(--r-control)] px-1 py-1 text-[13px] text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={chosen.has(row.id)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(row.id);
                    else next.delete(row.id);
                    setChosen(next);
                  }}
                />
                <span>
                  <span className="font-mono-tabular font-semibold">
                    {[row.courseCode, [row.batch, row.section].filter(Boolean).join("-")].join(" · ")}
                  </span>{" "}
                  <span className="text-[var(--ink-secondary)]">{row.courseTitle}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <div role="status" data-testid="appoint-check" className="text-[12.5px]">
            {checks.isError ? (
              <p className="text-[var(--sem-conflict-ink)]">
                {`The published routine could not be read, so nothing can be checked. ${checks.error instanceof Error ? checks.error.message : ""}`}
              </p>
            ) : !teacher ? null : !ready ? (
              <p className="text-[var(--ink-muted)]">
                {chosen.size === 0 ? "Choose at least one class." : "Checking the published routine…"}
              </p>
            ) : problems.length === 0 ? (
              <p className="text-[var(--ink-secondary)]">
                {classes.length > 0
                  ? `${plural(classes.length, "published class", "published classes")} checked. No problem with days off, booked slots, other classes or limits.`
                  : "The published routine has none of these classes, so only Course Assignments change."}
              </p>
            ) : (
              <div className="space-y-1.5 rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2 text-[var(--sem-conflict-ink)]">
                <p className="flex items-start gap-1.5 font-semibold">
                  <Warning size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{`${teacher.acronym} can't take all of these yet`}</span>
                </p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {problems.map((p, i) => {
                    const at = classes.find((c) => c.id === p.classId);
                    return (
                      <li key={i}>{at ? `${classLabel(at)}: ${p.message}` : p.message}</li>
                    );
                  })}
                </ul>
                <p className="text-[var(--ink-primary)]">
                  Hand over fewer classes, or move these first in{" "}
                  <Link to="/admin/routine?tab=manage" className={LINK}>
                    Manage Routine
                  </Link>
                  .
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={save.isPending}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={!ready || problems.length > 0 || save.isPending}
            >
              {save.isPending ? "Saving…" : "Appoint Teacher"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
