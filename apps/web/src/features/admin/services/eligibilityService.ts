import { isSupabaseConfigured, supabase } from "@/services/supabase";
import { fetchSectionPolicies } from "@/features/admin/services/batchesService";
import { fetchCatalogCourses } from "@/features/admin/services/coursesService";
import { normalizeCourseCode } from "@/core/utils/courseCode";

export type SectionConstraintMode = "none" | "preferred" | "required";

const LEGACY_ELIGIBILITY_SELECT_COLUMNS =
  "id, acronym, course_code, is_eligible, priority, created_at, updated_at";

export const ELIGIBILITY_SELECT_COLUMNS =
  `${LEGACY_ELIGIBILITY_SELECT_COLUMNS}, preferred_sections, section_constraint_mode`;

const SECTION_RULES_MIGRATION_NOTICE =
  "Section rules need the course-eligibility section-rules migration. Apply it in the Supabase Dashboard SQL Editor, then try saving again.";

export interface CourseEligibilityRecord {
  id: string;
  acronym: string;
  course_code: string;
  is_eligible: boolean;
  priority: number | null;
  preferred_sections: string[];
  section_constraint_mode: SectionConstraintMode;
  created_at: string;
  updated_at: string;
}

export interface EligibilityWriteInput {
  acronym: string;
  course_code: string;
  is_eligible: boolean;
  priority?: number | null;
  preferred_sections?: readonly string[];
  section_constraint_mode?: SectionConstraintMode;
}

export interface EligibilityWritePayload {
  acronym: string;
  course_code: string;
  is_eligible: boolean;
  priority: number | null;
  preferred_sections: string[];
  section_constraint_mode: SectionConstraintMode;
}

export interface DynamicCourseOption {
  code: string;
  title: string;
}

export interface FacultyCourseAssignmentDraft {
  courseCode: string;
  status?: "default" | "allowed" | "blocked";
  checked?: boolean;
  priority?: number | null;
  preferredSections?: readonly string[];
  sectionConstraintMode?: SectionConstraintMode;
}

function getDraftStatus(
  draft: FacultyCourseAssignmentDraft,
): "default" | "allowed" | "blocked" {
  return draft.status ?? (draft.checked ? "allowed" : "default");
}

function normalizeSectionKey(batch: unknown, section: unknown): string | null {
  const cleanBatch = String(batch ?? "").trim();
  const cleanSection = String(section ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s*\+\s*/g, "+");
  return cleanBatch && cleanSection ? `${cleanBatch}-${cleanSection}` : null;
}

function normalizePreferredSections(sections: readonly string[] | undefined): string[] {
  return Array.from(
    new Set(
      (sections ?? [])
        .map((section) =>
          section
            .trim()
            .toUpperCase()
            .replace(/\s*-\s*/g, "-")
            .replace(/\s*\+\s*/g, "+"),
        )
        .filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));
}

function normalizeSectionConstraintMode(value: unknown): SectionConstraintMode {
  return value === "preferred" || value === "required" ? value : "none";
}

function normalizeEligibilityRecord(
  row: Record<string, unknown>,
): CourseEligibilityRecord {
  return {
    ...(row as unknown as CourseEligibilityRecord),
    course_code: normalizeCourseCode(row.course_code),
    preferred_sections: Array.isArray(row.preferred_sections)
      ? normalizePreferredSections(
          row.preferred_sections.filter(
            (section): section is string => typeof section === "string",
          ),
        )
      : [],
    section_constraint_mode: normalizeSectionConstraintMode(
      row.section_constraint_mode,
    ),
  };
}

function isMissingSectionRulesColumns(error: {
  code?: string;
  message?: string;
}): boolean {
  const message = (error.message ?? "").toLowerCase();
  return (
    (error.code === "42703" || error.code === "PGRST204") &&
    /(preferred_sections|section_constraint_mode)/.test(message)
  );
}

function hasSectionRules(payload: EligibilityWritePayload): boolean {
  return (
    payload.section_constraint_mode !== "none" ||
    payload.preferred_sections.length > 0
  );
}

function legacyEligibilityPayload(payload: EligibilityWritePayload) {
  return {
    acronym: payload.acronym,
    course_code: payload.course_code,
    is_eligible: payload.is_eligible,
    priority: payload.priority,
  };
}

function isSuggestedCourseCode(code: string): boolean {
  return /^[A-Z]{2,5}-\d{3,4}[A-Z]?$/.test(code);
}

