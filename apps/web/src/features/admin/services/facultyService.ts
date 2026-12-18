import { isToBeAppointed, TO_BE_APPOINTED_LABEL } from "@/core/utils/teacherPlaceholders";
import type { SlotMatrixEntry } from "@/features/admin/components/DaySlotMatrixPicker";
import {
  cleanNameList,
  isCommitteeRulesSchemaLive,
  isRoomRulesSchemaLive,
  withCommitteeColumns,
  withRoomRuleColumns,
} from "@/services/committeeRulesSchema";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

/**
 * The baseline PostgreSQL columns this app uses on `public.timetable_faculty`
 * (`20261021214512_reconstructed_baseline.sql`). Zero probes for `home_department_id`.
 */
export const FACULTY_SELECT_COLUMNS =
  "id, acronym, full_name, dept, designation, off_days, is_active";

export const FACULTY_EXTENDED_SELECT_COLUMNS =
  `${FACULTY_SELECT_COLUMNS}, employment_type, allow_three_off_days, is_sust_adjunct, external_blocked_slots, available_slots, preferred_slots`;

export const FACULTY_FULL_SELECT_COLUMNS =
  `${FACULTY_EXTENDED_SELECT_COLUMNS}, avoided_slots, preferred_slots_mode, pending_availability_mode`;

export const ACADEMIC_WEEK_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const FACULTY_DESIGNATIONS = [
  "Professor",
  "Associate Professor",
  "Assistant Professor",
  "Senior Lecturer",
  "Lecturer",
] as const;

export const INSTITUTIONAL_DEPARTMENTS = [
  "CSE",
  "EEE",
  "BBA",
  "English",
  "GED",
  "CE",
  "Law",
] as const;

export type FacultyEmploymentType =
  | "permanent"
  | "adjunct"
  | "contractual"
  | "guest";

/**
 * `strict` is "Only these slots". Every other value means the same thing today:
 * preferred slots first, others only when these are full (FAC-05).
 */
export type FacultyPreferredSlotsMode =
  | "inherit"
  | "soft"
  | "strict"
  | "strict_days";

export type FacultyPendingAvailabilityMode =
  | "inherit"
  | "strict_whitelist"
  | "open_until_declared";

export interface TimetableFacultyRecord {
  id: string;
  acronym: string;
  full_name: string | null;
  /**
   * The department as it was recorded before work and study were kept apart.
   * Never written by this app: use `employment_dept` and the education fields.
   */
  dept: string | null;
  designation: string | null;
  off_days: string[];
  is_active: boolean;
  /** Where the teacher works. Null means nobody has recorded it. */
  employment_dept?: string | null;
  /** The degree, the subject it is in, and where it is from. */
  education_dept?: string | null;
  education_degree?: string | null;
  education_institution?: string | null;
  // Stage 5A extended columns (populated when Stage 5A schema is live)
  employment_type?: FacultyEmploymentType;
  allow_three_off_days?: boolean;
  is_sust_adjunct?: boolean;
  external_blocked_slots?: SlotMatrixEntry[];
  available_slots?: SlotMatrixEntry[];
  preferred_slots?: SlotMatrixEntry[];
  // Committee test configuration enhancements (gracefully falls back pre-migration)
  avoided_slots?: SlotMatrixEntry[];
  preferred_slots_mode?: FacultyPreferredSlotsMode;
  pending_availability_mode?: FacultyPendingAvailabilityMode;
  /** Personal daily class limit (FAC-07); null uses the policy limit. */
  max_classes_per_day?: number | null;
  /** False until an admin saves the type, so a default is never mistaken for a decision. */
  employment_type_confirmed?: boolean;
  /** N1, N2 … : a person the department still has to appoint (FAC-11). */
  to_be_appointed?: boolean;
  /** The only rooms for this teacher's classes (RM-11). Empty means normal rooms. */
  required_rooms_theory?: string[];
  required_rooms_lab?: string[];
}

