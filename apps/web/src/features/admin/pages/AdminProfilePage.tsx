import { zodResolver } from "@hookform/resolvers/zod";
import {
  CheckCircle,
  Key,
  Palette,
  SignOut,
  UserCircle,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { ActionCopyButton } from "@/components/ui/ActionSwapCascade";
import {
  LedgerErrorRecovery,
  LedgerTableSkeleton,
} from "@/components/ui/AsyncStates";
import { Button } from "@/components/ui/Button";
import { StatefulButton, type StatefulButtonState } from "@/components/ui/StatefulButton";
import { StickyDirtyBar } from "@/components/ui/StickyDirtyBar";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import {
  FACULTY_DESIGNATIONS,
  INSTITUTIONAL_DEPARTMENTS,
} from "@/features/admin/services/facultyService";
import {
  fetchOwnProfile,
  requestOwnPasswordReset,
  updateOwnProfile,
} from "@/features/admin/services/profileService";
import { useAuth } from "@/features/auth/AuthProvider";
import { ThemeSwitcher } from "@/shared/theme/ThemeSwitcher";

const profileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters.")
    .max(120),
  department: z.string().trim().max(40).optional(),
  designation: z.string().trim().max(60).optional(),
  teacher_code: z.string().trim().max(24).optional(),
});

type ProfileFormValues = z.infer<typeof profileSchema>;

function getInitials(name: string | null | undefined, email: string): string {
  const src = (name && name.trim()) || email;
  const parts = src
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "AD";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
}

/**
 * Bounded 3-Zone Administrator Profile (`max-width: 820px`):
 * Zone 1: Identity Header Card (monogram, role dot-pill, copyable email)
 * Zone 2: Academic Details Form (strictly { name, department, designation, teacher_code })
 * Zone 3: Appearance & Account Security (ThemeSwitcher, password reset cooldown, sign out)
 */
