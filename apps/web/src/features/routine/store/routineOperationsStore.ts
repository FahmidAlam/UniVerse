import { create } from "zustand";
import type { GenerationProfileV1 } from "@/features/routine/services/generationProfile";
import type { EngineErrorKind } from "@/features/routine/services/timetableEngineService";
import type {
  EngineConfigPayload,
  EngineJobState,
  EngineResultResponse,
  PublishPipelineResult,
  RoutineDataSource,
  RoutineMatrixLens,
  RoutineMatrixViewMode,
  SolverOutcomeDiagnostics,
  SolverProgressDetail,
} from "@/features/routine/types";

/** Kept in localStorage, so closing the tab does not lose a running routine. */
export const ACTIVE_JOB_KEY = "universe-active-solver-job";

function jobStorage(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readSessionJobId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = jobStorage()?.getItem(ACTIVE_JOB_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function persistSessionJobId(jobId: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (jobId) {
      jobStorage()?.setItem(ACTIVE_JOB_KEY, jobId);
    } else {
      jobStorage()?.removeItem(ACTIVE_JOB_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

const JOB_CONFIG_KEY = "universe-active-solver-config";

/** The settings a running routine was started with. Only this tab keeps them. */
export function persistJobConfig(jobId: string, config: unknown): void {
  try {
    window.sessionStorage.setItem(JOB_CONFIG_KEY, JSON.stringify({ jobId, config }));
  } catch {
    // Without them, reconnecting says that today's settings are shown.
  }
}

export function readJobConfig(jobId: string): Record<string, unknown> | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(JOB_CONFIG_KEY) ?? "null") as {
      jobId?: string;
      config?: Record<string, unknown>;
    } | null;
    return kept?.jobId === jobId && kept.config ? kept.config : null;
  } catch {
    return null;
  }
}

export function getInitialMatrixViewMode(): RoutineMatrixViewMode {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(max-width: 767px)").matches ? "list" : "matrix";
  }
  return "matrix";
}

export type SolverRunPhase = "idle" | "submitting" | "polling" | "done" | "error";

interface RoutineOperationsState {
  // Workbook & optional rehearsal profile
  generateInputMode: "sheet" | "upload";
  selectedWorkbookName: string | null;
  selectedWorkbookSize: number | null;
  selectedWorkbookBytes: Uint8Array | null;
  selectedWorkbookFile: File | null;
  loadedProfile: GenerationProfileV1 | null;
  profileError: string | null;

  // Active solver job & polling state (persisted across tab switches & /admin/timetable/grid)
  jobId: string | null;
  solverPhase: SolverRunPhase;
  activeJobState: EngineJobState | null;
  progress: number;
  progressDetail: SolverProgressDetail | null;
  startedAtMs: number | null;
  elapsedMs: number;
  isRateLimitedBackoff: boolean;
  reconnectingInfo: {
    attempt: number;
    maxAttempts: number;
    reason?: string;
  } | null;
  errorKind: EngineErrorKind | "validation" | null;
  errorMessage: string | null;
  solverDiagnostics: SolverOutcomeDiagnostics | null;
  /** The stopped routine can be continued from its last finished step. */
  canResume: boolean;
  resumeCount: number;
  /** The engine saved the input, so this run survives a restart of the server. */
  survivesRestart: boolean;

  // Candidate results
  candidateResult: EngineResultResponse | null;
  candidateWorkbookBlob: Blob | null;
  candidateConfigSnapshot: EngineConfigPayload | Record<string, unknown> | null;
  candidateSemesterLabel: string | null;
  runWasPrivatePreview: boolean;
  publishResult: PublishPipelineResult | null;

  // Shared 2D Matrix view preferences
  lens: RoutineMatrixLens;
  viewMode: RoutineMatrixViewMode;
  viewModeManuallyChosen: boolean;
  selectedDay: string | null; // null = auto (Sunday if > 120 rows, else All Days)
  activeSource: RoutineDataSource;
  includeServiceCourses: boolean;

  // Actions
  setGenerateInputMode: (mode: "sheet" | "upload") => void;
  setWorkbook: (file: File, bytes: Uint8Array) => void;
  clearWorkbook: () => void;
  setLoadedProfile: (profile: GenerationProfileV1 | null, error: string | null) => void;
  setProfileError: (error: string | null) => void;
  startSubmitting: () => void;
  setPollingJob: (jobId: string, survivesRestart?: boolean) => void;
  updateJobProgress: (
    state: EngineJobState,
    progress: number,
    progressDetail?: SolverProgressDetail | null,
    resumeCount?: number,
  ) => void;
  setRateLimitedBackoff: (active: boolean) => void;
  setReconnectingInfo: (
    info: { attempt: number; maxAttempts: number; reason?: string } | null,
  ) => void;
  tickElapsed: () => void;
  completeSolve: (params: {
    result: EngineResultResponse;
    configSnapshot: EngineConfigPayload | Record<string, unknown>;
    semesterLabel: string | null;
    wasPrivatePreview: boolean;
  }) => void;
  failSolve: (
    kind: EngineErrorKind | "validation",
    message: string,
    diagnostics?: SolverOutcomeDiagnostics | null,
    canResume?: boolean,
  ) => void;
  setCandidateWorkbookBlob: (blob: Blob | null) => void;
  setPublishResult: (res: PublishPipelineResult | null) => void;
  resetSolveState: () => void;

  // Matrix actions
  setLens: (lens: RoutineMatrixLens) => void;
  setViewMode: (mode: RoutineMatrixViewMode, manual?: boolean) => void;
  setSelectedDay: (day: string | null) => void;
  setActiveSource: (source: RoutineDataSource) => void;
  setIncludeServiceCourses: (include: boolean) => void;
}

export const useRoutineOperationsStore = create<RoutineOperationsState>((set, get) => ({
  generateInputMode: "sheet",
  selectedWorkbookName: null,
  selectedWorkbookSize: null,
  selectedWorkbookBytes: null,
  selectedWorkbookFile: null,
  loadedProfile: null,
  profileError: null,

  jobId: null,
  solverPhase: "idle",
  activeJobState: null,
  progress: 0,
  progressDetail: null,
  startedAtMs: null,
  elapsedMs: 0,
  isRateLimitedBackoff: false,
  reconnectingInfo: null,
  errorKind: null,
  errorMessage: null,
  solverDiagnostics: null,
  canResume: false,
  resumeCount: 0,
  survivesRestart: false,

  candidateResult: null,
  candidateWorkbookBlob: null,
  candidateConfigSnapshot: null,
  candidateSemesterLabel: null,
  runWasPrivatePreview: false,
  publishResult: null,

  lens: "section",
  viewMode: getInitialMatrixViewMode(),
  viewModeManuallyChosen: false,
  selectedDay: null,
  activeSource: "live",
  includeServiceCourses: true,

  setGenerateInputMode: (mode) =>
    set((state) =>
      state.generateInputMode === mode
        ? state
        : {
            generateInputMode: mode,
            solverPhase: "idle",
            activeJobState: null,
            progress: 0,
            startedAtMs: null,
            elapsedMs: 0,
            jobId: null,
            errorKind: null,
            errorMessage: null,
            solverDiagnostics: null,
            canResume: false,
            candidateResult: null,
            candidateWorkbookBlob: null,
            candidateConfigSnapshot: null,
            candidateSemesterLabel: null,
            publishResult: null,
          },
    ),

  setWorkbook: (file, bytes) => {
    persistSessionJobId(null);
    set({
      selectedWorkbookName: file.name,
      selectedWorkbookSize: file.size,
      selectedWorkbookBytes: bytes,
      selectedWorkbookFile: file,
      jobId: null,
      solverPhase: "idle",
      activeJobState: null,
      progress: 0,
      progressDetail: null,
      startedAtMs: null,
      elapsedMs: 0,
      errorKind: null,
      errorMessage: null,
      solverDiagnostics: null,
      canResume: false,
      candidateResult: null,
      candidateWorkbookBlob: null,
      publishResult: null,
      activeSource: "live",
    });
  },

  clearWorkbook: () => {
    persistSessionJobId(null);
    set({
      selectedWorkbookName: null,
      selectedWorkbookSize: null,
      selectedWorkbookBytes: null,
      selectedWorkbookFile: null,
      jobId: null,
      solverPhase: "idle",
      activeJobState: null,
      progress: 0,
      progressDetail: null,
      startedAtMs: null,
      elapsedMs: 0,
      errorKind: null,
      errorMessage: null,
      solverDiagnostics: null,
      canResume: false,
      candidateResult: null,
      candidateWorkbookBlob: null,
      publishResult: null,
      activeSource: "live",
    });
  },

  setLoadedProfile: (profile, error) =>
    set({
      loadedProfile: profile,
      profileError: error,
      candidateResult: null,
      candidateWorkbookBlob: null,
      publishResult: null,
      solverPhase: "idle",
      errorKind: null,
      errorMessage: null,
      solverDiagnostics: null,
      canResume: false,
    }),

  setProfileError: (error) => set({ profileError: error }),

  startSubmitting: () => {
    persistSessionJobId(null);
    set({
      jobId: null,
      solverPhase: "submitting",
      activeJobState: "queued",
      progress: 0,
      resumeCount: 0,
      progressDetail: null,
      startedAtMs: Date.now(),
      elapsedMs: 0,
      isRateLimitedBackoff: false,
      reconnectingInfo: null,
      errorKind: null,
      errorMessage: null,
      solverDiagnostics: null,
      canResume: false,
      candidateResult: null,
      candidateWorkbookBlob: null,
      publishResult: null,
    });
  },

  setPollingJob: (jobId, survivesRestart = false) => {
    persistSessionJobId(jobId);
    const currentStart = get().startedAtMs;
    set({
      jobId,
      solverPhase: "polling",
      survivesRestart,
      activeJobState: get().activeJobState ?? "queued",
      startedAtMs: currentStart ?? Date.now(),
      reconnectingInfo: null,
      errorKind: null,
      errorMessage: null,
      solverDiagnostics: null,
      canResume: false,
    });
  },

  updateJobProgress: (state, progress, progressDetail, resumeCount) =>
    set((prev) => ({
      resumeCount: resumeCount ?? prev.resumeCount,
      activeJobState: state,
      progress,
      progressDetail:
        progressDetail !== undefined ? progressDetail : prev.progressDetail,
    })),

  setRateLimitedBackoff: (active) => set({ isRateLimitedBackoff: active }),

  setReconnectingInfo: (info) => set({ reconnectingInfo: info }),

  tickElapsed: () => {
    const { solverPhase, startedAtMs } = get();
    if (
      (solverPhase === "submitting" || solverPhase === "polling") &&
      startedAtMs !== null
    ) {
      set({ elapsedMs: Math.max(0, Date.now() - startedAtMs) });
    }
  },

  completeSolve: ({ result, configSnapshot, semesterLabel, wasPrivatePreview }) => {
    persistSessionJobId(null);
    const started = get().startedAtMs;
    set({
      solverPhase: "done",
      activeJobState: "done",
      progress: 1,
      progressDetail: null,
      isRateLimitedBackoff: false,
      reconnectingInfo: null,
      startedAtMs: null,
      elapsedMs: started !== null ? Math.max(0, Date.now() - started) : get().elapsedMs,
      candidateResult: result,
      candidateConfigSnapshot: configSnapshot,
      candidateSemesterLabel: semesterLabel,
      runWasPrivatePreview: wasPrivatePreview,
    });
  },

  failSolve: (kind, message, diagnostics = null, canResume = false) => {
    // Keep the stored jobId when the failure is a transient network/timeout drop
    // so the admin can click "Check Job Status" or reconnect after reload.
    const recoverable =
      canResume || kind === "network" || kind === "timeout" || kind === "http";
    if (!recoverable) {
      persistSessionJobId(null);
    }
    const started = get().startedAtMs;
    set({
      solverPhase: "error",
      activeJobState: "failed",
      progressDetail: null,
      errorKind: kind,
      errorMessage: message,
      solverDiagnostics: diagnostics,
      canResume,
      isRateLimitedBackoff: false,
      reconnectingInfo: null,
      startedAtMs: null,
      elapsedMs: started !== null ? Math.max(0, Date.now() - started) : get().elapsedMs,
    });
  },

  setCandidateWorkbookBlob: (blob) => set({ candidateWorkbookBlob: blob }),

  setPublishResult: (res) => set({ publishResult: res }),

  resetSolveState: () => {
    persistSessionJobId(null);
    set({
      jobId: null,
      solverPhase: "idle",
      activeJobState: null,
      progress: 0,
      progressDetail: null,
      startedAtMs: null,
      elapsedMs: 0,
      isRateLimitedBackoff: false,
      errorKind: null,
      errorMessage: null,
      solverDiagnostics: null,
      canResume: false,
    });
  },

  setLens: (lens) => set({ lens }),
  setViewMode: (viewMode, manual = true) =>
    set({
      viewMode,
      viewModeManuallyChosen: manual ? true : get().viewModeManuallyChosen,
    }),
  setSelectedDay: (selectedDay) => set({ selectedDay }),
  setActiveSource: (activeSource) => set({ activeSource }),
  setIncludeServiceCourses: (includeServiceCourses) =>
    set({ includeServiceCourses }),
}));
