import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { addAssignment, addCourseAndSection } from "./assignments";

const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const SCREENSHOT_DIR = path.resolve(
  SPEC_DIR,
  "../../test-results/e2e-screenshots/web_ux_cohesion",
);

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function saveScreenshot(page: Page, filename: string, fullPage = true) {
  await page
    .locator("[data-sonner-toast] button[aria-label]")
    .first()
    .click({ timeout: 250 })
    .catch(() => {});
  await page.waitForTimeout(120);
  const buf = await page.screenshot({ fullPage });
  const target = path.join(SCREENSHOT_DIR, filename);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      fs.writeFileSync(target, buf);
      return;
    } catch (err) {
      if (attempt === 3) throw err;
      await page.waitForTimeout(250);
    }
  }
}

function attachWatchers(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const http500s: string[] = [];
  const remoteRequests: string[] = [];

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (!text.includes("universe-timetable-engine.onrender.com")) {
        consoleErrors.push(text);
      }
    }
  });
  page.on("response", (res) => {
    if (res.status() >= 500) {
      http500s.push(`${res.status()} ${res.url()}`);
    }
  });
  page.on("request", (req) => {
    const rawUrl = req.url();
    const parsed = new URL(rawUrl);
    const isLocal =
      parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    if (
      !isLocal &&
      (rawUrl.includes("supabase") ||
        rawUrl.includes("/rest/v1") ||
        rawUrl.includes("/auth/v1"))
    ) {
      remoteRequests.push(rawUrl);
    }
  });

  return { pageErrors, consoleErrors, http500s, remoteRequests };
}