export function AdminProfilePage() {
  const { isDevPreview, profile: authProfile, refreshProfile, signOut } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [saveState, setSaveState] = useState<StatefulButtonState>("idle");
  const [resetCooldownSec, setResetCooldownSec] = useState(0);

  useEffect(() => {
    if (resetCooldownSec <= 0) return;
    const id = window.setInterval(() => {
      setResetCooldownSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resetCooldownSec]);

  const {
    data: record,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["admin-own-profile", authProfile?.id ?? "preview", isDevPreview],
    queryFn: () => fetchOwnProfile(authProfile?.id ?? null, isDevPreview),
    retry: false,
  });

  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      name: "",
      department: "CSE",
      designation: "",
      teacher_code: "",
    },
  });

  useEffect(() => {
    if (record) {
      form.reset({
        name: record.name ?? "",
        department: record.department ?? "CSE",
        designation: record.designation ?? "",
        teacher_code: record.teacher_code ?? "",
      });
    }
  }, [record, form]);

  const saveMutation = useMutation({
    mutationFn: (values: ProfileFormValues) => {
      setSaveState("loading");
      return updateOwnProfile(
        authProfile?.id ?? null,
        {
          name: values.name,
          department: values.department,
          designation: values.designation,
          teacher_code: values.teacher_code,
        },
        isDevPreview,
      );
    },
    onSuccess: async (updated) => {
      setSaveState("success");
      void queryClient.invalidateQueries({ queryKey: ["admin-own-profile"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-users-directory"],
      });
      await refreshProfile();
      form.reset({
        name: updated.name ?? "",
        department: updated.department ?? "",
        designation: updated.designation ?? "",
        teacher_code: updated.teacher_code ?? "",
      });
      toast.success("Updated administrator profile");
      window.setTimeout(() => setSaveState("idle"), 1500);
    },
    onError: (err) => {
      setSaveState("error");
      toast.error("Could not update profile", {
        description:
          err instanceof Error ? err.message : "Database update failed.",
      });
    },
  });

  const resetPwdMutation = useMutation({
    mutationFn: () => {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "http://localhost";
      return requestOwnPasswordReset(
        record?.email ?? authProfile?.email ?? "",
        origin,
        isDevPreview,
      );
    },
    onSuccess: () => {
      setResetCooldownSec(60);
      toast.success("Password recovery email requested", {
        description:
          "Check your institutional inbox for the recovery link.",
      });
    },
    onError: (err) => {
      toast.error("Could not send password recovery link", {
        description:
          err instanceof Error ? err.message : "Auth service failed.",
      });
    },
  });

  return (
    <div className="mx-auto max-w-[820px] space-y-5">
      <AdminPageHeader
        title="Administrator Profile"
        subtitle="Inspect your institutional role credentials and update permitted departmental metadata."
      />

      {isLoading || !record ? (
        <LedgerTableSkeleton rows={4} label="Loading administrator profile" />
      ) : isError ? (
        <LedgerErrorRecovery
          title="Could not load administrator profile"
          message={
            error instanceof Error ? error.message : "Supabase query failed."
          }
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="space-y-5">
          {/* Zone 1 — Identity Header Card */}
          <section
            aria-label="Administrator identity"
            data-testid="profile-zone-identity"
            className="ledger-card flex flex-wrap items-center justify-between gap-4 p-5"
          >
            <div className="flex min-w-0 items-center gap-4">
              {/* Architectural Typographic Monogram */}
              <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-[var(--r-card)] border border-[var(--border-strong)] bg-[var(--bg-raised)] font-mono-tabular text-[18px] font-semibold text-[var(--ink-hero)] shadow-[var(--highlight-top)]">
                <span>{getInitials(record.name, record.email)}</span>
                <span
                  aria-hidden="true"
                  className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--accent-brand)]"
                />
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink-hero)]">
                    {record.name || "Administrator"}
                  </h2>
                  <span className="inline-flex items-center gap-1.5 rounded-[var(--r-pill)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink-primary)]">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-[var(--sem-lab-bar)]"
                    />
                    <span>Administrator</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-tabular truncate text-[12.5px] text-[var(--ink-secondary)]">
                    {record.email}
                  </span>
                  <ActionCopyButton
                    value={record.email}
                    idleLabel="Copy"
                    copiedLabel="Copied"
                    ariaLabel={`Copy email ${record.email}`}
                  />
                </div>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <div className="text-[11px] font-medium text-[var(--ink-muted)] uppercase tracking-[0.04em]">
                Member Since
              </div>
              <div className="font-mono-tabular mt-0.5 text-[13px] font-medium text-[var(--ink-primary)]">
                {new Date(record.created_at).toLocaleDateString()}
              </div>
            </div>
          </section>

          {/* Zone 2 — Academic Details Form (Strictly excludes avatar upload F-30 & role mutation) */}
          <form
            id="own-profile-form"
            data-testid="profile-zone-details"
            onSubmit={form.handleSubmit((vals) => saveMutation.mutate(vals))}
            className="ledger-card space-y-4 p-5"
            noValidate
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--ink-primary)]">
                <UserCircle size={18} aria-hidden="true" />
                <span>Departmental Profile Details</span>
              </div>
              <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
                Self-editable fields
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="prof-name"
                  className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-primary)]"
                >
                  Full Name
                </label>
                <input
                  id="prof-name"
                  type="text"
                  {...form.register("name")}
                  className="h-[40px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px]"
                />
                {form.formState.errors.name && (
                  <p className="mt-1 text-[12px] text-[var(--sem-conflict-ink)]">
                    {form.formState.errors.name.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="prof-dept"
                  className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-primary)]"
                >
                  Department
                </label>
                <input
                  id="prof-dept"
                  list="prof-dept-list"
                  {...form.register("department")}
                  className="h-[40px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px]"
                />
                <datalist id="prof-dept-list">
                  {INSTITUTIONAL_DEPARTMENTS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>

              <div>
                <label
                  htmlFor="prof-designation"
                  className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-primary)]"
                >
                  Designation
                </label>
                <input
                  id="prof-designation"
                  list="prof-designation-list"
                  {...form.register("designation")}
                  className="h-[40px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px]"
                />
                <datalist id="prof-designation-list">
                  {FACULTY_DESIGNATIONS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>

              <div>
                <label
                  htmlFor="prof-code"
                  className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-primary)]"
                >
                  Committee / Teacher Code
                </label>
                <input
                  id="prof-code"
                  type="text"
                  {...form.register("teacher_code")}
                  className="font-mono-tabular h-[40px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] uppercase"
                />
              </div>
            </div>

            <StickyDirtyBar
              docked
              isDirty={form.formState.isDirty}
              isSaving={saveMutation.isPending}
              saveState={saveState}
              message="Unsaved profile edits"
              saveLabel="Save Profile"
              formId="own-profile-form"
              onDiscard={() => {
                setSaveState("idle");
                form.reset({
                  name: record.name ?? "",
                  department: record.department ?? "",
                  designation: record.designation ?? "",
                  teacher_code: record.teacher_code ?? "",
                });
              }}
            />
          </form>

          {/* Zone 3 — Appearance & Account Security */}
          <section
            aria-label="Appearance and account security"
            data-testid="profile-zone-security"
            className="ledger-card divide-y divide-[var(--border-subtle)] overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div className="flex items-start gap-2.5">
                <Palette
                  size={18}
                  className="mt-0.5 shrink-0 text-[var(--accent-brand)]"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
                    Console Appearance
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                    Switch between Crisp Daylight Light, X-Grade Carbon Obsidian
                    Dark, or system preference.
                  </p>
                </div>
              </div>
              <ThemeSwitcher variant="segmented" includeSystem />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div className="flex items-start gap-2.5">
                <Key
                  size={18}
                  className="mt-0.5 shrink-0 text-[var(--ink-secondary)]"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
                    Password Recovery
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                    {resetCooldownSec > 0
                      ? `Recovery link sent to ${record.email}. Retry available in ${resetCooldownSec}s.`
                      : "Send a password reset link to your institutional email address."}
                  </p>
                </div>
              </div>
              <StatefulButton
                variant="secondary"
                size="md"
                state={
                  resetPwdMutation.isPending
                    ? "loading"
                    : resetCooldownSec > 0
                      ? "success"
                      : resetPwdMutation.isError
                        ? "error"
                        : "idle"
                }
                loadingText="Sending..."
                successText={`Sent (${resetCooldownSec}s)`}
                errorText="Retry"
                idleIcon={<Key size={15} aria-hidden="true" />}
                disabled={
                  resetPwdMutation.isPending ||
                  resetCooldownSec > 0 ||
                  !record.email
                }
                onClick={() => resetPwdMutation.mutate()}
              >
                Reset Password
              </StatefulButton>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-surface)] px-5 py-4">
              <div className="flex items-center gap-2 text-[12.5px] text-[var(--ink-secondary)]">
                <CheckCircle
                  size={15}
                  weight="fill"
                  className="text-[var(--sem-lab-bar)]"
                  aria-hidden="true"
                />
                <span>
                  {isDevPreview
                    ? "Local preview session (zero database writes)"
                    : "Authenticated administrator session"}
                </span>
              </div>
              <Button
                variant="ghost"
                size="md"
                onClick={() => {
                  void signOut().then(() => navigate("/", { replace: true }));
                }}
                className="text-[var(--sem-conflict-ink)] hover:bg-[var(--sem-conflict-bg)]"
              >
                <SignOut size={15} aria-hidden="true" />
                <span>{isDevPreview ? "Exit Preview" : "Sign Out"}</span>
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
