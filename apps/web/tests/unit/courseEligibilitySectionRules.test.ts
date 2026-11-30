import { describe, expect, it } from "vitest";
import {
  buildFacultyBatchUpsertPayloads,
  toEligibilityWritePayload,
} from "@/features/admin/services/eligibilityService";

describe("course eligibility assignment rules", () => {
  it("normalizes section-scoped rules into the database payload", () => {
    expect(
      toEligibilityWritePayload({
        acronym: " abm ",
        course_code: " cse - 3101 ",
        is_eligible: true,
        priority: 2,
        preferred_sections: [" 66 - a ", "66-A", "67-F + G"],
        section_constraint_mode: "required",
      }),
    ).toEqual({
      acronym: "ABM",
      course_code: "CSE-3101",
      is_eligible: true,
      priority: 2,
      preferred_sections: ["66-A", "67-F+G"],
      section_constraint_mode: "required",
    });
  });

  it("clears assignment-only fields for a blocked faculty-course pair", () => {
    expect(
      toEligibilityWritePayload({
        acronym: "ARP",
        course_code: "CSE-3101",
        is_eligible: false,
        priority: 1,
        preferred_sections: ["66-A"],
        section_constraint_mode: "preferred",
      }),
    ).toMatchObject({
      is_eligible: false,
      priority: null,
      preferred_sections: [],
      section_constraint_mode: "none",
    });
  });

  it("discards section selections when no section constraint is selected", () => {
    expect(
      toEligibilityWritePayload({
        acronym: "ABM",
        course_code: "CSE-3101",
        is_eligible: true,
        preferred_sections: ["66-A"],
        section_constraint_mode: "none",
      }),
    ).toMatchObject({
      preferred_sections: [],
      section_constraint_mode: "none",
    });
  });

  it("rejects a preferred or required mode without a section selection", () => {
    expect(() =>
      toEligibilityWritePayload({
        acronym: "ABM",
        course_code: "CSE-3101",
        is_eligible: true,
        section_constraint_mode: "required",
      }),
    ).toThrow(/select at least one active section/i);
  });

  it("keeps Default rows out of upserts while preserving Allowed and Blocked rows", () => {
    const payloads = buildFacultyBatchUpsertPayloads("abm", [
      {
        courseCode: "CSE-1101",
        status: "default",
        priority: null,
        preferredSections: [],
        sectionConstraintMode: "none",
      },
      {
        courseCode: "CSE-2101",
        status: "allowed",
        priority: 1,
        preferredSections: ["66-A"],
        sectionConstraintMode: "preferred",
      },
      {
        courseCode: "CSE-3101",
        status: "blocked",
        priority: null,
        preferredSections: [],
        sectionConstraintMode: "none",
      },
    ]);

    expect(payloads).toEqual([
      {
        acronym: "ABM",
        course_code: "CSE-2101",
        is_eligible: true,
        priority: 1,
        preferred_sections: ["66-A"],
        section_constraint_mode: "preferred",
      },
      {
        acronym: "ABM",
        course_code: "CSE-3101",
        is_eligible: false,
        priority: null,
        preferred_sections: [],
        section_constraint_mode: "none",
      },
    ]);
  });
});
