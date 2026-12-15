import { isSupabaseConfigured, supabase } from "@/services/supabase";
import {
  isNonTimetabledProjectRow,
} from "@/features/routine/services/workbookFacultyScanner";
import { fetchSectionPolicies } from "@/features/admin/services/batchesService";
import {
  fetchCatalogCourses,
  type CatalogCourseRecord,
} from "@/features/admin/services/coursesService";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import {
  computeDistributionSessions,
  isLabCourseCode,
  type CourseDistributionOfferingRow,
} from "@/features/routine/services/distributionXlsxBuilder";
import {
  normalizeBatchLabel,
  normalizeDistributionSectionKey,
  parseTheorySlotMode,
  recommendedWeeklySessionsForCourse,
  resolveBoardRowIsService,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";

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
  return normalizeDistributionSectionKey(batch, section);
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
            .replace(/\s*\+\s*/g, "+")
            .replace(/^(\d+)\.0+-/, "$1-"),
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

// â”€â”€ Persistent Course Distribution Board & Eligibility Resolution â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const DISTRIBUTION_BOARD_STORAGE_KEY = "universe_distribution_board_snapshot_v1";

export interface DistributionBoardSnapshot {
  id: string;
  sourceName: string;
  sourceHash: string | null;
  sheetName: string | null;
  rowCount: number;
  rows: DistributionBoardRow[];
  resolvedAt: string | null;
  updatedAt: string;
}

export interface SaveDistributionBoardInput {
  id?: string | null;
  sourceName: string;
  sourceHash?: string | null;
  sheetName?: string | null;
  rows: DistributionBoardRow[];
  resolvedAt?: string | null;
}

let devPreviewDistributionBoard: DistributionBoardSnapshot | null = null;

function isMissingDistributionBoardTable(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const message = (error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    message.includes("timetable_distribution_boards") &&
      (message.includes("does not exist") || message.includes("could not find"))
  );
}

function normalizeBoardRows(
  rows: readonly DistributionBoardRow[],
): DistributionBoardRow[] {
  return rows.map((row) => {
    const batch = normalizeBatchLabel(row.batch);
    const section = String(row.section ?? "")
      .trim()
      .replace(/\s*\+\s*/g, "+");
    const courseCode = normalizeCourseCode(row.courseCode);
    const isService = resolveBoardRowIsService(batch, section, row.isService);
    return {
      ...row,
      batch,
      section,
      sectionKey: normalizeDistributionSectionKey(batch, section),
      courseCode,
      isService,
    };
  });
}

function readBoardFromLocalStorage(): DistributionBoardSnapshot | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(DISTRIBUTION_BOARD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DistributionBoardSnapshot;
    if (!parsed || !Array.isArray(parsed.rows)) return null;
    return {
      ...parsed,
      rows: normalizeBoardRows(parsed.rows),
    };
  } catch {
    return null;
  }
}

function writeBoardToLocalStorage(snapshot: DistributionBoardSnapshot | null): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    if (!snapshot) {
      window.localStorage.removeItem(DISTRIBUTION_BOARD_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        DISTRIBUTION_BOARD_STORAGE_KEY,
        JSON.stringify(snapshot),
      );
    }
  } catch {
    // Ignore storage quota errors in restricted browsers
  }
}

let inFlightBoardSave: Promise<DistributionBoardSnapshot> | null = null;

export async function fetchDistributionBoardSnapshot(
  isDevPreview: boolean,
): Promise<DistributionBoardSnapshot | null> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return devPreviewDistributionBoard ?? readBoardFromLocalStorage();
  }

  const { data, error } = await supabase
    .from("timetable_distribution_boards")
    .select("id, source_name, source_hash, sheet_name, row_count, rows, resolved_at, updated_at")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    if (isMissingDistributionBoardTable(error)) {
      return readBoardFromLocalStorage();
    }
    throw new Error(error.message);
  }

  if (!data) {
    // Live table exists and is empty (e.g. after a clean DB reset): purge any
    // stale localStorage snapshot so cleared test rows never resurface.
    writeBoardToLocalStorage(null);
    return null;
  }

  return {
    id: String(data.id),
    sourceName: String(data.source_name ?? "Course Distribution"),
    sourceHash: typeof data.source_hash === "string" ? data.source_hash : null,
    sheetName: typeof data.sheet_name === "string" ? data.sheet_name : null,
    rowCount: Number(data.row_count ?? 0),
    rows: Array.isArray(data.rows)
      ? normalizeBoardRows(data.rows as DistributionBoardRow[])
      : [],
    resolvedAt: typeof data.resolved_at === "string" ? data.resolved_at : null,
    updatedAt: String(data.updated_at ?? new Date().toISOString()),
  };
}

