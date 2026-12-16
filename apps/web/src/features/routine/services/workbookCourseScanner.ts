import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import {
  parseDistributionPaste,
  type CourseDistributionOfferingRow,
} from "@/features/routine/services/distributionXlsxBuilder";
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

export const COURSE_ROOM_POOL_LABELS: Record<CourseRoomPool, string> = {
  theory: "General Classroom",
  gallery: "Gallery Hall",
  cse_lab: "CSE Lab",
  ecl_lab: "ECL Lab",
  physics_lab: "Physics Lab",
};

export interface ScannedWorkbookCourse {
  code: string;
  title: string;
  credit: number | null;
  conductingDept: string | null;
  sectionCount: number;
  serviceOfferingCount: number;
}

export interface ClassifiedWorkbookCourse extends ScannedWorkbookCourse {
  /** Resolved room pool that the CP-SAT solver will use. */
  roomPool: CourseRoomPool;
  /** Heuristic-only room pool (before catalog override), used for reset & diffing. */
  heuristicPool: CourseRoomPool;
  /** True when the resolved pool comes from an explicit catalog_courses entry. */
  isCatalogOverridden: boolean;
  /** Existing catalog_courses row if present. */
  catalogRecord: CatalogCourseRecord | null;
  /** Human-readable explanation of why this pool was chosen. */
  autoDetectedReason: string;
  /** True for borderline / GED / uncataloged review-worthy courses. */
  needsReview: boolean;
  /** Short reason why this course is flagged for review, if any. */
  reviewReason: string | null;
}

export interface CourseRoomPoolSummary {
  total: number;
  theory: number;
  gallery: number;
  cseLab: number;
  eclLab: number;
  physicsLab: number;
  needsReviewCount: number;
  overriddenCount: number;
}

const LAB_TITLE_RE =
  /\b(lab|laboratory|sessional|practical|workshop|drawing|cad|simulation)\b/i;
const PROJECT_TITLE_RE = /\b(project|thesis|internship|capstone)\b/i;
const SERVICE_SECTION_RE = /^(GED|WD|WE)/i;
const NON_SERVICE_BATCHES = new Set(["retake", "improvement", "retake/improvement"]);
const UNSCHEDULED_REFERENCE_BATCH_RE =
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

export function encodeRoomPoolOverrideNote(
  existingNotes: string | null | undefined,
  pool: CourseRoomPool | null,
): string | null {
  const stripped = (existingNotes ?? "")
    .replace(/\s*\[pool:(?:theory|gallery|cse_lab|ecl_lab|physics_lab)\]\s*/gi, " ")
    .trim();
  if (!pool) return stripped || null;
  return stripped ? `${stripped} [pool:${pool}]` : `[pool:${pool}]`;
}

function lastDigitOfCode(code: string): number | null {
  const m = /(\d+)\s*$/.exec(code || "");
  if (!m?.[1]) return null;
  return Number.parseInt(m[1][m[1].length - 1]!, 10);
}

function isEeeCourse(code: string, dept: string | null): boolean {
  const cleanCode = code.trim().toUpperCase();
  if (cleanCode.startsWith("PHY")) return false;
  const cleanDept = (dept ?? "").trim().toUpperCase();
  return cleanCode.startsWith("EEE") || cleanDept === "EEE";
}

function isPhysicsCourse(code: string, dept: string | null = null): boolean {
  const cleanCode = code.trim().toUpperCase();
  const cleanDept = (dept ?? "").trim().toUpperCase();
  return (
    cleanCode.startsWith("PHY") ||
    cleanDept === "PHY" ||
    cleanDept === "PHYSICS"
  );
}

const ML_CONSECUTIVE_TITLE_RE = /\bmachine\s+learning\b/i;
const ML_ABBREV_TITLE_RE = /(?<![A-Za-z])ML(?![A-Za-z])/;

export function isMachineLearningTheoryTitle(title: string | null | undefined): boolean {
  const text = (title ?? "").trim();
  if (!text) return false;
  return ML_CONSECUTIVE_TITLE_RE.test(text) || ML_ABBREV_TITLE_RE.test(text);
}

