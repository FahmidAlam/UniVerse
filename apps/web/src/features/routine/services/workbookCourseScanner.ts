import { normalizeCourseCode } from "@/core/utils/courseCode";
import { SPECIAL_BATCH } from "@/core/utils/specialCourses";
import { parseDistributionPaste } from "@/features/routine/services/distributionXlsxBuilder";
import {
  findCourseDistributionHeaderRow,
  normalizeTeacherAcronyms,
  parseCourseDistributionXlsxRows,
} from "@/features/routine/services/workbookFacultyScanner";

export type CourseRoomPool =
  | "theory"
  | "gallery"
  | "cse_lab"
  | "ecl_lab"
  | "physics_lab";

const SERVICE_SECTION_RE = /^(GED|WD|WE)/i;
const OUR_OWN_TEXT_BATCH_RE =
  /^(?:retake|improvement|m\.?\s*sc|msc)\b/i;

const ROOM_POOL_TAG_RE =
  /\[pool:(theory|gallery|cse_lab|ecl_lab|physics_lab)\]/i;

const VALID_POOLS = new Set<CourseRoomPool>([
  "theory",
  "gallery",
  "cse_lab",
  "ecl_lab",
  "physics_lab",
]);

export function parseRoomPoolOverride(
  value: string | null | undefined,
): CourseRoomPool | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  if (VALID_POOLS.has(raw as CourseRoomPool)) {
    return raw as CourseRoomPool;
  }
  const m = ROOM_POOL_TAG_RE.exec(raw);
  if (m?.[1]) {
    return m[1].toLowerCase() as CourseRoomPool;
  }
  return null;
}

export type CourseTheorySlotMode = "default" | "consecutive_pair" | "single_slot";

const THEORY_SLOT_MODE_TAG_RE =
  /\[r13:(consecutive_pair|consecutive|single_slot|single|default)\]/i;

export function parseTheorySlotMode(
  value: string | null | undefined,
): CourseTheorySlotMode | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  if (raw === "consecutive_pair" || raw === "consecutive") {
    return "consecutive_pair";
  }
  if (raw === "single_slot" || raw === "single") {
    return "single_slot";
  }
  if (raw === "default") {
    return "default";
  }
  const m = THEORY_SLOT_MODE_TAG_RE.exec(raw);
  if (m?.[1]) {
    const tok = m[1].toLowerCase();
    if (tok === "consecutive_pair" || tok === "consecutive") {
      return "consecutive_pair";
    }
    if (tok === "single_slot" || tok === "single") {
      return "single_slot";
    }
    return "default";
  }
  return null;
}

export function encodeTheorySlotModeNote(
  existingNotes: string | null | undefined,
  mode: CourseTheorySlotMode | null | undefined,
): string | null {
  const stripped = (existingNotes ?? "")
    .replace(
      /\s*\[r13:(?:consecutive_pair|consecutive|single_slot|single|default)\]\s*/gi,
      " ",
    )
    .trim();
  if (!mode || mode === "default") return stripped || null;
  return stripped ? `${stripped} [r13:${mode}]` : `[r13:${mode}]`;
}

export function inferServiceOffering(batch: string, section: string): boolean {
  const cleanBatch = normalizeBatchLabel(batch);
  const cleanSection = section.trim();
  if (cleanBatch.toLowerCase() === SPECIAL_BATCH.toLowerCase()) return false;
  // Retake, improvement and M.Sc. groups are ours, whatever they are called.
  if (OUR_OWN_TEXT_BATCH_RE.test(cleanBatch)) return false;
  return !/^\d+$/.test(cleanBatch) || SERVICE_SECTION_RE.test(cleanSection);
}

/**
 * Resolves the canonical `isService` flag for a persisted or imported Course
 * Matrix row. Regular numeric CSE batches (e.g. `61`..`69`, or legacy `"69.0"`)
 * with standard sections (`A`, `B`, `F+G`, etc.) are NEVER service-only
 * external offerings—this automatically self-heals legacy snapshots where
 * `"69.0"` was misclassified as `isService: true`.
 */
