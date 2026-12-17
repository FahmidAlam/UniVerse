import { expect, type Page } from "@playwright/test";

const HEADER =
  "Batch,Section,Course Code,Course Title,Credit,Prerequisite,Conducting Dept,No. of Students,Teacher";

const openPage = (page: Page, name: string) =>
  page.locator("aside nav").first().getByRole("link", { name, exact: true }).click();

/** The saved record stays open beside the list. Its panel covers the menu until it is closed. */
async function closeRecord(page: Page) {
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.locator("aside nav").first().getByRole("link").first()).toBeVisible({
      timeout: 500,
    });
  }).toPass();
}

/** Adds the course and the section that an assignment can be made for. */
export async function addCourseAndSection(page: Page, code: string, batch: string, section: string) {
  await openPage(page, "Courses");
  await page.getByTestId("add-catalog-course-btn").click();
  await page.fill("#course-code", code);
  await page.fill("#course-title", `Title of ${code}`);
  await page.getByRole("button", { name: "Create Course" }).click();
  await expect(page.locator("table").getByText(code, { exact: true })).toBeVisible();
  await closeRecord(page);

  await addSection(page, batch, section);
}

/** Adds a section on the Batches & Sections page. */
export async function addSection(page: Page, batch: string, section: string) {
  await openPage(page, "Batches & Sections");
  await page.getByTestId("add-section-policy-btn").click();
  await page.fill("#section-batch", batch);
  await page.fill("#section-code", section);
  await page.getByRole("button", { name: "Create Section" }).click();
  await closeRecord(page);
}

/** Imports a distribution file on the Course Assignments page and saves it. */
export async function importAssignments(page: Page, lines: string[]) {
  await openPage(page, "Course Assignments");
  await page.getByTestId("distribution-board-file-input").setInputFiles({
    name: "Distribution.csv",
    mimeType: "text/csv",
    buffer: Buffer.from([HEADER, ...lines].join("\n")),
  });
  await page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog"))
    .getByRole("button", { name: /^(Save|Replace) Assignments$/ })
    .click();
  await expect(page.getByTestId("course-assignments-table")).toBeVisible();
}

/** Adds one assignment in the app and saves it. */
export async function addAssignment(
  page: Page,
  { course, batch, section, teacher }: Record<"course" | "batch" | "section" | "teacher", string>,
) {
  await openPage(page, "Course Assignments");
  await page.getByRole("button", { name: "Add Assignment" }).click();
  const dialog = page.getByTestId("add-assignment-dialog");
  await dialog.getByLabel("Course").selectOption(course);
  await dialog.getByLabel("Batch").selectOption(batch);
  await dialog.getByLabel(section, { exact: true }).check();
  await dialog.getByLabel("Teacher").selectOption(teacher);
  await dialog.getByRole("button", { name: "Add Assignment" }).click();
  await page.getByRole("button", { name: "Save Assignments" }).click();
  await expect(page.getByTestId("sticky-dirty-bar")).toHaveCount(0);
}
