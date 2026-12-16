import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDomain, type RuleDomainPrefix } from "@/core/rules/ruleRegistry";
import { PolicyStudioStage } from "@/features/scheduling/components/PolicyStudioStage";

vi.mock("@/features/scheduling/services/policySnapshotService", async (load) => ({
  ...(await load<
    typeof import("@/features/scheduling/services/policySnapshotService")
  >()),
  readActivePolicySnapshot: vi.fn(async () => null),
}));
vi.mock("@/features/admin/services/batchesService", async (load) => ({
  ...(await load<typeof import("@/features/admin/services/batchesService")>()),
  fetchSectionPolicies: vi.fn(async () => []),
}));
vi.mock("@/features/admin/services/coursesService", async (load) => ({
  ...(await load<typeof import("@/features/admin/services/coursesService")>()),
  fetchCatalogCourses: vi.fn(async () => []),
}));

afterEach(cleanup);

function renderStage(mode: "live" | "preview") {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <PolicyStudioStage
          mode={mode}
          gateC={{ unlocked: mode === "live" } as never}
          revision={null as never}
          onJumpToStage={() => {}}
        />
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

describe("Policy Studio rule domains", () => {
  it("keeps every live control, each in the card of its own domain", async () => {
    renderStage("live");
    await screen.findByTestId("policy-domain-CAL");
    expect(cardOrder()).toEqual(["CAL", "SEC", "FAC", "CRS", "RM"]);
    expectOwnRulesOnly();

    const inCard = (prefix: string) =>
      within(screen.getByTestId(`policy-domain-${prefix}`));
    inCard("CAL").getByRole("group", { name: "Daily slot count" });
    inCard("CAL").getByLabelText("Online Slot");
    inCard("SEC").getByLabelText("Default Consecutive Section Weekend");
    inCard("SEC").getByLabelText(/Batch Max Off-Day Spread/);
    inCard("SEC").getByLabelText(/Max Consecutive Section Gap/);
    inCard("FAC").getByTestId("auto-resolve-off-days-switch");
    inCard("FAC").getByLabelText("Faculty Preference Weight");
    inCard("FAC").getByLabelText(/SUST Adjunct Max Gap/);
    inCard("CRS").getByTestId("allow-sessional-across-break-switch");
    inCard("RM").getByLabelText("Bound Physics Lab Course Codes");
    screen.getByRole("button", { name: /Proceed to Server Preflight/ });
  });

  it("groups all 16 preview rules by domain and leaves empty domains out", () => {
    renderStage("preview");
    expect(cardOrder()).toEqual(["CAL", "SEC", "FAC", "CRS", "RM", "GOV"]);
    expectOwnRulesOnly();
    expect(screen.getAllByTestId(/^policy-row-/)).toHaveLength(16);
  });
});
