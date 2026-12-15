import type {
  FacultyEmploymentType,
  TimetableFacultyRecord,
} from "@/features/admin/services/facultyService";
import type { CourseDistributionOfferingRow } from "@/features/routine/services/distributionXlsxBuilder";

export interface ScannedWorkbookTeacher {
  acronym: string;
  suggestedDept: string | null;
  occurrenceCount: number;
}

export interface InactiveWorkbookTeacher extends ScannedWorkbookTeacher {
  existingId: string;
  existingFullName: string | null;
  existingDept: string | null;
  existingDesignation: string | null;
  existingOffDays: string[];
  existingCourses: string[];
  existingEmploymentType: FacultyEmploymentType;
  existingAllowThreeOffDays: boolean;
  existingIsSustAdjunct: boolean;
}

export interface WorkbookFacultyDiff {
  missing: ScannedWorkbookTeacher[];
  inactive: InactiveWorkbookTeacher[];
  matched: ScannedWorkbookTeacher[];
}

const PLACEHOLDER_TOKENS = new Set([
  "TBA",
  "TBD",
  "N/A",
  "NA",
  "-",
  "--",
  "NONE",
  "NULL",
  "PENDING",
  "FACULTY-PENDING",
  "FACULTY_PENDING",
  "FACULTY PENDING",
  "UNASSIGNED",
]);

export function normalizeTeacherAcronyms(raw: string): string[] {
  if (!raw || typeof raw !== "string") return [];
  const out: string[] = [];
  for (const part of raw.split(/[\/,&;+]+/)) {
    const clean = part.trim().toUpperCase();
    if (!clean || PLACEHOLDER_TOKENS.has(clean) || /^\d+(?:\.\d+)?$/.test(clean)) {
      continue;
    }
    out.push(clean);
  }
  return out;
}

function aggregateTeachers(
  pairs: ReadonlyArray<{ teacherRaw: string; deptRaw?: string | null }>,
): ScannedWorkbookTeacher[] {
  const byAcronym = new Map<
    string,
    { count: number; deptCounts: Map<string, number> }
  >();

  for (const { teacherRaw, deptRaw } of pairs) {
    const tokens = normalizeTeacherAcronyms(teacherRaw);
    const cleanDept = deptRaw?.trim() ? deptRaw.trim() : null;
    for (const acro of tokens) {
      let entry = byAcronym.get(acro);
      if (!entry) {
        entry = { count: 0, deptCounts: new Map() };
        byAcronym.set(acro, entry);
      }
      entry.count += 1;
      if (cleanDept) {
        entry.deptCounts.set(cleanDept, (entry.deptCounts.get(cleanDept) ?? 0) + 1);
      }
    }
  }

  const result: ScannedWorkbookTeacher[] = [];
  for (const [acronym, entry] of byAcronym.entries()) {
    let bestDept: string | null = null;
    let bestCount = -1;
    for (const [dept, cnt] of entry.deptCounts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        bestDept = dept;
      }
    }
    result.push({
      acronym,
      suggestedDept: bestDept,
      occurrenceCount: entry.count,
    });
  }

  return result.sort((a, b) => a.acronym.localeCompare(b.acronym));
}

export function scanTeachersFromDistributionRows(
  rows: readonly CourseDistributionOfferingRow[],
): ScannedWorkbookTeacher[] {
  return aggregateTeachers(
    rows.map((r) => ({
      teacherRaw: r.teacher ?? "",
      deptRaw: r.conductingDept ?? null,
    })),
  );
}

export function diffScannedTeachersAgainstFaculty(
  scanned: readonly ScannedWorkbookTeacher[],
  faculty: readonly TimetableFacultyRecord[],
): WorkbookFacultyDiff {
  const byAcronym = new Map<string, TimetableFacultyRecord>();
  for (const f of faculty) {
    const key = f.acronym.trim().toUpperCase();
    if (key) byAcronym.set(key, f);
  }

  const missing: ScannedWorkbookTeacher[] = [];
  const inactive: InactiveWorkbookTeacher[] = [];
  const matched: ScannedWorkbookTeacher[] = [];

  for (const item of scanned) {
    const existing = byAcronym.get(item.acronym.trim().toUpperCase());
    if (!existing) {
      missing.push(item);
    } else if (!existing.is_active) {
      inactive.push({
        ...item,
        existingId: existing.id,
        existingFullName: existing.full_name,
        existingDept: existing.dept,
        existingDesignation: existing.designation,
        existingOffDays: [...existing.off_days],
        existingCourses: [...existing.courses],
        existingEmploymentType: existing.employment_type ?? "permanent",
        existingAllowThreeOffDays: Boolean(existing.allow_three_off_days),
        existingIsSustAdjunct: Boolean(existing.is_sust_adjunct),
      });
    } else {
      matched.push(item);
    }
  }

  return { missing, inactive, matched };
}

