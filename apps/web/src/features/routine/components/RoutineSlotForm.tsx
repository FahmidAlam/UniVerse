import { WarningCircle } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { ClockTime } from "@/core/utils/clockTime";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import { isSpecialBatch } from "@/core/utils/specialCourses";
import { TeacherSelect } from "@/features/admin/components/TeacherSelect";
import {
  activeSectionsByBatch,
  memberSections,
} from "@/features/admin/services/courseAssignments";
import {
  fetchSectionPolicies,
  type SectionPolicyRecord,
} from "@/features/admin/services/batchesService";
import { fetchDistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import {
  fetchCatalogCourses,
  type CatalogCourseRecord,
} from "@/features/admin/services/coursesService";
import {
  ACADEMIC_WEEK_DAYS,
  fetchFaculty,
  type TimetableFacultyRecord,
} from "@/features/admin/services/facultyService";
import { fetchRooms, type TimetableRoomRecord } from "@/features/admin/services/roomsService";
import {
  resolveEffectiveFridayJummahPeriod,
  type TimetableSettingsRecord,
} from "@/features/admin/services/settingsService";
import { useAuth } from "@/features/auth/AuthProvider";
import { fetchBaselineConfigAndBuild } from "@/features/routine/services/buildEngineConfig";
import { detectRoutineClashes, teacherCodesOf } from "@/features/routine/services/routineService";
import {
  checkRoutineRules,
  newRuleProblems,
} from "@/features/routine/services/timetableEngineService";
import {
  normalizeBatchLabel,
  resolveBoardRowIsService,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";
import type { RoutineRow, RoutineWriteInput } from "@/features/routine/types";

/** The lists the form chooses from. Each is edited on its own page. */
interface RoutineSlotChoices {
  courses: readonly CatalogCourseRecord[];
  faculty: readonly TimetableFacultyRecord[];
  rooms: readonly TimetableRoomRecord[];
  sections: readonly SectionPolicyRecord[];
  /** Course Assignments, to suggest the teacher and the joint sections. */
  assignments: readonly DistributionBoardRow[];
}

interface RoutineSlotFormProps {
  initialValue?: Partial<RoutineRow>;
  existingRows: readonly RoutineRow[];
  ignoreId?: string | null;
  settings: TimetableSettingsRecord;
  choices: RoutineSlotChoices;
  isSubmitting: boolean;
  submitLabel: string;
  onSubmit: (input: RoutineWriteInput) => Promise<void>;
  onCancel: () => void;
  /** The Committee Rules this change newly breaks. */
  checkRules: (input: RoutineWriteInput) => Promise<string[]>;
}

const CONTROL =
  "h-9 w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)] focus:outline-none";
const OTHER = "__other_department__";
const AS_SAVED = "saved";

const cleanSection = (value: string) =>
  value.trim().replace(/\s*\+\s*/g, "+").toUpperCase();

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
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[12px] font-medium text-[var(--ink-primary)]">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-[11.5px] text-[var(--ink-muted)]">{hint}</p>}
    </div>
  );
}

/**
 * One class of the published routine. Course, section, teacher, room and slot are
 * chosen from their own pages, so a typing slip cannot create a new one.
 */
