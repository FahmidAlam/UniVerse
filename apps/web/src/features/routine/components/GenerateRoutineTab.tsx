import {
  ArrowRight,
  ArrowsClockwise,
  CaretDown,
  CaretRight,
  CircleNotch,
  DownloadSimple,
  FileCode,
  FileXls,
  GridFour,
  LockSimple,
  Play,
  UploadSimple,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { getRuleForViolationKey } from "@/core/rules/ruleRegistry";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";
import { HoldToConfirmButton } from "@/components/ui/HoldToConfirmButton";
import { celebrateMilestone } from "@/shared/lib/celebrateMilestone";
import { RulerSlider } from "@/components/ui/RulerSlider";
import { useAuth } from "@/features/auth/AuthProvider";
import { fetchCatalogCourses } from "@/features/admin/services/coursesService";
import { ImportAssignmentsDialog } from "@/features/admin/components/ImportAssignmentsDialog";
import {
  readAssignmentFile,
  type UploadedAssignments,
} from "@/features/admin/services/assignmentImport";
import { fetchSectionPolicies } from "@/features/admin/services/batchesService";
import { countAssignments } from "@/features/admin/services/courseAssignments";
import { saveAssignments } from "@/features/admin/services/saveAssignments";
import type { DistributionBoardRow } from "@/features/routine/services/workbookCourseScanner";
import {
  fetchDistributionBoardSnapshot,
} from "@/features/admin/services/courseAssignmentsService";
import { otherSemesterNote } from "@/features/admin/services/semesterReviewService";
import { fetchFaculty } from "@/features/admin/services/facultyService";
import { ReadyCheckPanel } from "@/features/routine/components/ReadyCheckPanel";
import { SemesterReviewCard } from "@/features/routine/components/SemesterReviewCard";
import { SolverExecutionConduit } from "@/features/routine/components/SolverExecutionConduit";
import { fetchBaselineConfigAndBuild } from "@/features/routine/services/buildEngineConfig";
import {
  OTHER_DEPARTMENTS_TITLE,
  otherDepartmentsStatus,
} from "@/features/routine/services/otherDepartments";
import {
  buildRoutineDraftPayload,
  parseGenerationProfile,
  verifyGenerationProfileSource,
} from "@/features/routine/services/generationProfile";
import {
  fetchRoutines,
  isRoutineTeacherCodesLive,
} from "@/features/routine/services/routineService";
import {
  checkReadiness,
  downloadJobWorkbook,
  EngineJobError,
  extractOutcomeDiagnostics,
  fetchJobResult,
  fingerprintInput,
  pollJobStatus,
  publishRoutinePipeline,
  resumeJob,
  retryRecordTimetableRun,
  runResilientJobPolling,
  submitGenerationJob,
  triggerBrowserDownload,
  UI_DEFAULT_SOLVE_TIME_LIMIT_S,
} from "@/features/routine/services/timetableEngineService";
import {
  assessBaselineConfigForPublish,
  BLOCKING_VALIDATION_COUNTERS,
  blockingValidationErrorFor,
  extractRowTeacherCodes,
  findCoTeacherBlockers,
  inspectPolicyCounters,
  inspectValidationCounters,
} from "@/features/routine/services/validationGate";
import {
  distributionWorkbook,
  readyCheckKey,
  readyCheckSource,
  savedMatrixLabel,
  savedMatrixOfferings,
} from "@/features/routine/services/savedDistribution";
import { SolverDiagnosticsPanel } from "@/features/routine/components/SolverDiagnosticsPanel";
import {
  persistJobConfig,
  persistSessionJobId,
  readJobConfig,
  readSessionJobId,
  useRoutineOperationsStore,
} from "@/features/routine/store/routineOperationsStore";
import type {
  EngineJobState,
} from "@/features/routine/types";
import { cn } from "@/lib/utils";

const SOLVER_STAGES: readonly {
  state: EngineJobState;
  step: string;
  label: string;
}[] = [
  { state: "queued", step: "1", label: "Queued" },
  { state: "ingesting", step: "2", label: "Ingesting" },
  { state: "solving", step: "3", label: "CP-SAT Solving" },
  { state: "rendering", step: "4", label: "Rendering" },
];

function middleTruncateFilename(filename: string, maxLen = 36): string {
  if (filename.length <= maxLen) return filename;
  const dotIdx = filename.lastIndexOf(".");
  const ext = dotIdx > 0 ? filename.slice(dotIdx) : "";
  const stem = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
  const keepTail = Math.min(8, Math.max(4, Math.floor(stem.length * 0.25)));
  const keepHead = Math.max(8, maxLen - ext.length - keepTail - 3);
  return `${stem.slice(0, keepHead)}...${stem.slice(-keepTail)}${ext}`;
}

function formatElapsedMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function stageIndexOf(state: EngineJobState | null): number {
  if (!state) return -1;
  if (state === "done") return 4;
  return SOLVER_STAGES.findIndex((s) => s.state === state);
}

interface CheckInput {
  /** Which distribution this is, so one file's answer is never shown for another. */
  source: string;
  fingerprint: string | null;
  key: string;
  file: File;
  configJson: string;
}

/** Wait for the saved data to settle before asking the engine. */
const READY_CHECK_DELAY_MS = 600;

export function GenerateRoutineTab({
  onInspectInGrid,
  onOpenAssignments,
}: {
  onInspectInGrid: () => void;
  onOpenAssignments?: () => void;
}) {
  const { isDevPreview, profile } = useAuth();
  const queryClient = useQueryClient();
  const xlsxInputRef = useRef<HTMLInputElement>(null);
  const profileInputRef = useRef<HTMLInputElement>(null);
  const pollAbortRef = useRef<AbortController | null>(null);

  const {
    generateInputMode,
    setGenerateInputMode,
    selectedWorkbookName,
    selectedWorkbookSize,
    selectedWorkbookBytes,
    selectedWorkbookFile,
    loadedProfile,
    profileError,
    jobId,
    solverPhase,
    activeJobState,
    progress,
    progressDetail,
    elapsedMs,
    isRateLimitedBackoff,
    reconnectingInfo,
    errorKind,
    errorMessage,
    solverDiagnostics,
    canResume,
    resumeCount,
    survivesRestart,
    candidateResult,
    candidateWorkbookBlob,
    candidateConfigSnapshot,
    candidateSemesterLabel,
    runWasPrivatePreview,
    publishResult,
    setWorkbook,
    clearWorkbook,
    setLoadedProfile,
    setProfileError,
    startSubmitting,
    setPollingJob,
    updateJobProgress,
    setRateLimitedBackoff,
    setReconnectingInfo,
    tickElapsed,
    completeSolve,
    failSolve,
    setCandidateWorkbookBlob,
    setPublishResult,
  } = useRoutineOperationsStore();

  const [pendingSessionJobId, setPendingSessionJobId] = useState<string | null>(() =>
    readSessionJobId(),
  );
  const [isCheckingJobStatus, setIsCheckingJobStatus] = useState(false);
  const [timeLimitS, setTimeLimitS] = useState<number>(
    UI_DEFAULT_SOLVE_TIME_LIMIT_S,
  );
  const [rehearsalOpen, setRehearsalOpen] = useState(false);
  const [validationExpanded, setValidationExpanded] = useState(false);
  const [isDraggingXlsx, setIsDraggingXlsx] = useState(false);
  const [isDownloadingXlsx, setIsDownloadingXlsx] = useState(false);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishNotes, setPublishNotes] = useState("");
  const [notifyUsers, setNotifyUsers] = useState(false);
  const [publishStep, setPublishStep] = useState<
    "idle" | "uploading" | "publishing" | "recording" | "done" | "error"
  >("idle");
  const [publishError, setPublishError] = useState<string | null>(null);
  const [retryingAudit, setRetryingAudit] = useState(false);

  const baselineQuery = useQuery({
    queryKey: ["admin-engine-baseline-config", isDevPreview],
    queryFn: () => fetchBaselineConfigAndBuild(isDevPreview),
    retry: false,
  });

  const facultyQuery = useQuery({
    queryKey: ["admin-timetable-faculty", isDevPreview],
    queryFn: () => fetchFaculty(isDevPreview),
    retry: false,
  });

  const catalogCoursesQuery = useQuery({
    queryKey: ["admin-catalog-courses", isDevPreview],
    queryFn: () => fetchCatalogCourses(isDevPreview),
    retry: false,
  });

  const savedMatrixQuery = useQuery({
    queryKey: ["admin-distribution-board", isDevPreview],
    queryFn: () => fetchDistributionBoardSnapshot(isDevPreview),
    retry: false,
  });

  const sectionsQuery = useQuery({
    queryKey: ["admin-section-policies", isDevPreview],
    queryFn: () => fetchSectionPolicies(isDevPreview),
    retry: false,
  });
  const savedAssignments = useMemo(
    () => countAssignments(savedMatrixQuery.data?.rows ?? []),
    [savedMatrixQuery.data],
  );
  const [uploadToSave, setUploadToSave] = useState<UploadedAssignments | null>(null);

  const savedMatrixRows = useMemo(
    () =>
      savedMatrixOfferings(
        savedMatrixQuery.data,
        baselineQuery.data?.settings,
        catalogCoursesQuery.data?.courses ?? [],
      ),
    [
      savedMatrixQuery.data,
      baselineQuery.data?.settings,
      catalogCoursesQuery.data?.courses,
    ],
  );

  const assignmentsLabel = savedMatrixLabel(
    savedMatrixQuery.data,
    baselineQuery.data?.settings,
  );
  const savedSemester = baselineQuery.data?.settings?.semester_label?.trim() || null;

  const liveRoutinesQuery = useQuery({
    queryKey: ["admin-routines", isDevPreview],
    queryFn: () => fetchRoutines(isDevPreview),
    retry: false,
  });

  const coTeacherLiveQuery = useQuery({
    queryKey: ["routine-teacher-codes-live", isDevPreview],
    queryFn: () => isRoutineTeacherCodesLive(isDevPreview),
    staleTime: 60_000,
    retry: false,
  });
  const coTeacherStorageLive = coTeacherLiveQuery.data ?? false;

  const isBusy = solverPhase === "submitting" || solverPhase === "polling";

  const sheetWorkbook = useMemo(
    () => distributionWorkbook(savedMatrixRows, assignmentsLabel),
    [savedMatrixRows, assignmentsLabel],
  );

  const usesProfile = generateInputMode === "upload" && loadedProfile !== null;
  /** An uploaded distribution becomes Course Assignments before anything is solved. */
  const needsSaving = generateInputMode === "upload" && !usesProfile;
  const checkConfigJson = useMemo(() => {
    if (usesProfile) return JSON.stringify(loadedProfile?.config);
    if (!baselineQuery.data) return null;
    return baselineQuery.data.configJson;
  }, [usesProfile, loadedProfile, baselineQuery.data]);

  // ── Ready check: the solver's own input checks, whenever the input changes ──
  const [checkInput, setCheckInput] = useState<CheckInput | null>(null);
  const checkFile =
    generateInputMode === "sheet" ? sheetWorkbook?.file : selectedWorkbookFile;
  const checkBytes =
    generateInputMode === "sheet" ? sheetWorkbook?.bytes : selectedWorkbookBytes;
  useEffect(() => {
    if (!checkFile || !checkBytes || !checkConfigJson || profileError) {
      setCheckInput(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const source = readyCheckSource(generateInputMode, checkFile);
      void fingerprintInput(checkConfigJson, checkBytes).then((fingerprint) => {
        if (cancelled) return;
        setCheckInput({
          source,
          fingerprint,
          key: fingerprint ?? `${source}:${checkConfigJson}`,
          file: checkFile,
          configJson: checkConfigJson,
        });
      });
    }, READY_CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [checkFile, checkBytes, checkConfigJson, generateInputMode, profileError]);

  const readyQuery = useQuery({
    queryKey: readyCheckKey(checkInput?.source ?? "", checkInput?.key ?? ""),
    enabled: checkInput !== null && !isBusy,
    queryFn: ({ signal }) =>
      checkReadiness({
        file: checkInput!.file,
        configJson: checkInput!.configJson,
        signal,
      }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === checkInput?.source ? keepPreviousData(previous) : undefined,
  });
  const settingsUnreadable =
    baselineQuery.isError && !usesProfile
      ? baselineQuery.error instanceof Error
        ? baselineQuery.error.message
        : "The saved rules could not be read."
      : null;
  const readyReport = checkInput ? (readyQuery.data ?? null) : null;
  const openProblems =
    readyReport && !readyQuery.isPlaceholderData ? readyReport.blockers.length : 0;

  useEffect(() => {
    if (!isBusy) return;
    const interval = window.setInterval(() => {
      tickElapsed();
    }, 500);
    return () => window.clearInterval(interval);
  }, [isBusy, tickElapsed]);

  const baselineAssessment = useMemo(
    () => assessBaselineConfigForPublish(baselineQuery.data?.baselineCounts),
    [baselineQuery.data?.baselineCounts],
  );

  const validationError = useMemo(
    () =>
      candidateResult
        ? blockingValidationErrorFor(
            candidateResult.validation,
            candidateResult.outcome,
          )
        : null,
    [candidateResult],
  );

  const policyInspections = useMemo(
    () =>
      candidateResult ? inspectPolicyCounters(candidateResult.validation) : [],
    [candidateResult],
  );
  const policyViolations = useMemo(
    () => policyInspections.filter((item) => item.count > 0),
    [policyInspections],
  );

  const candidateDiagnostics = useMemo(() => {
    if (!candidateResult) return null;
    return (
      extractOutcomeDiagnostics(candidateResult) ?? {
        outcome:
          candidateResult.stats?.status === "FEASIBLE"
            ? ("FEASIBLE" as const)
            : ("OPTIMAL" as const),
        raw_status: candidateResult.stats?.status ?? "OPTIMAL",
        termination_reason:
          candidateResult.stats?.termination_reason ?? "optimal",
        proven_infeasible: false,
        conflicts: candidateResult.conflicts ?? [],
        soft_metrics:
          candidateResult.soft_metrics ??
          candidateResult.validation?.soft_metrics ??
          null,
      }
    );
  }, [candidateResult]);

  const counterInspections = useMemo(
    () =>
      candidateResult
        ? inspectValidationCounters(candidateResult.validation)
        : [],
    [candidateResult],
  );

  const failingCounters = useMemo(
    () => counterInspections.filter((c) => c.count > 0),
    [counterInspections],
  );

  const ledgerRows = useMemo(
    () => [
      ...counterInspections.map((item) => ({
        ...item,
        ruleId: getRuleForViolationKey(item.key)?.id ?? null,
      })),
      ...policyInspections,
    ],
    [counterInspections, policyInspections],
  );

  const coTeacherBlockers = useMemo(
    () =>
      candidateResult
        ? findCoTeacherBlockers(
            candidateResult.rows,
            candidateResult.service_rows,
            { coTeacherStorageLive },
          )
        : [],
    [candidateResult, coTeacherStorageLive],
  );

  const celebratedValidationJobsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (
      !jobId ||
      !candidateResult ||
      validationError !== null ||
      candidateResult.validation?.ok !== true
    ) {
      return;
    }
    if (celebratedValidationJobsRef.current.has(jobId)) return;
    celebratedValidationJobsRef.current.add(jobId);
    celebrateMilestone("validation");
  }, [candidateResult, jobId, validationError]);

  const canPublish = useMemo(() => {
    if (!candidateResult) return false;
    if (candidateResult.rows.length === 0) return false;
    if (runWasPrivatePreview || loadedProfile !== null) return false;
    if (validationError !== null) return false;
    if (coTeacherBlockers.length > 0) return false;
    if (!baselineAssessment.canPublish) return false;
    return true;
  }, [
    baselineAssessment.canPublish,
    candidateResult,
    coTeacherBlockers.length,
    loadedProfile,
    runWasPrivatePreview,
    validationError,
  ]);

  const handleClearWorkbook = () => {
    clearWorkbook();
    if (xlsxInputRef.current) {
      xlsxInputRef.current.value = "";
    }
  };

  const handleWorkbookFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      toast.error("Upload a Course Distribution .xlsx workbook.");
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    setWorkbook(file, bytes);
    if (loadedProfile) {
      try {
        verifyGenerationProfileSource(loadedProfile, bytes);
        setProfileError(null);
      } catch (err) {
        setProfileError(
          err instanceof Error ? err.message : "Profile source mismatch.",
        );
      }
    }
  };

  const reviewUpload = async () => {
    if (!selectedWorkbookBytes || !selectedWorkbookName) return;
    try {
      setUploadToSave(await readAssignmentFile(selectedWorkbookName, selectedWorkbookBytes));
    } catch (err) {
      toast.error("Could not read the file", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const saveUploadMutation = useMutation({
    mutationFn: ({ upload, rows }: { upload: UploadedAssignments; rows: DistributionBoardRow[] }) =>
      saveAssignments(
        {
          id: savedMatrixQuery.data?.id ?? null,
          sourceName: upload.fileName,
          sourceHash: upload.sourceHash,
          sheetName: "Course Distribution",
          rows,
          basedOn: savedMatrixQuery.data?.updatedAt ?? null,
        },
        isDevPreview,
      ),
    onSuccess: (snapshot) => {
      queryClient.setQueryData(["admin-distribution-board", isDevPreview], snapshot);
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-faculty"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-engine-baseline-config"] });
      setUploadToSave(null);
      setGenerateInputMode("sheet");
      toast.success(`Saved ${snapshot.rowCount} rows to Course Assignments.`);
    },
    onError: (err) => {
      toast.error("Could not save the file", {
        description: err instanceof Error ? err.message : undefined,
      });
    },
  });

  const handleProfileFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseGenerationProfile(text);
      if (selectedWorkbookBytes) {
        verifyGenerationProfileSource(parsed, selectedWorkbookBytes);
      }
      setLoadedProfile(parsed, null);
      toast.message("Rehearsal profile loaded (private preview only)");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Invalid rehearsal profile JSON.";
      setLoadedProfile(null, msg);
      toast.error("Could not load rehearsal profile", { description: msg });
    }
  };

  const handleRunSolver = async () => {
    let activeFile: File | null = selectedWorkbookFile;
    let activeBytes: Uint8Array | null = selectedWorkbookBytes;

    if (generateInputMode === "sheet") {
      if (savedMatrixRows.length === 0) {
        toast.error("Add Course Assignments or import the distribution file first.");
        return;
      }
      activeBytes = sheetWorkbook?.bytes ?? null;
      activeFile = sheetWorkbook?.file ?? null;
    }
    if (!activeFile || !activeBytes) {
      toast.error("Select a Course Distribution .xlsx file first.");
      return;
    }

    if (profileError) {
      toast.error(profileError);
      return;
    }

    pollAbortRef.current?.abort();
    const abortCtrl = new AbortController();
    pollAbortRef.current = abortCtrl;

    startSubmitting();

    try {
      let configObj: Record<string, unknown>;
      let semesterLabel: string | null = null;
      if (loadedProfile && generateInputMode === "upload") {
        verifyGenerationProfileSource(loadedProfile, activeBytes);
        configObj = loadedProfile.config as unknown as Record<string, unknown>;
        const rawSettings = configObj.settings as
          | Record<string, unknown>
          | undefined;
        semesterLabel =
          typeof rawSettings?.semester_label === "string"
            ? rawSettings.semester_label
            : loadedProfile.label;
      } else {
        const assembled =
          baselineQuery.data ?? (await fetchBaselineConfigAndBuild(isDevPreview));
        configObj = assembled.config as unknown as Record<string, unknown>;
        semesterLabel = assembled.config.settings.semester_label || null;
      }

      const configJson = JSON.stringify(configObj);
      const { job_id, survives_restart } = await submitGenerationJob({
        file: activeFile,
        configJson,
        timeLimitS,
        semesterLabel,
        inputFingerprint: await fingerprintInput(configJson, activeBytes),
        signal: abortCtrl.signal,
      });

      setPollingJob(job_id, Boolean(survives_restart));
      if (!loadedProfile) persistJobConfig(job_id, configObj);
      setPendingSessionJobId(null);

      const result = await runResilientJobPolling({
        jobId: job_id,
        timeLimitS,
        signal: abortCtrl.signal,
        onBackoff: (active) => setRateLimitedBackoff(active),
        onReconnecting: (info) =>
          setReconnectingInfo(
            info.active
              ? {
                  attempt: info.attempt,
                  maxAttempts: info.maxAttempts,
                  reason: info.reason,
                }
              : null,
          ),
        onStatus: (st) =>
          updateJobProgress(
            st.state,
            st.progress,
            st.progress_detail ?? null,
            st.resume_count,
          ),
      });

      completeSolve({
        result,
        configSnapshot: configObj,
        semesterLabel,
        wasPrivatePreview:
          generateInputMode === "upload" && loadedProfile !== null,
      });

      toast.success("CP-SAT routine generation completed");
    } catch (err) {
      const kind =
        err instanceof EngineJobError ? err.kind : ("network" as const);
      const diagnostics =
        err instanceof EngineJobError ? err.diagnostics ?? null : null;
      const msg =
        err instanceof Error
          ? err.message
          : "Timetable generation failed unexpectedly.";
      failSolve(kind, msg, diagnostics, err instanceof EngineJobError && err.canResume);
      toast.error("Solver run stopped", { description: msg });
    }
  };

  const handleReconnectJob = async (explicitJobId?: string, quiet = false) => {
    const targetId = explicitJobId ?? jobId ?? pendingSessionJobId;
    if (!targetId) return;

    pollAbortRef.current?.abort();
    const abortCtrl = new AbortController();
    pollAbortRef.current = abortCtrl;
    setIsCheckingJobStatus(true);

    try {
      // The settings it was started with, not the ones saved today.
      const startedWith = readJobConfig(targetId);
      const configObj =
        startedWith ??
        ((baselineQuery.data ?? (await fetchBaselineConfigAndBuild(isDevPreview)))
          .config as unknown as Record<string, unknown>);
      const startedSettings = configObj.settings as Record<string, unknown> | undefined;
      const semesterLabel =
        typeof startedSettings?.semester_label === "string" && startedSettings.semester_label
          ? startedSettings.semester_label
          : null;
      if (!startedWith && !quiet) {
        toast.message("This routine was started elsewhere", {
          description: "The settings shown with it are today's and may differ from its own.",
        });
      }

      const status = await pollJobStatus(targetId, abortCtrl.signal);
      setPendingSessionJobId(null);

      if (status.state === "done") {
        setPollingJob(targetId);
        updateJobProgress("done", 1);
        const result = await fetchJobResult(targetId, abortCtrl.signal);
        completeSolve({
          result,
          configSnapshot: configObj,
          semesterLabel,
          wasPrivatePreview:
            generateInputMode === "upload" && loadedProfile !== null,
        });
        toast.success(`Recovered completed timetable (Job ${targetId})`);
        return;
      }

      if (status.state === "failed") {
        const diagnostics = extractOutcomeDiagnostics(status) ?? null;
        const isRestart = status.termination_reason === "engine_restarted";
        const msg =
          status.error ||
          (isRestart
            ? "Engine restarted mid-solve (likely memory or timeout limit). Please retry generation."
            : "The solver could not build a timetable.");
        failSolve(
          isRestart ? "engine-restart" : "solver-failed",
          msg,
          isRestart ? null : diagnostics,
          Boolean(status.can_resume),
        );
        toast.error("Job ended on server", { description: msg });
        return;
      }

      setPollingJob(targetId, survivesRestart);
      updateJobProgress(
        status.state,
        status.progress,
        status.progress_detail ?? null,
        status.resume_count,
      );
      toast.message(`Reconnected to active Job ${targetId}`);

      const result = await runResilientJobPolling({
        jobId: targetId,
        timeLimitS: Math.max(timeLimitS, 900),
        signal: abortCtrl.signal,
        onBackoff: (active) => setRateLimitedBackoff(active),
        onReconnecting: (info) =>
          setReconnectingInfo(
            info.active
              ? {
                  attempt: info.attempt,
                  maxAttempts: info.maxAttempts,
                  reason: info.reason,
                }
              : null,
          ),
        onStatus: (st) =>
          updateJobProgress(
            st.state,
            st.progress,
            st.progress_detail ?? null,
            st.resume_count,
          ),
      });

      completeSolve({
        result,
        configSnapshot: configObj,
        semesterLabel,
        wasPrivatePreview:
          generateInputMode === "upload" && loadedProfile !== null,
      });
      toast.success("CP-SAT routine generation completed");
    } catch (err) {
      const kind =
        err instanceof EngineJobError ? err.kind : ("network" as const);
      const diagnostics =
        err instanceof EngineJobError ? err.diagnostics ?? null : null;
      const msg =
        err instanceof Error
          ? err.message
          : "Could not reconnect to solver job.";
      if (quiet && kind === "engine-restart") {
        // An old routine the server no longer knows about: nothing to show.
        persistSessionJobId(null);
        setPendingSessionJobId(null);
        return;
      }
      failSolve(kind, msg, diagnostics, err instanceof EngineJobError && err.canResume);
      if (!quiet) toast.error("Reconnect failed", { description: msg });
    } finally {
      setIsCheckingJobStatus(false);
    }
  };

  const handleResumeJob = async (startOver: boolean) => {
    if (!jobId) return;
    setIsCheckingJobStatus(true);
    try {
      await resumeJob(jobId, {
        startOver,
        inputFingerprint: checkInput?.fingerprint,
      });
    } catch (err) {
      toast.error(startOver ? "Could not start over" : "Could not resume", {
        description: err instanceof Error ? err.message : undefined,
      });
      setIsCheckingJobStatus(false);
      return;
    }
    await handleReconnectJob(jobId);
  };

  // Come back to a running routine without a click: after a reload, and when the
  // network or the tab wakes up again.
  const reconnectRef = useRef(handleReconnectJob);
  useEffect(() => {
    reconnectRef.current = handleReconnectJob;
  });
  const triedOnLoad = useRef(false);
  useEffect(() => {
    if (triedOnLoad.current || !pendingSessionJobId || solverPhase !== "idle") return;
    triedOnLoad.current = true;
    void reconnectRef.current(pendingSessionJobId, true);
  }, [pendingSessionJobId, solverPhase]);
  const lostConnection =
    solverPhase === "error" && (errorKind === "network" || errorKind === "timeout");
  useEffect(() => {
    if (!lostConnection || !jobId) return;
    const again = () => {
      if (document.visibilityState === "visible") void reconnectRef.current(jobId, true);
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [lostConnection, jobId]);

  const handleDownloadWorkbook = async () => {
    if (!jobId) return;
    setIsDownloadingXlsx(true);
    try {
      const blob =
        candidateWorkbookBlob ?? (await downloadJobWorkbook(jobId));
      setCandidateWorkbookBlob(blob);
      const safe = (candidateSemesterLabel ?? "timetable")
        .trim()
        .replace(/\s+/g, "_");
      triggerBrowserDownload(blob, `CSE_Routine_${safe || "timetable"}.xlsx`);
      toast.success("Downloaded rendered .xlsx workbook");
    } catch (err) {
      toast.error("Workbook download failed", {
        description: err instanceof Error ? err.message : "Download failed.",
      });
    } finally {
      setIsDownloadingXlsx(false);
    }
  };

  const handleExportPrivateDraft = () => {
    if (!candidateResult) return;
    const payload = buildRoutineDraftPayload({
      rows: candidateResult.rows,
      serviceRows: candidateResult.service_rows,
      profile: loadedProfile,
      sourceContract:
        candidateResult.report.source_contract ??
        candidateResult.source_contract ??
        null,
      config: candidateConfigSnapshot,
      validation: candidateResult.validation,
    });
    triggerBrowserDownload(
      JSON.stringify(payload, null, 2),
      `routine_draft_${Date.now()}.json`,
    );
    toast.success("Exported private JSON routine draft");
  };

  const handleConfirmPublish = async () => {
    if (!candidateResult) return;
    setPublishError(null);
    setPublishStep("uploading");
    try {
      const outcome = await publishRoutinePipeline({
        jobId,
        result: candidateResult,
        workbookBlob: candidateWorkbookBlob,
        semesterLabel: candidateSemesterLabel,
        notes: publishNotes,
        notifyUsers,
        baselineCounts: baselineQuery.data?.baselineCounts ?? null,
        isPrivatePreview: runWasPrivatePreview || loadedProfile !== null,
        createdBy: profile?.id ?? null,
        isDevPreview,
        allowCoTeachers: coTeacherStorageLive,
        onStepChange: (step) => setPublishStep(step),
      });
      setPublishResult(outcome);
      setPublishStep("done");
      celebrateMilestone("publish");
      void queryClient.invalidateQueries({ queryKey: ["admin-routines"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-routine-active-version"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-routine-archive"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-dashboard-counts"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-dynamic-courses"],
      });
      if (outcome.secondaryAuditError) {
        toast.warning("Routine published with audit log warning", {
          description: outcome.secondaryAuditError,
        });
      } else {
        toast.success(`Published ${outcome.rowCount} slots to active routine`);
      }
      setPublishModalOpen(false);
    } catch (err) {
      setPublishStep("error");
      const msg =
        err instanceof Error ? err.message : "Routine publication failed.";
      setPublishError(msg);
      toast.error("Publication blocked or failed", { description: msg });
    }
  };

  const handleRetryAuditLog = async () => {
    if (!publishResult?.retryAuditParams) return;
    setRetryingAudit(true);
    try {
      await retryRecordTimetableRun(
        publishResult.retryAuditParams,
        isDevPreview,
      );
      setPublishResult({
        ...publishResult,
        secondaryAuditError: null,
        retryAuditParams: null,
      });
      toast.success("Audit log recorded in timetable_runs");
    } catch (err) {
      toast.error("Retry audit log failed", {
        description: err instanceof Error ? err.message : "Insert error.",
      });
    } finally {
      setRetryingAudit(false);
    }
  };

  const counts = baselineQuery.data?.baselineCounts;
  const settings = baselineQuery.data?.settings;
  const settingsSummary: [string, string][] = [
    ["Semester", savedSemester ?? "Not set"],
    ["Online classes", settings?.allow_online_periods ? "Allowed" : "Off"],
    [OTHER_DEPARTMENTS_TITLE, otherDepartmentsStatus(Boolean(settings?.schedule_external_cohorts))],
    ["Theory in spare CSE labs", settings?.allow_theory_in_cse_labs ? "Allowed" : "Off"],
    [
      "Guests without slots yet",
      settings?.guest_pending_availability_mode === "open_until_declared"
        ? "Treated as free"
        : "Wait for their slots",
    ],
    ["Match rooms to student numbers", settings?.match_room_sizes ? "On" : "Off"],
  ];
  const gateCSummary = baselineQuery.data?.gateCSummary;
  const activeStageIdx = stageIndexOf(activeJobState);

  return (
    <div className="space-y-4">
      {/* Section 1: Baseline Readiness Preflight Strip */}
      <section
        aria-label="Baseline configuration readiness"
        className="ledger-card space-y-3 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
              Baseline Solver Configuration Preflight
            </h2>
            <p className="text-[12.5px] text-[var(--ink-secondary)]">
              Live database configuration assembled into the solver payload
              before submission.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={baselineQuery.isFetching}
            onClick={() => void baselineQuery.refetch()}
          >
            <ArrowsClockwise
              size={14}
              className={baselineQuery.isFetching ? "animate-spin" : undefined}
              aria-hidden="true"
            />
            <span>Refresh Baseline</span>
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Link
            to="/admin/timetable/rooms"
            className="flex flex-col gap-1 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 no-underline hover:bg-[var(--surface-hover)]"
          >
            <span className="text-[11.5px] text-[var(--ink-secondary)]">
              Active Rooms
            </span>
            <span className="font-mono-tabular text-[16px] font-semibold text-[var(--ink-primary)]">
              {counts?.activeRooms ?? 0}
            </span>
          </Link>

          <Link
            to="/admin/timetable/faculty"
            className="flex flex-col gap-1 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 no-underline hover:bg-[var(--surface-hover)]"
          >
            <span className="text-[11.5px] text-[var(--ink-secondary)]">
              Active Faculty
            </span>
            <span className="font-mono-tabular text-[16px] font-semibold text-[var(--ink-primary)]">
              {counts?.activeFaculty ?? 0}
            </span>
          </Link>

          <Link
            to="/admin/timetable/course-assignments"
            className="flex flex-col gap-1 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 no-underline hover:bg-[var(--surface-hover)]"
          >
            <span className="text-[11.5px] text-[var(--ink-secondary)]">
              Course Assignments
            </span>
            <span className="font-mono-tabular text-[16px] font-semibold text-[var(--ink-primary)]">
              {savedAssignments}
            </span>
          </Link>

          <Link
            to="/admin/timetable/settings"
            className="flex flex-col gap-1 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 no-underline hover:bg-[var(--surface-hover)]"
          >
            <span className="text-[11.5px] text-[var(--ink-secondary)]">
              Timetable Settings
            </span>
            <span className="font-mono-tabular text-[14px] font-semibold text-[var(--ink-primary)]">
              {counts?.hasSettings ? "Configured" : "Missing"}
            </span>
          </Link>
        </div>

        {/* Empty-Config Pre-Publish Guard (F-20) */}
        {!baselineAssessment.canPublish && (
          <div
            role="alert"
            data-testid="empty-config-publish-guard"
            className="flex items-start gap-2.5 rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] p-3 text-[12.5px] text-[var(--sem-conflict-ink)]"
          >
            <WarningCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <div className="font-semibold">
                Publication blocked until baseline configuration is populated
              </div>
              <ul className="mt-1 list-disc pl-4">
                {baselineAssessment.blockingReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {baselineAssessment.warnings.map((w) => (
          <div
            key={w}
            className="flex items-start gap-2 rounded-[var(--r-control)] border border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] px-3 py-2 text-[12px] text-[var(--sem-joint-ink)]"
          >
            <WarningCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{w}</span>
          </div>
        ))}

        {/* Gate C Committee Policy Snapshot Preflight Summary */}
        {gateCSummary && (
          <div
            data-testid="gate-c-policy-preflight-strip"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[12px]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={gateCSummary.policySnapshotActive ? "theory" : "neutral"} mono>
                {gateCSummary.policySnapshotActive
                  ? "Departmental Rules Active"
                  : "Standard Baseline Mode"}
              </Badge>
              <span className="font-mono-tabular text-[var(--ink-secondary)]">
                Weekend: {gateCSummary.defaultSectionWeekend.join(" + ")} ·{" "}
                {gateCSummary.sectionOverrideCount} override(s) ·{" "}
                {gateCSummary.catalogCoursesCount} courses ·{" "}
                {gateCSummary.sectionPoliciesCount} sections
              </span>
              <Badge
                tone={gateCSummary.allowSessionalAcrossBreak ? "joint" : "neutral"}
                mono
              >
                {gateCSummary.allowSessionalAcrossBreak
                  ? "Lab Across Break: On"
                  : "Lab Across Break: Off"}
              </Badge>
            </div>
            <Link
              to="/admin/scheduling"
              className="inline-flex items-center gap-1 font-medium text-[var(--accent-brand)] no-underline hover:underline"
            >
              <span>Committee Rules</span>
              <ArrowRight size={13} aria-hidden="true" />
            </Link>
          </div>
        )}
      </section>

      {/* Section 2: Workbook Input & Optional Rehearsal Profile */}
      <section
        aria-label="Course distribution workbook and rehearsal profile"
        className="ledger-card space-y-4 p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">
              Course Distribution Input
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
              The routine is made from Course Assignments. A distribution file
              you upload here is saved there first.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {loadedProfile && generateInputMode === "upload" && (
              <Badge tone="joint" mono>
                <LockSimple size={12} aria-hidden="true" />
                <span>PRIVATE PREVIEW ONLY · PUBLICATION BLOCKED</span>
              </Badge>
            )}
            <div
              role="group"
              aria-label="Course distribution input source"
              className="inline-flex rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-surface)] p-0.5"
            >
              <button
                type="button"
                data-testid="input-mode-sheet"
                onClick={() => setGenerateInputMode("sheet")}
                className={cn(
                  "h-[30px] rounded-[calc(var(--r-control)-2px)] border px-2.5 text-[12px] font-medium transition-colors",
                  generateInputMode === "sheet"
                    ? "border-[var(--border-strong)] bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                    : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                )}
              >
                {`Course Assignments (${savedMatrixRows.length})`}
              </button>
              <button
                type="button"
                data-testid="input-mode-upload"
                onClick={() => setGenerateInputMode("upload")}
                className={cn(
                  "h-[30px] rounded-[calc(var(--r-control)-2px)] border px-2.5 text-[12px] font-medium transition-colors",
                  generateInputMode === "upload"
                    ? "border-[var(--border-strong)] bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                    : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                )}
              >
                Upload File
              </button>
            </div>
          </div>
        </div>

        {generateInputMode === "sheet" ? (
          <div
            data-testid="generate-from-sheet-summary"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-control)] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)]/50 px-4 py-4"
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-tabular text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  {savedMatrixRows.length > 0
                    ? `${assignmentsLabel} · ${savedMatrixRows.length} rows ready`
                    : "No course assignments saved yet"}
                </span>
              </div>
              <p className="text-[12.5px] text-[var(--ink-secondary)]">
                {savedMatrixRows.length > 0
                  ? "Uses exactly the teachers, courses and sections saved in Course Assignments."
                  : "Add them in Course Assignments, or switch to Upload File to import the distribution."}
              </p>
            </div>
            {onOpenAssignments && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onOpenAssignments}
              >
                <span>
                  Open Course Assignments
                </span>
              </Button>
            )}
          </div>
        ) : (
          <>
        {/* Accessible Drag & Drop / File Picker */}
        <div
          data-dragging={isDraggingXlsx ? "true" : "false"}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingXlsx(true);
          }}
          onDragLeave={() => setIsDraggingXlsx(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingXlsx(false);
            void handleWorkbookFile(e.dataTransfer.files?.[0]);
          }}
          className={cn(
            "dropzone-tactile flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-control)] border border-dashed px-4 py-4",
            isDraggingXlsx
              ? "border-[var(--accent-brand)]"
              : "border-[var(--border-control)] bg-[var(--bg-surface)]",
          )}
        >
          <input
            ref={xlsxInputRef}
            type="file"
            accept=".xlsx"
            aria-label="Select Course Distribution .xlsx file"
            data-testid="workbook-file-input"
            className="sr-only"
            onChange={(e) => void handleWorkbookFile(e.target.files?.[0])}
          />

          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--accent-brand)]">
              <FileXls size={20} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              {selectedWorkbookName ? (
                <>
                  <div
                    title={selectedWorkbookName}
                    className="font-mono-tabular text-[13.5px] font-semibold text-[var(--ink-primary)]"
                  >
                    {middleTruncateFilename(selectedWorkbookName)}
                  </div>
                  <div className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
                    {((selectedWorkbookSize ?? 0) / 1024).toFixed(1)} KB · Not
                    saved yet
                  </div>
                </>
              ) : (
                <>
                  <div className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                    Drop a Course Distribution{" "}
                    <code className="font-mono-tabular">.xlsx</code> file here
                  </div>
                  <div className="text-[12px] text-[var(--ink-muted)]">
                    Must contain the{" "}
                    <code className="font-mono-tabular">
                      Course Distribution
                    </code>{" "}
                    worksheet.
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isBusy}
              onClick={() => xlsxInputRef.current?.click()}
            >
              <UploadSimple size={14} aria-hidden="true" />
              <span>
                {selectedWorkbookName ? "Change Workbook" : "Browse .xlsx"}
              </span>
            </Button>
            {selectedWorkbookName && !isBusy && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleClearWorkbook}
                aria-label="Clear selected workbook"
              >
                <X size={14} aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>

        {/* Collapsible Rehearsal Profile (Private Preview Only) */}
        <div className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <button
            type="button"
            aria-expanded={rehearsalOpen}
            onClick={() => setRehearsalOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
          >
            <span className="flex items-center gap-2">
              {rehearsalOpen ? (
                <CaretDown size={14} aria-hidden="true" />
              ) : (
                <CaretRight size={14} aria-hidden="true" />
              )}
              <span>Rehearsal Profile (Private Preview Only)</span>
              {loadedProfile && (
                <Badge tone="joint" mono>
                  {loadedProfile.label}
                </Badge>
              )}
            </span>
            <span className="text-[11.5px] text-[var(--ink-muted)]">
              Optional CRC32-verified JSON override
            </span>
          </button>

          {rehearsalOpen && (
            <div className="space-y-3 border-t border-[var(--border-subtle)] px-3.5 py-3 text-[12.5px]">
              <p className="text-[var(--ink-secondary)]">
                Attach a{" "}
                <code className="font-mono-tabular">
                  universe-generation-profile-v1
                </code>{" "}
                JSON file to test historical parameters. Verified via CRC32 and
                byte-length against the selected workbook; publication is
                strictly blocked while a rehearsal profile is active.
              </p>
              <input
                ref={profileInputRef}
                type="file"
                accept=".json,application/json"
                aria-label="Select Rehearsal Profile JSON file"
                data-testid="rehearsal-profile-input"
                className="sr-only"
                onChange={(e) => void handleProfileFile(e.target.files?.[0])}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => profileInputRef.current?.click()}
                >
                  <FileCode size={14} aria-hidden="true" />
                  <span>Load Profile JSON</span>
                </Button>
                {loadedProfile && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setLoadedProfile(null, null)}
                  >
                    Clear Profile
                  </Button>
                )}
              </div>
              {profileError && (
                <div
                  role="alert"
                  data-testid="rehearsal-profile-error"
                  className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2 text-[12px] text-[var(--sem-conflict-ink)]"
                >
                  {profileError}
                </div>
              )}
            </div>
          )}
        </div>
          </>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div
            data-testid="generate-saved-settings"
            className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                From Settings
              </h3>
              <Link
                to="/admin/timetable/settings"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-brand)] no-underline hover:underline"
              >
                <span>Change in Settings</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>
            <dl className="mt-2 divide-y divide-[var(--border-subtle)] text-[12.5px]">
              {settingsSummary.map(([term, value]) => (
                <div key={term} className="flex items-baseline justify-between gap-3 py-1.5">
                  <dt className="text-[var(--ink-secondary)]">{term}</dt>
                  <dd className="text-right font-medium text-[var(--ink-primary)]">{value}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="space-y-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <RulerSlider
              id="solver-time-limit-input"
              label="Solver Time Limit"
              unit="sec"
              min={60}
              max={3600}
              step={60}
              majorEvery={10}
              value={timeLimitS}
              disabled={isBusy}
              onChange={setTimeLimitS}
            />
            <div
              role="group"
              aria-label="Solver time budget presets"
              className="flex flex-wrap items-center gap-1.5"
            >
              {[
                { sec: 180, label: "Quick · 3m" },
                { sec: 360, label: "Balanced · 6m" },
                { sec: 600, label: "Deep 100% · 10m" },
                { sec: 900, label: "Extended · 15m" },
                { sec: 1200, label: "20m" },
                { sec: 2700, label: "Free server · 45m" },
              ].map((preset) => {
                const active = timeLimitS === preset.sec;
                return (
                  <button
                    key={preset.sec}
                    type="button"
                    disabled={isBusy}
                    data-testid={`solver-budget-preset-${preset.sec}`}
                    aria-pressed={active}
                    onClick={() => setTimeLimitS(preset.sec)}
                    className={cn(
                      "font-mono-tabular rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                      active
                        ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]",
                    )}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11.5px] leading-snug text-[var(--ink-muted)]">
              The most time one run may use. It stops earlier once the routine is
              good enough. The free server is slow, so give it 45 minutes.
            </p>
          </div>
        </div>

      </section>

      {generateInputMode === "sheet" && (
        <SemesterReviewCard isDevPreview={isDevPreview} />
      )}

      <ReadyCheckPanel
        report={readyReport}
        isChecking={readyQuery.isFetching}
        error={
          settingsUnreadable ??
          (checkInput && readyQuery.isError && !readyQuery.isFetching
            ? readyQuery.error instanceof Error
              ? readyQuery.error.message
              : "The engine did not answer."
            : null)
        }
        canRunAnyway={!settingsUnreadable}
        onRecheck={() => {
          void baselineQuery.refetch();
          void readyQuery.refetch();
        }}
      />

      <section
        aria-label="Make the routine"
        className="ledger-card px-5 py-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
            {openProblems > 0 && !needsSaving
              ? "Fix the problems in the Ready check first."
              : usesProfile
                ? `Using rehearsal profile "${loadedProfile?.label}". Private: nothing is saved.`
                : generateInputMode === "sheet"
                  ? `Using ${savedMatrixRows.length} Course Assignments rows and the saved rules`
                  : "Saving replaces Course Assignments. You can correct rows there before making the routine."}
          </div>
          {needsSaving ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              data-testid="review-save-assignments-btn"
              disabled={isBusy || !selectedWorkbookBytes || !savedMatrixQuery.isSuccess}
              onClick={() => void reviewUpload()}
            >
              <UploadSimple size={16} aria-hidden="true" />
              <span>Review and Save Assignments</span>
            </Button>
          ) : (
          <Button
            type="button"
            variant="primary"
            size="md"
            data-testid="run-cpsat-solver-btn"
            disabled={
              isBusy ||
              openProblems > 0 ||
              settingsUnreadable !== null ||
              (generateInputMode === "sheet"
                ? savedMatrixRows.length === 0
                : !selectedWorkbookFile || Boolean(profileError))
            }
            onClick={() => void handleRunSolver()}
          >
            {isBusy ? (
              <CircleNotch
                size={16}
                className="animate-spin"
                aria-hidden="true"
              />
            ) : (
              <Play size={16} aria-hidden="true" />
            )}
            <span>{isBusy ? "Solver Running..." : "Run CP-SAT Solver"}</span>
          </Button>
          )}
        </div>
      </section>

      {uploadToSave && (
        <ImportAssignmentsDialog
          upload={uploadToSave}
          saved={savedMatrixQuery.data?.rows ?? []}
          references={{
            courses: catalogCoursesQuery.data?.live ? catalogCoursesQuery.data.courses : null,
            sections: sectionsQuery.data?.live ? sectionsQuery.data.sections : null,
            faculty: facultyQuery.data ?? null,
          }}
          semesterNote={otherSemesterNote(uploadToSave.fileName, savedSemester)}
          isSaving={saveUploadMutation.isPending}
          onCancel={() => setUploadToSave(null)}
          onConfirm={(rows) => saveUploadMutation.mutate({ upload: uploadToSave, rows })}
        />
      )}
      {/* Recoverable Durable Job Banner (after browser reload / tab close) */}
      {solverPhase === "idle" && pendingSessionJobId && (
        <section
          role="status"
          data-testid="durable-job-reconnect-banner"
          className="ledger-card flex flex-wrap items-center justify-between gap-3 border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)]/40 px-4 py-3 text-[12.5px]"
        >
          <div className="space-y-0.5">
            <div className="font-semibold text-[var(--ink-primary)]">
              Previous solver job detected (Job{" "}
              <span className="font-mono-tabular">{pendingSessionJobId}</span>)
            </div>
            <p className="text-[var(--ink-secondary)]">
              Check if this job finished on the server or is still running without re-submitting your workbook.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isCheckingJobStatus}
              data-testid="reconnect-session-job-btn"
              onClick={() => void handleReconnectJob(pendingSessionJobId)}
            >
              <ArrowsClockwise
                size={14}
                className={isCheckingJobStatus ? "animate-spin" : undefined}
                aria-hidden="true"
              />
              <span>{isCheckingJobStatus ? "Checking..." : "Check Job Status"}</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setPendingSessionJobId(null);
                persistSessionJobId(null);
              }}
              aria-label="Dismiss previous job notice"
            >
              <X size={14} aria-hidden="true" />
            </Button>
          </div>
        </section>
      )}

      {/* Section 3: Connected 4-Stage Solver Execution Conduit & Service Recovery */}
      {solverPhase !== "idle" && (
        <SolverExecutionConduit
          title="Solver Execution Status"
          jobId={jobId}
          activeStageIdx={solverPhase === "submitting" ? 0 : activeStageIdx}
          isBusy={isBusy}
          isDone={solverPhase === "done"}
          isError={solverPhase === "error"}
          outcome={solverDiagnostics?.outcome ?? null}
          elapsedText={formatElapsedMs(elapsedMs)}
          progress={progress}
          progressDetail={progressDetail}
          resumeCount={resumeCount}
          survivesRestart={survivesRestart}
          timeLimitS={timeLimitS}
          isRateLimitedBackoff={isRateLimitedBackoff}
          reconnectingInfo={reconnectingInfo}
        >

          {/* Service Recovery / Structured Diagnostics on Solve Failure */}
          {solverPhase === "error" && (
            <div className="space-y-3">
              {canResume && (
                <div
                  data-testid="resume-routine-card"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-control)] border border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] px-4 py-3 text-[12.5px] text-[var(--sem-joint-ink)]"
                >
                  <div className="max-w-[70ch] space-y-0.5">
                    <p className="font-semibold">The finished steps are saved</p>
                    <p className="leading-[1.45]">
                      Resume continues from the last finished step, with the distribution
                      and settings this routine was started with.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isCheckingJobStatus}
                      onClick={() => void handleResumeJob(false)}
                    >
                      Resume
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isCheckingJobStatus}
                      onClick={() => void handleResumeJob(true)}
                    >
                      Start Over
                    </Button>
                  </div>
                </div>
              )}
              {solverDiagnostics ? (
                <>
                  <SolverDiagnosticsPanel diagnostics={solverDiagnostics} />
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={
                        generateInputMode === "upload" && !selectedWorkbookFile
                      }
                      onClick={() => void handleRunSolver()}
                    >
                      <ArrowsClockwise size={14} aria-hidden="true" />
                      <span>Retry Generation</span>
                    </Button>
                  </div>
                </>
              ) : (
                <div
                  role="alert"
                  data-testid="solver-service-recovery-card"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] p-4 text-[13px] text-[var(--sem-conflict-ink)]"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 font-semibold">
                      <WarningCircle size={17} aria-hidden="true" />
                      <span>
                        {errorKind === "engine-restart" && !canResume
                          ? "Engine restarted mid-solve — re-submit workbook"
                          : "Timetable generation interrupted"}
                      </span>
                    </div>
                    <p className="text-[12.5px] leading-[1.45]">
                      {errorMessage}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {jobId &&
                      (errorKind === "network" ||
                        errorKind === "timeout" ||
                        errorKind === "http") && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={isCheckingJobStatus}
                          data-testid="check-job-status-btn"
                          onClick={() => void handleReconnectJob(jobId)}
                        >
                          <ArrowsClockwise
                            size={14}
                            className={
                              isCheckingJobStatus ? "animate-spin" : undefined
                            }
                            aria-hidden="true"
                          />
                          <span>
                            {isCheckingJobStatus
                              ? "Checking..."
                              : "Reconnect / Check Job Status"}
                          </span>
                        </Button>
                      )}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={
                        generateInputMode === "upload" && !selectedWorkbookFile
                      }
                      onClick={() => void handleRunSolver()}
                    >
                      <ArrowsClockwise size={14} aria-hidden="true" />
                      <span>Retry Generation</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </SolverExecutionConduit>
      )}

      {/* Section 4: Candidate Results, Validation Ledger & Guarded Publish Bar */}
      {candidateResult && (
        <section
          aria-label="Candidate timetable results and validation"
          data-testid="candidate-results-panel"
          className="ledger-card space-y-4 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
            <div>
              <h3 className="text-[16px] font-semibold text-[var(--ink-primary)]">
                Candidate Schedule &amp; Validation Ledger
              </h3>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                Review solver metrics, distribution validation, and
                storage guards before publishing.
              </p>
            </div>
            <Badge
              tone={validationError ? "conflict" : "lab"}
              mono
              data-testid="validation-verdict-badge"
            >
              {validationError ? "Blocked · Validation Failed" : `Passed (${BLOCKING_VALIDATION_COUNTERS.length}/${BLOCKING_VALIDATION_COUNTERS.length})`}
            </Badge>
          </div>

          {/* Summary Stats */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
            {[
              {
                label: "OR-Tools",
                value: candidateResult.stats?.status ?? "—",
              },
              {
                label: "Solve Time",
                value:
                  candidateResult.stats?.solve_ms != null
                    ? `${candidateResult.stats.solve_ms} ms`
                    : "—",
              },
              {
                label: "CSE Meetings",
                value:
                  candidateResult.stats?.meetings != null
                    ? String(candidateResult.stats.meetings)
                    : String(candidateResult.rows.length),
              },
              {
                label: "Service",
                value:
                  candidateResult.stats?.service_meetings != null
                    ? String(candidateResult.stats.service_meetings)
                    : String(candidateResult.service_rows.length),
              },
              {
                label: "Cohorts",
                value:
                  candidateResult.stats?.cohorts != null
                    ? String(candidateResult.stats.cohorts)
                    : "—",
              },
              {
                label: "Teachers",
                value:
                  candidateResult.stats?.teachers != null
                    ? String(candidateResult.stats.teachers)
                    : "—",
              },
              {
                label: "Lab Adjacent",
                value:
                  candidateResult.stats?.lab_theory_adjacent != null &&
                  candidateResult.stats?.lab_theory_pairs != null
                    ? `${candidateResult.stats.lab_theory_adjacent}/${candidateResult.stats.lab_theory_pairs}`
                    : "—",
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
              >
                <div className="text-[11px] text-[var(--ink-muted)]">
                  {stat.label}
                </div>
                <div className="font-mono-tabular mt-0.5 text-[14px] font-semibold text-[var(--ink-primary)]">
                  {stat.value}
                </div>
              </div>
            ))}
          </div>

          {/* Outcome Diagnostics & Soft Optimization Scorecard */}
          {candidateDiagnostics && (
            <SolverDiagnosticsPanel diagnostics={candidateDiagnostics} />
          )}

          {/* Co-Teacher Storage Guard Banner (F-22) */}
          {coTeacherBlockers.length > 0 && (
            <div
              role="alert"
              data-testid="coteacher-storage-guard-banner"
              className="flex items-start gap-2.5 rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] p-3.5 text-[12.5px] text-[var(--sem-conflict-ink)]"
            >
              <WarningCircle
                size={17}
                className="mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <div>
                <div className="font-semibold">
                  Shared faculty guard: {coTeacherBlockers.length} slot(s)
                  cannot publish to scalar storage
                </div>
                <p className="mt-0.5 leading-[1.45]">
                  Live database routines store only one scalar teacher acronym
                  per slot. Export this candidate as a private JSON draft or
                  download the rendered{" "}
                  <code className="font-mono-tabular">.xlsx</code> instead.
                  Affected:{" "}
                  {coTeacherBlockers
                    .slice(0, 3)
                    .map(
                      (r) =>
                        `${r.subject_code} (${extractRowTeacherCodes(r).join(" / ")})`,
                    )
                    .join(", ")}
                  .
                </p>
              </div>
            </div>
          )}

          {/* Validation Diagnostic Banner + Expandable Validation Ledger */}
          {validationError && (
            <div
              role="alert"
              data-testid="validation-blocker-banner"
              className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] p-3.5 text-[12.5px] text-[var(--sem-conflict-ink)]"
            >
              <div className="font-semibold">Publication blocked</div>
              <p className="mt-0.5 leading-[1.45]">{validationError}</p>
            </div>
          )}

          <div className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <button
              type="button"
              aria-expanded={validationExpanded}
              onClick={() => setValidationExpanded((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
            >
              <span className="flex items-center gap-2">
                {validationExpanded ? (
                  <CaretDown size={14} aria-hidden="true" />
                ) : (
                  <CaretRight size={14} aria-hidden="true" />
                )}
                <span>Validation Diagnostic Ledger</span>
              </span>
              <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
                {failingCounters.length + policyViolations.length} failing /{" "}
                {ledgerRows.length} checks
              </span>
            </button>

            {validationExpanded && (
              <div
                data-testid="validation-ledger-rows"
                className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]"
              >
                {ledgerRows.map((item) => (
                  <div
                    key={item.key}
                    data-testid={`validation-row-${item.key}`}
                    className="px-3.5 py-2 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-2 font-medium text-[var(--ink-primary)]">
                        {item.label}
                        {item.ruleId && <RuleBadge rule={item.ruleId} />}
                      </span>
                      <Badge
                        tone={item.count > 0 ? "conflict" : "lab"}
                        mono
                      >
                        {item.count}
                      </Badge>
                    </div>
                    {item.count > 0 && item.details.length > 0 && (
                      <div className="font-mono-tabular mt-1.5 space-y-1 rounded bg-[var(--bg-elevated)] p-2 text-[11px] text-[var(--ink-secondary)]">
                        {item.details.slice(0, 5).map((detail, idx) => (
                          <div key={idx}>{JSON.stringify(detail)}</div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Publish Outcome + Service Recovery Retry Audit Log */}
          {publishResult?.published && (
            <div
              role="status"
              data-testid="publish-outcome-banner"
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-control)] border p-3.5 text-[12.5px]",
                publishResult.secondaryAuditError
                  ? "border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] text-[var(--sem-joint-ink)]"
                  : "border-[var(--sem-lab-border)] bg-[var(--sem-lab-bg)] text-[var(--sem-lab-ink)]",
              )}
            >
              <div>
                <div className="font-semibold">
                  Routine is live ({publishResult.rowCount} slots published)
                </div>
                {publishResult.secondaryAuditError && (
                  <p className="mt-0.5">
                    Audit log write failed: {publishResult.secondaryAuditError}
                  </p>
                )}
              </div>
              {publishResult.retryAuditParams && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={retryingAudit}
                  onClick={() => void handleRetryAuditLog()}
                >
                  <ArrowsClockwise
                    size={14}
                    className={retryingAudit ? "animate-spin" : undefined}
                    aria-hidden="true"
                  />
                  <span>Retry Audit Log</span>
                </Button>
              )}
            </div>
          )}

          {/* Candidate Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onInspectInGrid}
              >
                <GridFour size={15} aria-hidden="true" />
                <span>Inspect in 2D Grid</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="group"
                disabled={!candidateResult.has_workbook || isDownloadingXlsx}
                onClick={() => void handleDownloadWorkbook()}
              >
                <DownloadSimple
                  size={15}
                  aria-hidden="true"
                  className="icon-action-download"
                />
                <span>
                  {isDownloadingXlsx ? "Downloading..." : "Download .xlsx"}
                </span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleExportPrivateDraft}
              >
                <FileCode size={15} aria-hidden="true" />
                <span>Export Private JSON Draft</span>
              </Button>
            </div>

            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={!canPublish}
              onClick={() => {
                setPublishError(null);
                setPublishStep("idle");
                setPublishModalOpen(true);
              }}
            >
              <span>Publish to Active Routine</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Button>
          </div>
        </section>
      )}

      {/* Blocking 3-Step Guarded Publication Confirmation Modal (F-21) */}
      <Dialog
        open={publishModalOpen}
        onOpenChange={(open) => {
          if (
            publishStep === "uploading" ||
            publishStep === "publishing" ||
            publishStep === "recording"
          ) {
            return;
          }
          setPublishModalOpen(open);
        }}
      >
        <DialogContent className="fixed left-1/2 top-1/2 w-[calc(100%-32px)] max-w-[520px] max-h-[85vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <DialogTitle className="text-[17px] font-semibold text-[var(--ink-primary)]">
                Confirm Atomic Routine Publication
              </DialogTitle>
              <DialogDescription className="mt-1 text-[13px] text-[var(--ink-secondary)]">
                3-step pipeline: upload rendered workbook, replace active
                routine transactionally, and record run history.
              </DialogDescription>
            </div>
            <button
              type="button"
              aria-label="Close publish confirmation"
              onClick={() => setPublishModalOpen(false)}
              className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 space-y-3.5 text-[13px]">
            {/* Explicit F-21 Wipe Disclosure */}
            <div
              role="alert"
              className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] p-3 text-[12.5px] text-[var(--sem-conflict-ink)]"
            >
              <strong>Permanent Schedule Replacement:</strong> Publishing
              atomically replaces all prior active schedule rows and syncs this
              routine to student and faculty apps.
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div>
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  Current Active Slots
                </div>
                <div className="font-mono-tabular text-[16px] font-semibold text-[var(--ink-primary)]">
                  {(liveRoutinesQuery.data ?? []).length}
                </div>
              </div>
              <div>
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  Incoming Slots (CSE + Service)
                </div>
                <div className="font-mono-tabular text-[16px] font-semibold text-[var(--accent-brand)]">
                  {(candidateResult?.rows.length ?? 0) +
                    (candidateResult?.service_rows.length ?? 0)}
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="publish-notes"
                className="mb-1 block text-[12px] font-medium text-[var(--ink-primary)]"
              >
                Publication Notes (optional)
              </label>
              <input
                id="publish-notes"
                type="text"
                value={publishNotes}
                onChange={(e) => setPublishNotes(e.target.value)}
                placeholder="e.g. Approved by Routine Committee v1"
                className="h-9 w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--ink-primary)] focus:border-[var(--ink-primary)] focus:outline-none"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--ink-primary)]">
              <input
                type="checkbox"
                checked={notifyUsers}
                onChange={(e) => setNotifyUsers(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent-brand)]"
              />
              <span>Notify students &amp; teachers via campus broadcast</span>
            </label>

            {/* Live 3-Step Indicators */}
            {publishStep !== "idle" && (
              <ol className="space-y-1.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-[12px]">
                {[
                  { id: "uploading", label: "1. Upload .xlsx workbook artifact" },
                  { id: "publishing", label: "2. Apply atomic schedule update" },
                  { id: "recording", label: "3. Record run audit log & broadcast" },
                ].map((s) => (
                  <li key={s.id} className="flex items-center justify-between">
                    <span>{s.label}</span>
                    <span className="font-mono-tabular text-[11px] uppercase">
                      {publishStep === s.id ? "Running..." : publishStep === "done" ? "Done" : "Queued"}
                    </span>
                  </li>
                ))}
              </ol>
            )}

            {publishError && (
              <div
                role="alert"
                className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2 text-[12px] text-[var(--sem-conflict-ink)]"
              >
                {publishError}
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={
                publishStep === "uploading" ||
                publishStep === "publishing" ||
                publishStep === "recording"
              }
              onClick={() => setPublishModalOpen(false)}
            >
              Cancel
            </Button>
            <HoldToConfirmButton
              variant="primary"
              size="md"
              holdDurationMs={800}
              data-testid="generate-confirm-publish-btn"
              label={
                publishStep === "uploading" ||
                publishStep === "publishing" ||
                publishStep === "recording"
                  ? "Publishing..."
                  : "Publish Now"
              }
              holdingLabel="Keep holding to publish…"
              confirmedLabel="Publishing…"
              cancelHint="Hold 0.8s or press Enter"
              disabled={
                publishStep === "uploading" ||
                publishStep === "publishing" ||
                publishStep === "recording"
              }
              onConfirm={handleConfirmPublish}
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
