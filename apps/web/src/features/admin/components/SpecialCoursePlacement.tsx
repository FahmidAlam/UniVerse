import { Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { ClockTime } from "@/core/utils/clockTime";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import { isSpecialBatch } from "@/core/utils/specialCourses";
import { fetchDistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import { fetchFaculty } from "@/features/admin/services/facultyService";
import { fetchRooms } from "@/features/admin/services/roomsService";
import { fetchTimetableSettings } from "@/features/admin/services/settingsService";
import {
  freeSlots,
  specialClassesOf,
  specialClassInput,
  type FreeSlot,
} from "@/features/admin/services/specialPlacement";
import {
  createRoutineSlot,
  deleteRoutineSlots,
  fetchActiveRoutineVersion,
  fetchRoutines,
} from "@/features/routine/services/routineService";
import type { RoutineRow } from "@/features/routine/types";
import { readCommitteeRules } from "@/features/scheduling/services/committeeRulePolicy";
import { readActivePolicySnapshot } from "@/features/scheduling/services/policySnapshotService";

const CONTROL =
  "h-[38px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)] focus:outline-none disabled:opacity-60";

export const placedAt = (r: RoutineRow): string =>
  `${r.day} ${ClockTime.toHm(r.time_start)}–${ClockTime.toHm(r.time_end)} · ${r.room}`;

const slotKey = (s: FreeSlot) => `${s.day}|${s.period.idx}`;

function Pick({
  label,
  value,
  disabled,
  onChange,
  children,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block font-semibold text-[var(--ink-primary)]">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={CONTROL}
      >
        {children}
      </select>
    </div>
  );
}

/** Where a Special course meets, and the free slots it can still take (CRS-09). */
export function SpecialCoursePlacement({
  course,
  isDevPreview,
}: {
  course: CatalogCourseRecord;
  isDevPreview: boolean;
}) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [wantedSlot, setWantedSlot] = useState("");
  const [wantedRoom, setWantedRoom] = useState("");

  const context = useQuery({
    queryKey: ["special-placement", isDevPreview],
    queryFn: async () => {
      const [board, faculty, rooms, settings, version, policy] = await Promise.all([
        fetchDistributionBoardSnapshot(isDevPreview),
        fetchFaculty(isDevPreview),
        fetchRooms(isDevPreview),
        fetchTimetableSettings(isDevPreview),
        fetchActiveRoutineVersion(isDevPreview),
        isDevPreview ? null : readActivePolicySnapshot({}),
      ]);
      const payload = { ...(policy?.policy_payload ?? {}) } as Record<string, unknown>;
      return {
        board,
        faculty,
        rooms,
        settings,
        version,
        greenMode: readCommitteeRules(payload).green_slots_mode,
      };
    },
    retry: false,
  });
  const routineQuery = useQuery({
    queryKey: ["admin-routines", isDevPreview],
    queryFn: () => fetchRoutines(isDevPreview),
    retry: false,
  });

  const teachers = useMemo(() => {
    const codes = new Set(
      (context.data?.board?.rows ?? [])
        .filter(
          (r) =>
            isSpecialBatch(r.batch) &&
            normalizeCourseCode(r.courseCode) === normalizeCourseCode(course.code),
        )
        .flatMap((r) => r.teacherAcronyms),
    );
    return (context.data?.faculty ?? []).filter((f) => f.is_active && codes.has(f.acronym));
  }, [context.data, course.code]);
  const teacher = teachers.find((f) => f.acronym === code) ?? teachers[0];

  const slots = useMemo(
    () =>
      teacher && context.data && routineQuery.data
        ? freeSlots({ ...context.data, course, teacher, routine: routineQuery.data })
        : [],
    [teacher, context.data, routineQuery.data, course],
  );
  const slot = slots.find((s) => slotKey(s) === wantedSlot);
  const room = slot?.rooms.includes(wantedRoom) ? wantedRoom : "";
  const placed = specialClassesOf(routineQuery.data ?? [], course.code);

  const refresh = () => {
    for (const key of ["admin-routines", "admin-dashboard-counts"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const failed = (err: unknown) => {
    refresh();
    toast.error("The routine was not changed", {
      description: err instanceof Error ? err.message : "The database did not accept it.",
    });
  };
  const place = useMutation({
    mutationFn: async () => {
      // Someone may have taken the slot since this page was opened.
      const routine = await fetchRoutines(isDevPreview);
      const now = freeSlots({ ...context.data!, course, teacher: teacher!, routine }).find(
        (s) => slotKey(s) === wantedSlot,
      );
      if (!now?.rooms.includes(room)) throw new Error("This slot was taken in the meantime.");
      return createRoutineSlot(
        specialClassInput(course, teacher!, now, room, context.data!.version!.id),
        isDevPreview,
      );
    },
    onSuccess: (row) => {
      refresh();
      setWantedSlot("");
      setWantedRoom("");
      toast.success(`${course.code} placed: ${placedAt(row)}`);
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteRoutineSlots([id], isDevPreview),
    onSuccess: () => {
      refresh();
      toast.success(`${course.code} taken out of the routine.`);
    },
    onError: failed,
  });

  const error = context.error ?? routineQuery.error;
  return (
    <section
      aria-labelledby="special-placement"
      data-testid="special-course-placement"
      className="space-y-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-[12.5px]"
    >
      <div>
        <h3 id="special-placement" className="text-[13px] font-semibold text-[var(--ink-primary)]">
          Place in a Free Slot <RuleBadge rule="CRS-09" />
        </h3>
        <p className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
          Optional. Students and teachers see a placed class at once. Publishing a new routine takes
          it out again.
        </p>
      </div>

      {placed.length > 0 && (
        <ul className="divide-y divide-[var(--border-subtle)]">
          {placed.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 py-1">
              <span className="font-mono-tabular text-[var(--ink-primary)]">
                {`${placedAt(r)} · ${r.teacher_code ?? "no teacher"}`}
              </span>
              <button
                type="button"
                aria-label={`Take ${course.code} out of ${r.day} ${ClockTime.toHm(r.time_start)}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(r.id)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[var(--ink-muted)] hover:bg-[var(--sem-conflict-bg)] hover:text-[var(--sem-conflict-ink)]"
              >
                <Trash size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {error ? (
        <p role="alert" className="text-[var(--sem-conflict-ink)]">
          {`The free slots could not be read. ${error instanceof Error ? error.message : ""}`}
        </p>
      ) : context.isLoading || routineQuery.isLoading ? (
        <p className="text-[var(--ink-muted)]">Looking for free slots…</p>
      ) : !context.data?.version ? (
        <p className="text-[var(--ink-secondary)]">Publish a routine first.</p>
      ) : !teacher ? (
        <p className="text-[var(--ink-secondary)]">
          It has no teacher yet.{" "}
          <Link
            to={`/admin/timetable/course-assignments?course=${encodeURIComponent(course.code)}`}
            className="font-semibold text-[var(--accent-brand)] hover:underline"
          >
            Choose one in Course Assignments
          </Link>
        </p>
      ) : slots.length === 0 ? (
        <p className="text-[var(--ink-secondary)]">
          {`No slot this week has both ${teacher.acronym} and a suitable room free.`}
        </p>
      ) : (
        <div className="space-y-2.5">
          <div className="grid gap-2.5 sm:grid-cols-3">
            <Pick label="Teacher" value={teacher.acronym} onChange={setCode}>
              {teachers.map((f) => (
                <option key={f.acronym}>{f.acronym}</option>
              ))}
            </Pick>
            <Pick label="Free Slot" value={slot ? wantedSlot : ""} onChange={setWantedSlot}>
              <option value="">Choose</option>
              {slots.map((s) => (
                <option key={slotKey(s)} value={slotKey(s)}>
                  {`${s.day} ${ClockTime.toHm(s.period.start)}`}
                </option>
              ))}
            </Pick>
            <Pick label="Room" value={room} disabled={!slot} onChange={setWantedRoom}>
              <option value="">Choose</option>
              {(slot?.rooms ?? []).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </Pick>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!room || place.isPending}
            onClick={() => place.mutate()}
          >
            {place.isPending ? "Placing…" : "Place Class"}
          </Button>
        </div>
      )}
    </section>
  );
}