export interface FacultyWriteInput {
  acronym: string;
  full_name?: string | null;
  designation?: string | null;
  off_days: string[];
  is_active: boolean;
  employment_dept?: string | null;
  education_dept?: string | null;
  education_degree?: string | null;
  education_institution?: string | null;
  employment_type?: FacultyEmploymentType;
  allow_three_off_days?: boolean;
  is_sust_adjunct?: boolean;
  external_blocked_slots?: SlotMatrixEntry[];
  available_slots?: SlotMatrixEntry[];
  preferred_slots?: SlotMatrixEntry[];
  avoided_slots?: SlotMatrixEntry[];
  preferred_slots_mode?: FacultyPreferredSlotsMode;
  pending_availability_mode?: FacultyPendingAvailabilityMode;
  /** Personal daily class limit (FAC-07); null uses the policy limit. */
  max_classes_per_day?: number | null;
  /** False until an admin saves the type, so a default is never mistaken for a decision. */
  employment_type_confirmed?: boolean;
  /** N1, N2 … : a person the department still has to appoint (FAC-11). */
  to_be_appointed?: boolean;
  /** The only rooms for this teacher's classes (RM-11). Empty means normal rooms. */
  required_rooms_theory?: string[];
  required_rooms_lab?: string[];
}

export interface FacultyWritePayload {
  acronym: string;
  full_name: string | null;
  designation: string | null;
  off_days: string[];
  is_active: boolean;
}

/** Saved together with the committee rules, once those columns exist. */
export const FACULTY_BACKGROUND_FIELDS = [
  "employment_dept",
  "education_dept",
  "education_degree",
  "education_institution",
] as const;
type FacultyBackground = Record<(typeof FACULTY_BACKGROUND_FIELDS)[number], string | null>;

export interface ExtendedFacultyWritePayload extends FacultyWritePayload {
  employment_type: FacultyEmploymentType;
  allow_three_off_days: boolean;
  is_sust_adjunct: boolean;
  external_blocked_slots: SlotMatrixEntry[];
  available_slots: SlotMatrixEntry[];
  preferred_slots: SlotMatrixEntry[];
}

export interface FullFacultyWritePayload
  extends ExtendedFacultyWritePayload,
    Partial<FacultyBackground> {
  avoided_slots: SlotMatrixEntry[];
  preferred_slots_mode: FacultyPreferredSlotsMode;
  pending_availability_mode: FacultyPendingAvailabilityMode;
  max_classes_per_day?: number | null;
  employment_type_confirmed?: boolean;
  /** N1, N2 … : a person the department still has to appoint (FAC-11). */
  to_be_appointed?: boolean;
  /** The only rooms for this teacher's classes (RM-11). Empty means normal rooms. */
  required_rooms_theory?: string[];
  required_rooms_lab?: string[];
}

function normalizeSlotList(raw: unknown): SlotMatrixEntry[] {
  if (!Array.isArray(raw)) return [];
  const validDays = new Set<string>(ACADEMIC_WEEK_DAYS);
  const seen = new Set<string>();
  const out: SlotMatrixEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as {
      day?: unknown;
      period_idx?: unknown;
      start?: unknown;
      end?: unknown;
      priority?: unknown;
    };
    const day = String(obj.day ?? "").trim();
    if (!validDays.has(day)) continue;

    const hasPeriod =
      obj.period_idx !== undefined &&
      obj.period_idx !== null &&
      obj.period_idx !== "";
    const periodIdx = hasPeriod ? Number(obj.period_idx) : Number.NaN;
    const start =
      typeof obj.start === "string" && obj.start.trim()
        ? obj.start.trim()
        : undefined;
    const end =
      typeof obj.end === "string" && obj.end.trim()
        ? obj.end.trim()
        : undefined;
    const priority =
      typeof obj.priority === "number" &&
      Number.isInteger(obj.priority) &&
      obj.priority >= 1
        ? obj.priority
        : undefined;

    if (Number.isInteger(periodIdx) && periodIdx >= 1 && periodIdx <= 12) {
      const key = `${day}|p:${periodIdx}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        day,
        period_idx: periodIdx,
        ...(priority !== undefined ? { priority } : {}),
      });
    } else if (start && end) {
      const key = `${day}|t:${start}-${end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        day,
        start,
        end,
        ...(priority !== undefined ? { priority } : {}),
      });
    }
  }
  return out;
}

/**
 * Emits only baseline columns of `public.timetable_faculty`. The old `dept` and
 * `courses` columns are left as they are: who teaches what is in Course Assignments.
 * Never includes Stage 5A extended columns when targeting pre-migration DBs.
 */
