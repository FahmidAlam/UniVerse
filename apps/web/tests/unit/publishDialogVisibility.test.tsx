import fs from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { UploadRoutineTab } from "@/features/routine/components/UploadRoutineTab";

vi.mock("sonner", () => ({
  Toaster: () => null,
  toast: {
    dismiss: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({
    status: "authenticated",
    isDevPreview: true,
    profile: {
      id: "admin-1",
      name: "Committee Chair",
      email: "committee.cse@lus.ac.bd",
      role: "admin",
    },
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

function renderUploadTab() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/admin/routine?tab=upload"]}>
          <Routes>
            <Route path="/admin/routine" element={<UploadRoutineTab />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Dialog & Publish confirmation visibility invariants", () => {
  it("renders bare DialogContent portaled to document.body with centered fixed positioning above overlay", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Bare Modal Title</DialogTitle>
          <DialogDescription>Bare modal description</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toContain("fixed");
    expect(dialog.className).toContain("left-1/2");
    expect(dialog.className).toContain("top-1/2");
    expect(dialog.className).toContain("-translate-x-1/2");
    expect(dialog.className).toContain("-translate-y-1/2");
    expect(dialog.className).toContain("z-[61]");
    expect(dialog.className).toContain("max-h-[85vh]");
    expect(dialog.className).toContain("overflow-y-auto");
    expect(dialog.className).toContain("opacity-100");
    expect(dialog.className).toContain("ledger-popover");

    const overlay = document.body.querySelector('div[data-state="open"].fixed.inset-0');
    expect(overlay).toBeTruthy();
    expect(overlay?.className).toContain("z-[60]");
  });

  it("preserves explicit drawer positioning without injecting center transforms", () => {
    render(
      <Dialog open>
        <DialogContent className="fixed inset-y-0 right-0 w-full max-w-[420px]">
          <DialogTitle>Side Drawer</DialogTitle>
          <DialogDescription>Drawer body</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("fixed");
    expect(dialog.className).toContain("inset-y-0");
    expect(dialog.className).toContain("right-0");
    expect(dialog.className).toContain("z-[61]");
    expect(dialog.className).toContain("opacity-100");
    expect(dialog.className).not.toContain("left-1/2");
    expect(dialog.className).not.toContain("top-1/2");
    expect(dialog.className).not.toContain("-translate-x-1/2");
    expect(dialog.className).not.toContain("-translate-y-1/2");
  });

  it("renders ConfirmDialog with centered fixed z-[61] and viewport scroll safety", () => {
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Confirm Action"
        description="Please confirm."
        onConfirm={() => {}}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toContain("fixed");
    expect(dialog.className).toContain("left-1/2");
    expect(dialog.className).toContain("top-1/2");
    expect(dialog.className).toContain("z-[61]");
    expect(dialog.className).toContain("max-h-[85vh]");
    expect(dialog.className).toContain("overflow-y-auto");
    expect(dialog.className).toContain("opacity-100");
  });

  it("opens visible Publish Confirmation modal from UploadRoutineTab with Cancel and HoldToConfirmButton", async () => {
    renderUploadTab();

    const input = screen.getByTestId("upload-routine-file-input") as HTMLInputElement;
    const validFile = new File(["PK\x03\x04valid"], "Fall_2026_Final.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(input, { target: { files: [validFile] } });
    fireEvent.click(screen.getByTestId("parse-workbook-btn"));

    await screen.findByTestId("upload-parsed-summary");
    const publishBtn = (await screen.findByTestId(
      "upload-publish-btn",
    )) as HTMLButtonElement;
    await waitFor(() => {
      const emptyBaselineCheckbox = screen.queryByTestId(
        "upload-empty-baseline-confirm",
      ) as HTMLInputElement | null;
      if (emptyBaselineCheckbox && !emptyBaselineCheckbox.checked) {
        fireEvent.click(emptyBaselineCheckbox);
      }
      expect(publishBtn.disabled).toBe(false);
    });

    fireEvent.click(publishBtn);

    const dialog = await screen.findByRole("dialog");
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toContain("fixed");
    expect(dialog.className).toContain("left-1/2");
    expect(dialog.className).toContain("top-1/2");
    expect(dialog.className).toContain("-translate-x-1/2");
    expect(dialog.className).toContain("-translate-y-1/2");
    expect(dialog.className).toContain("z-[61]");
    expect(dialog.className).toContain("max-h-[85vh]");
    expect(dialog.className).toContain("overflow-y-auto");
    expect(dialog.className).toContain("opacity-100");

    expect(screen.getByText("Confirm Atomic Routine Publication")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByTestId("upload-confirm-publish-btn")).toBeTruthy();
  });

  it("does not rely on uncompiled animate-in/fade-in/zoom-in utility classes in Dialog.tsx", () => {
    const dialogSource = fs.readFileSync(
      path.resolve(__dirname, "../../src/components/ui/Dialog.tsx"),
      "utf8",
    );
    expect(dialogSource).not.toMatch(/\b(?:animate-in|fade-in-0|zoom-in-95|animate-out|fade-out-0|zoom-out-95)\b/);
  });
});