export async function saveDistributionBoardSnapshot(
  input: SaveDistributionBoardInput,
  isDevPreview: boolean,
): Promise<DistributionBoardSnapshot> {
  const executeSave = async (): Promise<DistributionBoardSnapshot> => {
    const now = new Date().toISOString();
    const normalizedRows = normalizeBoardRows(input.rows);
    const snapshot: DistributionBoardSnapshot = {
      id: input.id?.trim() || `dist-board-${Date.now()}`,
      sourceName: input.sourceName.trim() || "Course Distribution",
      sourceHash: input.sourceHash ?? null,
      sheetName: input.sheetName ?? null,
      rowCount: normalizedRows.length,
      rows: normalizedRows,
      resolvedAt: input.resolvedAt ?? null,
      updatedAt: now,
    };

    if (isDevPreview || !isSupabaseConfigured || !supabase) {
      devPreviewDistributionBoard = snapshot;
      writeBoardToLocalStorage(snapshot);
      return snapshot;
    }

    const payload = {
      source_name: snapshot.sourceName,
      source_hash: snapshot.sourceHash,
      sheet_name: snapshot.sheetName,
      row_count: snapshot.rowCount,
      rows: snapshot.rows,
      resolved_at: snapshot.resolvedAt,
      updated_at: now,
    };

    const { data: existingList, error: listErr } = await supabase
      .from("timetable_distribution_boards")
      .select("id")
      .order("updated_at", { ascending: false })
      .limit(10);

    if (listErr) {
      if (isMissingDistributionBoardTable(listErr)) {
        writeBoardToLocalStorage(snapshot);
        return snapshot;
      }
      throw new Error(listErr.message);
    }

    const existingIds = (existingList ?? [])
      .map((row) => String((row as { id: unknown }).id ?? ""))
      .filter(Boolean);
    const existingId = existingIds[0];

    const query = existingId
      ? supabase
          .from("timetable_distribution_boards")
          .update(payload)
          .eq("id", existingId)
          .select("id, source_name, source_hash, sheet_name, row_count, rows, resolved_at, updated_at")
          .single()
      : supabase
          .from("timetable_distribution_boards")
          .insert(payload)
          .select("id, source_name, source_hash, sheet_name, row_count, rows, resolved_at, updated_at")
          .single();

    const { data, error } = await query;
    if (error) {
      if (isMissingDistributionBoardTable(error)) {
        writeBoardToLocalStorage(snapshot);
        return snapshot;
      }
      throw new Error(error.message);
    }

    // Self-heal any legacy duplicate board rows so exactly one canonical row exists.
    if (existingIds.length > 1) {
      const duplicateIds = existingIds.slice(1);
      await supabase
        .from("timetable_distribution_boards")
        .delete()
        .in("id", duplicateIds);
    }

    const saved: DistributionBoardSnapshot = {
      id: String(data.id),
      sourceName: String(data.source_name ?? snapshot.sourceName),
      sourceHash: typeof data.source_hash === "string" ? data.source_hash : null,
      sheetName: typeof data.sheet_name === "string" ? data.sheet_name : null,
      rowCount: Number(data.row_count ?? snapshot.rowCount),
      rows: Array.isArray(data.rows)
        ? normalizeBoardRows(data.rows as DistributionBoardRow[])
        : snapshot.rows,
      resolvedAt: typeof data.resolved_at === "string" ? data.resolved_at : null,
      updatedAt: String(data.updated_at ?? now),
    };
    writeBoardToLocalStorage(saved);
    return saved;
  };

  // Serialize concurrent saves (e.g. rapid double-clicks) so two empty-table
  // inserts can never race and create duplicate board snapshots.
  const chained = (inFlightBoardSave ?? Promise.resolve(null)).then(
    () => executeSave(),
    () => executeSave(),
  );
  inFlightBoardSave = chained;
  try {
    return await chained;
  } finally {
    if (inFlightBoardSave === chained) {
      inFlightBoardSave = null;
    }
  }
}