export function toFacultyWritePayload(
  input: FacultyWriteInput,
): FacultyWritePayload {
  const acronym = input.acronym.trim().toUpperCase();
  const full_name = input.full_name?.trim() ? input.full_name.trim() : null;
  const designation = input.designation?.trim()
    ? input.designation.trim()
    : null;

  const validDaySet = new Set<string>(ACADEMIC_WEEK_DAYS);
  const off_days = ACADEMIC_WEEK_DAYS.filter(
    (day) => validDaySet.has(day) && input.off_days.includes(day),
  );

  return {
    acronym,
    full_name,
    designation,
    off_days,
    is_active: Boolean(input.is_active),
  };
}

export function toExtendedFacultyWritePayload(
  input: FacultyWriteInput,
): ExtendedFacultyWritePayload {
  const base = toFacultyWritePayload(input);
  const emp: FacultyEmploymentType =
    input.employment_type === "adjunct" ||
    input.employment_type === "contractual" ||
    input.employment_type === "guest"
      ? input.employment_type
      : "permanent";

  return {
    ...base,
    employment_type: emp,
    allow_three_off_days: emp === "permanent" ? Boolean(input.allow_three_off_days) : false,
    is_sust_adjunct: emp === "adjunct" ? Boolean(input.is_sust_adjunct) : false,
    external_blocked_slots: normalizeSlotList(input.external_blocked_slots),
    available_slots:
      emp === "guest" || emp === "contractual"
        ? normalizeSlotList(input.available_slots)
        : [],
    preferred_slots: normalizeSlotList(input.preferred_slots),
  };
}

/** A teacher from another university (FAC-02). Same test as `is_guest` in the engine. */
export const isGuestTeacher = (f: {
  employment_type?: FacultyEmploymentType;
  is_sust_adjunct?: boolean;
}): boolean => f.employment_type === "guest" || Boolean(f.is_sust_adjunct);

/** The last two flags add the columns that older databases do not have yet. */
export function toFullFacultyWritePayload(
  input: FacultyWriteInput,
  withCommitteeFields = false,
  withRoomRules = false,
): FullFacultyWritePayload {
  const ext = toExtendedFacultyWritePayload(input);
  const prefMode: FacultyPreferredSlotsMode = withCommitteeFields
    ? (input.preferred_slots_mode ?? "inherit")
    : input.preferred_slots_mode === "strict"
      ? "strict"
      : "soft";
  const pendingMode: FacultyPendingAvailabilityMode =
    input.pending_availability_mode === "strict_whitelist" ||
    input.pending_availability_mode === "open_until_declared"
      ? input.pending_availability_mode
      : "inherit";

  return {
    ...ext,
    avoided_slots: normalizeSlotList(input.avoided_slots),
    preferred_slots_mode: prefMode,
    pending_availability_mode:
      isGuestTeacher(ext) ? pendingMode : "inherit",
    // A caller that does not know these fields must not clear them.
    ...(withCommitteeFields && input.max_classes_per_day !== undefined
      ? { max_classes_per_day: input.max_classes_per_day }
      : {}),
    ...(withCommitteeFields && input.employment_type_confirmed !== undefined
      ? { employment_type_confirmed: input.employment_type_confirmed }
      : {}),
    ...(withCommitteeFields && input.to_be_appointed !== undefined
      ? { to_be_appointed: input.to_be_appointed }
      : {}),
    ...(withCommitteeFields
      ? Object.fromEntries(
          FACULTY_BACKGROUND_FIELDS.filter((key) => input[key] !== undefined).map(
            (key) => [key, input[key]?.trim() || null],
          ),
        )
      : {}),
    ...(withRoomRules && input.required_rooms_theory !== undefined
      ? { required_rooms_theory: cleanNameList(input.required_rooms_theory) }
      : {}),
    ...(withRoomRules && input.required_rooms_lab !== undefined
      ? { required_rooms_lab: cleanNameList(input.required_rooms_lab) }
      : {}),
  };
}

/** The old value when it can only be one department, such as "CSE" but not "PH, LU". */
export const plainOldDepartment = (f: Pick<TimetableFacultyRecord, "dept">): string | null => {
  const old = f.dept?.trim() ?? "";
  return old && !old.includes(",") ? old : null;
};

const fullColumns = (rulesLive: boolean, roomRulesLive: boolean) =>
  withRoomRuleColumns(
    withCommitteeColumns(FACULTY_FULL_SELECT_COLUMNS, "timetable_faculty", rulesLive),
    "timetable_faculty",
    roomRulesLive,
  );

const liveColumns = () =>
  Promise.all([isCommitteeRulesSchemaLive(), isRoomRulesSchemaLive()]);

