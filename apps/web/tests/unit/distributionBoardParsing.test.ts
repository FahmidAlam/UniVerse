import { describe, expect, it } from "vitest";
import { buildCourseDistributionXlsx } from "@/features/routine/services/distributionXlsxBuilder";
import {
  isPositiveIntegerBatch,
  normalizeBatchLabel,
  parseDistributionXlsxBytes,
} from "@/features/routine/services/workbookCourseScanner";

describe("reading a Course Distribution file", () => {
  it("normalizes decimal batches (69.0 -> 69), course codes, and treats TBA/blank teachers as unassigned", async () => {
    expect(normalizeBatchLabel("69.0")).toBe("69");
    expect(normalizeBatchLabel(66.0)).toBe("66");
    expect(isPositiveIntegerBatch("69.0")).toBe(true);
    expect(isPositiveIntegerBatch("ARCH")).toBe(false);
    expect(isPositiveIntegerBatch("Retake")).toBe(false);

    const xlsxBytes = buildCourseDistributionXlsx([
      {
        id: "r1",
        batch: "66.0",
        section: "A",
        courseCode: "CSE- 3111",
        courseTitle: "Software Engineering",
        credit: 3,
        prerequisite: "",
        conductingDept: "CSE",
        students: 40,
        teacher: "abm",
        classesPerWeek: 2,
      },
      {
        id: "r2",
        batch: "66",
        section: "B",
        courseCode: "CSE 3112",
        courseTitle: "Software Engineering Lab",
        credit: 1.5,
        prerequisite: "",
        conductingDept: "CSE",
        students: 40,
        teacher: "TBA",
        classesPerWeek: 2,
      },
    ]);

    const { rows } = await parseDistributionXlsxBytes(xlsxBytes);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      batch: "66",
      section: "A",
      sectionKey: "66-A",
      courseCode: "CSE-3111",
      teacherAcronyms: ["ABM"],
    });
    expect(rows[1]).toMatchObject({
      batch: "66",
      section: "B",
      sectionKey: "66-B",
      courseCode: "CSE-3112",
      teacherAcronyms: [],
    });
  });
});