export async function clearDistributionBoardSnapshot(
  isDevPreview: boolean,
): Promise<void> {
  devPreviewDistributionBoard = null;
  writeBoardToLocalStorage(null);

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return;
  }

  const { error } = await supabase
    .from("timetable_distribution_boards")
    .delete()
    .not("id", "is", null);

  if (error && !isMissingDistributionBoardTable(error)) {
    throw new Error(error.message);
  }
}

/**
 * Cleanly clears both the saved Course Distribution Matrix snapshot (DB + localStorage)
 * and all `timetable_course_eligibility` rows so a fresh semester workbook can be
 * imported with zero stale test-data leakage.
 */
export async function resetCourseMatrixAndEligibility(
  isDevPreview: boolean,
): Promise<void> {
  await clearDistributionBoardSnapshot(isDevPreview);

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    devPreviewEligibilityStore.length = 0;
    return;
  }

  const { error } = await supabase
    .from("timetable_course_eligibility")
    .delete()
    .not("id", "is", null);

  if (error) {
    throw new Error(error.message);
  }
}

export type DistributionPairingResolutionStatus =
  | "new"
  | "needs_section_merge"
  | "already_saved"
  | "blocked_conflict";

export interface DerivedDistributionPairing {
  key: string;
  acronym: string;
  courseCode: string;
  courseTitle: string;
  discoveredSections: string[];
  missingSections: string[];
  hasCoTaughtSection: boolean;
  rowIds: string[];
  status: DistributionPairingResolutionStatus;
  existingRecord: CourseEligibilityRecord | null;
}

export type DistributionRowStatus =
  | "ready_to_sync"
  | "already_saved"
  | "blocked_conflict"
  | "unassigned";

export interface DistributionBoardRowClassification {
  row: DistributionBoardRow;
  status: DistributionRowStatus;
  pairingKeys: string[];
  pairings: DerivedDistributionPairing[];
}

export interface DistributionEligibilityPlan {
  pairings: DerivedDistributionPairing[];
  rowClassifications: Map<string, DistributionBoardRowClassification>;
  summary: {
    totalRows: number;
    unassignedRows: number;
    totalPairings: number;
    newPairings: number;
    mergePairings: number;
    alreadySavedPairings: number;
    blockedConflictPairings: number;
    resolvablePairings: number;
  };
}