// ── Lightweight Zero-Dependency OOXML (.xlsx) Reader ─────────────────────────

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedData: Uint8Array;
}

function readZipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8");

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the tail
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return entries;

  const cdCount = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let i = 0; i < cdCount && cdOffset + 46 <= bytes.byteLength; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const name = decoder.decode(
      bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen),
    );
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > bytes.byteLength) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) continue;

    entries.set(name.replace(/\\/g, "/"), {
      name,
      compressionMethod,
      compressedData: bytes.subarray(dataStart, dataEnd),
    });
  }

  return entries;
}

async function readZipTextEntry(
  entries: Map<string, ZipEntry>,
  path: string,
): Promise<string | null> {
  const entry = entries.get(path);
  if (!entry) return null;
  if (entry.compressionMethod === 0) {
    return new TextDecoder("utf-8").decode(entry.compressedData);
  }
  if (entry.compressionMethod === 8 && typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("deflate-raw");
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLen = 0;
    const readLoop = (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          totalLen += value.byteLength;
        }
      }
    })();
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(entry.compressedData));
    await writer.close();
    await readLoop;
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder("utf-8").decode(merged);
  }
  return null;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1; // 0-based (A=0, G=6, I=8)
}

function parseSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const body = m[1] ?? "";
    let text = "";
    let tm: RegExpExecArray | null;
    tRe.lastIndex = 0;
    while ((tm = tRe.exec(body)) !== null) {
      text += decodeXmlEntities(tm[1] ?? "");
    }
    strings.push(text);
  }
  return strings;
}

function resolveCourseDistributionSheetPath(
  workbookXml: string | null,
  relsXml: string | null,
): string {
  if (!workbookXml || !relsXml) return "xl/worksheets/sheet1.xml";
  const rels = new Map<string, string>();
  const relRe = /<Relationship\b([^>]+)\/?>/g;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(relsXml)) !== null) {
    const attrs = rm[1] ?? "";
    const idMatch = /\bId="([^"]+)"/.exec(attrs);
    const targetMatch = /\bTarget="([^"]+)"/.exec(attrs);
    if (idMatch?.[1] && targetMatch?.[1]) {
      const target = targetMatch[1].replace(/^\/+/, "");
      rels.set(idMatch[1], target.startsWith("xl/") ? target : `xl/${target}`);
    }
  }

  const sheetRe = /<sheet\b([^>]+)\/?>/g;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(workbookXml)) !== null) {
    const attrs = sm[1] ?? "";
    const nameMatch = /\bname="([^"]+)"/.exec(attrs);
    const ridMatch = /\br:id="([^"]+)"/.exec(attrs);
    if (
      nameMatch?.[1]?.trim().toLowerCase() === "course distribution" &&
      ridMatch?.[1]
    ) {
      return rels.get(ridMatch[1]) ?? "xl/worksheets/sheet1.xml";
    }
  }
  return "xl/worksheets/sheet1.xml";
}

const EXPLICIT_EXCLUDE_TOKENS = new Set([
  "yes",
  "true",
  "1",
  "exclude",
  "excluded",
  "ignore",
  "ignored",
  "skip",
  "skipped",
  "drop",
  "dropped",
  "other dept",
  "other department",
  "other-dept",
]);

/** Standard OOXML legacy indexed color palette (indices 0..63). */
const OOXML_INDEXED_RGB: Readonly<Record<number, string>> = {
  2: "FF0000",
  10: "FF0000",
  16: "800000",
  29: "FF8080",
  45: "FF99CC",
  53: "993300",
};

export interface CellStyleFlags {
  redFill: boolean;
  redFont: boolean;
  strike: boolean;
}

