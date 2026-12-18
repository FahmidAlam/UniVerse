import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDomain, type RuleDomainPrefix } from "@/core/rules/ruleRegistry";
import { CommitteeRulesRoute } from "@/App";
import { CommitteeRulesPage } from "@/features/scheduling/pages/CommitteeRulesPage";
import { savePolicySnapshot } from "@/features/scheduling/services/policySnapshotService";

vi.mock("@/features/auth/AuthProvider", async (load) => ({
  ...(await load<typeof import("@/features/auth/AuthProvider")>()),
  useAuth: () => ({ status: "authenticated", isDevPreview: false, profile: null }),
}));

vi.mock("@/features/scheduling/services/policySnapshotService", async (load) => ({
  ...(await load<
    typeof import("@/features/scheduling/services/policySnapshotService")
  >()),
  readActivePolicySnapshot: vi.fn(async () => null),
  savePolicySnapshot: vi.fn(async () => null),
}));
vi.mock("@/features/admin/services/batchesService", async (load) => ({
  ...(await load<typeof import("@/features/admin/services/batchesService")>()),
  fetchSectionPolicies: vi.fn(async () => ({ live: true, sections: [] })),
}));
afterEach(cleanup);

function renderPage() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <CommitteeRulesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const cardOrder = () =>
  screen
    .getAllByTestId(/^policy-domain-/)
    .map((el) => el.dataset.testid!.replace("policy-domain-", ""));

function expectOwnRulesOnly() {
  for (const card of screen.getAllByTestId(/^policy-domain-/)) {
    const prefix = card.dataset.testid!.replace("policy-domain-", "");
    const ids = [...card.querySelectorAll<HTMLElement>("[data-rule-id]")].map(
      (el) => el.dataset.ruleId!,
    );
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(id.startsWith(`${prefix}-`)).toBe(true);
    expect(card.textContent).toContain(
      getDomain(prefix as RuleDomainPrefix).title,
    );
  }
}

describe("Committee Rules", () => {
  it("keeps every control in the card of its own domain, and nothing Settings or Courses owns", async () => {
    renderPage();
    await screen.findByTestId("policy-domain-CAL");
    expect(cardOrder()).toEqual(["CAL", "SEC", "FAC", "CRS"]);
    expectOwnRulesOnly();

    const inCard = (prefix: string) =>
      within(screen.getByTestId(`policy-domain-${prefix}`));
    expect(inCard("CAL").getByTestId("policy-online-state").textContent).toContain(
      "Change in Settings",
    );
    // The solver picks each section's days off, so no default is offered.
    expect(screen.queryByLabelText("Default Consecutive Section Weekend")).toBeNull();
    inCard("SEC").getByLabelText("Maximum total gaps between classes for a cohort");
    inCard("SEC").getByTestId("policy-two-class-days");
    inCard("SEC").getByLabelText(/Batch Max Off-Day Spread/);
    inCard("SEC").getByLabelText(/Longest wait in a row/);
    inCard("FAC").getByTestId("auto-resolve-off-days-switch");
    inCard("FAC").getByLabelText("Weight of Avoided Slots");
    inCard("FAC").getByLabelText(/Guest Teacher: Longest Wait/);
    inCard("CRS").getByTestId("allow-sessional-across-break-switch");
    expect(screen.queryByRole("group", { name: "Daily slot count" })).toBeNull();
    expect(screen.queryByLabelText(/Physics Lab Course/)).toBeNull();
  });

  it("never lets a section have more than five classes on Friday", async () => {
    renderPage();
    const most = (await screen.findByTestId("policy-domain-CAL")).querySelector<HTMLInputElement>(
      "#policy-friday-max",
    )!;
    expect(most.value).toBe("5");
    fireEvent.change(most, { target: { value: "7" } });
    expect(most.value).toBe("5");
    fireEvent.change(most, { target: { value: "4" } });
    expect(most.value).toBe("4");
    expect(screen.getByTestId("changed-rule-count").textContent).toContain("1 rule differs");
    fireEvent.click(screen.getByTestId("save-policy-snapshot-btn"));
    await vi.waitFor(() =>
      expect(savePolicySnapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          policyPayload: expect.objectContaining({ friday_max_classes: 4 }),
        }),
      ),
    );
  });

  it.each([
    ["distribution", "/admin/timetable/course-assignments"],
    ["readiness", "/admin/routine"],
    ["generate", "/admin/routine"],
  ])("sends an old link to the %s stage to the page that replaced it", (stage, path) => {
    const Echo = () => <p data-testid="at">{useLocation().pathname}</p>;
    render(
      <MemoryRouter initialEntries={[`/admin/scheduling?stage=${stage}`]}>
        <Routes>
          <Route path="/admin/scheduling" element={<CommitteeRulesRoute />} />
          <Route path="*" element={<Echo />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("at").textContent).toBe(path);
  });
});