export function deriveDistributionEligibilityPlan(
  rows: readonly DistributionBoardRow[],
  existingRecords: readonly CourseEligibilityRecord[],
): DistributionEligibilityPlan {
  const existingByKey = new Map<string, CourseEligibilityRecord>();
  for (const record of existingRecords) {
    const key = `${record.acronym.trim().toUpperCase()}::${normalizeCourseCode(record.course_code)}`;
    existingByKey.set(key, record);
  }

  const pairingMap = new Map<
    string,
    {
      acronym: string;
      courseCode: string;
      courseTitle: string;
      sections: Set<string>;
      hasCoTaughtSection: boolean;
      rowIds: string[];
    }
  >();

  // Detect co-taught (courseCode, sectionKey) offerings where >1 distinct teacher is declared.
  const teachersPerCourseSection = new Map<string, Set<string>>();
  for (const row of rows) {
    const courseCode = normalizeCourseCode(row.courseCode);
    const sectionKey =
      row.sectionKey ?? normalizeDistributionSectionKey(row.batch, row.section);
    if (!courseCode || !sectionKey) continue;
    const csKey = `${courseCode}::${sectionKey}`;
    let set = teachersPerCourseSection.get(csKey);
    if (!set) {
      set = new Set();
      teachersPerCourseSection.set(csKey, set);
    }
    for (const rawAcronym of row.teacherAcronyms) {
      const ac = rawAcronym.trim().toUpperCase();
      if (ac) set.add(ac);
    }
  }

  for (const row of rows) {
    const courseCode = normalizeCourseCode(row.courseCode);
    if (!courseCode) continue;
    const sectionKey =
      row.sectionKey ?? normalizeDistributionSectionKey(row.batch, row.section);
    const isCoTaught =
      sectionKey !== null &&
      (teachersPerCourseSection.get(`${courseCode}::${sectionKey}`)?.size ?? 0) > 1;
    for (const rawAcronym of row.teacherAcronyms) {
      const acronym = rawAcronym.trim().toUpperCase();
      if (!acronym) continue;
      const key = `${acronym}::${courseCode}`;
      let entry = pairingMap.get(key);
      if (!entry) {
        entry = {
          acronym,
          courseCode,
          courseTitle: row.courseTitle || courseCode,
          sections: new Set(),
          hasCoTaughtSection: false,
          rowIds: [],
        };
        pairingMap.set(key, entry);
      }
      if (sectionKey) {
        entry.sections.add(sectionKey);
      }
      if (isCoTaught) {
        entry.hasCoTaughtSection = true;
      }
      entry.rowIds.push(row.id);
    }
  }

  const pairingsByKey = new Map<string, DerivedDistributionPairing>();
  for (const [key, entry] of pairingMap.entries()) {
    const existing = existingByKey.get(key) ?? null;
    const discoveredSections = normalizePreferredSections(
      Array.from(entry.sections),
    );

    let status: DistributionPairingResolutionStatus;
    let missingSections: string[] = [];

    if (!existing) {
      status = "new";
      missingSections = discoveredSections;
    } else if (!existing.is_eligible) {
      status = "blocked_conflict";
      missingSections = [];
    } else if (existing.section_constraint_mode === "none") {
      status = "already_saved";
      missingSections = [];
    } else {
      const existingSections = new Set(
        normalizePreferredSections(existing.preferred_sections),
      );
      missingSections = discoveredSections.filter(
        (sec) => !existingSections.has(sec),
      );
      status =
        missingSections.length > 0 ? "needs_section_merge" : "already_saved";
    }

    pairingsByKey.set(key, {
      key,
      acronym: entry.acronym,
      courseCode: entry.courseCode,
      courseTitle: entry.courseTitle,
      discoveredSections,
      missingSections,
      hasCoTaughtSection: entry.hasCoTaughtSection,
      rowIds: entry.rowIds,
      status,
      existingRecord: existing,
    });
  }

  const rowClassifications = new Map<
    string,
    DistributionBoardRowClassification
  >();
  let unassignedRows = 0;

  for (const row of rows) {
    const courseCode = normalizeCourseCode(row.courseCode);
    const pairingKeys = row.teacherAcronyms
      .map((a) => `${a.trim().toUpperCase()}::${courseCode}`)
      .filter((k) => pairingsByKey.has(k));
    const rowPairings = pairingKeys.map((k) => pairingsByKey.get(k)!);

    let rowStatus: DistributionRowStatus;
    if (rowPairings.length === 0) {
      rowStatus = "unassigned";
      unassignedRows += 1;
    } else if (rowPairings.some((p) => p.status === "blocked_conflict")) {
      rowStatus = "blocked_conflict";
    } else if (
      rowPairings.some(
        (p) => p.status === "new" || p.status === "needs_section_merge",
      )
    ) {
      rowStatus = "ready_to_sync";
    } else {
      rowStatus = "already_saved";
    }

    rowClassifications.set(row.id, {
      row,
      status: rowStatus,
      pairingKeys,
      pairings: rowPairings,
    });
  }

  const pairings = Array.from(pairingsByKey.values()).sort(
    (a, b) =>
      a.acronym.localeCompare(b.acronym) ||
      a.courseCode.localeCompare(b.courseCode),
  );
  const newPairings = pairings.filter((p) => p.status === "new").length;
  const mergePairings = pairings.filter(
    (p) => p.status === "needs_section_merge",
  ).length;
  const alreadySavedPairings = pairings.filter(
    (p) => p.status === "already_saved",
  ).length;
  const blockedConflictPairings = pairings.filter(
    (p) => p.status === "blocked_conflict",
  ).length;

  return {
    pairings,
    rowClassifications,
    summary: {
      totalRows: rows.length,
      unassignedRows,
      totalPairings: pairings.length,
      newPairings,
      mergePairings,
      alreadySavedPairings,
      blockedConflictPairings,
      resolvablePairings: newPairings + mergePairings,
    },
  };
}