/**
 * Authoritative credit-to-weekly-class mapping mirrored 1:1 with
 * `engine/policy_constraints.py` and `engine/preflight.py`:
 * - Lab: 1.0 cr -> 1/wk, 1.5 cr -> 2/wk, 2.0 cr -> 3/wk
 * - Theory: 3.0 cr -> 2/wk; 2.0 cr -> 2/wk when consecutive (CRS-02 default for CSE,
 *   Machine Learning (ML), or explicit `consecutive_pair` / `consecutiveTheoryCourseCodes`),
 *   else 1/wk in 1-slot mode.
 */
export function recommendedWeeklySessionsForCourse(params: {
  credit: number | null | undefined;
  classType: "theory" | "lab";
  deptCode?: string | null;
  code?: string | null;
  title?: string | null;
  theorySlotMode?: CourseTheorySlotMode | null;
  lowCreditCseTheoryConsecutive?: boolean;
  consecutiveTheoryCourseCodes?: readonly string[];
}): number | null {
  const cr = params.credit;
  if (typeof cr !== "number" || !Number.isFinite(cr) || cr <= 0) return null;

  if (params.classType === "lab") {
    if (Math.abs(cr - 1.0) < 1e-6) return 1;
    if (Math.abs(cr - 1.5) < 1e-6) return 2;
    if (Math.abs(cr - 2.0) < 1e-6) return 3;
    return null;
  }

  const mode = params.theorySlotMode ?? "default";
  if (mode === "consecutive_pair") return 2;
  if (mode === "single_slot") return Math.abs(cr - 2.0) < 1e-6 ? 1 : 2;

  if (Math.abs(cr - 3.0) < 1e-6) return 2;
  if (Math.abs(cr - 2.0) < 1e-6) {
    const cleanCode = normalizeCourseCode(params.code ?? "");
    const explicitConsec = (params.consecutiveTheoryCourseCodes ?? []).some(
      (c) => normalizeCourseCode(c) === cleanCode && Boolean(cleanCode),
    );
    if (explicitConsec || isMachineLearningTheoryTitle(params.title)) {
      return 2;
    }
    const lowCreditConsec = params.lowCreditCseTheoryConsecutive !== false;
    const cleanDept = (params.deptCode ?? "").trim().toUpperCase();
    const isCse = cleanCode.startsWith("CSE") || cleanDept === "CSE";
    return lowCreditConsec && isCse ? 2 : 1;
  }
  return null;
}

function inferIsLabDynamic(
  code: string,
  title: string,
  credit: number | null,
): { isLab: boolean; reason: string } {
  const hasLabKeyword = LAB_TITLE_RE.test(title || "");
  if (hasLabKeyword) {
    return { isLab: true, reason: "Lab keyword in title" };
  }
  if (PROJECT_TITLE_RE.test(title || "")) {
    return { isLab: false, reason: "Project/thesis course" };
  }
  const ld = lastDigitOfCode(code);
  const isEven = ld !== null && ld % 2 === 0;
  if (isEven && (credit === null || credit <= 2.0)) {
    const crText = credit !== null ? `${credit} cr` : "no credit";
    return { isLab: true, reason: `Even digit + ${crText}` };
  }
  if (isEven && credit !== null && credit > 2.0) {
    return { isLab: false, reason: `${credit} cr theory` };
  }
  return { isLab: false, reason: "Odd digit theory" };
}

