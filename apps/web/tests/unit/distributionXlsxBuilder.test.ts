import { describe, expect, it } from "vitest";
import {
  buildCourseDistributionFile,
  buildCourseDistributionXlsx,
  CANONICAL_DISTRIBUTION_HEADERS,
  isLabCourseCode,
  parseDistributionPaste,
  splitTeacherTokens,
} from "@/features/routine/services/distributionXlsxBuilder";
import { boardRowsToOfferingRows } from "@/features/admin/services/courseAssignmentsService";
import {
  inferServiceOffering,
  resolveBoardRowIsService,
} from "@/features/routine/services/workbookCourseScanner";

function findZipEntryText(zipBytes: Uint8Array, entryName: string): string | null {
  const decoder = new TextDecoder("utf-8");
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let offset = 0;

  while (offset + 30 <= zipBytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const dataSize = view.getUint32(offset + 22, true);
    const nameStart = offset + 30;
    const name = decoder.decode(zipBytes.slice(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    if (name === entryName) {
      return decoder.decode(zipBytes.slice(dataStart, dataStart + dataSize));
    }
    offset = dataStart + dataSize;
  }
  return null;
}

describe("OOXML Course Distribution .xlsx Synthesizer & Paste Parser", () => {
  it("synthesizes a valid PK-zip OOXML workbook with Course Distribution sheet and Row 5 headers", () => {
    const rows = [
      ...[
        { id: "s1", courseCode: "CSE-1101", courseTitle: "Programming", credit: 3 },
        { id: "s2", courseCode: "CSE-1102", courseTitle: "Programming Lab", credit: 1.5 },
      ].map((row) => ({
        ...row,
        batch: "69",
        section: "A",
        prerequisite: "",
        conductingDept: "CSE",
        students: 45,
        teacher: "EBH",
        classesPerWeek: 2,
      })),
      {
        id: "xml-escape-test",
        batch: "67",
        section: "F+G",
        courseCode: "CSE-2101",
        courseTitle: "Algorithms & Data <Structures>",
        credit: 3,
        prerequisite: "CSE-1101",
        conductingDept: "CSE",
        students: null, // Must be omitted, never written as 0
        teacher: "MFR / FK",
        classesPerWeek: 2,
      },
    ];

    const bytes = buildCourseDistributionXlsx(rows, { termLabel: "Fall 2026" });

    // PK\x03\x04 local file header signature
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const contentTypes = findZipEntryText(bytes, "[Content_Types].xml");
    const workbookXml = findZipEntryText(bytes, "xl/workbook.xml");
    const sheetXml = findZipEntryText(bytes, "xl/worksheets/sheet1.xml");

    expect(contentTypes).toContain("spreadsheetml.worksheet+xml");
    expect(workbookXml).toContain('name="Course Distribution"');
    expect(sheetXml).not.toBeNull();

    for (const header of CANONICAL_DISTRIBUTION_HEADERS) {
      expect(sheetXml).toContain(header);
    }

    // XML escaping verified
    expect(sheetXml).toContain("Algorithms &amp; Data &lt;Structures&gt;");
    // Blank No. of Students on row 8 (6 + 2) must be omitted, never <c r="H8"><v>0</v></c>
    expect(sheetXml).not.toContain('<c r="H8">');

    // The term comes from the caller; without one, none is invented.
    expect(sheetXml).toContain("List of Offered Courses for Fall 2026");
    const untitled = findZipEntryText(buildCourseDistributionXlsx(rows), "xl/worksheets/sheet1.xml");
    expect(untitled).toContain("List of Offered Courses</t>");

    const file = buildCourseDistributionFile(rows, "Test_Dist.xlsx", { termLabel: "Fall 2026" });
    expect(file.name).toBe("Test_Dist.xlsx");
    expect(file.type).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(file.size).toBe(bytes.byteLength);
  });

  it("parses Excel/Sheets TSV & CSV paste rows and skips header row", () => {
    const tsv = [
      "Batch\tSection\tCourse Code\tCourse Title\tCredit\tPrerequisite\tConducting Dept\tNo. of Students\tTeacher\tNo. of Classes\tClass Duration\tClass/Week",
      "69\tA\tCSE-1101\tStructured Programming\t3\t\tCSE\t45\tEBH\t28\t1.5\t2",
      "67\tF+G\tCSE-2102\tData Structures Sessional\t1.5\t\tCSE\t\tMFR / FK",
    ].join("\n");

    const parsed = parseDistributionPaste(tsv);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.batch).toBe("69");
    expect(parsed[0]!.teacher).toBe("EBH");
    expect(parsed[1]!.section).toBe("F+G");
    expect(parsed[1]!.students).toBeNull();
    // The class counts of a file are ignored; Courses and Settings decide them.
    expect(parsed.map((r) => r.classesPerWeek)).toEqual([null, null]);
  });

  it("detects labs and splits teacher codes", () => {
    expect(isLabCourseCode("CSE-1102")).toBe(true);
    expect(isLabCourseCode("CSE-1101")).toBe(false);
    expect(splitTeacherTokens("MFR / FK")).toEqual(["MFR", "FK"]);
  });

  it("self-heals poisoned isService=true on numeric CSE batches (including legacy 69.0) while preserving real external service rows", () => {
    expect(inferServiceOffering("69.0", "A")).toBe(false);
    expect(inferServiceOffering("69", "F+G")).toBe(false);
    expect(inferServiceOffering("EEE", "A")).toBe(true);
    expect(inferServiceOffering("5", "WD")).toBe(true);

    // Self-heal poisoned legacy snapshot rows where numeric CSE batches had isService: true
    expect(resolveBoardRowIsService("69", "A", true)).toBe(false);
    expect(resolveBoardRowIsService("69.0", "A", true)).toBe(false);
    expect(resolveBoardRowIsService("67", "F+G", true)).toBe(false);
    // Preserve genuine service offerings
    expect(resolveBoardRowIsService("EEE", "A", true)).toBe(true);
    expect(resolveBoardRowIsService("5", "WD", true)).toBe(true);

    const offeringRows = boardRowsToOfferingRows([
      {
        id: "dist-row-6-69.0-A-CSE-1101",
        batch: "69.0",
        section: "A",
        sectionKey: "69-A",
        courseCode: "CSE-1101",
        courseTitle: "Introduction to Computing",
        credit: 2,
        conductingDept: "",
        teacherRaw: "TNA",
        teacherAcronyms: ["TNA"],
        isService: true, // Poisoned legacy flag
        students: null,
        classesPerWeek: 1,
      },
      {
        id: "dist-row-400-EEE-A-CSE-1101",
        batch: "EEE",
        section: "A",
        sectionKey: "EEE-A",
        courseCode: "CSE-1101",
        courseTitle: "Introduction to Computing",
        credit: 3,
        conductingDept: "CSE",
        teacherRaw: "TNA",
        teacherAcronyms: ["TNA"],
        isService: true, // Real external department service offering
        students: 40,
        classesPerWeek: 2,
      },
    ]);

    expect(offeringRows[0]!.batch).toBe("69");
    expect(offeringRows[0]!.isService).toBe(false);
    expect(offeringRows[1]!.batch).toBe("EEE");
    expect(offeringRows[1]!.isService).toBe(true);

  });
});
