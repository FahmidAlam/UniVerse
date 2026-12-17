import { isSupabaseConfigured, supabase } from "@/services/supabase";
import { isNonTimetabledProjectRow } from "@/features/routine/services/workbookFacultyScanner";
import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import { weeklyClassesOf, type ClassesPerWeekTable } from "@/core/utils/classesPerWeek";
import { isSpecialBatch } from "@/core/utils/specialCourses";
import {
  isLabCourseCode,
  type CourseDistributionOfferingRow,
} from "@/features/routine/services/distributionXlsxBuilder";
import {
  normalizeBatchLabel,
  normalizeDistributionSectionKey,
  resolveBoardRowIsService,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";

/**
 * Course Assignments: who teaches which course in which section (CRS-05).
 *
 * `timetable_distribution_boards` holds them, one row per course and section.
 * A workbook upload and edits in the web app write the same rows, and the
 * Faculty page, the dashboard, the Ready check and the solver all read them.
 */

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
  /**
   * `updatedAt` of the assignments this change started from. When someone saved
   * in between, the save is refused instead of overwriting their work.
   */
  basedOn?: string | null;
}

/** Someone else saved after this page was loaded. */
export class AssignmentsChangedError extends Error {
  constructor() {
    super(
      "Someone saved other changes to Course Assignments after you opened them. Reload the page, then make your changes again.",
    );
    this.name = "AssignmentsChangedError";
  }
}

const BOARD_COLUMNS =
  "id, source_name, source_hash, sheet_name, row_count, rows, resolved_at, updated_at";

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
    .select(BOARD_COLUMNS)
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
      const current = devPreviewDistributionBoard ?? readBoardFromLocalStorage();
      if (input.basedOn !== undefined && current && current.updatedAt !== input.basedOn) {
        throw new AssignmentsChangedError();
      }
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
      .select("id, updated_at")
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
    const basedOn = input.basedOn;
    // Null means "there was nothing when I started", which is checked too.
    if (
      basedOn !== undefined &&
      existingId &&
      (existingList?.[0] as { updated_at?: unknown }).updated_at !== basedOn
    ) {
      throw new AssignmentsChangedError();
    }

    const query = existingId
      ? (basedOn
          ? supabase
              .from("timetable_distribution_boards")
              .update(payload)
              .eq("id", existingId)
              .eq("updated_at", basedOn)
          : supabase
              .from("timetable_distribution_boards")
              .update(payload)
              .eq("id", existingId)
        )
          .select(BOARD_COLUMNS)
          .maybeSingle()
      : supabase
          .from("timetable_distribution_boards")
          .insert(payload)
          .select(BOARD_COLUMNS)
          .single();

    const { data, error } = await query;
    if (error) {
      if (isMissingDistributionBoardTable(error)) {
        writeBoardToLocalStorage(snapshot);
        return snapshot;
      }
      throw new Error(error.message);
    }
    // No row matched, so it changed between the check above and this write.
    if (!data) throw new AssignmentsChangedError();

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
 * The saved Course Assignments as rows of the workbook the engine reads. Title,
 * credit, department and type come from Courses; the saved row is used only for a
 * course that is not there. Special courses are left out: they are placed by hand.
 */
export function boardRowsToOfferingRows(
  rows: readonly DistributionBoardRow[],
  catalogCourses: readonly CatalogCourseRecord[] = [],
  classesPerWeek?: ClassesPerWeekTable,
): CourseDistributionOfferingRow[] {
  const catalog = new Map(catalogCourses.map((c) => [normalizeCourseCode(c.code), c]));
  const offerings: CourseDistributionOfferingRow[] = [];
  for (const r of rows) {
    const code = normalizeCourseCode(r.courseCode);
    const course = catalog.get(code);
    if (!code || course?.is_special || isSpecialBatch(r.batch)) continue;
    const teacher = r.teacherAcronyms.join(" / ") || r.teacherRaw.trim();
    const title = course?.title.trim() || r.courseTitle.trim() || code;
    if (isNonTimetabledProjectRow({ title, dept: r.conductingDept, teacherRaw: teacher })) continue;
    const credit = course?.credit ?? r.credit;
    const batch = normalizeBatchLabel(r.batch);
    const section = r.section.trim();
    offerings.push({
      id: r.id,
      batch,
      section,
      isService: resolveBoardRowIsService(batch, section, r.isService),
      courseCode: code,
      courseTitle: title,
      credit,
      prerequisite: "",
      conductingDept: course?.dept_code || r.conductingDept.trim().toUpperCase() || "CSE",
      students: r.students,
      teacher,
      classesPerWeek: weeklyClassesOf(
        course ?? { credit, class_type: isLabCourseCode(code, title, credit) ? "lab" : "theory" },
        classesPerWeek,
      ).count,
    });
  }
  return offerings;
}