export function resolveBoardRowIsService(
  batch: string,
  section: string,
  storedIsService?: boolean | null,
): boolean {
  const cleanBatch = normalizeBatchLabel(batch);
  const cleanSection = section.trim();
  if (cleanBatch.toLowerCase() === SPECIAL_BATCH.toLowerCase()) return false;
  if (/^[1-9]\d*$/.test(cleanBatch) && !SERVICE_SECTION_RE.test(cleanSection)) {
    return false;
  }
  if (OUR_OWN_TEXT_BATCH_RE.test(cleanBatch)) return false;
  if (typeof storedIsService === "boolean") {
    return storedIsService;
  }
  return inferServiceOffering(cleanBatch, cleanSection);
}

function parseExplicitService(value: string | undefined): boolean | null {
  if (!value?.trim()) return null;
  const normalized = value.trim().toLowerCase();
  if (["true", "yes", "1"].includes(normalized)) return true;
  if (["false", "no", "0"].includes(normalized)) return false;
  return null;
}

export interface DistributionBoardRow {
  id: string;
  batch: string;
  section: string;
  sectionKey: string | null;
  courseCode: string;
  courseTitle: string;
  credit: number | null;
  conductingDept: string;
  teacherRaw: string;
  teacherAcronyms: string[];
  isService: boolean;
  students: number | null;
}

export function normalizeBatchLabel(raw: unknown): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  if (/^\d+(?:\.0+)?$/.test(trimmed)) {
    const n = Number.parseInt(trimmed, 10);
    return Number.isFinite(n) && n > 0 ? String(n) : "";
  }
  return trimmed;
}

export function isPositiveIntegerBatch(raw: unknown): boolean {
  const norm = normalizeBatchLabel(raw);
  return /^[1-9]\d*$/.test(norm);
}

export function normalizeDistributionSectionKey(
  batch: unknown,
  section: unknown,
): string | null {
  const cleanBatch = normalizeBatchLabel(batch);
  const cleanSection = String(section ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s*-\s*/g, "-")
    .replace(/\s*\+\s*/g, "+")
    .replace(/^(\d+)\.0+-/, "$1-");
  if (!cleanSection) return null;
  if (!cleanBatch) return cleanSection;
  const upperBatch = cleanBatch.toUpperCase();
  if (cleanSection.startsWith(`${upperBatch}-`)) {
    return cleanSection;
  }
  return `${upperBatch}-${cleanSection}`;
}

/** A row with a title or teacher but no course code. It can't be used as it is. */
export interface RowWithoutCode {
  rowNumber: number;
  title: string;
  teacher: string;
}

export interface ParsedDistribution {
  rows: DistributionBoardRow[];
  withoutCode: RowWithoutCode[];
}

/**
 * Batch, section, course, students and teacher of each row. No. Of Classes, Class
 * Duration and Class/Week are never read: Settings and Courses decide those (CRS-08).
 */
