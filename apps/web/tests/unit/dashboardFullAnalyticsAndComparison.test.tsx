import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { RoutineDistributionExplorer } from "@/features/admin/components/RoutineDistributionExplorer";
import { ScheduleComparisonCard } from "@/features/admin/components/ScheduleComparisonCard";
import {
  getDevPreviewCounts,
  type AdminDashboardCounts,
} from "@/features/admin/services/adminDashboardService";
import {
  computeBatchSectionBreakdown,
  computeFullRoomLoad,
  computeTeacherWeeklyLoad,
} from "@/features/admin/services/dashboardMetrics";

afterEach(() => {
  cleanup();
});

describe("Full-Roster Dashboard Analytics & ScheduleComparisonCard", () => {
  it("computeFullRoomLoad returns all 20+ rooms with zero 8-room truncation", () => {
    const routines = Array.from({ length: 22 }, (_, i) => ({
      day: i % 2 === 0 ? "Sunday" : "Monday",
      room: `RM-${101 + i}`,
      batch: "70",
      section: "A",
      is_active: true,
    }));
    const catalogRooms = [
      { name: "RM-101", is_lab: false, is_gallery: false, is_active: true },
      { name: "RM-102", is_lab: true, is_gallery: false, is_active: true },
      { name: "RM-999", is_lab: false, is_gallery: true, is_active: true },
    ];

    const result = computeFullRoomLoad(routines, catalogRooms);
    expect(result.length).toBe(23);
    expect(result.find((r) => r.room === "RM-102")?.category).toBe("lab");
    expect(result.find((r) => r.room === "RM-999")?.isUnscheduled).toBe(true);
  });

  it("computeTeacherWeeklyLoad returns all teachers with Theory/Lab split, active days & mean", () => {
    const routines = [
      { day: "Sunday", teacher_code: "T1", subject: "Algorithms", room: "R1", is_active: true },
      { day: "Monday", teacher_code: "T1", subject: "Algorithms Lab", room: "ACL-1", is_active: true },
      { day: "Tuesday", teacher_code: "T2", subject: "Calculus", room: "R2", is_active: true },
      { day: "Wednesday", teacher_code: "T1 / T3", subject: "Project", room: "R1", section: "B+C", is_active: true },
    ];
    const faculty = [
      { acronym: "T1", full_name: "Teacher One", dept: "CSE", off_days: ["Friday", "Saturday"] },
    ];

    const { teachers, departmentMean } = computeTeacherWeeklyLoad(routines, faculty, [
      { name: "ACL-1", is_lab: true, is_active: true },
    ]);

    expect(teachers.map((t) => t.code)).toEqual(["T1", "T2", "T3"]);
    const t1 = teachers[0]!;
    expect(t1.fullName).toBe("Teacher One");
    expect(t1.totalClasses).toBe(3);
    expect(t1.theoryCount).toBe(2);
    expect(t1.labCount).toBe(1);
    expect(t1.activeDays).toBe(3);
    expect(departmentMean).toBe(1.7);
  });

  it("computeBatchSectionBreakdown groups sections per batch including joint sections", () => {
    const routines = [
      { day: "Sunday", batch: "69", section: "A", subject: "Theory", room: "R1", is_active: true },
      { day: "Monday", batch: "69", section: "F+G", subject: "Joint Lab", room: "ACL-1", is_active: true },
      { day: "Sunday", batch: "68", section: "A", subject: "Theory", room: "R1", is_active: true },
    ];

    const { batches, byBatch } = computeBatchSectionBreakdown(routines, [
      { name: "ACL-1", is_lab: true, is_active: true },
    ]);

    expect(batches).toEqual(["69", "68"]);
    expect(byBatch["69"]?.map((s) => s.section)).toEqual(["A", "F+G"]);
    expect(byBatch["69"]?.[1]?.isJoint).toBe(true);
    expect(byBatch["69"]?.[1]?.labCount).toBe(1);
  });

  it("RoutineDistributionExplorer switches across all 5 tabs and filters rooms/teachers dynamically", () => {
    const data = getDevPreviewCounts();
    render(
      <MemoryRouter>
        <RoutineDistributionExplorer data={data} />
      </MemoryRouter>,
    );

    expect(screen.getByRole("tab", { name: "By Day" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "By Batch" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "By Section" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "By Room" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "By Teacher" })).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "By Section" }));
    expect(screen.getByTestId("dashboard-section-load-chart")).toBeTruthy();
    expect(screen.getByTestId("section-batch-pills")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "By Room" }));
    expect(screen.getByTestId("dashboard-room-load-chart")).toBeTruthy();
    const roomSearch = screen.getByLabelText("Filter rooms") as HTMLInputElement;
    fireEvent.change(roomSearch, { target: { value: "ACL-3" } });
    expect(screen.getByTestId("distribution-readout-strip").textContent).toContain("ACL-3");

    fireEvent.click(screen.getByRole("tab", { name: "By Teacher" }));
    expect(screen.getByTestId("dashboard-teacher-load-chart")).toBeTruthy();
    const teacherSearch = screen.getByLabelText("Filter teachers") as HTMLInputElement;
    fireEvent.change(teacherSearch, { target: { value: "KJH" } });
    expect(screen.getByTestId("distribution-readout-strip").textContent).toContain("KJH");
  });

  it("ScheduleComparisonCard dynamically pre-selects live entities, switches modes, and caps at 4", () => {
    const customData: AdminDashboardCounts = {
      ...getDevPreviewCounts(),
      source: "supabase",
      teacherWeeklyLoad: {
        departmentMean: 5,
        teachers: [
          { code: "ALPHA", fullName: "Alpha", dept: "CSE", totalClasses: 8, theoryCount: 6, labCount: 2, jointCount: 0, activeDays: 4, dayCounts: { Sunday: 2, Monday: 2, Tuesday: 2, Wednesday: 2, Thursday: 0, Friday: 0, Saturday: 0 }, configuredOffDays: [] },
          { code: "BETA", fullName: "Beta", dept: "CSE", totalClasses: 6, theoryCount: 4, labCount: 2, jointCount: 0, activeDays: 3, dayCounts: { Sunday: 2, Monday: 2, Tuesday: 2, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0 }, configuredOffDays: [] },
          { code: "GAMMA", fullName: "Gamma", dept: "CSE", totalClasses: 4, theoryCount: 4, labCount: 0, jointCount: 0, activeDays: 2, dayCounts: { Sunday: 2, Monday: 2, Tuesday: 0, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0 }, configuredOffDays: [] },
          { code: "DELTA", fullName: "Delta", dept: "CSE", totalClasses: 2, theoryCount: 2, labCount: 0, jointCount: 0, activeDays: 1, dayCounts: { Sunday: 2, Monday: 0, Tuesday: 0, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0 }, configuredOffDays: [] },
        ],
      },
    };

    render(
      <MemoryRouter>
        <ScheduleComparisonCard data={customData} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("compare-chip-ALPHA")).toBeTruthy();
    expect(screen.getByTestId("compare-chip-BETA")).toBeTruthy();
    expect(screen.getByTestId("compare-chip-GAMMA")).toBeTruthy();
    expect(screen.queryByTestId("compare-chip-EBH")).toBeNull();

    // Add 4th entity
    fireEvent.click(screen.getByTestId("add-compare-entity-btn"));
    fireEvent.click(screen.getByText(/DELTA/));
    expect(screen.getByTestId("compare-chip-DELTA")).toBeTruthy();
    expect(screen.queryByTestId("add-compare-entity-btn")).toBeNull();

    // Switch to Compare Rooms
    fireEvent.click(screen.getByRole("tab", { name: "Compare Rooms" }));
    expect(screen.getByTestId("comparison-summary-strip").textContent).toContain("RAB-302");
  });

  it("enforces strict honesty & hygiene guards across touched dashboard files", () => {
    const files = [
      path.resolve(process.cwd(), "src/features/admin/components/RoutineDistributionExplorer.tsx"),
      path.resolve(process.cwd(), "src/features/admin/components/ScheduleComparisonCard.tsx"),
      path.resolve(process.cwd(), "src/features/admin/services/dashboardMetrics.ts"),
      path.resolve(process.cwd(), "src/features/routine/components/GenerateRoutineTab.tsx"),
    ];
    for (const f of files) {
      const text = fs.readFileSync(f, "utf8");
      const withoutBlockComments = text.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(withoutBlockComments).not.toMatch(/Room Utilization/i);
      expect(withoutBlockComments).not.toMatch(/Capacity Utilization/i);
      expect(text).not.toMatch(/blur\(/);
      expect(text).not.toMatch(/in oklch/);
      if (!f.endsWith("GenerateRoutineTab.tsx")) {
        expect(text).not.toMatch(/setInterval\(/);
      }
      expect(text).not.toMatch(/--slot-(theory|lab|joint)-border/);
    }
  });

  it("renders 40 rooms and 50 teachers cleanly without truncation", () => {
    const denseData: AdminDashboardCounts = {
      ...getDevPreviewCounts(),
      fullRoomLoad: Array.from({ length: 40 }, (_, i) => ({
        room: `RM-${100 + i}`,
        classes: 50 - i,
        category: i % 2 === 0 ? "theory" : "lab",
        activeDays: 5,
        dayCounts: { Sunday: 10, Monday: 10, Tuesday: 10, Wednesday: 10, Thursday: 10, Friday: 0, Saturday: 0 },
        isUnscheduled: false,
      })),
      teacherWeeklyLoad: {
        departmentMean: 12,
        teachers: Array.from({ length: 50 }, (_, i) => ({
          code: `T${String(i + 1).padStart(2, "0")}`,
          fullName: `Faculty ${i + 1}`,
          dept: "CSE",
          totalClasses: 20 - (i % 10),
          theoryCount: 12,
          labCount: 8 - (i % 10),
          jointCount: 0,
          activeDays: 4,
          dayCounts: { Sunday: 4, Monday: 4, Tuesday: 4, Wednesday: 4, Thursday: 0, Friday: 0, Saturday: 0 },
          configuredOffDays: ["Friday", "Saturday"],
        })),
      },
    };
    render(
      <MemoryRouter>
        <RoutineDistributionExplorer data={denseData} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("tab", { name: "By Room" }));
    expect(screen.getByTestId("dashboard-room-load-chart").textContent).toContain("all 40 rooms");
    fireEvent.click(screen.getByRole("tab", { name: "By Teacher" }));
    expect(screen.getByTestId("dashboard-teacher-load-chart").textContent).toContain("50 faculty");
  });
});