export function toEligibilityWritePayload(
  input: EligibilityWriteInput,
): EligibilityWritePayload {
  const priority =
    typeof input.priority === "number" &&
    Number.isFinite(input.priority) &&
    input.priority >= 1
      ? Math.trunc(input.priority)
      : null;
  const isEligible = Boolean(input.is_eligible);
  const sectionConstraintMode = isEligible
    ? normalizeSectionConstraintMode(input.section_constraint_mode)
    : "none";
  const preferredSections =
    isEligible && sectionConstraintMode !== "none"
      ? normalizePreferredSections(input.preferred_sections)
      : [];
  if (sectionConstraintMode !== "none" && preferredSections.length === 0) {
    throw new Error("Select at least one active section for this section rule.");
  }

  return {
    acronym: input.acronym.trim().toUpperCase(),
    course_code: normalizeCourseCode(input.course_code),
    is_eligible: isEligible,
    priority: isEligible ? priority : null,
    preferred_sections: preferredSections,
    section_constraint_mode: sectionConstraintMode,
  };
}

const devPreviewEligibilityStore: CourseEligibilityRecord[] = [];

export async function fetchEligibilityRecords(
  isDevPreview: boolean,
): Promise<CourseEligibilityRecord[]> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return [...devPreviewEligibilityStore].sort((a, b) =>
      a.acronym.localeCompare(b.acronym) ||
      (a.priority ?? 999) - (b.priority ?? 999) ||
      a.course_code.localeCompare(b.course_code),
    );
  }

  const primaryResult = await supabase
    .from("timetable_course_eligibility")
    .select(ELIGIBILITY_SELECT_COLUMNS)
    .order("acronym")
    .order("priority", { ascending: true, nullsFirst: false })
    .order("course_code");
  let rows: unknown = primaryResult.data;
  let error: typeof primaryResult.error = primaryResult.error;

  if (error && isMissingSectionRulesColumns(error)) {
    const legacyResult = await supabase
      .from("timetable_course_eligibility")
      .select(LEGACY_ELIGIBILITY_SELECT_COLUMNS)
      .order("acronym")
      .order("priority", { ascending: true, nullsFirst: false })
      .order("course_code");
    rows = legacyResult.data;
    error = legacyResult.error;
  }

  if (error) {
    throw new Error(error.message);
  }

  return ((rows ?? []) as Record<string, unknown>[]).map(
    normalizeEligibilityRecord,
  );
}

/**
 * Dynamically derives course options from live `public.routines`, existing
 * `timetable_course_eligibility` rows, and `timetable_faculty.courses` (zero hardcoded fixtures).
 */
export async function fetchDynamicCourseOptions(
  isDevPreview: boolean,
  eligibilityRows: readonly CourseEligibilityRecord[],
  facultyCourses: readonly string[],
): Promise<DynamicCourseOption[]> {
  const byCode = new Map<string, string>();

  for (const row of eligibilityRows) {
    const code = normalizeCourseCode(row.course_code);
    if (isSuggestedCourseCode(code) && !byCode.has(code)) {
      byCode.set(code, code);
    }
  }

  for (const raw of facultyCourses) {
    const code = normalizeCourseCode(raw);
    if (isSuggestedCourseCode(code) && !byCode.has(code)) {
      byCode.set(code, code);
    }
  }

  if (!isDevPreview && isSupabaseConfigured && supabase) {
    const [{ data, error }, catalogRes] = await Promise.all([
      supabase
        .from("routines")
        .select("subject_code, subject")
        .eq("is_active", true),
      fetchCatalogCourses(false).catch(() => ({ live: false, courses: [] })),
    ]);

    if (error) {
      throw new Error(`routines: ${error.message}`);
    }

    for (const course of catalogRes.courses) {
      if (!course.is_active) continue;
      const code = normalizeCourseCode(course.code);
      if (!isSuggestedCourseCode(code)) continue;
      const title =
        course.title.trim().length > 0 ? course.title.trim() : code;
      byCode.set(code, title);
    }

    for (const row of data ?? []) {
      const code =
        typeof row.subject_code === "string"
          ? normalizeCourseCode(row.subject_code)
          : "";
      if (!isSuggestedCourseCode(code)) continue;
      const title =
        typeof row.subject === "string" && row.subject.trim().length > 0
          ? row.subject.trim()
          : code;
      if (!byCode.has(code) || byCode.get(code) === code) {
        byCode.set(code, title);
      }
    }
  }

  return Array.from(byCode.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, title]) => ({ code, title }));
}