export function inferServiceOffering(batch: string, section: string): boolean {
  const cleanBatch = normalizeBatchLabel(batch);
  const cleanSection = section.trim();
  const batchKey = cleanBatch.toLowerCase();
  return (
    (!/^\d+$/.test(cleanBatch) &&
      !NON_SERVICE_BATCHES.has(batchKey) &&
      !(cleanSection === "" && UNSCHEDULED_REFERENCE_BATCH_RE.test(cleanBatch))) ||
    SERVICE_SECTION_RE.test(cleanSection)
  );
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
  if (/^[1-9]\d*$/.test(cleanBatch) && !SERVICE_SECTION_RE.test(cleanSection)) {
    return false;
  }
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

function routeLabPool(
  code: string,
  dept: string | null,
  isPhysicsLabFlag: boolean,
  physicsLabCourseCodes: ReadonlySet<string>,
): { pool: CourseRoomPool; label: string } {
  const cleanCode = code.trim().toUpperCase();
  if (
    isPhysicsLabFlag ||
    physicsLabCourseCodes.has(cleanCode) ||
    isPhysicsCourse(cleanCode, dept)
  ) {
    return { pool: "physics_lab", label: "Physics Lab" };
  }
  if (isEeeCourse(cleanCode, dept)) {
    return { pool: "ecl_lab", label: "ECL Lab" };
  }
  return { pool: "cse_lab", label: "CSE Lab" };
}

/**
 * Mirror engine/ingest.py + engine/room_policy.py Tier 1 → Tier 2 → Tier 3
 * classification so admins see the exact room pool the CP-SAT solver will use.
 */
export function classifyScannedCourses(
  scanned: readonly ScannedWorkbookCourse[],
  catalogCourses: readonly CatalogCourseRecord[],
  physicsLabCourseCodes: readonly string[] = [],
): ClassifiedWorkbookCourse[] {
  const catalogByCode = new Map<string, CatalogCourseRecord>();
  for (const c of catalogCourses) {
    if (!c.is_active) continue;
    const key = normalizeCourseCode(c.code);
    if (key) catalogByCode.set(key, c);
  }

  const physicsSet = new Set(
    physicsLabCourseCodes.map(normalizeCourseCode).filter(Boolean),
  );

  return scanned.filter((course) => course.sectionCount > 0).map((course) => {
    const code = normalizeCourseCode(course.code);
    const cat = catalogByCode.get(code) ?? null;
    const effectiveCredit = course.credit ?? cat?.credit ?? null;
    const effectiveDept = course.conductingDept ?? cat?.dept_code ?? null;

    // Tier 2 + Tier 3 heuristic baseline
    const heur = inferIsLabDynamic(code, course.title, effectiveCredit);
    let heuristicPool: CourseRoomPool = "theory";
    let heuristicReason = `${heur.reason} → ${COURSE_ROOM_POOL_LABELS.theory}`;
    if (heur.isLab) {
      const routed = routeLabPool(code, effectiveDept, false, physicsSet);
      heuristicPool = routed.pool;
      heuristicReason = `${heur.reason} → ${routed.label}`;
    }

    // Tier 1 explicit catalog override
    let roomPool: CourseRoomPool = heuristicPool;
    let autoDetectedReason = heuristicReason;
    let isCatalogOverridden = false;

    if (cat) {
      const explicitPool = parseRoomPoolOverride(cat.notes);
      if (explicitPool) {
        roomPool = explicitPool;
        isCatalogOverridden = true;
        autoDetectedReason = `Catalog override → ${COURSE_ROOM_POOL_LABELS[explicitPool]}`;
      } else if (cat.is_physics_lab) {
        roomPool = "physics_lab";
        isCatalogOverridden = true;
        autoDetectedReason = "Catalog override → Physics Lab";
      } else if (cat.class_type === "theory") {
        roomPool = "theory";
        isCatalogOverridden = heuristicPool !== "theory";
        autoDetectedReason = isCatalogOverridden
          ? `Catalog override → ${COURSE_ROOM_POOL_LABELS.theory}`
          : heuristicReason;
      } else if (cat.class_type === "lab") {
        const routed = routeLabPool(code, effectiveDept, false, physicsSet);
        roomPool = routed.pool;
        isCatalogOverridden = heuristicPool !== routed.pool;
        autoDetectedReason = isCatalogOverridden
          ? `Catalog override → ${routed.label}`
          : heuristicReason;
      }
    }

    // Borderline / review-worthy flagging
    const isGed = code.startsWith("GED");
    const ld = lastDigitOfCode(code);
    const isEvenThreePlus =
      ld !== null && ld % 2 === 0 && effectiveCredit !== null && effectiveCredit >= 3.0;
    const isProjectCourse = PROJECT_TITLE_RE.test(course.title);

    let reviewReason: string | null = null;
    if (isProjectCourse) {
      reviewReason = "Project/thesis course — confirm room pool";
    } else if (isGed && roomPool !== "theory") {
      reviewReason = "GED course classified as lab";
    } else if (isEvenThreePlus && roomPool === "theory") {
      reviewReason = "Even-digit 3+ cr classified as theory";
    } else if (isGed) {
      reviewReason = "GED course";
    } else if (!cat) {
      reviewReason = "Not yet in course catalog";
    }

    return {
      ...course,
      code,
      credit: effectiveCredit,
      conductingDept: effectiveDept,
      roomPool,
      heuristicPool,
      isCatalogOverridden,
      catalogRecord: cat,
      autoDetectedReason,
      needsReview: reviewReason !== null,
      reviewReason,
    };
  });
}

export function summarizeCourseRoomPools(
  courses: readonly ClassifiedWorkbookCourse[],
): CourseRoomPoolSummary {
  let theory = 0;
  let gallery = 0;
  let cseLab = 0;
  let eclLab = 0;
  let physicsLab = 0;
  let needsReviewCount = 0;
  let overriddenCount = 0;

  for (const c of courses) {
    if (c.roomPool === "theory") theory += 1;
    else if (c.roomPool === "gallery") gallery += 1;
    else if (c.roomPool === "cse_lab") cseLab += 1;
    else if (c.roomPool === "ecl_lab") eclLab += 1;
    else if (c.roomPool === "physics_lab") physicsLab += 1;
    if (c.needsReview) needsReviewCount += 1;
    if (c.isCatalogOverridden) overriddenCount += 1;
  }

  return {
    total: courses.length,
    theory,
    gallery,
    cseLab,
    eclLab,
    physicsLab,
    needsReviewCount,
    overriddenCount,
  };
}

function aggregateCourses(
  items: ReadonlyArray<{
    code: string;
    title: string;
    credit: number | null;
    conductingDept: string | null;
    cohortKey: string;
    isService: boolean;
  }>,
): ScannedWorkbookCourse[] {
  const byCode = new Map<
    string,
    {
      code: string;
      title: string;
      credit: number | null;
      deptCounts: Map<string, number>;
      cohorts: Set<string>;
      serviceCohorts: Set<string>;
    }
  >();

  for (const item of items) {
    const code = normalizeCourseCode(item.code);
    if (!code) continue;
    let entry = byCode.get(code);
    if (!entry) {
      entry = {
        code,
        title: item.title.trim() || code,
        credit: item.credit,
        deptCounts: new Map(),
        cohorts: new Set(),
        serviceCohorts: new Set(),
      };
      byCode.set(code, entry);
    } else {
      if (entry.title === code && item.title.trim()) {
        entry.title = item.title.trim();
      }
      if (entry.credit === null && item.credit !== null) {
        entry.credit = item.credit;
      }
    }
    const cleanDept = item.conductingDept?.trim().toUpperCase() || null;
    if (cleanDept) {
      entry.deptCounts.set(cleanDept, (entry.deptCounts.get(cleanDept) ?? 0) + 1);
    }
    if (item.isService) entry.serviceCohorts.add(item.cohortKey);
    else entry.cohorts.add(item.cohortKey);
  }

  const out: ScannedWorkbookCourse[] = [];
  for (const entry of byCode.values()) {
    let bestDept: string | null = null;
    let bestCount = -1;
    for (const [dept, cnt] of entry.deptCounts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        bestDept = dept;
      }
    }
    out.push({
      code: entry.code,
      title: entry.title,
      credit: entry.credit,
      conductingDept: bestDept,
      sectionCount: entry.cohorts.size,
      serviceOfferingCount: entry.serviceCohorts.size,
    });
  }

  return out.sort((a, b) => a.code.localeCompare(b.code));
}

