import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ManageUsersPage } from "@/features/admin/pages/ManageUsersPage";
import { fetchJobResult } from "@/features/routine/services/timetableEngineService";

const mockDeleteWhitelist = vi.fn().mockResolvedValue(undefined);

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({
    isDevPreview: true,
    profile: {
      id: "admin-1",
      email: "admin@lus.ac.bd",
      name: "Admin Lead",
      role: "admin",
      designation: "Committee Chair",
    },
    signOut: vi.fn(),
  }),
}));

vi.mock("@/features/admin/services/usersService", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/admin/services/usersService")>();
  return {
    ...actual,
    fetchAllProfiles: vi.fn().mockResolvedValue([
      {
        id: "admin-1",
        email: "admin@lus.ac.bd",
        name: "Admin Lead",
        role: "admin",
        designation: "Committee Chair",
        created_at: "2026-11-01T00:00:00Z",
      },
    ]),
    fetchWhitelistEntries: vi.fn().mockResolvedValue([
      {
        email: "stage-teacher@example.com",
        role: "teacher",
        name: "Stage Teacher",
        designation: "Lecturer",
        created_at: "2026-11-01T00:00:00Z",
      },
    ]),
    deleteWhitelistEntries: (...args: unknown[]) => mockDeleteWhitelist(...args),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  mockDeleteWhitelist.mockClear();
});

describe("Consolidated Staging Bug Fixes & Phase 4B Cohesion", () => {
  it("parses live-shaped Render /api/timetable/result/{job_id} response WITHOUT source_contract AND validates source_contract when present", async () => {
    const liveTrack1Payload = {
      job_id: "0e3e83be2545",
      rows: [
        {
          id: "r1",
          day: "Sunday",
          period: 1,
          time_start: "08:50:00",
          time_end: "10:05:00",
          subject: "Structured Programming",
          subject_code: "CSE-1101",
          teacher_code: "TFA",
          room: "RAB-301",
          batch: "58",
          section: "B+C",
          semester: 1,
          is_active: true,
          is_service: false,
        },
      ],
      service_rows: [],
      stats: { status: "OPTIMAL", solve_ms: 120, meetings: 4 },
      validation: { ok: true, teacher_clashes: 0 },
      report: {
        cohorts: ["58-B+C"],
        meta: {},
        excluded: [],
        warnings: [],
        offerings: [],
      },
      has_workbook: true,
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(liveTrack1Payload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...liveTrack1Payload,
            source_contract: {
              source_sha256: "abc123",
              revision: 4,
              invalidated_artifacts: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...liveTrack1Payload,
            source_contract: { bad_field: true },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const resWithout = await fetchJobResult("0e3e83be2545");
    expect(resWithout.job_id).toBe("0e3e83be2545");
    expect(resWithout.source_contract).toBeUndefined();

    const resWith = await fetchJobResult("0e3e83be2545");
    expect(resWith.source_contract?.revision).toBe(4);

    await expect(fetchJobResult("0e3e83be2545")).rejects.toThrow(
      /schema mismatch/i,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
  it("verifies single-row whitelist delete invokes delete mutation through ConfirmDialog", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <MemoryRouter>
            <ManageUsersPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    const whitelistTab = await screen.findByRole("tab", {
      name: /Whitelists & Invites/i,
    });
    fireEvent.click(whitelistTab);

    const deleteBtn = await screen.findByRole("button", {
      name: "Delete whitelist stage-teacher@example.com",
    });
    fireEvent.click(deleteBtn);

    const confirmBtn = await screen.findByRole("button", {
      name: "Remove Entries",
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockDeleteWhitelist).toHaveBeenCalledTimes(1);
    });
    expect(mockDeleteWhitelist.mock.calls[0]?.[0]).toEqual([
      "stage-teacher@example.com",
    ]);
  });
});
