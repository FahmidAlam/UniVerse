import { z } from "zod";
import {
  encodeTheorySlotModeNote,
  parseTheorySlotMode,
  type CourseTheorySlotMode,
} from "@/features/routine/services/workbookCourseScanner";
import { MAX_CLASSES_PER_WEEK } from "@/core/utils/classesPerWeek";
import {
  isCommitteeRulesSchemaLive,
  withCommitteeColumns,
} from "@/services/committeeRulesSchema";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

export type { CourseTheorySlotMode };

export const CATALOG_COURSES_SELECT_COLUMNS =
  "id, code, title, department_id, dept_code, credit, class_type, is_service, is_physics_lab, default_weekly_sessions, is_active, notes, created_at, updated_at";

export const CATALOG_COURSES_FULL_SELECT_COLUMNS =
  `${CATALOG_COURSES_SELECT_COLUMNS}, theory_slot_mode`;

export type CourseClassType = "theory" | "lab";

/** Where the lab of a double-class theory goes (CRS-07). */
export type CourseLabLayout = "inherit" | "off" | "one_beside_one_other_day";

export interface CatalogCourseRecord {
  id: string;
  code: string;
  title: string;
  department_id: string | null;
  dept_code: string;
  credit: number;
  class_type: CourseClassType;
  is_service: boolean;
  is_physics_lab: boolean;
  default_weekly_sessions: number | null;
  theory_slot_mode?: CourseTheorySlotMode;
  /** Only these rooms may host the course (RM-09). Empty: normal room rules. */
  fixed_rooms?: string[];
  lab_layout?: CourseLabLayout;
  /** Placed by hand, never by the solver (CRS-09). Such as ACM practice. */
  is_special?: boolean;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CatalogCourseWriteInput {
  code: string;
  title: string;
  dept_code: string;
  credit: number;
  class_type: CourseClassType;
  is_service: boolean;
  is_physics_lab: boolean;
  default_weekly_sessions: number | null;
  theory_slot_mode?: CourseTheorySlotMode;
  /** Only these rooms may host the course (RM-09). Empty: normal room rules. */
  fixed_rooms?: string[];
  lab_layout?: CourseLabLayout;
  /** Placed by hand, never by the solver (CRS-09). Such as ACM practice. */
  is_special?: boolean;
  is_active: boolean;
  notes?: string | null;
}

export interface CatalogCourseWritePayload {
  code: string;
  title: string;
  dept_code: string;
  credit: number;
  class_type: CourseClassType;
  is_service: boolean;
  is_physics_lab: boolean;
  default_weekly_sessions: number | null;
  theory_slot_mode?: CourseTheorySlotMode;
  /** Only these rooms may host the course (RM-09). Empty: normal room rules. */
  fixed_rooms?: string[];
  lab_layout?: CourseLabLayout;
  /** Placed by hand, never by the solver (CRS-09). Such as ACM practice. */
  is_special?: boolean;
  is_active: boolean;
  notes: string | null;
}

export const catalogCourseWriteSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, "Course code must be at least 2 characters.")
    .max(30, "Course code is too long."),
  title: z
    .string()
    .trim()
    .min(2, "Course title is required.")
    .max(160, "Course title is too long."),
  dept_code: z
    .string()
    .trim()
    .min(1, "Department code is required.")
    .max(20, "Department code is too long."),
  credit: z
    .number()
    .finite()
    .gt(0, "Credit must be greater than 0.")
    .lte(12, "Credit cannot exceed 12."),
  class_type: z.enum(["theory", "lab"]),
  is_service: z.boolean(),
  is_physics_lab: z.boolean(),
  default_weekly_sessions: z
    .number()
    .int()
    .min(1, `Classes per week must be 1–${MAX_CLASSES_PER_WEEK}.`)
    .max(MAX_CLASSES_PER_WEEK, `Classes per week must be 1–${MAX_CLASSES_PER_WEEK}.`)
    .nullable(),
  theory_slot_mode: z.enum(["default", "consecutive_pair", "single_slot"]).optional(),
  fixed_rooms: z.array(z.string().trim().min(1)).max(20).optional(),
  lab_layout: z.enum(["inherit", "off", "one_beside_one_other_day"]).optional(),
  is_special: z.boolean().optional(),
  is_active: z.boolean(),
  notes: z.string().trim().max(400).nullable().optional(),
});