export function isRedRgbHex(rgbHex: string | null | undefined): boolean {
  if (!rgbHex) return false;
  const clean = rgbHex.trim().toUpperCase().replace(/^#/, "");
  const hex =
    clean.length === 8
      ? clean.startsWith("00")
        ? ""
        : clean.slice(2)
      : clean.length === 6
        ? clean
        : "";
  if (hex.length !== 6) return false;
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  if (r < 140) return false;
  if (r - Math.max(g, b) < 35) return false;
  if (g > r * 0.85 || b > r * 0.85) return false;
  if (g - b > 45) return false;
  if (Math.abs(g - b) > Math.max(45, (r - Math.min(g, b)) * 0.45)) return false;
  return true;
}

function extractColorHexFromAttrs(attrs: string): string | null {
  const rgbMatch = /\brgb="([0-9A-Fa-f]{6,8})"/.exec(attrs);
  if (rgbMatch?.[1]) return rgbMatch[1];
  const indexedMatch = /\bindexed="(\d+)"/.exec(attrs);
  if (indexedMatch?.[1]) {
    const idx = Number.parseInt(indexedMatch[1], 10);
    return OOXML_INDEXED_RGB[idx] ?? null;
  }
  return null;
}

export function parseWorkbookStyleFlags(
  stylesXml: string | null,
): Map<number, CellStyleFlags> {
  const result = new Map<number, CellStyleFlags>();
  if (!stylesXml) return result;

  // 1. Parse <fills>
  const redFillIds = new Set<number>();
  const fillsBlock = /<fills\b[^>]*>([\s\S]*?)<\/fills>/.exec(stylesXml)?.[1];
  if (fillsBlock) {
    const fillRe = /<fill\b[^>]*>([\s\S]*?)<\/fill>/g;
    let fm: RegExpExecArray | null;
    let fillIdx = 0;
    while ((fm = fillRe.exec(fillsBlock)) !== null) {
      const fillBody = fm[1] ?? "";
      const pfMatch = /<patternFill\b([^>]*?)(?:\/>|>([\s\S]*?)<\/patternFill>)/.exec(
        fillBody,
      );
      if (pfMatch) {
        const pfAttrs = pfMatch[1] ?? "";
        const pfBody = pfMatch[2] ?? "";
        const pType = (/\bpatternType="([^"]+)"/.exec(pfAttrs)?.[1] ?? "").toLowerCase();
        if (pType && pType !== "none" && pType !== "gray125") {
          const fgAttrs = /<fgColor\b([^>]*?)\/?>/.exec(pfBody)?.[1] ?? "";
          const bgAttrs = /<bgColor\b([^>]*?)\/?>/.exec(pfBody)?.[1] ?? "";
          const fgHex = extractColorHexFromAttrs(fgAttrs);
          const bgHex = extractColorHexFromAttrs(bgAttrs);
          if (isRedRgbHex(fgHex) || (!fgHex && isRedRgbHex(bgHex))) {
            redFillIds.add(fillIdx);
          }
        }
      }
      fillIdx += 1;
    }
  }

  // 2. Parse <fonts>
  const fontFlags: Array<{ redFont: boolean; strike: boolean }> = [];
  const fontsBlock = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(stylesXml)?.[1];
  if (fontsBlock) {
    const fontRe = /<font\b[^>]*>([\s\S]*?)<\/font>/g;
    let fnm: RegExpExecArray | null;
    while ((fnm = fontRe.exec(fontsBlock)) !== null) {
      const fontBody = fnm[1] ?? "";
      const colorAttrs = /<color\b([^>]*?)\/?>/.exec(fontBody)?.[1] ?? "";
      const redFont = isRedRgbHex(extractColorHexFromAttrs(colorAttrs));
      const strikeMatch = /<strike\b([^>]*?)\/?>/.exec(fontBody);
      let strike = false;
      if (strikeMatch) {
        const val = (/\bval="([^"]+)"/.exec(strikeMatch[1] ?? "")?.[1] ?? "1").toLowerCase();
        strike = val !== "0" && val !== "false";
      }
      fontFlags.push({ redFont, strike });
    }
  }

  // 3. Parse <cellXfs>
  const cellXfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1];
  if (cellXfsBlock) {
    const xfRe = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g;
    let xm: RegExpExecArray | null;
    let xfIdx = 0;
    while ((xm = xfRe.exec(cellXfsBlock)) !== null) {
      const attrs = xm[1] ?? "";
      const fillIdMatch = /\bfillId="(\d+)"/.exec(attrs);
      const fontIdMatch = /\bfontId="(\d+)"/.exec(attrs);
      const fillId = fillIdMatch?.[1] ? Number.parseInt(fillIdMatch[1], 10) : -1;
      const fontId = fontIdMatch?.[1] ? Number.parseInt(fontIdMatch[1], 10) : -1;
      const ff = fontId >= 0 ? fontFlags[fontId] : undefined;
      const flags: CellStyleFlags = {
        redFill: redFillIds.has(fillId),
        redFont: Boolean(ff?.redFont),
        strike: Boolean(ff?.strike),
      };
      if (flags.redFill || flags.redFont || flags.strike) {
        result.set(xfIdx, flags);
      }
      xfIdx += 1;
    }
  }

  return result;
}