export function isR7OffDayOutsideBounds(offDays: readonly string[]): boolean {
  return offDays.length < 2 || offDays.length > 3;
}

export function isR7OffDayHardConflict(fac: {
  employment_type?: FacultyEmploymentType;
  off_days: readonly string[];
  allow_three_off_days?: boolean;
}): boolean {
  const emp = fac.employment_type ?? "permanent";
  if (emp !== "permanent") return false;
  const n = fac.off_days.length;
  return n > 3 || (n === 3 && !fac.allow_three_off_days);
}

export function evaluateR7FacultyPolicy(fac: {
  employment_type?: FacultyEmploymentType;
  off_days: readonly string[];
  allow_three_off_days?: boolean;
}): {
  valid: boolean;
  severity: "ok" | "warning" | "blocker";
  hybridAutoResolve?: boolean;
  message: string;
} {
  const emp = fac.employment_type ?? "permanent";
  if (emp !== "permanent") {
    return {
      valid: true,
      severity: "ok",
      message:
        emp === "guest"
          ? "Guest / External faculty governed by declared availability windows."
          : emp === "contractual"
            ? "Contractual faculty governed by declared off-days and booked/available slots."
            : "Adjunct faculty follow the weekly day limits in Committee Rules.",
    };
  }
  const n = fac.off_days.length;
  if (n === 2) {
    return { valid: true, severity: "ok", message: "2 off-days (standard)" };
  }
  if (n === 3 && fac.allow_three_off_days) {
    return { valid: true, severity: "ok", message: "3 off-days (authorized)" };
  }
  if (n === 3) {
    return {
      valid: false,
      severity: "warning",
      message: "3 off-days need explicit authorization",
    };
  }
  if (n === 0 || n === 1) {
    return {
      valid: true,
      severity: "ok",
      hybridAutoResolve: true,
      message: "Hybrid: Solver will assign remaining off-day(s)",
    };
  }
  return {
    valid: false,
    severity: "blocker",
    message: `At most 2 off-days are allowed (3 when authorized); currently ${n}`,
  };
}

function isMissingColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const msg = (err.message ?? "").toLowerCase();
  return code === "42703" || code === "PGRST204" || msg.includes("column");
}

function normalizeFacultyRow(
  raw: Record<string, unknown>,
  extended: boolean,
  committeeExt = false,
): TimetableFacultyRecord {
  const base: TimetableFacultyRecord = {
    id: String(raw.id),
    acronym: String(raw.acronym ?? "").trim().toUpperCase(),
    full_name: raw.full_name ? String(raw.full_name) : null,
    dept: raw.dept ? String(raw.dept) : null,
    designation: raw.designation ? String(raw.designation) : null,
    off_days: Array.isArray(raw.off_days) ? raw.off_days.map(String) : [],
    is_active: raw.is_active !== false,
  };

  if (!extended) return base;

  const empRaw = String(raw.employment_type ?? "permanent").toLowerCase();
  const employment_type: FacultyEmploymentType =
    empRaw === "adjunct" || empRaw === "contractual" || empRaw === "guest"
      ? empRaw
      : "permanent";

  const prefModeRaw = String(raw.preferred_slots_mode ?? "soft").toLowerCase();
  const preferred_slots_mode: FacultyPreferredSlotsMode =
    prefModeRaw === "strict" ||
    prefModeRaw === "strict_days" ||
    prefModeRaw === "inherit"
      ? prefModeRaw
      : "soft";
  const pendingModeRaw = String(
    raw.pending_availability_mode ?? "inherit",
  ).toLowerCase();
  const pending_availability_mode: FacultyPendingAvailabilityMode =
    pendingModeRaw === "strict_whitelist" ||
    pendingModeRaw === "open_until_declared"
      ? pendingModeRaw
      : "inherit";

  return {
    ...base,
    employment_type,
    allow_three_off_days: Boolean(raw.allow_three_off_days),
    is_sust_adjunct: Boolean(raw.is_sust_adjunct),
    external_blocked_slots: normalizeSlotList(raw.external_blocked_slots),
    available_slots: normalizeSlotList(raw.available_slots),
    preferred_slots: normalizeSlotList(raw.preferred_slots),
    avoided_slots: committeeExt ? normalizeSlotList(raw.avoided_slots) : [],
    preferred_slots_mode: committeeExt ? preferred_slots_mode : "soft",
    pending_availability_mode: committeeExt ? pending_availability_mode : "inherit",
    max_classes_per_day:
      typeof raw.max_classes_per_day === "number" ? raw.max_classes_per_day : null,
    // Undefined when the column does not exist yet: nothing to warn about.
    ...(typeof raw.employment_type_confirmed === "boolean"
      ? { employment_type_confirmed: raw.employment_type_confirmed }
      : {}),
    to_be_appointed: raw.to_be_appointed === true || isToBeAppointed(base.acronym),
    required_rooms_theory: cleanNameList(raw.required_rooms_theory),
    required_rooms_lab: cleanNameList(raw.required_rooms_lab),
    ...Object.fromEntries(
      FACULTY_BACKGROUND_FIELDS.filter((key) => raw[key] !== undefined).map((key) => [
        key,
        typeof raw[key] === "string" && raw[key].trim() ? raw[key].trim() : null,
      ]),
    ),
  };
}

