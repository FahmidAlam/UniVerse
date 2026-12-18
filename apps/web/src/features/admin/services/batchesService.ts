import { z } from "zod";
import { ACADEMIC_WEEK_DAYS } from "@/features/admin/services/facultyService";
import {
  isCommitteeRulesSchemaLive,
  isRoomRulesSchemaLive,
  withCommitteeColumns,
  withRoomRuleColumns,
} from "@/services/committeeRulesSchema";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

export const SECTION_POLICIES_SELECT_COLUMNS =
  "id, cohort_id, student_group_id, batch, section, calendar_system, weekend_override_days, student_count, is_active, notes, created_at, updated_at";

export type CalendarSystem = "trimester" | "bi_semester";

export const CONSECUTIVE_WEEKEND_PAIRS: ReadonlyArray<
  readonly [string, string]
> = [
  ["Friday", "Saturday"],
  ["Saturday", "Sunday"],
  ["Sunday", "Monday"],
  ["Monday", "Tuesday"],
  ["Tuesday", "Wednesday"],
  ["Wednesday", "Thursday"],
  ["Thursday", "Friday"],
] as const;

export function isValidConsecutiveWeekendPair(
  days: readonly string[] | null | undefined,
): boolean {
  if (!days || days.length !== 2) return false;
  const idxA = ACADEMIC_WEEK_DAYS.indexOf(
    days[0] as (typeof ACADEMIC_WEEK_DAYS)[number],
  );
  const idxB = ACADEMIC_WEEK_DAYS.indexOf(
    days[1] as (typeof ACADEMIC_WEEK_DAYS)[number],
  );
  if (idxA === -1 || idxB === -1 || idxA === idxB) return false;
  const diff = (idxB - idxA + 7) % 7;
  return diff === 1 || diff === 6;
}