const PROJECT_TITLE_RE = /\b(project|thesis|internship|capstone)\b/i;
const LAB_TITLE_RE =
  /\b(lab|laboratory|sessional|practical|workshop|drawing|cad|simulation)\b/i;

export function isNonTimetabledProjectRow(params: {
  title?: string | null;
  dept?: string | null;
  teacherRaw?: string | null;
  isCodeTitleRed?: boolean;
}): boolean {
  const deptClean = (params.dept ?? "").trim().toLowerCase();
  if (
    deptClean === "project" ||
    deptClean.startsWith("project/") ||
    deptClean === "thesis"
  ) {
    return true;
  }
  const titleClean = (params.title ?? "").trim();
  if (!titleClean) return false;
  if (PROJECT_TITLE_RE.test(titleClean) && !LAB_TITLE_RE.test(titleClean)) {
    const teachers = normalizeTeacherAcronyms(params.teacherRaw ?? "");
    if (teachers.length === 0 || Boolean(params.isCodeTitleRed)) {
      return true;
    }
  }
  return false;
}

export function parseWorksheetRows(
  sheetXml: string,
  sharedStrings: readonly string[],
  styleFlags?: ReadonlyMap<number, CellStyleFlags>,
): Map<number, Map<number, string>> {
  const rows = new Map<number, Map<number, string>>();
  const rowStyles = new Map<number, Map<number, CellStyleFlags>>();
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;

  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(sheetXml)) !== null) {
    const rowAttrs = rm[1] ?? "";
    const rowBody = rm[2];
    if (rowBody === undefined) continue; // self-closing empty <row .../>
    const hidden = /\bhidden="([^"]+)"/i.exec(rowAttrs)?.[1]?.toLowerCase();
    const height = /\bht="([^"]+)"/i.exec(rowAttrs)?.[1];
    if (hidden === "1" || hidden === "true" || (height !== undefined && Number(height) === 0)) {
      continue;
    }
    const rMatch = /\br="(\d+)"/.exec(rowAttrs);
    if (!rMatch?.[1]) continue;
    const rowNum = Number.parseInt(rMatch[1], 10);
    if (rowNum < 1) continue;

    const cells = new Map<number, string>();
    const styles = new Map<number, CellStyleFlags>();
    let cm: RegExpExecArray | null;
    cellRe.lastIndex = 0;
    while ((cm = cellRe.exec(rowBody)) !== null) {
      const cAttrs = cm[1] ?? "";
      const cBody = cm[2];
      const refMatch = /\br="([A-Z]+)\d+"/.exec(cAttrs);
      if (!refMatch?.[1]) continue;
      const colIdx = colLettersToIndex(refMatch[1]);

      if (styleFlags && styleFlags.size > 0) {
        const sMatch = /\bs="(\d+)"/.exec(cAttrs);
        if (sMatch?.[1]) {
          const sf = styleFlags.get(Number.parseInt(sMatch[1], 10));
          if (sf) styles.set(colIdx, sf);
        }
      }

      if (cBody === undefined) continue; // self-closing empty <c .../>
      const typeMatch = /\bt="([^"]+)"/.exec(cAttrs);
      const cellType = typeMatch?.[1] ?? "";

      let val = "";
      if (cellType === "inlineStr") {
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(cBody)) !== null) {
          val += decodeXmlEntities(tm[1] ?? "");
        }
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cBody);
        const rawV = vMatch?.[1] ?? "";
        if (cellType === "s") {
          const sIdx = Number.parseInt(rawV, 10);
          val = sharedStrings[sIdx] ?? "";
        } else {
          val = decodeXmlEntities(rawV);
        }
      }
      if (val.trim()) {
        cells.set(colIdx, val.trim());
      }
    }
    if (cells.size > 0) {
      rows.set(rowNum, cells);
      if (styles.size > 0) {
        rowStyles.set(rowNum, styles);
      }
    }
  }

  // Filter out red-marked, struck-through, or explicitly excluded data rows
  // mirroring `engine/ingest.py::row_is_excluded_by_style_or_marker`.
  const headerRowNum = findCourseDistributionHeaderRow(rows);
  const headerRow = rows.get(headerRowNum);
  let batchCol: number | null = 0;
  let sectionCol: number | null = 1;
  let codeCol: number | null = 2;
  let titleCol: number | null = 3;
  let deptCol: number | null = 6;
  let teacherCol: number | null = 8;
  let excludeCol: number | null = null;
  if (headerRow) {
    batchCol = null;
    sectionCol = null;
    codeCol = null;
    titleCol = null;
    deptCol = null;
    teacherCol = null;
    for (const [colIdx, label] of headerRow.entries()) {
      const lower = label.trim().toLowerCase();
      if (lower.startsWith("batch")) batchCol = colIdx;
      else if (lower.startsWith("section")) sectionCol = colIdx;
      else if (lower.startsWith("course code")) codeCol = colIdx;
      else if (lower.startsWith("course title")) titleCol = colIdx;
      else if (lower.startsWith("conducting")) deptCol = colIdx;
      else if (
        lower.startsWith("teacher") ||
        lower.includes("teacher") ||
        lower.includes("faculty") ||
        lower.includes("instructor")
      ) {
        teacherCol = colIdx;
      } else if (
        lower.startsWith("exclude") ||
        lower.startsWith("ignore") ||
        lower.startsWith("skip") ||
        lower.startsWith("row status") ||
        lower === "status"
      ) {
        excludeCol = colIdx;
      }
    }
  }

  for (const [rowNum, cells] of Array.from(rows.entries())) {
    if (rowNum <= headerRowNum) continue;
    if (excludeCol !== null) {
      const flag = (cells.get(excludeCol) ?? "").trim().toLowerCase();
      if (flag && EXPLICIT_EXCLUDE_TOKENS.has(flag)) {
        rows.delete(rowNum);
        continue;
      }
    }
    const styles = rowStyles.get(rowNum);
    const codeFlags = styles && codeCol !== null ? styles.get(codeCol) : undefined;
    const titleFlags = styles && titleCol !== null ? styles.get(titleCol) : undefined;
    const codeTitleRed = Boolean(codeFlags?.redFill) && Boolean(titleFlags?.redFill);

    if (
      isNonTimetabledProjectRow({
        title: titleCol !== null ? cells.get(titleCol) : null,
        dept: deptCol !== null ? cells.get(deptCol) : null,
        teacherRaw: teacherCol !== null ? cells.get(teacherCol) : null,
        isCodeTitleRed: codeTitleRed,
      })
    ) {
      rows.delete(rowNum);
      continue;
    }

    if (!styles || styles.size === 0) continue;

    const batchFlags = batchCol !== null ? styles.get(batchCol) : undefined;
    const sectionFlags = sectionCol !== null ? styles.get(sectionCol) : undefined;
    const teacherFlags = teacherCol !== null ? styles.get(teacherCol) : undefined;

    const batchHasText = batchCol !== null && Boolean(cells.get(batchCol)?.trim());
    const codeHasText = codeCol !== null && Boolean(cells.get(codeCol)?.trim());
    const titleHasText = titleCol !== null && Boolean(cells.get(titleCol)?.trim());
    const teacherHasText = teacherCol !== null && Boolean(cells.get(teacherCol)?.trim());

    const isRedRow =
      Boolean(batchFlags?.redFill) ||
      (Boolean(sectionFlags?.redFill) && Boolean(codeFlags?.redFill)) ||
      (batchHasText && Boolean(batchFlags?.redFont)) ||
      (codeHasText && Boolean(codeFlags?.redFont)) ||
      (teacherHasText && Boolean(teacherFlags?.redFont)) ||
      (batchHasText && Boolean(batchFlags?.strike)) ||
      (codeHasText && Boolean(codeFlags?.strike)) ||
      (!codeHasText && titleHasText && Boolean(titleFlags?.strike));

    if (isRedRow) {
      rows.delete(rowNum);
    }
  }

  return rows;
}