export function parseDistributionRowMap(
  rowMap: Map<number, Map<number, string>>,
): ParsedDistribution {
  const headerRowNum = findCourseDistributionHeaderRow(rowMap);
  const headerRow = rowMap.get(headerRowNum);
  let batchCol = 0;
  let sectionCol = 1;
  let codeCol = 2;
  let titleCol = 3;
  let creditCol = 4;
  let deptCol = 6;
  let studentsCol = 7;
  let teacherCol = 8;
  let serviceCol: number | null = null;

  if (headerRow) {
    for (const [colIdx, label] of headerRow.entries()) {
      const lower = label.toLowerCase();
      if (lower.startsWith("batch")) batchCol = colIdx;
      else if (lower.startsWith("section")) sectionCol = colIdx;
      else if (lower.startsWith("course code")) codeCol = colIdx;
      else if (lower.startsWith("course title")) titleCol = colIdx;
      else if (lower.startsWith("credit")) creditCol = colIdx;
      else if (lower.startsWith("conducting") || lower === "dept" || lower.includes("department")) {
        deptCol = colIdx;
      } else if (lower.includes("student")) {
        studentsCol = colIdx;
      } else if (
        lower.startsWith("teacher") ||
        lower.includes("teacher") ||
        lower.includes("faculty") ||
        lower.includes("instructor")
      ) {
        teacherCol = colIdx;
      } else if (lower.includes("service")) {
        serviceCol = colIdx;
      }
    }
  }

  const rows: DistributionBoardRow[] = [];
  const withoutCode: RowWithoutCode[] = [];
  for (const [rowNum, cells] of rowMap.entries()) {
    if (rowNum <= headerRowNum) continue;
    const rawCode = cells.get(codeCol)?.trim() ?? "";
    const courseCode = normalizeCourseCode(rawCode);
    const batch = normalizeBatchLabel(cells.get(batchCol));
    if (!courseCode) {
      const title = cells.get(titleCol)?.trim() ?? "";
      const teacher = cells.get(teacherCol)?.trim() ?? "";
      if (title && (batch || teacher)) withoutCode.push({ rowNumber: rowNum, title, teacher });
      continue;
    }

    const section = (cells.get(sectionCol)?.trim() ?? "").replace(/\s*\+\s*/g, "+");
    const explicitService = parseExplicitService(
      serviceCol === null ? undefined : cells.get(serviceCol),
    );
    const isService = explicitService ?? inferServiceOffering(batch, section);
    const courseTitle = cells.get(titleCol)?.trim() || courseCode;
    const rawCredit = cells.get(creditCol)?.trim() ?? "";
    const parsedCredit = rawCredit ? Number.parseFloat(rawCredit) : Number.NaN;
    const credit = Number.isFinite(parsedCredit) ? parsedCredit : null;
    const conductingDept = (cells.get(deptCol)?.trim() ?? "").toUpperCase();
    const rawStudents = cells.get(studentsCol)?.trim() ?? "";
    const parsedStudents = rawStudents ? Number.parseInt(rawStudents, 10) : Number.NaN;
    const students = Number.isFinite(parsedStudents) ? parsedStudents : null;
    const teacherRaw = cells.get(teacherCol)?.trim() ?? "";
    const teacherAcronyms = normalizeTeacherAcronyms(teacherRaw);

    rows.push({
      id: `dist-row-${rowNum}-${batch || "na"}-${section || "na"}-${courseCode}`,
      batch,
      section,
      sectionKey: normalizeDistributionSectionKey(batch, section),
      courseCode,
      courseTitle,
      credit,
      conductingDept,
      teacherRaw,
      teacherAcronyms,
      isService,
      students,
    });
  }

  return { rows, withoutCode };
}

export async function parseDistributionXlsxBytes(
  bytes: Uint8Array,
): Promise<ParsedDistribution> {
  const rowMap = await parseCourseDistributionXlsxRows(bytes);
  return rowMap ? parseDistributionRowMap(rowMap) : { rows: [], withoutCode: [] };
}

export function parseDistributionBoardRowsFromText(
  text: string,
): DistributionBoardRow[] {
  return parseDistributionPaste(text)
    .map((r, idx): DistributionBoardRow | null => {
      const courseCode = normalizeCourseCode(r.courseCode);
      if (!courseCode) return null;
      const batch = normalizeBatchLabel(r.batch);
      const section = r.section.trim().replace(/\s*\+\s*/g, "+");
      const teacherRaw = r.teacher.trim();
      return {
        id: r.id || `dist-text-${idx}-${courseCode}`,
        batch,
        section,
        sectionKey: normalizeDistributionSectionKey(batch, section),
        courseCode,
        courseTitle: r.courseTitle.trim() || courseCode,
        credit: r.credit,
        conductingDept: r.conductingDept.trim().toUpperCase(),
        teacherRaw,
        teacherAcronyms: normalizeTeacherAcronyms(teacherRaw),
        isService: Boolean(r.isService) || inferServiceOffering(batch, section),
        students: r.students,
      };
    })
    .filter((row): row is DistributionBoardRow => row !== null);
}