export async function fetchAvailableSections(
  isDevPreview: boolean,
): Promise<string[]> {
  const sections = new Set<string>();

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const { sections: previewSections } = await fetchSectionPolicies(true);
    for (const row of previewSections) {
      if (!row.is_active) continue;
      const key = normalizeSectionKey(row.batch, row.section);
      if (key) sections.add(key);
    }
  } else {
    const { sections: policies } = await fetchSectionPolicies(false);
    for (const row of policies) {
      if (!row.is_active) continue;
      const key = normalizeSectionKey(row.batch, row.section);
      if (key) sections.add(key);
    }

    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase
        .from("routines")
        .select("batch, section")
        .eq("is_active", true)
        .range(from, from + pageSize - 1);
      if (error) {
        throw new Error(`active routines: ${error.message}`);
      }

      for (const row of data ?? []) {
        const key = normalizeSectionKey(row.batch, row.section);
        if (key) sections.add(key);
      }
      if ((data ?? []).length < pageSize) break;
    }
  }

  return Array.from(sections).sort((a, b) => {
    const [batchA = "", ...sectionPartsA] = a.split("-");
    const [batchB = "", ...sectionPartsB] = b.split("-");
    const numericA = Number(batchA);
    const numericB = Number(batchB);
    const batchOrder =
      Number.isFinite(numericA) && Number.isFinite(numericB)
        ? numericB - numericA
        : batchB.localeCompare(batchA);
    return batchOrder || sectionPartsA.join("-").localeCompare(sectionPartsB.join("-"));
  });
}

export async function upsertEligibilityRecord(
  input: EligibilityWriteInput,
  isDevPreview: boolean,
): Promise<CourseEligibilityRecord> {
  const payload = toEligibilityWritePayload(input);
  const now = new Date().toISOString();

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const idx = devPreviewEligibilityStore.findIndex(
      (r) =>
        r.acronym === payload.acronym && r.course_code === payload.course_code,
    );
    if (idx !== -1) {
      const updated: CourseEligibilityRecord = {
        ...devPreviewEligibilityStore[idx]!,
        ...payload,
        updated_at: now,
      };
      devPreviewEligibilityStore[idx] = updated;
      return updated;
    }
    const created: CourseEligibilityRecord = {
      id: `preview-elig-${Date.now()}`,
      ...payload,
      created_at: now,
      updated_at: now,
    };
    devPreviewEligibilityStore.push(created);
    return created;
  }

  const primaryResult = await supabase
    .from("timetable_course_eligibility")
    .upsert(payload, { onConflict: "acronym,course_code" })
    .select(ELIGIBILITY_SELECT_COLUMNS)
    .single();
  let saved: unknown = primaryResult.data;
  let error: typeof primaryResult.error = primaryResult.error;

  if (error && isMissingSectionRulesColumns(error)) {
    if (hasSectionRules(payload)) {
      throw new Error(SECTION_RULES_MIGRATION_NOTICE);
    }
    const legacyResult = await supabase
      .from("timetable_course_eligibility")
      .upsert(legacyEligibilityPayload(payload), {
        onConflict: "acronym,course_code",
      })
      .select(LEGACY_ELIGIBILITY_SELECT_COLUMNS)
      .single();
    saved = legacyResult.data;
    error = legacyResult.error;
  }

  if (error) {
    throw new Error(error.message);
  }

  return normalizeEligibilityRecord(saved as Record<string, unknown>);
}

export async function bulkSetEligibilityStatus(
  ids: readonly string[],
  isEligible: boolean,
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const now = new Date().toISOString();
    for (const r of devPreviewEligibilityStore) {
      if (ids.includes(r.id)) {
        r.is_eligible = isEligible;
        if (!isEligible) {
          r.priority = null;
            r.preferred_sections = [];
            r.section_constraint_mode = "none";
        }
        r.updated_at = now;
      }
    }
    return;
  }

  let { error } = await supabase
    .from("timetable_course_eligibility")
    .update(
      isEligible
        ? { is_eligible: true }
        : {
            is_eligible: false,
            priority: null,
            preferred_sections: [],
            section_constraint_mode: "none",
          },
    )
    .in("id", [...ids]);

  if (error && !isEligible && isMissingSectionRulesColumns(error)) {
    const legacyResult = await supabase
      .from("timetable_course_eligibility")
      .update({ is_eligible: false, priority: null })
      .in("id", [...ids]);
    error = legacyResult.error;
  }

  if (error) {
    throw new Error(error.message);
  }
}