export function findCourseDistributionHeaderRow(
  rowMap: Map<number, Map<number, string>>,
): number {
  for (let r = 1; r <= 12; r++) {
    const cells = rowMap.get(r);
    if (!cells) continue;
    const labels = Array.from(cells.values()).map((v) => v.toLowerCase());
    if (
      labels.some((l) => l.includes("course code")) ||
      (labels.some((l) => l.startsWith("batch")) &&
        labels.some(
          (l) =>
            l.includes("teacher") ||
            l.includes("faculty") ||
            l.includes("instructor"),
        ))
    ) {
      return r;
    }
  }
  return 5;
}

export async function parseCourseDistributionXlsxRows(
  bytes: Uint8Array,
): Promise<Map<number, Map<number, string>> | null> {
  if (!bytes || bytes.byteLength < 22) return null;
  const entries = readZipEntries(bytes);
  if (entries.size === 0) return null;

  const [workbookXml, relsXml, sharedStringsXml, stylesXml] = await Promise.all([
    readZipTextEntry(entries, "xl/workbook.xml"),
    readZipTextEntry(entries, "xl/_rels/workbook.xml.rels"),
    readZipTextEntry(entries, "xl/sharedStrings.xml"),
    readZipTextEntry(entries, "xl/styles.xml"),
  ]);

  const sheetPath = resolveCourseDistributionSheetPath(workbookXml, relsXml);
  const sheetXml = await readZipTextEntry(entries, sheetPath);
  if (!sheetXml) return null;

  const sharedStrings = parseSharedStrings(sharedStringsXml);
  const styleFlags = parseWorkbookStyleFlags(stylesXml);
  return parseWorksheetRows(sheetXml, sharedStrings, styleFlags);
}