let cachedFacultyExtendedSupported: boolean | null = null;
let cachedFacultyCommitteeExtSupported: boolean | null = null;

export async function isFacultyExtendedSchemaLive(
  isDevPreview: boolean,
): Promise<boolean> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) return true;
  if (cachedFacultyExtendedSupported !== null) {
    return cachedFacultyExtendedSupported;
  }
  const { error } = await supabase
    .from("timetable_faculty")
    .select("id, employment_type, allow_three_off_days")
    .limit(1);
  cachedFacultyExtendedSupported = !error || !isMissingColumnError(error);
  return cachedFacultyExtendedSupported;
}

const devPreviewFacultyStore: TimetableFacultyRecord[] = [];

export async function fetchFaculty(
  isDevPreview: boolean,
): Promise<TimetableFacultyRecord[]> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return [...devPreviewFacultyStore].sort((a, b) =>
      a.acronym.localeCompare(b.acronym),
    );
  }

  if (cachedFacultyCommitteeExtSupported !== false) {
    const fullRes = await supabase
      .from("timetable_faculty")
      .select(fullColumns(...(await liveColumns())))
      .order("acronym");

    if (!fullRes.error) {
      cachedFacultyExtendedSupported = true;
      cachedFacultyCommitteeExtSupported = true;
      return ((fullRes.data ?? []) as unknown as Record<string, unknown>[]).map(
        (r) => normalizeFacultyRow(r, true, true),
      );
    }
    if (!isMissingColumnError(fullRes.error)) {
      throw new Error(fullRes.error.message);
    }
    cachedFacultyCommitteeExtSupported = false;
  }

  const extRes = await supabase
    .from("timetable_faculty")
    .select(FACULTY_EXTENDED_SELECT_COLUMNS)
    .order("acronym");

  if (!extRes.error) {
    cachedFacultyExtendedSupported = true;
    return ((extRes.data ?? []) as unknown as Record<string, unknown>[]).map((r) =>
      normalizeFacultyRow(r, true, false),
    );
  }

  if (!isMissingColumnError(extRes.error)) {
    throw new Error(extRes.error.message);
  }

  cachedFacultyExtendedSupported = false;
  const { data, error } = await supabase
    .from("timetable_faculty")
    .select(FACULTY_SELECT_COLUMNS)
    .order("acronym");

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) =>
    normalizeFacultyRow(r, false, false),
  );
}