/** `withCommitteeFields` adds the columns that older databases do not have yet. */
export function toCatalogCourseWritePayload(
  input: CatalogCourseWriteInput,
  withCommitteeFields = false,
): CatalogCourseWritePayload {
  const effectiveTheoryMode: CourseTheorySlotMode =
    input.class_type === "theory" &&
    (input.theory_slot_mode === "consecutive_pair" ||
      input.theory_slot_mode === "single_slot")
      ? input.theory_slot_mode
      : "default";

  const parsed = catalogCourseWriteSchema.parse({
    ...input,
    code: input.code.trim().toUpperCase(),
    title: input.title.trim(),
    dept_code: input.dept_code.trim().toUpperCase() || "CSE",
    credit: Number(input.credit),
    is_physics_lab: input.class_type === "lab" ? Boolean(input.is_physics_lab) : false,
    theory_slot_mode: effectiveTheoryMode,
    notes: input.notes?.trim() ? input.notes.trim() : null,
  });

  return {
    code: parsed.code,
    title: parsed.title,
    dept_code: parsed.dept_code,
    credit: Number(parsed.credit.toFixed(1)),
    class_type: parsed.class_type,
    is_service: parsed.is_service,
    is_physics_lab: parsed.is_physics_lab,
    default_weekly_sessions: parsed.default_weekly_sessions,
    theory_slot_mode: effectiveTheoryMode,
    // A caller that does not know these fields must not clear them.
    ...(withCommitteeFields && parsed.fixed_rooms !== undefined
      ? { fixed_rooms: Array.from(new Set(parsed.fixed_rooms)) }
      : {}),
    ...(withCommitteeFields && parsed.lab_layout !== undefined
      ? {
          lab_layout:
            parsed.class_type === "theory" ? parsed.lab_layout : "inherit",
        }
      : {}),
    ...(withCommitteeFields && parsed.is_special !== undefined
      ? { is_special: parsed.is_special }
      : {}),
    is_active: parsed.is_active,
    notes: parsed.notes ?? null,
  };
}

function isMissingColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const msg = (err.message ?? "").toLowerCase();
  return code === "42703" || code === "PGRST204" || msg.includes("column");
}

let cachedCourseTheoryModeSupported: boolean | null = null;

const fullColumns = (rulesLive: boolean) =>
  withCommitteeColumns(
    CATALOG_COURSES_FULL_SELECT_COLUMNS,
    "catalog_courses",
    rulesLive,
  );

function isMissingTableError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const msg = (err.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

function normalizeCourseRow(raw: Record<string, unknown>): CatalogCourseRecord {
  const notes = raw.notes ? String(raw.notes) : null;
  const colMode = parseTheorySlotMode(
    typeof raw.theory_slot_mode === "string" ? raw.theory_slot_mode : null,
  );
  const noteMode = parseTheorySlotMode(notes);
  const theory_slot_mode: CourseTheorySlotMode =
    colMode && colMode !== "default"
      ? colMode
      : noteMode ?? "default";

  return {
    id: String(raw.id),
    code: String(raw.code ?? "").trim().toUpperCase(),
    title: String(raw.title ?? "").trim(),
    department_id: raw.department_id ? String(raw.department_id) : null,
    dept_code: String(raw.dept_code ?? "CSE").trim().toUpperCase(),
    credit: Number(raw.credit ?? 3) || 3,
    class_type: raw.class_type === "lab" ? "lab" : "theory",
    is_service: Boolean(raw.is_service),
    is_physics_lab: Boolean(raw.is_physics_lab),
    default_weekly_sessions:
      typeof raw.default_weekly_sessions === "number"
        ? raw.default_weekly_sessions
        : null,
    theory_slot_mode,
    fixed_rooms: Array.isArray(raw.fixed_rooms)
      ? raw.fixed_rooms.map((r) => String(r).trim()).filter(Boolean)
      : [],
    lab_layout:
      raw.lab_layout === "off" || raw.lab_layout === "one_beside_one_other_day"
        ? raw.lab_layout
        : "inherit",
    is_special: raw.is_special === true,
    is_active: raw.is_active !== false,
    notes,
    created_at: String(raw.created_at ?? new Date().toISOString()),
    updated_at: String(raw.updated_at ?? new Date().toISOString()),
  };
}

const devPreviewCoursesStore: CatalogCourseRecord[] = [
  {
    id: "preview-course-1",
    code: "CSE-1101",
    title: "Structured Programming Language",
    department_id: null,
    dept_code: "CSE",
    credit: 3.0,
    class_type: "theory",
    is_service: false,
    is_physics_lab: false,
    default_weekly_sessions: 2,
    is_active: true,
    notes: null,
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
  },
  {
    id: "preview-course-2",
    code: "PHY-1104",
    title: "Physics Lab",
    department_id: null,
    dept_code: "PHY",
    credit: 1.5,
    class_type: "lab",
    is_service: true,
    is_physics_lab: true,
    default_weekly_sessions: 2,
    is_active: true,
    notes: "Bound to the Physics Lab",
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
  },
];

export async function fetchCatalogCourses(
  isDevPreview: boolean,
): Promise<{ live: boolean; courses: CatalogCourseRecord[] }> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return {
      live: true,
      courses: [...devPreviewCoursesStore].sort((a, b) =>
        a.code.localeCompare(b.code),
      ),
    };
  }

  if (cachedCourseTheoryModeSupported !== false) {
    const fullRes = await supabase
      .from("catalog_courses")
      .select(fullColumns(await isCommitteeRulesSchemaLive()))
      .order("code");

    if (!fullRes.error) {
      cachedCourseTheoryModeSupported = true;
      return {
        live: true,
        courses: ((fullRes.data ?? []) as unknown as Record<string, unknown>[]).map(
          normalizeCourseRow,
        ),
      };
    }
    if (isMissingTableError(fullRes.error)) {
      return { live: false, courses: [] };
    }
    if (!isMissingColumnError(fullRes.error)) {
      throw new Error(fullRes.error.message);
    }
    cachedCourseTheoryModeSupported = false;
  }

  const { data, error } = await supabase
    .from("catalog_courses")
    .select(CATALOG_COURSES_SELECT_COLUMNS)
    .order("code");

  if (error) {
    if (isMissingTableError(error)) {
      return { live: false, courses: [] };
    }
    throw new Error(error.message);
  }

  return {
    live: true,
    courses: ((data ?? []) as unknown as Record<string, unknown>[]).map(
      normalizeCourseRow,
    ),
  };
}