export interface ResolveDistributionResult {
  upsertedCount: number;
  mergedCount: number;
  skippedBlockedCount: number;
  alreadySavedCount: number;
}

export async function resolveDistributionPairingsToEligibility(
  pairings: readonly DerivedDistributionPairing[],
  isDevPreview: boolean,
  options?: {
    includeBlockedOverrides?: boolean;
    sectionRuleMode?: "required" | "preferred";
  },
): Promise<ResolveDistributionResult> {
  const includeBlocked = Boolean(options?.includeBlockedOverrides);
  const requestedSectionMode: "required" | "preferred" =
    options?.sectionRuleMode ?? "required";
  const payloads: EligibilityWritePayload[] = [];
  let upsertedCount = 0;
  let mergedCount = 0;
  let skippedBlockedCount = 0;
  let alreadySavedCount = 0;

  const effectiveModeFor = (
    pairing: DerivedDistributionPairing,
    existingMode?: SectionConstraintMode,
  ): SectionConstraintMode => {
    if (existingMode === "required") return "required";
    if (pairing.discoveredSections.length === 0) return "none";
    // Co-taught sections (>1 teacher on the exact same course+section) must use
    // 'preferred' so they never trigger the single-required-teacher presolve conflict.
    if (pairing.hasCoTaughtSection) return "preferred";
    return requestedSectionMode;
  };

  for (const pairing of pairings) {
    if (pairing.status === "already_saved") {
      alreadySavedCount += 1;
      continue;
    }

    if (pairing.status === "blocked_conflict") {
      if (!includeBlocked) {
        skippedBlockedCount += 1;
        continue;
      }
      payloads.push(
        toEligibilityWritePayload({
          acronym: pairing.acronym,
          course_code: pairing.courseCode,
          is_eligible: true,
          priority: pairing.existingRecord?.priority ?? null,
          preferred_sections: pairing.discoveredSections,
          section_constraint_mode: effectiveModeFor(pairing),
        }),
      );
      upsertedCount += 1;
      continue;
    }

    if (pairing.status === "new") {
      payloads.push(
        toEligibilityWritePayload({
          acronym: pairing.acronym,
          course_code: pairing.courseCode,
          is_eligible: true,
          priority: null,
          preferred_sections: pairing.discoveredSections,
          section_constraint_mode: effectiveModeFor(pairing),
        }),
      );
      upsertedCount += 1;
      continue;
    }

    if (pairing.status === "needs_section_merge" && pairing.existingRecord) {
      const existingMode = pairing.existingRecord.section_constraint_mode;
      const mergedSections = normalizePreferredSections([
        ...pairing.existingRecord.preferred_sections,
        ...pairing.discoveredSections,
      ]);
      payloads.push(
        toEligibilityWritePayload({
          acronym: pairing.acronym,
          course_code: pairing.courseCode,
          is_eligible: true,
          priority: pairing.existingRecord.priority,
          preferred_sections: mergedSections,
          section_constraint_mode:
            existingMode === "required"
              ? "required"
              : mergedSections.length > 0
                ? effectiveModeFor(pairing, existingMode)
                : "none",
        }),
      );
      mergedCount += 1;
    }
  }

  if (payloads.length === 0) {
    return {
      upsertedCount,
      mergedCount,
      skippedBlockedCount,
      alreadySavedCount,
    };
  }

  // Deduplicate by (acronym, course_code) before batch upsert so PostgreSQL
  // never throws 21000 ("ON CONFLICT DO UPDATE command cannot affect row a second time").
  const dedupedMap = new Map<string, ReturnType<typeof toEligibilityWritePayload>>();
  for (const payload of payloads) {
    const key = `${payload.acronym}::${payload.course_code}`;
    const prev = dedupedMap.get(key);
    if (!prev) {
      dedupedMap.set(key, payload);
    } else {
      const mergedSections = normalizePreferredSections([
        ...prev.preferred_sections,
        ...payload.preferred_sections,
      ]);
      const mergedMode: SectionConstraintMode =
        prev.section_constraint_mode === "required" ||
        payload.section_constraint_mode === "required"
          ? "required"
          : prev.section_constraint_mode === "preferred" ||
              payload.section_constraint_mode === "preferred"
            ? "preferred"
            : "none";
      dedupedMap.set(key, {
        ...prev,
        ...payload,
        preferred_sections: mergedSections,
        section_constraint_mode: mergedSections.length > 0 ? mergedMode : "none",
      });
    }
  }
  const dedupedPayloads = Array.from(dedupedMap.values());

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const now = new Date().toISOString();
    for (const payload of dedupedPayloads) {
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
    return {
      upsertedCount,
      mergedCount,
      skippedBlockedCount,
      alreadySavedCount,
    };
  }

  let { error: upsertError } = await supabase
    .from("timetable_course_eligibility")
    .upsert(dedupedPayloads, { onConflict: "acronym,course_code" });

  if (
    upsertError &&
    isMissingSectionRulesColumns(upsertError) &&
    dedupedPayloads.every((payload) => !hasSectionRules(payload))
  ) {
    const legacyResult = await supabase
      .from("timetable_course_eligibility")
      .upsert(dedupedPayloads.map(legacyEligibilityPayload), {
        onConflict: "acronym,course_code",
      });
    upsertError = legacyResult.error;
  } else if (
    upsertError &&
    isMissingSectionRulesColumns(upsertError) &&
    dedupedPayloads.some(hasSectionRules)
  ) {
    throw new Error(SECTION_RULES_MIGRATION_NOTICE);
  }

  if (upsertError) {
    throw new Error(upsertError.message);
  }

  return {
    upsertedCount,
    mergedCount,
    skippedBlockedCount,
    alreadySavedCount,
  };
}