export function scanTeachersFromRowMap(
  rowMap: Map<number, Map<number, string>>,
): ScannedWorkbookTeacher[] {
  // Locate Batch, Course Code, Teacher & Conducting Dept columns dynamically from header row
  const headerRowNum = findCourseDistributionHeaderRow(rowMap);
  const headerRow = rowMap.get(headerRowNum);
  let batchCol: number | null = null;
  let codeCol: number | null = null;
  let teacherCol: number | null = null;
  let deptCol = 6;
  if (headerRow) {
    for (const [colIdx, label] of headerRow.entries()) {
      const lower = label.toLowerCase();
      if (lower.startsWith("batch")) {
        batchCol = colIdx;
      } else if (lower.startsWith("course code")) {
        codeCol = colIdx;
      } else if (
        lower.startsWith("teacher") ||
        lower.includes("teacher") ||
        lower.includes("faculty") ||
        lower.includes("instructor")
      ) {
        teacherCol = colIdx;
      } else if (lower.startsWith("conducting")) {
        deptCol = colIdx;
      }
    }
  } else {
    batchCol = 0;
    codeCol = 2;
    teacherCol = 8;
  }

  if (teacherCol === null) {
    return [];
  }

  const pairs: Array<{ teacherRaw: string; deptRaw: string | null }> = [];
  for (const [rowNum, cells] of rowMap.entries()) {
    if (rowNum <= headerRowNum) continue;
    if (batchCol !== null || codeCol !== null) {
      const batchVal = batchCol !== null ? (cells.get(batchCol)?.trim() ?? "") : "";
      const codeVal = codeCol !== null ? (cells.get(codeCol)?.trim() ?? "") : "";
      if (!batchVal && !codeVal) continue;
    }
    const teacherRaw = cells.get(teacherCol) ?? "";
    if (!teacherRaw) continue;
    const deptRaw = cells.get(deptCol) ?? null;
    pairs.push({ teacherRaw, deptRaw });
  }

  return aggregateTeachers(pairs);
}

/**
 * Scan teacher acronyms from an uploaded Course Distribution `.xlsx` file.
 * Fails gracefully (returns `[]`) on malformed/unsupported files so it can
 * never block or crash `Run CP-SAT Solver`.
 */
export async function scanTeachersFromXlsxBytes(
  bytes: Uint8Array,
): Promise<ScannedWorkbookTeacher[]> {
  try {
    const rowMap = await parseCourseDistributionXlsxRows(bytes);
    if (!rowMap) return [];
    return scanTeachersFromRowMap(rowMap);
  } catch {
    return [];
  }
}