export async function createFaculty(
  input: FacultyWriteInput,
  isDevPreview: boolean,
): Promise<TimetableFacultyRecord> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const fullPayload = toFullFacultyWritePayload(input, true, true);
    const duplicate = devPreviewFacultyStore.some(
      (f) => f.acronym === fullPayload.acronym,
    );
    if (duplicate) {
      throw new Error(`Faculty acronym "${fullPayload.acronym}" already exists.`);
    }
    const created: TimetableFacultyRecord = {
      id: `preview-fac-${Date.now()}`,
      dept: null,
      ...fullPayload,
    };
    devPreviewFacultyStore.push(created);
    return created;
  }

  if (cachedFacultyCommitteeExtSupported !== false) {
    const live = await liveColumns();
    const fullPayload = toFullFacultyWritePayload(input, ...live);
    const { data, error } = await supabase
      .from("timetable_faculty")
      .insert(fullPayload)
      .select(fullColumns(...live))
      .single();

    if (!error) {
      cachedFacultyExtendedSupported = true;
      cachedFacultyCommitteeExtSupported = true;
      return normalizeFacultyRow(data as unknown as Record<string, unknown>, true, true);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedFacultyCommitteeExtSupported = false;
  }

  if (cachedFacultyExtendedSupported !== false) {
    const extPayload = toExtendedFacultyWritePayload(input);
    const { data, error } = await supabase
      .from("timetable_faculty")
      .insert(extPayload)
      .select(FACULTY_EXTENDED_SELECT_COLUMNS)
      .single();

    if (!error) {
      cachedFacultyExtendedSupported = true;
      return normalizeFacultyRow(data as unknown as Record<string, unknown>, true, false);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedFacultyExtendedSupported = false;
  }

  const payload = toFacultyWritePayload(input);
  const { data, error } = await supabase
    .from("timetable_faculty")
    .insert(payload)
    .select(FACULTY_SELECT_COLUMNS)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeFacultyRow(data as unknown as Record<string, unknown>, false, false);
}

/**
 * Idempotent faculty import by unique `acronym` (`onConflict: "acronym"`).
 * Inserts new faculty or reactivates/updates an existing record instead of
 * failing with PostgreSQL `23505` duplicate-key violations.
 */
export async function upsertFacultyByAcronym(
  input: FacultyWriteInput,
  isDevPreview: boolean,
): Promise<TimetableFacultyRecord> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const fullPayload = toFullFacultyWritePayload(input, true, true);
    const idx = devPreviewFacultyStore.findIndex(
      (f) => f.acronym === fullPayload.acronym,
    );
    if (idx !== -1) {
      const updated: TimetableFacultyRecord = {
        ...devPreviewFacultyStore[idx]!,
        ...fullPayload,
        is_active: true,
      };
      devPreviewFacultyStore[idx] = updated;
      return updated;
    }
    const created: TimetableFacultyRecord = {
      id: `preview-fac-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      dept: null,
      ...fullPayload,
    };
    devPreviewFacultyStore.push(created);
    return created;
  }

  if (cachedFacultyCommitteeExtSupported !== false) {
    const live = await liveColumns();
    const fullPayload = toFullFacultyWritePayload(input, ...live);
    const { data, error } = await supabase
      .from("timetable_faculty")
      .upsert(fullPayload, { onConflict: "acronym" })
      .select(fullColumns(...live))
      .single();

    if (!error) {
      cachedFacultyExtendedSupported = true;
      cachedFacultyCommitteeExtSupported = true;
      return normalizeFacultyRow(data as unknown as Record<string, unknown>, true, true);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedFacultyCommitteeExtSupported = false;
  }

  if (cachedFacultyExtendedSupported !== false) {
    const extPayload = toExtendedFacultyWritePayload(input);
    const { data, error } = await supabase
      .from("timetable_faculty")
      .upsert(extPayload, { onConflict: "acronym" })
      .select(FACULTY_EXTENDED_SELECT_COLUMNS)
      .single();

    if (!error) {
      cachedFacultyExtendedSupported = true;
      return normalizeFacultyRow(data as unknown as Record<string, unknown>, true, false);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedFacultyExtendedSupported = false;
  }

  const payload = toFacultyWritePayload(input);
  const { data, error } = await supabase
    .from("timetable_faculty")
    .upsert(payload, { onConflict: "acronym" })
    .select(FACULTY_SELECT_COLUMNS)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeFacultyRow(data as unknown as Record<string, unknown>, false, false);
}

export async function updateFaculty(
  id: string,
  input: FacultyWriteInput,
  isDevPreview: boolean,
): Promise<TimetableFacultyRecord> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const fullPayload = toFullFacultyWritePayload(input, true, true);
    const idx = devPreviewFacultyStore.findIndex((f) => f.id === id);
    if (idx === -1) throw new Error("Faculty record not found.");
    const updated: TimetableFacultyRecord = {
      ...devPreviewFacultyStore[idx]!,
      ...fullPayload,
    };
    devPreviewFacultyStore[idx] = updated;
    return updated;
  }

  if (cachedFacultyCommitteeExtSupported !== false) {
    const live = await liveColumns();
    const fullPayload = toFullFacultyWritePayload(input, ...live);
    const { data, error } = await supabase
      .from("timetable_faculty")
      .update(fullPayload)
      .eq("id", id)
      .select(fullColumns(...live))
      .single();

    if (!error) {
      cachedFacultyExtendedSupported = true;
      cachedFacultyCommitteeExtSupported = true;
      return normalizeFacultyRow(data as unknown as Record<string, unknown>, true, true);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedFacultyCommitteeExtSupported = false;
  }

  if (cachedFacultyExtendedSupported !== false) {
    const extPayload = toExtendedFacultyWritePayload(input);
    const { data, error } = await supabase
      .from("timetable_faculty")
      .update(extPayload)
      .eq("id", id)
      .select(FACULTY_EXTENDED_SELECT_COLUMNS)
      .single();

    if (!error) {
      cachedFacultyExtendedSupported = true;
      return normalizeFacultyRow(data as unknown as Record<string, unknown>, true, false);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedFacultyExtendedSupported = false;
  }

  const payload = toFacultyWritePayload(input);
  const { data, error } = await supabase
    .from("timetable_faculty")
    .update(payload)
    .eq("id", id)
    .select(FACULTY_SELECT_COLUMNS)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeFacultyRow(data as unknown as Record<string, unknown>, false, false);
}

export async function bulkSetFacultyActive(
  ids: readonly string[],
  isActive: boolean,
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (const f of devPreviewFacultyStore) {
      if (ids.includes(f.id)) f.is_active = isActive;
    }
    return;
  }

  const { error } = await supabase
    .from("timetable_faculty")
    .update({ is_active: isActive })
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Confirms the appointment type of several teachers (FAC-03), changing it first
 * when `employmentType` is given.
 */
export async function bulkConfirmEmploymentType(
  ids: readonly string[],
  employmentType: FacultyEmploymentType | null,
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  const patch = {
    employment_type_confirmed: true,
    ...(employmentType ? { employment_type: employmentType } : {}),
  };
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (const f of devPreviewFacultyStore) {
      if (ids.includes(f.id)) Object.assign(f, patch);
    }
    return;
  }
  const { error } = await supabase
    .from("timetable_faculty")
    .update(patch)
    .in("id", [...ids]);
  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Sets the department several teachers work in. With `null`, each keeps the one
 * recorded before, but only where that names a single department and nothing is
 * set yet. Returns how many were changed.
 */
export async function bulkSetEmploymentDept(
  faculty: readonly TimetableFacultyRecord[],
  department: string | null,
  isDevPreview: boolean,
): Promise<number> {
  const byDepartment = new Map<string, string[]>();
  for (const f of faculty) {
    const value = department?.trim() || (f.employment_dept ? null : plainOldDepartment(f));
    if (value) byDepartment.set(value, [...(byDepartment.get(value) ?? []), f.id]);
  }
  let changed = 0;
  for (const [employment_dept, ids] of byDepartment) {
    if (isDevPreview || !isSupabaseConfigured || !supabase) {
      for (const f of devPreviewFacultyStore) {
        if (ids.includes(f.id)) Object.assign(f, { employment_dept });
      }
    } else {
      const { error } = await supabase
        .from("timetable_faculty")
        .update({ employment_dept })
        .in("id", ids);
      if (error) throw new Error(error.message);
    }
    changed += ids.length;
  }
  return changed;
}

export async function deleteFacultyRecords(
  ids: readonly string[],
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (let i = devPreviewFacultyStore.length - 1; i >= 0; i--) {
      if (ids.includes(devPreviewFacultyStore[i]!.id)) {
        devPreviewFacultyStore.splice(i, 1);
      }
    }
    return;
  }

  const { error } = await supabase
    .from("timetable_faculty")
    .delete()
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Keeps one Faculty record for every N1, N2 … that the assignments use, and
 * removes those no class uses any more.
 */
export async function syncToBeAppointed(
  used: ReadonlySet<string>,
  faculty: readonly TimetableFacultyRecord[],
  isDevPreview: boolean,
): Promise<void> {
  const known = new Set(faculty.map((f) => f.acronym));
  for (const acronym of used) {
    if (!isToBeAppointed(acronym) || known.has(acronym)) continue;
    await createFaculty(
      {
        acronym,
        full_name: TO_BE_APPOINTED_LABEL,
        off_days: [],
        is_active: true,
        employment_dept: "CSE",
        employment_type: "adjunct",
        employment_type_confirmed: true,
        to_be_appointed: true,
      },
      isDevPreview,
    );
  }
  await deleteFacultyRecords(
    faculty.filter((f) => f.to_be_appointed && !used.has(f.acronym)).map((f) => f.id),
    isDevPreview,
  );
}