export function buildFacultyBatchUpsertPayloads(
  acronym: string,
  drafts: readonly FacultyCourseAssignmentDraft[],
): EligibilityWritePayload[] {
  const cleanAcronym = acronym.trim().toUpperCase();
  if (!cleanAcronym) return [];
  const seen = new Set<string>();
  const payloads: EligibilityWritePayload[] = [];
  for (const d of drafts) {
    const status = getDraftStatus(d);
    if (status === "default") continue;
    const code = normalizeCourseCode(d.courseCode);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    payloads.push(
      toEligibilityWritePayload({
        acronym: cleanAcronym,
        course_code: code,
        is_eligible: status === "allowed",
        priority: status === "allowed" ? d.priority : null,
        preferred_sections:
          status === "allowed" ? d.preferredSections : [],
        section_constraint_mode:
          status === "allowed" ? d.sectionConstraintMode : "none",
      }),
    );
  }
  return payloads;
}

export async function batchSaveFacultyEligibility(
  acronym: string,
  drafts: readonly FacultyCourseAssignmentDraft[],
  existingRecordsForFaculty: readonly CourseEligibilityRecord[],
  isDevPreview: boolean,
): Promise<void> {
  const cleanAcronym = acronym.trim().toUpperCase();
  const upsertPayloads = buildFacultyBatchUpsertPayloads(cleanAcronym, drafts);
  const configuredCodes = new Set(
    drafts
      .filter((draft) => getDraftStatus(draft) === "default")
      .map((draft) => normalizeCourseCode(draft.courseCode)),
  );
  const idsToDelete = existingRecordsForFaculty
    .filter((r) => configuredCodes.has(normalizeCourseCode(r.course_code)))
    .map((r) => r.id);

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const now = new Date().toISOString();
    if (idsToDelete.length > 0) {
      for (let i = devPreviewEligibilityStore.length - 1; i >= 0; i--) {
        if (idsToDelete.includes(devPreviewEligibilityStore[i]!.id)) {
          devPreviewEligibilityStore.splice(i, 1);
        }
      }
    }
    for (const payload of upsertPayloads) {
      const idx = devPreviewEligibilityStore.findIndex(
        (r) =>
          r.acronym === payload.acronym && r.course_code === payload.course_code,
      );
      if (idx !== -1) {
        devPreviewEligibilityStore[idx] = {
          ...devPreviewEligibilityStore[idx]!,
          ...payload,
          updated_at: now,
        };
      } else {
        devPreviewEligibilityStore.push({
          id: `preview-elig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          ...payload,
          created_at: now,
          updated_at: now,
        });
      }
    }
    return;
  }

  if (upsertPayloads.length > 0) {
    let { error: upsertError } = await supabase
      .from("timetable_course_eligibility")
      .upsert(upsertPayloads, { onConflict: "acronym,course_code" });
    if (
      upsertError &&
      isMissingSectionRulesColumns(upsertError) &&
      upsertPayloads.every((payload) => !hasSectionRules(payload))
    ) {
      const legacyResult = await supabase
        .from("timetable_course_eligibility")
        .upsert(
          upsertPayloads.map(legacyEligibilityPayload),
          { onConflict: "acronym,course_code" },
        );
      upsertError = legacyResult.error;
    } else if (
      upsertError &&
      isMissingSectionRulesColumns(upsertError) &&
      upsertPayloads.some(hasSectionRules)
    ) {
      throw new Error(SECTION_RULES_MIGRATION_NOTICE);
    }
    if (upsertError) {
      throw new Error(upsertError.message);
    }
  }

  if (idsToDelete.length > 0) {
    const { error: delError } = await supabase
      .from("timetable_course_eligibility")
      .delete()
      .in("id", idsToDelete);
    if (delError) {
      throw new Error(delError.message);
    }
  }
}

export async function deleteEligibilityRecords(
  ids: readonly string[],
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (let i = devPreviewEligibilityStore.length - 1; i >= 0; i--) {
      if (ids.includes(devPreviewEligibilityStore[i]!.id)) {
        devPreviewEligibilityStore.splice(i, 1);
      }
    }
    return;
  }

  const { error } = await supabase
    .from("timetable_course_eligibility")
    .delete()
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}