export interface SectionPolicyRecord {
  id: string;
  cohort_id: string | null;
  student_group_id: string | null;
  batch: string;
  section: string;
  calendar_system: CalendarSystem;
  weekend_override_days: string[] | null;
  student_count: number | null;
  /** Days this section should stay free when possible (SEC-08). */
  avoid_days?: string[];
  /** 1 gives up an avoided day first; null last. */
  avoid_day_rank?: number | null;
  /** Days with no class at all, never given up (SEC-10). */
  required_off_days?: string[];
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface SectionPolicyWriteInput {
  batch: string;
  section: string;
  calendar_system: CalendarSystem;
  weekend_override_days: string[] | null;
  student_count: number | null;
  avoid_days?: string[];
  avoid_day_rank?: number | null;
  required_off_days?: string[];
  is_active: boolean;
  notes?: string | null;
}

export interface SectionPolicyWritePayload {
  batch: string;
  section: string;
  calendar_system: CalendarSystem;
  weekend_override_days: string[] | null;
  student_count: number | null;
  avoid_days?: string[];
  avoid_day_rank?: number | null;
  required_off_days?: string[];
  is_active: boolean;
  notes: string | null;
}

export const sectionPolicyWriteSchema = z.object({
  batch: z.string().trim().min(1, "Batch is required.").max(30),
  section: z.string().trim().min(1, "Section is required.").max(30),
  calendar_system: z.enum(["trimester", "bi_semester"]),
  weekend_override_days: z
    .array(z.string())
    .nullable()
    .refine(
      (val) => val === null || isValidConsecutiveWeekendPair(val),
      "Weekend override must be 2 consecutive weekdays.",
    ),
  student_count: z
    .number()
    .int()
    .positive("Headcount must be positive.")
    .max(500)
    .nullable(),
  avoid_days: z
    .array(z.enum(ACADEMIC_WEEK_DAYS))
    .max(5, "Choose at most 5 days to avoid.")
    .optional(),
  required_off_days: z
    .array(z.enum(ACADEMIC_WEEK_DAYS))
    .max(5, "Choose at most 5 required days off.")
    .optional(),
  avoid_day_rank: z
    .number()
    .int()
    .min(1, "The order is 1 or more.")
    .max(98, "The order is 98 or less.")
    .nullable()
    .optional(),
  is_active: z.boolean(),
  notes: z.string().trim().max(400).nullable().optional(),
}).refine(
  (s) => !s.required_off_days?.some((d) => s.avoid_days?.includes(d)),
  {
    path: ["required_off_days"],
    message: "A day is either required off or only avoided, not both.",
  },
);

/** The last two flags add the columns that older databases do not have yet. */
export function toSectionPolicyWritePayload(
  input: SectionPolicyWriteInput,
  withCommitteeFields = false,
  withRoomRules = false,
): SectionPolicyWritePayload {
  const parsed = sectionPolicyWriteSchema.parse({
    ...input,
    batch: input.batch.trim(),
    section: input.section.trim().toUpperCase(),
    weekend_override_days: input.weekend_override_days
      ? [...input.weekend_override_days]
      : null,
    avoid_days:
      input.avoid_days &&
      ACADEMIC_WEEK_DAYS.filter((d) => input.avoid_days?.includes(d)),
    required_off_days:
      input.required_off_days &&
      ACADEMIC_WEEK_DAYS.filter((d) => input.required_off_days?.includes(d)),
    notes: input.notes?.trim() ? input.notes.trim() : null,
  });

  return {
    batch: parsed.batch,
    section: parsed.section,
    calendar_system: parsed.calendar_system,
    weekend_override_days: parsed.weekend_override_days,
    student_count: parsed.student_count,
    // A caller that does not know these fields must not clear them.
    ...(withCommitteeFields && parsed.avoid_days !== undefined
      ? {
          avoid_days: parsed.avoid_days,
          avoid_day_rank:
            parsed.avoid_days.length > 0 ? (parsed.avoid_day_rank ?? null) : null,
        }
      : {}),
    ...(withRoomRules && parsed.required_off_days !== undefined
      ? { required_off_days: parsed.required_off_days }
      : {}),
    is_active: parsed.is_active,
    notes: parsed.notes ?? null,
  };
}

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

function normalizeSectionRow(raw: Record<string, unknown>): SectionPolicyRecord {
  const rawWeekend = Array.isArray(raw.weekend_override_days)
    ? raw.weekend_override_days.map((d) => String(d))
    : null;
  return {
    id: String(raw.id),
    cohort_id: raw.cohort_id ? String(raw.cohort_id) : null,
    student_group_id: raw.student_group_id ? String(raw.student_group_id) : null,
    batch: String(raw.batch ?? "").trim(),
    section: String(raw.section ?? "").trim().toUpperCase(),
    calendar_system:
      raw.calendar_system === "trimester" ? "trimester" : "bi_semester",
    weekend_override_days:
      rawWeekend && rawWeekend.length === 2 ? rawWeekend : null,
    student_count:
      typeof raw.student_count === "number" ? raw.student_count : null,
    avoid_days: Array.isArray(raw.avoid_days)
      ? ACADEMIC_WEEK_DAYS.filter((d) => (raw.avoid_days as unknown[]).includes(d))
      : [],
    avoid_day_rank:
      typeof raw.avoid_day_rank === "number" ? raw.avoid_day_rank : null,
    required_off_days: Array.isArray(raw.required_off_days)
      ? ACADEMIC_WEEK_DAYS.filter((d) => (raw.required_off_days as unknown[]).includes(d))
      : [],
    is_active: raw.is_active !== false,
    notes: raw.notes ? String(raw.notes) : null,
    created_at: String(raw.created_at ?? new Date().toISOString()),
    updated_at: String(raw.updated_at ?? new Date().toISOString()),
  };
}

const sectionColumns = (rulesLive: boolean, roomRulesLive: boolean) =>
  withRoomRuleColumns(
    withCommitteeColumns(SECTION_POLICIES_SELECT_COLUMNS, "section_policies", rulesLive),
    "section_policies",
    roomRulesLive,
  );

const liveColumns = (isDevPreview = false) =>
  Promise.all([
    isCommitteeRulesSchemaLive(isDevPreview),
    isRoomRulesSchemaLive(isDevPreview),
  ]);

const devPreviewSectionsStore: SectionPolicyRecord[] = [
  {
    id: "preview-sec-1",
    cohort_id: null,
    student_group_id: null,
    batch: "61",
    section: "A",
    calendar_system: "bi_semester",
    weekend_override_days: ["Saturday", "Sunday"],
    student_count: 48,
    is_active: true,
    notes: "Staggered weekend override",
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
  },
  {
    id: "preview-sec-2",
    cohort_id: null,
    student_group_id: null,
    batch: "58",
    section: "B+C",
    calendar_system: "trimester",
    weekend_override_days: null,
    student_count: 88,
    is_active: true,
    notes: null,
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
  },
];

export async function fetchSectionPolicies(
  isDevPreview: boolean,
): Promise<{ live: boolean; sections: SectionPolicyRecord[] }> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return {
      live: true,
      sections: [...devPreviewSectionsStore].sort(
        (a, b) =>
          a.batch.localeCompare(b.batch, undefined, { numeric: true }) ||
          a.section.localeCompare(b.section),
      ),
    };
  }

  const { data, error } = await supabase
    .from("section_policies")
    .select(
      sectionColumns(...(await liveColumns())),
    )
    .order("batch")
    .order("section");

  if (error) {
    if (isMissingTableError(error)) {
      return { live: false, sections: [] };
    }
    throw new Error(error.message);
  }

  return {
    live: true,
    sections: ((data ?? []) as unknown as Record<string, unknown>[]).map(
      normalizeSectionRow,
    ),
  };
}

