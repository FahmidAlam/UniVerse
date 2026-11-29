import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { Button } from "@/components/ui/Button";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { SchedulingWorkbenchHeader } from "@/features/scheduling/components/SchedulingWorkbenchHeader";
import { resolveLiveSchedulingGates } from "@/features/scheduling/services/schedulingCapabilities";

function installDomMocks() {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

const AUDITED_FILES = [
  "src/styles/app.css",
  "src/components/ui/Button.tsx",
  "src/components/ui/Tooltip.tsx",
  "src/components/ui/DataLedgerTable.tsx",
  "src/components/ui/AnimatedTabs.tsx",
  "src/features/admin/components/AdminPageHeader.tsx",
  "src/features/routine/pages/AdminRoutinePage.tsx",
  "src/features/scheduling/components/SchedulingWorkbenchHeader.tsx",
  "src/features/scheduling/components/DistributionLedgerStage.tsx",
  "src/features/scheduling/components/RevisionSolveStage.tsx",
  "src/features/routine/components/RoutineArchiveTab.tsx",
  "src/features/routine/components/AcademicTimetableMatrix.tsx",
  "src/features/routine/components/UploadRoutineTab.tsx",
  "src/features/routine/components/GenerateRoutineTab.tsx",
  "src/features/admin/pages/ManageRoomsPage.tsx",
  "src/features/admin/pages/ManageFacultyPage.tsx",
  "src/features/admin/pages/ManageCourseEligibilityPage.tsx",
  "src/features/admin/pages/TimetableSettingsPage.tsx",
  "src/features/admin/pages/StagedCoursesReferencePage.tsx",
  "src/features/admin/pages/StagedBatchesReferencePage.tsx",
  "src/features/admin/pages/ManageUsersPage.tsx",
  "src/features/admin/pages/CampusBroadcastPage.tsx",
  "src/features/admin/pages/ManageResourcesPage.tsx",
];

describe("Pass 5B-3A Cross-Console Tactile Components & Anti-Slop Sweep", () => {
  beforeEach(() => {
    installDomMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("AdminPageHeader renders clean Observatory header without trailing period and shows RollingNumber count", () => {
    render(
      <MotionConfig reducedMotion="user">
        <AdminPageHeader
          title="Room Directory."
          subtitle="Manage lecture rooms, laboratories, capacity limits, and building floors."
          count={42}
          countLabel="rooms"
          actions={<Button variant="primary">Add Room</Button>}
        />
      </MotionConfig>,
    );

    const header = screen.getByTestId("admin-page-header");
    expect(header.className).toContain("observatory-sheen");

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Room Directory");

    const countEl = screen.getByTestId("admin-header-count");
    expect(countEl.textContent).toContain("42");
    expect(countEl.textContent).toContain("rooms");

    expect(screen.getByRole("button", { name: "Add Room" })).toBeDefined();
  });

  it("Button applies tactile press physics and accessible loading state", () => {
    const { rerender } = render(
      <Button variant="primary" size="md">
        Save Changes
      </Button>,
    );

    const idleBtn = screen.getByRole("button", { name: "Save Changes" });
    expect(idleBtn.className).toContain("active:scale-[0.97]");
    expect(idleBtn.className).toContain("touch-manipulation");
    expect(idleBtn.getAttribute("aria-busy")).toBeNull();

    rerender(
      <Button variant="primary" size="md" loading loadingText="Saving...">
        Save Changes
      </Button>,
    );

    const busyBtn = screen.getByRole("button", { name: /Saving/i });
    expect(busyBtn.getAttribute("aria-busy")).toBe("true");
    expect((busyBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("TooltipProvider and AnimatedTabs render with zero errors and support ArrowRight navigation + testId", () => {
    const onValueChange = vi.fn();
    render(
      <MotionConfig reducedMotion="user">
        <TooltipProvider>
          <AnimatedTabs<"all" | "active">
            idPrefix="test-tabs"
            ariaLabel="Filter items"
            variant="pill"
            value="all"
            onValueChange={onValueChange}
            tabs={[
              { value: "all", label: "All", badge: 12, testId: "tab-all" },
              { value: "active", label: "Active", badge: 8, testId: "tab-active" },
            ]}
          />
        </TooltipProvider>
      </MotionConfig>,
    );

    const firstTab = screen.getByTestId("tab-all");
    const secondTab = screen.getByTestId("tab-active");
    expect(firstTab.getAttribute("aria-selected")).toBe("true");
    expect(secondTab.getAttribute("aria-selected")).toBe("false");

    fireEvent.keyDown(firstTab, { key: "ArrowRight" });
    expect(onValueChange).toHaveBeenCalledWith("active");
  });

  it("SchedulingWorkbenchHeader renders within AdminPageHeader with tactile stepper and zero Gate jargon", () => {
    const gates = resolveLiveSchedulingGates({
      supabaseConfigured: true,
      isDevPreview: false,
      readRpcAvailable: true,
      appendRpcAvailable: true,
      scopeReadAuthorized: true,
      revisionRowExists: true,
      policySnapshotsAvailable: true,
      validationArtifactPayloadAvailable: true,
      catalogCoursesAvailable: true,
      sectionPoliciesAvailable: true,
      facultyExtendedAvailable: true,
      roomsExtendedAvailable: true,
      solverJobsAvailable: true,
      routineVersionSnapshotAvailable: true,
      routineTeacherCodesAvailable: true,
    });

    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter>
          <SchedulingWorkbenchHeader
            mode="live"
            activeStage="distribution"
            onSelectStage={vi.fn()}
            gates={gates}
            revision={{
              revisionId: "rev-1",
              revisionNo: 2,
              semesterTerm: "Spring 2027",
              departmentCode: "CSE",
              status: "draft",
              baseRoutineVersion: 5,
              courseCount: 36,
              createdAt: "2026-11-28T10:00:00Z",
              updatedAt: "2026-11-28T10:00:00Z",
            }}
            freshness={{
              policySnapshotVersion: 1,
              policySnapshotStatus: "current",
              validationReportStatus: "current",
              solverCandidateStatus: "current",
            }}
            criticalReadinessCount={0}
          />
        </MemoryRouter>
      </MotionConfig>,
    );

    expect(screen.getByTestId("admin-page-header")).toBeDefined();
    expect(screen.getByText("Distribution Ledger")).toBeDefined();
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/\bGate [A-D]\b|Design Preview/);
  });

  it("Static Theme v3 & anti-slop hygiene scan finds zero foreign palettes, filter blur animations, or oklch color-mix", () => {
    const appRoot = path.resolve(__dirname, "../..");
    const offSystemColorRe =
      /\b(?:bg|text|border)-(?:blue|purple|violet|indigo|emerald|slate|zinc|neutral)-\d{2,3}\b/;
    const forbiddenImportsRe = /from\s+["'](?:framer-motion|lucide-react|next-themes)["']/;

    for (const relPath of AUDITED_FILES) {
      const fullPath = path.join(appRoot, relPath);
      const source = fs.readFileSync(fullPath, "utf8");

      expect(source, `${relPath} must not animate filter: blur(...)`).not.toMatch(
        /filter:\s*blur\(/i,
      );
      expect(source, `${relPath} must use color-mix(in oklab, ...)`).not.toContain(
        "color-mix(in oklch",
      );
      expect(source, `${relPath} must not use off-system Tailwind palette classes`).not.toMatch(
        offSystemColorRe,
      );
      expect(source, `${relPath} must not import legacy libraries`).not.toMatch(
        forbiddenImportsRe,
      );
    }

    const usersSrc = fs.readFileSync(
      path.join(appRoot, "src/features/admin/pages/ManageUsersPage.tsx"),
      "utf8",
    );
    expect(usersSrc).not.toContain("Edge Function");

    const resourcesSrc = fs.readFileSync(
      path.join(appRoot, "src/features/admin/pages/ManageResourcesPage.tsx"),
      "utf8",
    );
    expect(resourcesSrc).not.toContain("public.resources");
  });
});