export interface BoardRowsToOfferingOptions {
  lowCreditCseTheoryConsecutive?: boolean;
  catalogCourses?: readonly CatalogCourseRecord[];
  consecutiveTheoryCourseCodes?: readonly string[];
}

/**
 * Converts persisted Course Matrix rows into canonical `CourseDistributionOfferingRow[]`
 * so Routine Generation can build an in-memory `.xlsx` directly from the saved
 * database matrix without re-uploading a spreadsheet.
 *
 * Enforces the committee credit-to-weekly-class rule over stale spreadsheet `Class/Week`
 * numbers:
 * - Theory: 3 cr -> 2/wk; 2 cr -> 1/wk (except ML / configured consecutive-pair -> 2/wk)
 * - Lab: 1.5 cr -> 2/wk; 2 cr -> 3/wk; 1 cr -> 1/wk
 */
export function boardRowsToOfferingRows(
  rows: readonly DistributionBoardRow[],
  weeksInTerm = 14,
  options?: BoardRowsToOfferingOptions,
): CourseDistributionOfferingRow[] {
  const catalogByCode = new Map<string, CatalogCourseRecord>();
  for (const c of options?.catalogCourses ?? []) {
    if (!c.is_active) continue;
    const key = normalizeCourseCode(c.code);
    if (key) catalogByCode.set(key, c);
  }

  const safeWeeks = Math.max(1, Math.round(weeksInTerm || 14));

  return rows
    .filter(
      (r) =>
        Boolean(normalizeCourseCode(r.courseCode)) &&
        !isNonTimetabledProjectRow({
          title: r.courseTitle,
          dept: r.conductingDept,
          teacherRaw:
            r.teacherAcronyms.length > 0
              ? r.teacherAcronyms.join(" / ")
              : r.teacherRaw,
        }),
    )
    .map((r) => {
      const code = normalizeCourseCode(r.courseCode);
      const cat = catalogByCode.get(code) ?? null;
      const effectiveCredit = r.credit ?? cat?.credit ?? null;
      const isLab =
        cat?.class_type === "lab"
          ? true
          : cat?.class_type === "theory"
            ? false
            : isLabCourseCode(code, r.courseTitle, effectiveCredit);
      const theorySlotMode =
        cat?.theory_slot_mode && cat.theory_slot_mode !== "default"
          ? cat.theory_slot_mode
          : parseTheorySlotMode(cat?.notes);
      const deptCode = r.conductingDept.trim().toUpperCase() || cat?.dept_code || "CSE";
      const creditRulePerWeek = recommendedWeeklySessionsForCourse({
        credit: effectiveCredit,
        classType: isLab ? "lab" : "theory",
        deptCode,
        code,
        title: r.courseTitle,
        theorySlotMode,
        lowCreditCseTheoryConsecutive: options?.lowCreditCseTheoryConsecutive,
        consecutiveTheoryCourseCodes: options?.consecutiveTheoryCourseCodes,
      });
      const derived = computeDistributionSessions(effectiveCredit, safeWeeks, isLab, {
        lowCreditCseTheoryConsecutive: options?.lowCreditCseTheoryConsecutive,
        title: r.courseTitle,
        theorySlotMode,
      });
      const perWeek =
        creditRulePerWeek !== null
          ? creditRulePerWeek
          : r.classesPerWeek !== null && r.classesPerWeek > 0
            ? r.classesPerWeek
            : derived.classesPerWeek;
      const batch = normalizeBatchLabel(r.batch);
      const section = r.section.trim();
      const isService = resolveBoardRowIsService(batch, section, r.isService);
      return {
        id: r.id,
        batch,
        section,
        isService,
        courseCode: code,
        courseTitle: r.courseTitle.trim() || code,
        credit: effectiveCredit,
        prerequisite: "",
        conductingDept: deptCode,
        students: r.students,
        teacher:
          r.teacherAcronyms.length > 0
            ? r.teacherAcronyms.join(" / ")
            : r.teacherRaw.trim(),
        totalClasses: perWeek * safeWeeks,
        classDuration: 1.5,
        classesPerWeek: perWeek,
      };
    });
}

