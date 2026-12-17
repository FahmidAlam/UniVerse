import {
  parseDistributionBoardRowsFromText,
  parseDistributionXlsxBytes,
  type ParsedDistribution,
} from "@/features/routine/services/workbookCourseScanner";

/** A distribution file, read but not saved yet. */
export interface UploadedAssignments extends ParsedDistribution {
  fileName: string;
  sourceHash: string | null;
}

async function sha256(bytes: Uint8Array): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Reads a Course Distribution file. Nothing is written, matched or filled in. */
export async function readAssignmentFile(
  fileName: string,
  content: Uint8Array,
): Promise<UploadedAssignments> {
  const isText = /\.(csv|tsv|txt)$/i.test(fileName);
  const { rows, withoutCode } = isText
    ? { rows: parseDistributionBoardRowsFromText(new TextDecoder().decode(content)), withoutCode: [] }
    : await parseDistributionXlsxBytes(content);
  if (rows.length === 0) {
    throw new Error(
      "No course rows were found. Check that the file has Batch, Section, Course Code and Teacher columns.",
    );
  }
  return { fileName, rows, withoutCode, sourceHash: isText ? null : await sha256(content) };
}