function RoutineSlotFields({
  initialValue,
  existingRows,
  ignoreId,
  settings,
  choices,
  isSubmitting,
  submitLabel,
  onSubmit,
  onCancel,
  checkRules,
}: RoutineSlotFormProps) {
  const sectionsByBatch = useMemo(
    () => activeSectionsByBatch(choices.sections),
    [choices.sections],
  );
  const savedBatch = normalizeBatchLabel(initialValue?.batch ?? "");
  const special = isSpecialBatch(savedBatch);
  const savedTeachers = teacherCodesOf(initialValue ?? {});

  const [day, setDay] = useState(initialValue?.day ?? "Sunday");
  const [slot, setSlot] = useState<string>(() => {
    if (!initialValue?.time_start) return String(settings.periods[0]?.idx ?? "");
    const match = settings.periods.find(
      (p) =>
        ClockTime.toHm(p.start) === ClockTime.toHm(initialValue.time_start!) &&
        ClockTime.toHm(p.end) === ClockTime.toHm(initialValue.time_end ?? ""),
    );
    return match ? String(match.idx) : AS_SAVED;
  });
  const [courseCode, setCourseCode] = useState(
    normalizeCourseCode(initialValue?.subject_code ?? ""),
  );
  const [batch, setBatch] = useState(
    !savedBatch || special || sectionsByBatch.has(savedBatch) ? savedBatch : OTHER,
  );
  const [otherDept, setOtherDept] = useState(batch === OTHER ? savedBatch : "");
  const [section, setSection] = useState(initialValue?.section ?? "");
  /** `null` until a teacher is chosen here: then Course Assignments decides. */
  const [chosenTeacher, setChosenTeacher] = useState<string | null>(
    initialValue?.id || savedTeachers.length > 0 ? savedTeachers.join("/") : null,
  );
  const [room, setRoom] = useState(initialValue?.room ?? "");
  const [isActive, setIsActive] = useState(initialValue?.is_active ?? true);
  const [formError, setFormError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  /** What the rule check said about one exact version of this class. */
  const [checked, setChecked] = useState<{
    key: string;
    problems: string[];
    failed: string | null;
  } | null>(null);

  const isOther = batch === OTHER;
  const batchLabel = isOther ? otherDept.trim().toUpperCase() : batch;
  const sectionKey = cleanSection(section);
  const course = choices.courses.find((c) => normalizeCourseCode(c.code) === courseCode);
  const title =
    course?.title ??
    (courseCode === normalizeCourseCode(initialValue?.subject_code ?? "")
      ? (initialValue?.subject ?? "")
      : "");
  const courses = choices.courses.filter((c) => c.is_active && !c.is_special);
  const teachers = choices.faculty.filter((f) => f.is_active && !f.to_be_appointed);
  const placeholders = choices.faculty
    .filter((f) => f.to_be_appointed)
    .map((f) => f.acronym);
  const rooms = choices.rooms.filter((r) => r.is_active);

  const sectionOptions = useMemo(() => {
    const own = sectionsByBatch.get(batch) ?? [];
    const joint = choices.assignments
      .filter((r) => normalizeBatchLabel(r.batch) === batch && r.section.includes("+"))
      .map((r) => cleanSection(r.section));
    return [...new Set([...own, ...joint])].sort((a, b) => a.localeCompare(b));
  }, [batch, choices.assignments, sectionsByBatch]);

  const assignment = useMemo(() => {
    if (!courseCode || !batchLabel || (!sectionKey && !isOther)) return undefined;
    const wanted = new Set(memberSections({ batch: batchLabel, section: sectionKey }));
    return choices.assignments.find(
      (r) =>
        normalizeCourseCode(r.courseCode) === courseCode &&
        memberSections(r).some((s) => wanted.has(s)),
    );
  }, [batchLabel, choices.assignments, courseCode, isOther, sectionKey]);
  const assigned = assignment?.teacherAcronyms.join("/") ?? "";
  const teacher = chosenTeacher ?? assigned;
  const teacherCodes = teacher ? teacher.split("/") : [];

  const period = settings.periods.find((p) => String(p.idx) === slot);
  const timeStart = ClockTime.toHms(period?.start ?? initialValue?.time_start ?? "");
  const timeEnd = ClockTime.toHms(period?.end ?? initialValue?.time_end ?? "");

  const jummah = resolveEffectiveFridayJummahPeriod(settings);
  const jummahPeriod = settings.periods.find((p) => p.idx === jummah);
  const isFridayJummahBlocked =
    day === "Friday" &&
    jummahPeriod !== undefined &&
    (ClockTime.toMinutes(timeStart) ?? 0) < (ClockTime.toMinutes(jummahPeriod.end) ?? 0) &&
    (ClockTime.toMinutes(timeEnd) ?? 0) > (ClockTime.toMinutes(jummahPeriod.start) ?? 0);

  const clashes = useMemo(
    () =>
      detectRoutineClashes(
        {
          day,
          time_start: timeStart,
          time_end: timeEnd,
          teacher_code: null,
          teacher_codes: teacher ? teacher.split("/") : [],
          room,
          batch: batchLabel,
          section: sectionKey,
        },
        existingRows,
        ignoreId,
      ),
    [batchLabel, day, existingRows, ignoreId, room, sectionKey, teacher, timeEnd, timeStart],
  );

  const versionKey = [
    day, timeStart, timeEnd, courseCode, batchLabel, sectionKey, teacher, room,
  ].join("|");
  const warned =
    checked?.key === versionKey && (checked.failed !== null || checked.problems.length > 0)
      ? checked
      : null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const missing = [
      !courseCode && "a course",
      !batchLabel && (isOther ? "the department" : "a batch"),
      !sectionKey && "a section",
      !room && "a room",
    ].filter(Boolean);
    if (missing.length > 0) {
      setFormError(`Choose ${missing.join(", ")}.`);
      return;
    }
    if (isFridayJummahBlocked) {
      setFormError("Friday's Jummah slot stays free.");
      return;
    }
    setFormError(null);
    const first = choices.faculty.find((f) => f.acronym === teacherCodes[0]);
    const sameTeacher = teacher === savedTeachers.join("/");
    const input: RoutineWriteInput = {
        day,
        time_start: timeStart,
        time_end: timeEnd,
        subject: title || courseCode,
        subject_code: courseCode,
        teacher_code: teacherCodes[0] ?? null,
        teacher_codes: teacherCodes,
        teacher_name:
          first?.full_name ?? (sameTeacher ? (initialValue?.teacher_name ?? null) : null),
        room,
        batch: batchLabel,
        section: sectionKey,
        semester: settings.semester_map[batchLabel] ?? initialValue?.semester ?? 0,
        is_active: isActive,
        is_service: resolveBoardRowIsService(batchLabel, sectionKey, isOther ? true : undefined),
        routine_version_id: initialValue?.routine_version_id,
    };
    if (isActive && checked?.key !== versionKey) {
      setIsChecking(true);
      let found = { key: versionKey, problems: [] as string[], failed: null as string | null };
      try {
        found = { ...found, problems: await checkRules(input) };
      } catch (err) {
        found = {
          ...found,
          failed: err instanceof Error ? err.message : "The routine engine did not answer.",
        };
      }
      setIsChecking(false);
      setChecked(found);
      if (found.failed || found.problems.length > 0) return;
    }
    try {
      await onSubmit(input);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "The class could not be saved.");
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Day">
          {(id) => (
            <select id={id} value={day} onChange={(e) => setDay(e.target.value)} className={CONTROL}>
              {ACADEMIC_WEEK_DAYS.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Slot">
          {(id) => (
            <select
              id={id}
              value={slot}
              onChange={(e) => setSlot(e.target.value)}
              className={`${CONTROL} font-mono-tabular`}
            >
              {slot === AS_SAVED && (
                <option value={AS_SAVED}>
                  {`${ClockTime.toHm(timeStart)}–${ClockTime.toHm(timeEnd)} (not in Settings)`}
                </option>
              )}
              {settings.periods.map((p) => (
                <option key={p.idx} value={p.idx}>
                  {`${p.idx} · ${ClockTime.toHm(p.start)}–${ClockTime.toHm(p.end)}`}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

      {special ? (
        <p className="text-[12.5px] text-[var(--ink-secondary)]">
          <span className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
            {courseCode}
          </span>
          {` · ${title}. A Special course belongs to no batch.`}
        </p>
      ) : (
        <>
          <Field label="Course" hint={title || undefined}>
            {(id) => (
              <select
                id={id}
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value)}
                className={CONTROL}
              >
                <option value="">Choose a course</option>
                {courseCode && !courses.some((c) => normalizeCourseCode(c.code) === courseCode) && (
                  <option value={courseCode}>{`${courseCode} (not in Courses)`}</option>
                )}
                {courses.map((c) => (
                  <option key={c.code} value={normalizeCourseCode(c.code)}>
                    {`${c.code} · ${c.title}`}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Batch">
              {(id) => (
                <select
                  id={id}
                  value={batch}
                  onChange={(e) => {
                    setBatch(e.target.value);
                    setSection("");
                  }}
                  className={CONTROL}
                >
                  <option value="">Choose a batch</option>
                  {[...sectionsByBatch.keys()].map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                  <option value={OTHER}>Another department…</option>
                </select>
              )}
            </Field>
            {isOther ? (
              <>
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
                <Field label="Section">
                  {(id) => (
                    <input
                      id={id}
                      value={section}
                      onChange={(e) => setSection(e.target.value)}
                      className={`${CONTROL} font-mono-tabular`}
                    />
                  )}
                </Field>
              </>
            ) : (
              <Field label="Section">
                {(id) => (
                  <select
                    id={id}
                    value={sectionKey}
                    disabled={!batch}
                    onChange={(e) => setSection(e.target.value)}
                    className={`${CONTROL} disabled:opacity-60`}
                  >
                    <option value="">Choose a section</option>
                    {sectionKey && !sectionOptions.includes(sectionKey) && (
                      <option value={sectionKey}>{`${sectionKey} (not in Batches)`}</option>
                    )}
                    {sectionOptions.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </div>
        </>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Teacher">
          {(id) => (
            <TeacherSelect
              id={id}
              value={teacher}
              teachers={teachers}
              placeholders={placeholders}
              allowNew={false}
              className={CONTROL}
              onChange={setChosenTeacher}
            />
          )}
        </Field>
        <Field label="Room">
          {(id) => (
            <select
              id={id}
              value={room}
              onChange={(e) => setRoom(e.target.value)}
              className={`${CONTROL} font-mono-tabular`}
            >
              <option value="">Choose a room</option>
              {room && room !== "TBA" && !rooms.some((r) => r.name === room) && (
                <option value={room}>{`${room} (not an active room)`}</option>
              )}
              {rooms.map((r) => (
                <option key={r.name}>{r.name}</option>
              ))}
              <option value="TBA">No room yet</option>
            </select>
          )}
        </Field>
      </div>
      {assignment && assigned !== teacher && (
        <p data-testid="teacher-differs" className="text-[12px] text-[var(--sem-joint-ink)]">
          {`Course Assignments has ${assigned || "no teacher"} for this class. The next routine uses that. `}
          <Link
            to={`/admin/timetable/course-assignments?course=${encodeURIComponent(courseCode)}`}
            className="font-semibold text-[var(--accent-brand)] hover:underline"
          >
            Change it there
          </Link>
        </p>
      )}

      <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--ink-primary)]">
        <input
          type="checkbox"
          checked={isActive}
          onChange={(e) => setIsActive(e.target.checked)}
          className="h-4 w-4 accent-[var(--accent-brand)]"
        />
        <span>Shown to students and teachers</span>
      </label>

      {(clashes.length > 0 || isFridayJummahBlocked) && (
        <div
          role="alert"
          data-testid="routine-slot-clash-warning"
          className="space-y-1.5 rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] p-3 text-[12px] text-[var(--sem-conflict-ink)]"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <WarningCircle size={15} className="shrink-0" aria-hidden="true" />
            <span>
              {isFridayJummahBlocked
                ? "This is Friday's Jummah slot. No class can be saved in it."
                : `${clashes.length} ${clashes.length === 1 ? "clash" : "clashes"} at this time`}
            </span>
          </div>
          {clashes.map((c, i) => (
            <p key={`${c.type}-${c.conflictingRow.id}-${i}`} className="leading-[1.45]">
              {c.message}
            </p>
          ))}
        </div>
      )}

      {warned && (
        <div
          role="alert"
          data-testid="routine-slot-rule-warning"
          className="space-y-1.5 rounded-[var(--r-control)] border border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] p-3 text-[12px] leading-[1.45] text-[var(--sem-joint-ink)]"
        >
          <p className="font-semibold">
            {warned.failed
              ? "The Committee Rules could not be checked"
              : "This change breaks the Committee Rules"}
          </p>
          {warned.failed && <p>{warned.failed}</p>}
          <ul className="max-h-40 space-y-1 overflow-y-auto">
            {warned.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      {formError && (
        <div
          role="alert"
          className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2 text-[12px] text-[var(--sem-conflict-ink)]"
        >
          {formError}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
        <Button type="button" variant="secondary" size="sm" disabled={isSubmitting} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={isSubmitting || isChecking || isFridayJummahBlocked}
        >
          {isChecking
            ? "Checking rules…"
            : isSubmitting
              ? "Saving…"
              : warned
                ? "Save Anyway"
                : submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** Loads the lists, then shows the form. */
export function RoutineSlotForm(props: Omit<RoutineSlotFormProps, "choices" | "checkRules">) {
  const { isDevPreview } = useAuth();
  const choices = useQuery({
    queryKey: ["routine-slot-choices", isDevPreview],
    queryFn: async (): Promise<RoutineSlotChoices> => {
      const [courses, faculty, rooms, sections, board] = await Promise.all([
        fetchCatalogCourses(isDevPreview),
        fetchFaculty(isDevPreview),
        fetchRooms(isDevPreview),
        fetchSectionPolicies(isDevPreview),
        fetchDistributionBoardSnapshot(isDevPreview),
      ]);
      return {
        courses: courses.courses,
        faculty,
        rooms,
        sections: sections.sections,
        assignments: board?.rows ?? [],
      };
    },
    // A refetch while the form is open must not change what it offers.
    refetchOnWindowFocus: false,
    retry: false,
  });
  if (choices.isError) {
    return (
      <p role="alert" className="text-[12.5px] text-[var(--sem-conflict-ink)]">
        {`The lists to choose from could not be read. ${
          choices.error instanceof Error ? choices.error.message : ""
        }`}
      </p>
    );
  }
  if (!choices.data) {
    return <p className="text-[12.5px] text-[var(--ink-muted)]">Loading courses and sections…</p>;
  }
  const checkRules = async (input: RoutineWriteInput): Promise<string[]> => {
    // The preview has no engine to ask.
    if (isDevPreview) return [];
    const { config } = await fetchBaselineConfigAndBuild(false);
    const others = props.existingRows.filter((r) => !props.ignoreId || r.id !== props.ignoreId);
    const changed = { ...props.initialValue, ...input, id: props.ignoreId ?? "new" } as RoutineRow;
    const [before, after] = await Promise.all([
      checkRoutineRules(props.existingRows, config),
      checkRoutineRules([...others, changed], config),
    ]);
    return newRuleProblems(before, after);
  };
  return <RoutineSlotFields {...props} choices={choices.data} checkRules={checkRules} />;
}
