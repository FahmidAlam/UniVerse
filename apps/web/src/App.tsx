import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { AdminShell } from "@/features/admin/AdminShell";
import { AdminDashboardPage } from "@/features/admin/pages/AdminDashboardPage";
import { AdminProfilePage } from "@/features/admin/pages/AdminProfilePage";
import { CampusBroadcastPage } from "@/features/admin/pages/CampusBroadcastPage";
import { ManageCourseAssignmentsPage } from "@/features/admin/pages/ManageCourseAssignmentsPage";
import { ManageFacultyPage } from "@/features/admin/pages/ManageFacultyPage";
import { ManageResourcesPage } from "@/features/admin/pages/ManageResourcesPage";
import { ManageRoomsPage } from "@/features/admin/pages/ManageRoomsPage";
import { ManageUsersPage } from "@/features/admin/pages/ManageUsersPage";
import { StagedBatchesReferencePage } from "@/features/admin/pages/StagedBatchesReferencePage";
import { StagedCoursesReferencePage } from "@/features/admin/pages/StagedCoursesReferencePage";
import { TimetableSettingsPage } from "@/features/admin/pages/TimetableSettingsPage";
import { AdminRoutinePage } from "@/features/routine/pages/AdminRoutinePage";
import { TimetableGridPage } from "@/features/routine/pages/TimetableGridPage";
import { CommitteeRulesPage } from "@/features/scheduling/pages/CommitteeRulesPage";
import { AuthProvider, useAuth } from "@/features/auth/AuthProvider";
import { PublicAuthLayout } from "@/features/auth/PublicAuthLayout";
import { AccessRequiredPage } from "@/features/auth/pages/AccessRequiredPage";
import { ForgotPasswordPage } from "@/features/auth/pages/ForgotPasswordPage";
import { LandingPage } from "@/features/auth/pages/LandingPage";
import { LoginPage } from "@/features/auth/pages/LoginPage";
import { ResetPasswordPage } from "@/features/auth/pages/ResetPasswordPage";
import { ThemeProvider, useTheme } from "@/shared/theme/ThemeProvider";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    },
  },
});

function AdminRouteGuard() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--bg-surface)] text-[13px] text-[var(--ink-secondary)]">
        Verifying administrator session...
      </div>
    );
  }
  if (status === "passwordRecovery") {
    return <Navigate to="/reset-password" replace />;
  }
  if (status === "accessDenied") {
    return <Navigate to="/access-required" replace />;
  }
  if (status !== "authenticated") {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return <Outlet />;
}

function PublicRouteGuard() {
  const { status, isCompletingOAuth, hasPendingAuthError } = useAuth();
  const location = useLocation();

  if (isCompletingOAuth) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--bg-surface)] text-[13px] text-[var(--ink-secondary)]">
        Completing Google sign-in...
      </div>
    );
  }
  if (status === "passwordRecovery" && location.pathname !== "/reset-password") {
    return <Navigate to="/reset-password" replace />;
  }
  if (status === "accessDenied" && location.pathname !== "/access-required") {
    return <Navigate to="/access-required" replace />;
  }
  if (
    hasPendingAuthError &&
    status === "unauthenticated" &&
    location.pathname === "/"
  ) {
    return <Navigate to="/login" replace />;
  }
  if (
    status === "authenticated" &&
    (location.pathname === "/" ||
      location.pathname === "/login" ||
      location.pathname === "/forgot-password" ||
      location.pathname === "/access-required")
  ) {
    return <Navigate to="/admin/dashboard" replace />;
  }
  return <PublicAuthLayout />;
}

/** Where the former Workbench stages went. `policy` is the Committee Rules page itself. */
const FORMER_STAGES: Record<string, string> = {
  distribution: "/admin/timetable/course-assignments",
  readiness: "/admin/routine?tab=generate",
  generate: "/admin/routine?tab=generate",
  review: "/admin/routine?tab=manage",
};

export function CommitteeRulesRoute() {
  const stage = new URLSearchParams(useLocation().search).get("stage");
  const moved = stage ? FORMER_STAGES[stage] : undefined;
  return moved ? <Navigate to={moved} replace /> : <CommitteeRulesPage />;
}

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  return (
    <Toaster
      theme={resolvedTheme}
      position="bottom-left"
      closeButton
      duration={3500}
      toastOptions={{
        style: {
          background: "var(--bg-elevated)",
          color: "var(--ink-primary)",
          border: "1px solid var(--border-subtle)",
          boxShadow: "var(--shadow-popover)",
          fontFamily: "var(--font-sans)",
        },
      }}
    />
  );
}

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <TooltipProvider delayDuration={400} skipDelayDuration={0}>
          <AuthProvider>
            <BrowserRouter>
              <Routes>
                <Route element={<PublicRouteGuard />}>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route
                    path="/forgot-password"
                    element={<ForgotPasswordPage />}
                  />
                  <Route
                    path="/reset-password"
                    element={<ResetPasswordPage />}
                  />
                  <Route
                    path="/access-required"
                    element={<AccessRequiredPage />}
                  />
                </Route>

                <Route element={<AdminRouteGuard />}>
                  <Route path="/admin" element={<AdminShell />}>
                    <Route
                      index
                      element={<Navigate to="/admin/dashboard" replace />}
                    />
                    <Route
                      path="dashboard"
                      element={<AdminDashboardPage />}
                    />
                    <Route
                      path="routine"
                      element={<AdminRoutinePage />}
                    />
                    <Route
                      path="timetable/grid"
                      element={<TimetableGridPage />}
                    />
                    <Route
                      path="scheduling"
                      element={<CommitteeRulesRoute />}
                    />
                    <Route
                      path="timetable/courses"
                      element={<StagedCoursesReferencePage />}
                    />
                    <Route
                      path="timetable/batches"
                      element={<StagedBatchesReferencePage />}
                    />
                    <Route
                      path="timetable/rooms"
                      element={<ManageRoomsPage />}
                    />
                    <Route
                      path="timetable/faculty"
                      element={<ManageFacultyPage />}
                    />
                    <Route
                      path="timetable/course-assignments"
                      element={<ManageCourseAssignmentsPage />}
                    />
                    <Route
                      path="timetable/settings"
                      element={<TimetableSettingsPage />}
                    />
                    <Route
                      path="settings"
                      element={
                        <Navigate to="/admin/timetable/settings" replace />
                      }
                    />
                    <Route path="users" element={<ManageUsersPage />} />
                    <Route
                      path="broadcast"
                      element={<CampusBroadcastPage />}
                    />
                    <Route
                      path="resources"
                      element={<ManageResourcesPage />}
                    />
                    <Route path="profile" element={<AdminProfilePage />} />
                  </Route>
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
            <ThemedToaster />
          </AuthProvider>
        </TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
    </ThemeProvider>
  );
}