export function scanCoursesFromDistributionRows(
  rows: readonly CourseDistributionOfferingRow[],
): ScannedWorkbookCourse[] {
  return aggregateCourses(
    rows
      .filter((r) => Boolean(r.courseCode?.trim()) && Boolean(r.batch?.trim()))
      .flatMap((r) => {
        const batch = r.batch.trim();
        const section = (r.section ?? "").trim();
        const isService = Boolean(r.isService) || inferServiceOffering(batch, section);
        if (!section && !isService) return [];
        return [{
          code: r.courseCode,
          title: r.courseTitle || r.courseCode,
          credit:
            typeof r.credit === "number" && Number.isFinite(r.credit)
              ? r.credit
              : null,
          conductingDept: r.conductingDept ?? null,
          cohortKey: `${batch}-${section}`,
          isService,
        }];
      }),
  );
}

export function scanCoursesFromRowMap(
  rowMap: Map<number, Map<number, string>>,
): ScannedWorkbookCourse[] {
  const headerRowNum = findCourseDistributionHeaderRow(rowMap);
  const headerRow = rowMap.get(headerRowNum);
  let batchCol = 0;
  let sectionCol = 1;
  let codeCol = 2;
  let titleCol = 3;
  let creditCol = 4;
  let deptCol = 6;
  let serviceCol: number | null = null;

  if (headerRow) {
    for (const [colIdx, label] of headerRow.entries()) {
      const lower = label.toLowerCase();
      if (lower.startsWith("batch")) batchCol = colIdx;
      else if (lower.startsWith("section")) sectionCol = colIdx;
      else if (lower.startsWith("course code")) codeCol = colIdx;
      else if (lower.startsWith("course title")) titleCol = colIdx;
      else if (lower.startsWith("credit")) creditCol = colIdx;
      else if (lower.startsWith("conducting")) deptCol = colIdx;
      else if (lower.includes("service")) serviceCol = colIdx;
    }
  }

  const items: Array<{
    code: string;
    title: string;
    credit: number | null;
    conductingDept: string | null;
    cohortKey: string;
    isService: boolean;
  }> = [];

  for (const [rowNum, cells] of rowMap.entries()) {
    if (rowNum <= headerRowNum) continue;
    const code = cells.get(codeCol)?.trim() ?? "";
    const batch = cells.get(batchCol)?.trim() ?? "";
    if (!code || !batch) continue;
    const section = cells.get(sectionCol)?.trim() ?? "";
    const explicitService = parseExplicitService(
      serviceCol === null ? undefined : cells.get(serviceCol),
    );
    const isService = explicitService ?? inferServiceOffering(batch, section);
    if (!section && !isService) continue;
    const title = cells.get(titleCol)?.trim() || code;
    const rawCredit = cells.get(creditCol)?.trim() ?? "";
    const parsedCredit = rawCredit ? Number.parseFloat(rawCredit) : Number.NaN;
    const credit = Number.isFinite(parsedCredit) ? parsedCredit : null;
    const conductingDept = cells.get(deptCol)?.trim() || null;

    items.push({
      code,
      title,
      credit,
      conductingDept,
      cohortKey: `${batch}-${section}`,
      isService,
    });
  }

  return aggregateCourses(items);
}