/** The database applies a calendar type to the whole batch; the preview does too. */
function syncPreviewBatchCalendar(saved: SectionPolicyRecord): void {
  for (const s of devPreviewSectionsStore) {
    if (s.batch.toLowerCase() === saved.batch.toLowerCase()) {
      s.calendar_system = saved.calendar_system;
    }
  }
}

export async function createSectionPolicy(
  input: SectionPolicyWriteInput,
  isDevPreview: boolean,
): Promise<SectionPolicyRecord> {
  const live = await liveColumns(isDevPreview);
  const payload = toSectionPolicyWritePayload(input, ...live);

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const dup = devPreviewSectionsStore.some(
      (s) =>
        s.batch.toLowerCase() === payload.batch.toLowerCase() &&
        s.section.toLowerCase() === payload.section.toLowerCase(),
    );
    if (dup) {
      throw new Error(
        `Section "${payload.batch}-${payload.section}" already exists.`,
      );
    }
    const now = new Date().toISOString();
    const created: SectionPolicyRecord = {
      id: `preview-sec-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      cohort_id: null,
      student_group_id: null,
      ...payload,
      created_at: now,
      updated_at: now,
    };
    const sibling = devPreviewSectionsStore.find(
      (s) => s.batch.toLowerCase() === created.batch.toLowerCase(),
    );
    if (sibling) created.calendar_system = sibling.calendar_system;
    devPreviewSectionsStore.push(created);
    return created;
  }

  const { data, error } = await supabase
    .from("section_policies")
    .insert(payload)
    .select(
      sectionColumns(...live),
    )
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeSectionRow(data as unknown as Record<string, unknown>);
}

export async function updateSectionPolicy(
  id: string,
  input: SectionPolicyWriteInput,
  isDevPreview: boolean,
): Promise<SectionPolicyRecord> {
  const live = await liveColumns(isDevPreview);
  const payload = toSectionPolicyWritePayload(input, ...live);

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const idx = devPreviewSectionsStore.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error("Section policy record not found.");
    const updated: SectionPolicyRecord = {
      ...devPreviewSectionsStore[idx]!,
      ...payload,
      updated_at: new Date().toISOString(),
    };
    devPreviewSectionsStore[idx] = updated;
    syncPreviewBatchCalendar(updated);
    return updated;
  }

  const { data, error } = await supabase
    .from("section_policies")
    .update(payload)
    .eq("id", id)
    .select(
      sectionColumns(...live),
    )
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeSectionRow(data as unknown as Record<string, unknown>);
}

/** Set the days to avoid, and their order, for several sections at once (SEC-08). */
export async function bulkSetAvoidDays(
  ids: readonly string[],
  change: { avoid_days: readonly string[]; avoid_day_rank: number | null },
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  const avoidDays = ACADEMIC_WEEK_DAYS.filter((d) => change.avoid_days.includes(d));
  const patch = {
    avoid_days: avoidDays as string[],
    avoid_day_rank: avoidDays.length > 0 ? change.avoid_day_rank : null,
  };
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (const s of devPreviewSectionsStore) {
      if (ids.includes(s.id)) Object.assign(s, patch);
    }
    return;
  }

  const { error } = await supabase
    .from("section_policies")
    .update(patch)
    .in("id", [...ids]);

  if (error) {
    if (error.message.includes("required_off_days")) {
      throw new Error(
        "One of these sections already has that day as a required day off. Remove it there first.",
      );
    }
    throw new Error(error.message);
  }
}

export async function bulkSetSectionPoliciesActive(
  ids: readonly string[],
  isActive: boolean,
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (const s of devPreviewSectionsStore) {
      if (ids.includes(s.id)) s.is_active = isActive;
    }
    return;
  }

  const { error } = await supabase
    .from("section_policies")
    .update({ is_active: isActive })
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}

export async function deleteSectionPolicies(
  ids: readonly string[],
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (let i = devPreviewSectionsStore.length - 1; i >= 0; i--) {
      if (ids.includes(devPreviewSectionsStore[i]!.id)) {
        devPreviewSectionsStore.splice(i, 1);
      }
    }
    return;
  }

  const { error } = await supabase
    .from("section_policies")
    .delete()
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}