/**
 * One-step persistence: saves the Course Matrix rows to `timetable_distribution_boards`
 * and syncs all declared `(teacher, course, section)` assignments into
 * `timetable_course_eligibility` (rigid for sole-teacher sections, co-teacher safe,
 * preserving explicit Blocked rules).
 */
export async function saveMatrixAndSyncEligibility(
  input: SaveDistributionBoardInput,
  existingRecords: readonly CourseEligibilityRecord[],
  isDevPreview: boolean,
  options?: { replaceStaleEligibility?: boolean },
): Promise<{
  snapshot: DistributionBoardSnapshot;
  resolution: ResolveDistributionResult;
  removedStaleCount?: number;
}> {
  const replaceStale = Boolean(options?.replaceStaleEligibility);
  let effectiveExisting = existingRecords;
  let removedStaleCount = 0;

  if (replaceStale) {
    // Cleanly replace stale non-blocked eligibility rows before writing the new matrix
    const blockedRecords = existingRecords.filter((r) => !r.is_eligible);
    const staleIds = existingRecords
      .filter((r) => r.is_eligible)
      .map((r) => r.id);
    if (staleIds.length > 0) {
      if (isDevPreview || !isSupabaseConfigured || !supabase) {
        const remaining = devPreviewEligibilityStore.filter(
          (r) => !r.is_eligible,
        );
        devPreviewEligibilityStore.splice(
          0,
          devPreviewEligibilityStore.length,
          ...remaining,
        );
      } else {
        const { error: deleteErr } = await supabase
          .from("timetable_course_eligibility")
          .delete()
          .eq("is_eligible", true);
        if (deleteErr) {
          throw new Error(deleteErr.message);
        }
      }
      removedStaleCount = staleIds.length;
    }
    effectiveExisting = blockedRecords;
  }

  const plan = deriveDistributionEligibilityPlan(input.rows, effectiveExisting);
  const resolution = await resolveDistributionPairingsToEligibility(
    plan.pairings,
    isDevPreview,
    { sectionRuleMode: "required" },
  );
  const snapshot = await saveDistributionBoardSnapshot(
    {
      ...input,
      resolvedAt: new Date().toISOString(),
    },
    isDevPreview,
  );
  return { snapshot, resolution, removedStaleCount };
}