/**
 * Scan unique courses from an uploaded Course Distribution `.xlsx` file.
 * Fails gracefully (returns `[]`) on malformed/unsupported files so it can
 * never block or crash `Run CP-SAT Solver`.
 */
export async function scanCoursesFromXlsxBytes(
  bytes: Uint8Array,
): Promise<ScannedWorkbookCourse[]> {
  try {
    const rowMap = await parseCourseDistributionXlsxRows(bytes);
    if (!rowMap) return [];
    return scanCoursesFromRowMap(rowMap);
  } catch {
    return [];
  }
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
  classesPerWeek: number | null;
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

export function parseDistributionBoardRowsFromRowMap(
  rowMap: Map<number, Map<number, string>>,
): DistributionBoardRow[] {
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
  let classesPerWeekCol = 11;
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
      } else if (lower.includes("class/week") || lower.includes("classes/week")) {
        classesPerWeekCol = colIdx;
      } else if (lower.includes("service")) {
        serviceCol = colIdx;
      }
    }
  }

  const rows: DistributionBoardRow[] = [];
  for (const [rowNum, cells] of rowMap.entries()) {
    if (rowNum <= headerRowNum) continue;
    const rawCode = cells.get(codeCol)?.trim() ?? "";
    const courseCode = normalizeCourseCode(rawCode);
    const batch = normalizeBatchLabel(cells.get(batchCol));
    if (!courseCode && !batch) continue;
    if (!courseCode) continue;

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
    const rawPerWeek = cells.get(classesPerWeekCol)?.trim() ?? "";
    const parsedPerWeek = rawPerWeek ? Number.parseInt(rawPerWeek, 10) : Number.NaN;
    const classesPerWeek = Number.isFinite(parsedPerWeek) ? parsedPerWeek : null;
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
      classesPerWeek,
    });
  }

  return rows;
}

export async function parseDistributionBoardRowsFromXlsxBytes(
  bytes: Uint8Array,
): Promise<DistributionBoardRow[]> {
  const rowMap = await parseCourseDistributionXlsxRows(bytes);
  if (!rowMap) return [];
  return parseDistributionBoardRowsFromRowMap(rowMap);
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
        classesPerWeek: r.classesPerWeek,
      };
    })
    .filter((row): row is DistributionBoardRow => row !== null);
}