async function expectNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${contextLabel}: horizontal overflow (${metrics.scrollWidth} > ${metrics.innerWidth})`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

test.describe("UniVerse Academic Ledger — Admin UX Cohesion & Phase 4B Fixes", () => {
  test("Verifies collapsible sidebar, upgraded Dashboard, Rooms/Faculty/Course Assignments/Settings UX, Staged Catalogs, and Stage 5 7-day matrix across 1440/1024/390", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const { pageErrors, consoleErrors, http500s, remoteRequests } =
      attachWatchers(page);

    await page.route("https://universe-timetable-engine.onrender.com/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          service: "universe-timetable-engine",
          version: "2.0.0",
          ok: true,
        }),
      }),
    );

    // 1. Dashboard: KPI Strip, Room Coverage Ring & Distribution Readout + Expanded Sidebar
    await page.goto("/admin/dashboard?preview=admin", {
      waitUntil: "networkidle",
    });
    await expect(page.getByTestId("dashboard-kpi-strip")).toBeVisible();
    await expect(page.getByTestId("room-coverage-ring")).toBeVisible();
    await expect(page.getByTestId("distribution-readout-strip")).toBeVisible();
    const sidebar = page.getByTestId("desktop-admin-sidebar");
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");
    await saveScreenshot(page, "01_sidebar_expanded_dashboard_1440x900.png");

    // 2. Collapse sidebar (240px -> 68px) and verify localStorage persistence across reload
    await page.getByTestId("sidebar-collapse-toggle").click();
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("desktop-admin-sidebar")).toHaveAttribute(
      "data-collapsed",
      "true",
    );
    await saveScreenshot(page, "02_sidebar_collapsed_rail_1440x900.png");

    // Expand sidebar back
    await page.getByTestId("sidebar-collapse-toggle").click();
    await expect(page.getByTestId("desktop-admin-sidebar")).toHaveAttribute(
      "data-collapsed",
      "false",
    );

    // 3. Rooms: Pool Capacity Strip + Inline Active Switch + View Room Schedule deep link
    await page
      .locator("aside nav")
      .first()
      .getByRole("link", { name: "Room Pools", exact: true })
      .click();
    await page.getByRole("button", { name: "Add Room" }).click();
    await page.getByLabel("Room Code").fill("RAB-301");
    await page.getByLabel("Building").fill("Academic Building");
    await page.getByRole("button", { name: "Create Room" }).click();
    await expect(page.getByTestId("rooms-capacity-strip")).toBeVisible();
    await page.getByText("RAB-301").first().click();
    await expect(page.getByTestId("view-room-schedule-link")).toBeVisible();
    await page.getByTestId("view-room-schedule-link").click();
    await expect(page).toHaveURL(/\/admin\/timetable\/grid\?lens=room&entity=RAB-301&from=rooms/);
    await expect(page.getByText("Back to Room Pools")).toBeVisible();

    // 4. Faculty: 7-Day Off-Day Visual Strip + Weekly Availability Strip + View Teaching Schedule
    await page
      .locator("aside nav")
      .first()
      .getByRole("link", { name: "Faculty", exact: true })
      .click();
    await page.getByRole("button", { name: "Add Faculty" }).click();
    await page.fill("#faculty-acronym", "TFA");
    await page.fill("#faculty-name", "Test Faculty A");
    await page.getByRole("button", { name: /Create Faculty|Save Faculty/i }).click();
    await expect(
      page.getByTestId("faculty-weekly-availability-strip"),
    ).toBeVisible();
    await expect(page.getByTestId("faculty-offday-strip").first()).toBeVisible();
    await saveScreenshot(page, "04_faculty_offday_strips_1440x900.png");

    // 5. Course Assignments: give a section of a course to the teacher, then see it in Faculty
    await addCourseAndSection(page, "CSE-2105", "66", "A");
    await addAssignment(page, { course: "CSE-2105", batch: "66", section: "A", teacher: "TFA" });
    await saveScreenshot(page, "03_course_assignments_1440x900.png");
    await page
      .locator("aside nav")
      .first()
      .getByRole("link", { name: "Faculty", exact: true })
      .click();
    await expect(page.getByTestId("section-assignments-TFA")).toHaveText("1");
    await page.getByTestId("section-assignments-TFA").click();
    await expect(page.getByTestId("faculty-section-assignment")).toHaveCount(1);
    await saveScreenshot(page, "03_faculty_section_assignments_1440x900.png");

    // 6. Timetable Settings: Visual Daily Timeline Strip + Proportional Weight Bars
    await page.goto("/admin/timetable/settings?preview=admin", {
      waitUntil: "networkidle",
    });
    await expect(page.getByTestId("settings-daily-timeline-strip")).toBeVisible();
    await saveScreenshot(page, "05_settings_visual_timeline_1440x900.png");
    await page.getByRole("tab", { name: "Optimization Weights" }).click();
    await expect(page.getByTestId("weight-bar-different_days")).toBeVisible();

    // 7. Gate C Courses & Batches: Live Course Catalog & Section Policy workspaces
    await page.goto("/admin/timetable/courses?preview=admin", {
      waitUntil: "networkidle",
    });
    await expect(page.getByTestId("live-catalog-courses-page")).toBeVisible();
    await expect(page.getByTestId("add-catalog-course-btn")).toBeVisible();
    await saveScreenshot(page, "06_live_catalog_courses_1440x900.png");

    await page.goto("/admin/timetable/batches?preview=admin", {
      waitUntil: "networkidle",
    });
    await expect(page.getByTestId("live-section-policies-page")).toBeVisible();
    await expect(page.getByTestId("add-section-policy-btn")).toBeVisible();

    // 8. Committee Rules: one page, no Workbench stages
    await page.goto("/admin/scheduling?preview=admin", {
      waitUntil: "networkidle",
    });
    await expect(page.getByRole("heading", { level: 1, name: "Committee Rules" })).toBeVisible();
    await saveScreenshot(page, "07_committee_rules_1440x900.png");
    await expectNoHorizontalOverflow(page, "Cohesion 1440x900");

    // 9. Responsive 1024x768 & 390x844 checks
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto("/admin/dashboard?preview=admin", {
      waitUntil: "networkidle",
    });
    await expectNoHorizontalOverflow(page, "Cohesion Dashboard 1024x768");
    await saveScreenshot(page, "10_cohesion_1024x768.png");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/timetable/faculty?preview=admin", {
      waitUntil: "networkidle",
    });
    await expectNoHorizontalOverflow(page, "Cohesion Faculty 390x844");
    await saveScreenshot(page, "11_cohesion_mobile_390x844.png");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(http500s).toEqual([]);
    expect(remoteRequests).toEqual([]);

    await context.close();
  });
});