export async function createCatalogCourse(
  input: CatalogCourseWriteInput,
  isDevPreview: boolean,
): Promise<CatalogCourseRecord> {
  const rulesLive = await isCommitteeRulesSchemaLive(isDevPreview);
  const payload = toCatalogCourseWritePayload(input, rulesLive);

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    if (devPreviewCoursesStore.some((c) => c.code === payload.code)) {
      throw new Error(`Course "${payload.code}" already exists.`);
    }
    const now = new Date().toISOString();
    const created: CatalogCourseRecord = {
      id: `preview-course-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      department_id: null,
      ...payload,
      created_at: now,
      updated_at: now,
    };
    devPreviewCoursesStore.push(created);
    return created;
  }

  if (cachedCourseTheoryModeSupported !== false) {
    const { data, error } = await supabase
      .from("catalog_courses")
      .insert(payload)
      .select(fullColumns(rulesLive))
      .single();

    if (!error) {
      cachedCourseTheoryModeSupported = true;
      return normalizeCourseRow(data as unknown as Record<string, unknown>);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedCourseTheoryModeSupported = false;
  }

  const { theory_slot_mode, ...fallbackPayload } = payload;
  fallbackPayload.notes = encodeTheorySlotModeNote(
    fallbackPayload.notes,
    theory_slot_mode,
  );
  const { data, error } = await supabase
    .from("catalog_courses")
    .insert(fallbackPayload)
    .select(CATALOG_COURSES_SELECT_COLUMNS)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeCourseRow(data as unknown as Record<string, unknown>);
}

export async function updateCatalogCourse(
  id: string,
  input: CatalogCourseWriteInput,
  isDevPreview: boolean,
): Promise<CatalogCourseRecord> {
  const rulesLive = await isCommitteeRulesSchemaLive(isDevPreview);
  const payload = toCatalogCourseWritePayload(input, rulesLive);

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const idx = devPreviewCoursesStore.findIndex((c) => c.id === id);
    if (idx === -1) throw new Error("Course record not found.");
    const updated: CatalogCourseRecord = {
      ...devPreviewCoursesStore[idx]!,
      ...payload,
      updated_at: new Date().toISOString(),
    };
    devPreviewCoursesStore[idx] = updated;
    return updated;
  }

  if (cachedCourseTheoryModeSupported !== false) {
    const { data, error } = await supabase
      .from("catalog_courses")
      .update(payload)
      .eq("id", id)
      .select(fullColumns(rulesLive))
      .single();

    if (!error) {
      cachedCourseTheoryModeSupported = true;
      return normalizeCourseRow(data as unknown as Record<string, unknown>);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedCourseTheoryModeSupported = false;
  }

  const { theory_slot_mode, ...fallbackPayload } = payload;
  fallbackPayload.notes = encodeTheorySlotModeNote(
    fallbackPayload.notes,
    theory_slot_mode,
  );
  const { data, error } = await supabase
    .from("catalog_courses")
    .update(fallbackPayload)
    .eq("id", id)
    .select(CATALOG_COURSES_SELECT_COLUMNS)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeCourseRow(data as unknown as Record<string, unknown>);
}

export async function bulkSetCatalogCoursesActive(
  ids: readonly string[],
  isActive: boolean,
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (const c of devPreviewCoursesStore) {
      if (ids.includes(c.id)) c.is_active = isActive;
    }
    return;
  }

  const { error } = await supabase
    .from("catalog_courses")
    .update({ is_active: isActive })
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}

export async function deleteCatalogCourses(
  ids: readonly string[],
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (let i = devPreviewCoursesStore.length - 1; i >= 0; i--) {
      if (ids.includes(devPreviewCoursesStore[i]!.id)) {
        devPreviewCoursesStore.splice(i, 1);
      }
    }
    return;
  }

  const { error } = await supabase
    .from("catalog_courses")
    .delete()
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}
