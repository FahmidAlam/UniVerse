import { z } from "zod";
import { ClockTime } from "@/core/utils/clockTime";
import {
  fetchRoutines,
  replaceDevPreviewRoutines,
  teacherCodesOf,
} from "@/features/routine/services/routineService";
import {
  assessBaselineConfigForPublish,
  blockingValidationErrorFor,
  extractRowTeacherCodes,
  findCoTeacherBlockers,
} from "@/features/routine/services/validationGate";
import type {
  BaselineConfigCounts,
  EngineConfigPayload,
  EngineResultResponse,
  EngineStats,
  EngineStatusResponse,
  EngineValidation,
  ParsedRenderedWorkbookResponse,
  PublishPipelineResult,
  ReadinessReport,
  ResolvedFacultyOffDay,
  RetryAuditParams,
  RoutineRow,
  SolverConflictItem,
  SolverOutcomeDiagnostics,
  SolverOutcomeStatus,
  SolverSoftMetrics,
  UploadValidationPolicy,
} from "@/features/routine/types";
import { getEngineBaseUrl } from "@/services/engineHealth";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

const ENGINE_REQUEST_TIMEOUT_MS = 90_000;
/** The Ready check reads the workbook, and the free server may first have to wake up. */
const READY_CHECK_TIMEOUT_MS = 180_000;
export const MAX_WORKBOOK_UPLOAD_BYTES = 15 * 1024 * 1024;
export const DEFAULT_SOLVE_TIME_LIMIT_S = 180;
export const UI_DEFAULT_SOLVE_TIME_LIMIT_S = 600;
export const DEFAULT_POLL_INTERVAL_MS = 2_000;
export const DEFAULT_MAX_POLLS = 600;
export const RATE_LIMIT_BACKOFF_MS = 4_000;
export const MAX_CONSECUTIVE_POLL_ERRORS = 4; // Fails on 5th consecutive non-429 non-transient error
export const TRANSIENT_POLL_BACKOFF_MS: readonly number[] = [
  2_000,
  3_000,
  4_000,
  5_000,
  6_000,
  8_000,
  8_000,
  8_000,
  8_000,
  8_000,
]; // ~58s bounded recovery window for Render restarts / proxy blips
export const MAX_TRANSIENT_POLL_RETRIES = TRANSIENT_POLL_BACKOFF_MS.length;

export interface PollReconnectState {
  active: boolean;
  attempt: number;
  maxAttempts: number;
  reason?: string;
}

const RAW_BROWSER_NETWORK_RE =
  /^(failed to fetch|load failed|networkerror|the internet connection appears to be offline|network request failed)/i;

export function formatEngineNetworkError(err: unknown): string {
  const raw = err instanceof Error ? err.message.trim() : "";
  if (!raw || RAW_BROWSER_NETWORK_RE.test(raw)) {
    return "Unable to reach the timetable engine — the service may be restarting or experiencing a brief network interruption.";
  }
  return raw;
}

export type EngineErrorKind =
  | "auth"
  | "engine-restart"
  | "rate-limited"
  | "payload-too-large"
  | "solver-failed"
  | "network"
  | "timeout"
  | "http";

export class EngineJobError extends Error {
  readonly kind: EngineErrorKind;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly diagnostics?: SolverOutcomeDiagnostics;
  /** The finished steps are saved on the server and can be continued. */
  readonly canResume: boolean;

  constructor(
    kind: EngineErrorKind,
    message: string,
    status?: number,
    retryAfterSeconds?: number,
    diagnostics?: SolverOutcomeDiagnostics,
    canResume = false,
  ) {
    super(message);
    this.name = "EngineJobError";
    this.kind = kind;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.diagnostics = diagnostics;
    this.canResume = canResume;
  }
}

const SolverOutcomeSchema = z.enum([
  "OPTIMAL",
  "FEASIBLE",
  "INFEASIBLE",
  "TIME_LIMIT_EXHAUSTED",
  "UNKNOWN",
  "INPUT_ERROR",
  "RULE_CHECK_FAILED",
]);

const SolverConflictSchema = z
  .object({
    rule: z.string(),
    rule_id: z.string().optional(),
    legacy_rule: z.string().optional(),
    legacy_ids: z.array(z.string()).optional(),
    severity: z.string().default("blocker"),
    code: z.string().default("conflict"),
    entity_type: z.string().default("policy"),
    entity_id: z.string().default(""),
    message: z.string(),
    suggested_route: z.string().optional(),
    proven: z.boolean().default(false),
  })
  .passthrough();

const EngineSubmitSchema = z.object({
  job_id: z.string().min(1),
  survives_restart: z.boolean().optional(),
});

const SolverProgressDetailSchema = z
  .object({
    phase: z.string(),
    label: z.string(),
    online_floor: z.number().nullable().optional(),
    online_current: z.number().nullable().optional(),
    daytime_utilization_pct: z.number().nullable().optional(),
  })
  .passthrough();

const EngineStatusSchema = z.object({
  job_id: z.string().min(1),
  state: z.enum([
    "queued",
    "ingesting",
    "solving",
    "rendering",
    "done",
    "failed",
  ]),
  progress: z.number().default(0),
  progress_detail: SolverProgressDetailSchema.optional().nullable(),
  outcome: SolverOutcomeSchema.optional(),
  raw_status: z.string().optional(),
  termination_reason: z.string().optional(),
  proven_infeasible: z.boolean().optional(),
  conflicts: z.array(SolverConflictSchema).optional(),
  soft_metrics: z.record(z.string(), z.unknown()).optional().nullable(),
  stats: z.record(z.string(), z.unknown()).optional(),
  validation: z.record(z.string(), z.unknown()).optional().nullable(),
  source_contract: z.record(z.string(), z.unknown()).optional().nullable(),
  error: z.string().optional().nullable(),
  resume_count: z.number().optional(),
  can_resume: z.boolean().optional(),
});

const ReadinessItemSchema = SolverConflictSchema;

const ReadinessReportSchema = z.object({
  ready: z.boolean(),
  blockers: z.array(ReadinessItemSchema),
  warnings: z.array(ReadinessItemSchema),
  notes: z.array(ReadinessItemSchema),
  capacity: z.array(
    z.object({
      kind: z.string(),
      label: z.string(),
      needed: z.number(),
      available: z.number(),
      spare: z.number(),
      by_calendar: z
        .object({ bi: z.number(), tri: z.number(), other: z.number() })
        .optional(),
      rooms: z.array(z.object({ name: z.string(), slots: z.number() })),
      may_use_labs: z.number().default(0),
    }),
  ),
  totals: z.object({
    courses: z.number(),
    classes: z.number(),
    teachers: z.number(),
    other_department_classes: z.number().optional(),
  }),
});

const EngineRowSchema = z
  .object({
    id: z.union([z.string(), z.number()]).transform(String),
    day: z.string(),
    period: z.number().optional(),
    time_start: z.string(),
    time_end: z.string(),
    subject: z.string(),
    subject_code: z.string(),
    teacher_name: z.string().nullable().optional().default(null),
    teacher_code: z.string().nullable().optional().default(null),
    room: z.string().default("TBA"),
    batch: z.union([z.string(), z.number()]).transform(String),
    section: z.string().default(""),
    semester: z.number().int().default(1),
    is_active: z.boolean().default(true),
    is_service: z.boolean().default(false),
    oid: z.number().optional(),
    teachers: z.array(z.string()).optional(),
    teacher_codes: z.array(z.string()).optional(),
    teacher_state: z.enum(["assigned", "pending"]).optional(),
    is_lab: z.boolean().optional(),
  })
  .passthrough();

export interface DurableSolverJobSummary {
  job_id: string;
  state: "queued" | "ingesting" | "solving" | "rendering" | "done" | "failed" | string;
  progress: number;
  outcome?: string | null;
  raw_status?: string | null;
  termination_reason?: string | null;
  proven_infeasible?: boolean;
  scheduling_scope_id?: string | null;
  revision_id?: string | null;
  revision_version?: number | null;
  policy_snapshot_id?: string | null;
  semester_label?: string | null;
  workbook_storage_path?: string | null;
  has_workbook?: boolean;
  error?: string | null;
  stats?: Record<string, unknown> | null;
  created_at?: string | null;
  updated_at?: string | null;
}

const DurableSolverJobSummarySchema = z
  .object({
    job_id: z.string(),
    state: z.string(),
    progress: z.number().default(0),
    outcome: z.string().nullable().optional(),
    raw_status: z.string().nullable().optional(),
    termination_reason: z.string().nullable().optional(),
    proven_infeasible: z.boolean().optional(),
    scheduling_scope_id: z.string().nullable().optional(),
    revision_id: z.string().nullable().optional(),
    revision_version: z.number().nullable().optional(),
    policy_snapshot_id: z.string().nullable().optional(),
    semester_label: z.string().nullable().optional(),
    workbook_storage_path: z.string().nullable().optional(),
    has_workbook: z.boolean().optional(),
    error: z.string().nullable().optional(),
    stats: z.record(z.string(), z.unknown()).nullable().optional(),
    created_at: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional(),
  })
  .passthrough();

const EngineResultSchema = z.object({
  job_id: z.string().min(1),
  outcome: SolverOutcomeSchema.optional(),
  raw_status: z.string().optional(),
  termination_reason: z.string().optional(),
  proven_infeasible: z.boolean().optional(),
  conflicts: z.array(SolverConflictSchema).optional(),
  error: z.string().optional().nullable(),
  soft_metrics: z.record(z.string(), z.unknown()).optional().nullable(),
  rows: z.array(EngineRowSchema),
  service_rows: z.array(EngineRowSchema).default([]),
  stats: z.record(z.string(), z.unknown()),
  validation: z
    .object({
      ok: z.boolean(),
    })
    .passthrough(),
  source_contract: z
    .object({
      source_sha256: z.string(),
      revision: z.number(),
      invalidated_artifacts: z.array(z.string()).default([]),
    })
    .passthrough()
    .optional()
    .nullable(),
  report: z
    .object({
      source_contract: z.record(z.string(), z.unknown()).optional().nullable(),
      cohorts: z.array(z.string()).default([]),
      meta: z.record(z.string(), z.unknown()).default({}),
      excluded: z.array(z.record(z.string(), z.unknown())).default([]),
      warnings: z.array(z.string()).default([]),
      offerings: z.array(z.record(z.string(), z.unknown())).default([]),
    })
    .passthrough(),
  has_workbook: z.boolean().default(false),
});

const ParsedRenderedWorkbookSchema = z.object({
  rows: z.array(EngineRowSchema),
  service_rows: z.array(EngineRowSchema).default([]),
  warnings: z.array(z.string()).default([]),
  stats: z.record(z.string(), z.unknown()).default({}),
  validation: z
    .object({
      ok: z.boolean(),
    })
    .passthrough(),
  detected_format: z.string().default("UniVerse day sheets"),
  sheet_names: z.array(z.string()).default([]),
  detected_periods: z
    .array(
      z.object({
        period_index: z.number(),
        col_letter: z.string(),
        start_time: z.string(),
        end_time: z.string(),
      }),
    )
    .optional(),
  detected_break: z
    .object({
      after_period_index: z.number(),
      label: z.string(),
      col_letter: z.string(),
    })
    .nullable()
    .optional(),
  detected_semester: z.string().nullable().optional(),
  detected_jummah_period: z.number().nullable().optional(),
});

function parseRetryAfterHeader(res: Response): number | undefined {
  const raw = res.headers.get("Retry-After") ?? res.headers.get("retry-after");
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Deterministic zero-network parsed workbook fixture for Dev Preview mode.
 */
export async function buildDevPreviewParsedWorkbook(
  label?: string,
  validationPolicy?: Partial<UploadValidationPolicy>,
): Promise<ParsedRenderedWorkbookResponse> {
  const allRows = await fetchRoutines(true);
  const rows = allRows.filter((r) => !r.is_service);
  const serviceRows = allRows.filter((r) => r.is_service);
  const cohorts = new Set(allRows.map((r) => `${r.batch}-${r.section}`));
  const teachers = new Set(
    allRows
      .map((r) => r.teacher_code)
      .filter((c): c is string => Boolean(c && c.trim())),
  );
  const days = new Set(allRows.map((r) => r.day));

  return {
    rows,
    service_rows: serviceRows,
    warnings: label
      ? [`Dev Preview fixture loaded for ${label} (zero remote network requests).`]
      : [],
    stats: {
      meetings: rows.length,
      service_meetings: serviceRows.length,
      total_meetings: allRows.length,
      cohorts: cohorts.size,
      teachers: teachers.size,
      days: days.size,
      sheets_parsed: days.size,
    },
    validation: {
      ok: true,
      teacher_clashes: 0,
      cohort_clashes: 0,
      room_clashes: 0,
      invalid_time_slots: 0,
      pending_faculty_assignments: 0,
      unresolved_faculty_names: 0,
      unavailable_room_assignments: 0,
      blocked_period_violations: 0,
      applied_policy: validationPolicy ?? {
        friday_jummah_mode: "auto",
        check_settings_blocked_periods: false,
        check_teacher_off_days: false,
        check_room_and_lab_rules: false,
        check_committee_rules: true,
      },
      details: {},
    },
    detected_format: "UniVerse day sheets",
    sheet_names: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    detected_periods: [],
    detected_break: null,
    detected_semester: null,
    detected_jummah_period: null,
  };
}

/**
 * Phase 3B non-mutating rendered-workbook parser (`POST /api/timetable/parse-rendered-workbook`).
 * Sends Bearer JWT when signed in and maps 401/403/413/429 (with Retry-After) cleanly.
 */
export async function parseRenderedWorkbook(
  file: File | Blob,
  options?: {
    filename?: string;
    config?: EngineConfigPayload | Record<string, unknown>;
    subjectTitles?: Record<string, string>;
    validationPolicy?: Partial<UploadValidationPolicy>;
    signal?: AbortSignal;
  },
): Promise<ParsedRenderedWorkbookResponse> {
  if (file.size > MAX_WORKBOOK_UPLOAD_BYTES) {
    throw new EngineJobError(
      "payload-too-large",
      "Workbook exceeds the 15 MiB upload limit.",
      413,
    );
  }

  const baseUrl = getEngineBaseUrl();
  const form = new FormData();
  const resolvedName =
    options?.filename ||
    (file instanceof File && file.name ? file.name : "routine.xlsx");
  const safeFilename = resolvedName.toLowerCase().endsWith(".xlsx")
    ? resolvedName
    : `${resolvedName}.xlsx`;
  form.append("file", file, safeFilename);
  if (options?.config) {
    form.append("config", JSON.stringify(options.config));
  }
  if (options?.subjectTitles && Object.keys(options.subjectTitles).length > 0) {
    form.append("subject_titles", JSON.stringify(options.subjectTitles));
  }
  if (options?.validationPolicy) {
    form.append("validation_policy", JSON.stringify(options.validationPolicy));
  }

  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(
    `${baseUrl}/api/timetable/parse-rendered-workbook`,
    {
      method: "POST",
      ...(Object.keys(authHeaders).length > 0 ? { headers: authHeaders } : {}),
      body: form,
    },
    options?.signal,
  );

  if (!res.ok) {
    const detail = await readErrorDetail(res);
    if (res.status === 401 || res.status === 403) {
      throw new EngineJobError(
        "auth",
        `Engine authorization failed (${res.status}): ${detail}`,
        res.status,
      );
    }
    if (res.status === 413) {
      throw new EngineJobError(
        "payload-too-large",
        detail || "Workbook exceeds the 15 MiB upload or archive safety limit.",
        413,
      );
    }
    if (res.status === 429) {
      const retryAfter = parseRetryAfterHeader(res);
      const retryHint = retryAfter
        ? ` Please retry in ${retryAfter}s.`
        : " Please wait a moment and retry.";
      throw new EngineJobError(
        "rate-limited",
        `${detail || "Workbook parser rate limit reached."}${retryHint}`,
        429,
        retryAfter,
      );
    }
    throw new EngineJobError(
      "http",
      `Workbook parsing failed (${res.status}): ${detail}`,
      res.status,
    );
  }

  const parsed = ParsedRenderedWorkbookSchema.safeParse(await res.json());
  if (!parsed.success) {
    throw new EngineJobError(
      "http",
      `Parsed workbook response schema mismatch: ${parsed.error.issues[0]?.message ?? "invalid payload"}`,
    );
  }

  return parsed.data as unknown as ParsedRenderedWorkbookResponse;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  externalSignal?: AbortSignal,
  timeoutMs = ENGINE_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new EngineJobError(
        externalSignal?.aborted ? "network" : "timeout",
        externalSignal?.aborted
          ? "Generation polling cancelled."
          : `Timetable engine request timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
      );
    }
    throw new EngineJobError("network", formatEngineNetworkError(err));
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

async function getEngineAuthHeaders(): Promise<Record<string, string>> {
  if (!isSupabaseConfigured || !supabase) return {};
  try {
    const { data } = await supabase.auth.getSession();
    let session = data.session;
    // Proactively refresh if token is within 60 seconds of expiry during a long solve.
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      session?.expires_at &&
      session.expires_at <= nowSec + 60 &&
      typeof supabase.auth.refreshSession === "function"
    ) {
      try {
        const refreshed = await supabase.auth.refreshSession();
        if (refreshed.data.session?.access_token) {
          session = refreshed.data.session;
        }
      } catch {
        // Fall back to existing token if refresh fails transiently
      }
    }
    const token = session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function readErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    const parsed = JSON.parse(text) as { detail?: unknown; error?: unknown };
    if (typeof parsed.detail === "string") return parsed.detail;
    if (typeof parsed.error === "string") return parsed.error;
    return text;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export async function submitGenerationJob({
  file,
  configJson,
  timeLimitS = DEFAULT_SOLVE_TIME_LIMIT_S,
  semesterLabel,
  inputFingerprint,
  signal,
}: {
  file: Blob | File;
  configJson: string;
  timeLimitS?: number;
  /** Lets Resume notice that the distribution or settings changed since. */
  inputFingerprint?: string | null;
  semesterLabel?: string | null;
  signal?: AbortSignal;
}): Promise<{ job_id: string; survives_restart?: boolean }> {
  const baseUrl = getEngineBaseUrl();
  const form = new FormData();
  const filename =
    file instanceof File && file.name ? file.name : "distribution.xlsx";
  form.append("file", file, filename);
  form.append("config", configJson);
  form.append("time_limit_s", String(timeLimitS));
  if (semesterLabel && semesterLabel.trim()) {
    form.append("semester_label", semesterLabel.trim());
  }
  if (inputFingerprint) {
    form.append("input_fingerprint", inputFingerprint);
  }

  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(
    `${baseUrl}/api/timetable/generate`,
    {
      method: "POST",
      ...(Object.keys(authHeaders).length > 0 ? { headers: authHeaders } : {}),
      body: form,
    },
    signal,
  );

  if (!res.ok) {
    const detail = await readErrorDetail(res);
    const kind: EngineErrorKind =
      res.status === 401 || res.status === 403
        ? "auth"
        : res.status === 429
          ? "rate-limited"
          : "http";
    throw new EngineJobError(
      kind,
      `Engine submission failed (${res.status}): ${detail}`,
      res.status,
    );
  }

  const parsed = EngineSubmitSchema.safeParse(await res.json());
  if (!parsed.success) {
    throw new EngineJobError(
      "http",
      "Engine did not return a valid job_id.",
    );
  }

  return parsed.data;
}

/** The Ready check: the solver's own input checks, without solving. */
export async function checkReadiness({
  file,
  configJson,
  signal,
}: {
  file: File;
  configJson: string;
  signal?: AbortSignal;
}): Promise<ReadinessReport> {
  const form = new FormData();
  form.append("file", file, file.name || "distribution.xlsx");
  form.append("config", configJson);
  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(
    `${getEngineBaseUrl()}/api/timetable/check`,
    {
      method: "POST",
      ...(Object.keys(authHeaders).length > 0 ? { headers: authHeaders } : {}),
      body: form,
    },
    signal,
    READY_CHECK_TIMEOUT_MS,
  );
  if (!res.ok) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      res.status === 401 || res.status === 403
        ? "auth"
        : res.status === 429
          ? "rate-limited"
          : "http",
      res.status === 404
        ? "The engine is older than this page and has no Ready check yet."
        : detail,
      res.status,
    );
  }
  const parsed = ReadinessReportSchema.safeParse(await res.json());
  if (!parsed.success) {
    throw new EngineJobError("http", "The engine sent an unreadable Ready check.");
  }
  return parsed.data as ReadinessReport;
}

/** Continues a stopped routine from its last finished step, or from the beginning. */
export async function resumeJob(
  jobId: string,
  {
    startOver = false,
    inputFingerprint,
    signal,
  }: {
    startOver?: boolean;
    inputFingerprint?: string | null;
    signal?: AbortSignal;
  } = {},
): Promise<void> {
  const params = new URLSearchParams();
  if (startOver) params.set("start_over", "true");
  if (inputFingerprint) params.set("input_fingerprint", inputFingerprint);
  const query = params.toString();
  const res = await fetchWithTimeout(
    `${getEngineBaseUrl()}/api/timetable/jobs/${encodeURIComponent(jobId)}/resume${query ? `?${query}` : ""}`,
    { method: "POST", headers: await getEngineAuthHeaders() },
    signal,
  );
  if (!res.ok) {
    throw new EngineJobError(
      res.status === 401 || res.status === 403 ? "auth" : "http",
      await readErrorDetail(res),
      res.status,
    );
  }
}

/** Short hash of everything a routine is built from. Null where the browser has no crypto. */
export async function fingerprintInput(
  ...parts: ReadonlyArray<string | Uint8Array>
): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const encoder = new TextEncoder();
  const digests = await Promise.all(
    parts.map((part) =>
      crypto.subtle.digest(
        "SHA-256",
        new Uint8Array(typeof part === "string" ? encoder.encode(part) : part),
      ),
    ),
  );
  const all = await crypto.subtle.digest("SHA-256", await new Blob(digests).arrayBuffer());
  return Array.from(new Uint8Array(all), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function pollJobStatus(
  jobId: string,
  signal?: AbortSignal,
): Promise<EngineStatusResponse> {
  const baseUrl = getEngineBaseUrl();
  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(
    `${baseUrl}/api/timetable/status/${encodeURIComponent(jobId)}`,
    {
      method: "GET",
      headers: { Accept: "application/json", ...authHeaders },
    },
    signal,
  );

  if (res.status === 401 || res.status === 403) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      "auth",
      `Engine authorization failed (${res.status}): ${detail}`,
      res.status,
    );
  }

  if (res.status === 429) {
    throw new EngineJobError(
      "rate-limited",
      "Engine edge proxy rate limit (429). Backing off...",
      429,
    );
  }

  if (res.status === 404) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      "engine-restart",
      detail.toLowerCase().includes("unknown job_id")
        ? "Engine restarted mid-solve (404 Unknown job_id) — re-submit workbook."
        : `Job not found (404): ${detail}`,
      404,
    );
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    throw new EngineJobError(
      "network",
      `Timetable engine is temporarily unavailable (HTTP ${res.status}) — it may be restarting.`,
      res.status,
    );
  }

  if (!res.ok) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      "http",
      `Could not read job status (${res.status}): ${detail}`,
      res.status,
    );
  }

  const parsed = EngineStatusSchema.safeParse(await res.json());
  if (!parsed.success) {
    throw new EngineJobError(
      "http",
      "Engine returned an unreadable status payload.",
    );
  }

  return parsed.data as EngineStatusResponse;
}

export async function fetchJobResult(
  jobId: string,
  signal?: AbortSignal,
): Promise<EngineResultResponse> {
  const baseUrl = getEngineBaseUrl();
  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(
    `${baseUrl}/api/timetable/result/${encodeURIComponent(jobId)}`,
    {
      method: "GET",
      headers: { Accept: "application/json", ...authHeaders },
    },
    signal,
  );

  if (res.status === 401 || res.status === 403) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      "auth",
      `Engine authorization failed (${res.status}): ${detail}`,
      res.status,
    );
  }

  if (res.status === 404) {
    throw new EngineJobError(
      "engine-restart",
      "Engine restarted before results were retrieved (404 Unknown job_id) — re-submit workbook.",
      404,
    );
  }

  if (!res.ok) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      "http",
      `Could not fetch generated timetable (${res.status}): ${detail}`,
      res.status,
    );
  }

  const parsed = EngineResultSchema.safeParse(await res.json());
  if (!parsed.success) {
    throw new EngineJobError(
      "http",
      `Generated timetable response schema mismatch: ${parsed.error.issues[0]?.message ?? "invalid payload"}`,
    );
  }

  return parsed.data as unknown as EngineResultResponse;
}

export async function downloadJobWorkbook(
  jobId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const baseUrl = getEngineBaseUrl();
  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(
    `${baseUrl}/api/timetable/download/${encodeURIComponent(jobId)}`,
    {
      method: "GET",
      ...(Object.keys(authHeaders).length > 0 ? { headers: authHeaders } : {}),
    },
    signal,
  );

  if (res.status === 401 || res.status === 403) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      "auth",
      `Engine authorization failed (${res.status}): ${detail}`,
      res.status,
    );
  }

  if (res.status === 404) {
    throw new EngineJobError(
      "engine-restart",
      "Engine restarted before workbook download (404 Unknown job_id) — re-submit workbook.",
      404,
    );
  }

  if (!res.ok) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      "http",
      `Could not download workbook (${res.status}): ${detail}`,
      res.status,
    );
  }

  return await res.blob();
}

/** The classes of a routine as the engine wants them, and the ones outside the slot grid. */
function engineClassesOf(
  rows: readonly RoutineRow[],
  periods: readonly { idx: number; start: string; end: string }[],
) {
  const offGrid: string[] = [];
  const classes = rows
    .filter((r) => r.is_active !== false)
    .map((r) => {
      const period = periods.find(
        (p) =>
          ClockTime.toHm(p.start) === ClockTime.toHm(r.time_start) &&
          ClockTime.toHm(p.end) === ClockTime.toHm(r.time_end),
      );
      if (!period) {
        offGrid.push(`${r.subject_code} ${r.batch}-${r.section}, ${r.day} ${ClockTime.toHm(r.time_start)}`);
      }
      return {
        batch: r.batch,
        section: r.section,
        day: r.day,
        period: period?.idx ?? 0,
        subject_code: r.subject_code,
        teacher_code: r.teacher_code,
        teacher_codes: teacherCodesOf(r),
        room: r.room,
      };
    });
  return { classes, offGrid };
}

const RoutineRuleCheckSchema = z.object({
  checked: z.boolean(),
  ok: z.boolean(),
  unchecked_classes: z.number().default(0),
  rules: z.array(
    z.object({
      key: z.string(),
      rule_id: z.string(),
      label: z.string(),
      count: z.number(),
      blocking: z.boolean(),
      details: z.array(z.object({ message: z.string() }).passthrough()).default([]),
    }),
  ),
});
export type RoutineRuleCheck = z.infer<typeof RoutineRuleCheckSchema>;

/**
 * The same final check a generated routine gets, for a routine edited by hand.
 * Classes outside the slot grid are left out. Nothing is solved or saved.
 */
export async function checkRoutineRules(
  rows: readonly RoutineRow[],
  config: EngineConfigPayload,
): Promise<RoutineRuleCheck> {
  const { classes } = engineClassesOf(rows, config.settings.periods);
  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(
    `${getEngineBaseUrl()}/api/timetable/check-routine`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ rows: classes.filter((c) => c.period > 0), config }),
    },
  );
  if (!res.ok) throw new Error(await readErrorDetail(res));
  return RoutineRuleCheckSchema.parse(await res.json());
}

/** What an edit breaks that was not already broken before it. */
export function newRuleProblems(before: RoutineRuleCheck, after: RoutineRuleCheck): string[] {
  const known = new Set(before.rules.flatMap((r) => r.details.map((d) => `${r.key}|${d.message}`)));
  return after.rules.flatMap((r) =>
    r.details
      .filter((d) => !known.has(`${r.key}|${d.message}`))
      .map((d) => `${r.label}: ${d.message}`),
  );
}

/**
 * The Excel file of the routine as it is now: appointed teachers, Special courses,
 * moved classes and new slot times included. Nothing is solved or saved.
 */
export async function exportRoutineWorkbook(
  rows: readonly RoutineRow[],
  configJson: string,
  periods: readonly { idx: number; start: string; end: string }[],
): Promise<Blob> {
  const { classes, offGrid } = engineClassesOf(rows, periods);
  if (classes.length === 0) throw new Error("The routine has no classes.");
  if (offGrid.length > 0) {
    throw new Error(
      `${offGrid.length} ${offGrid.length === 1 ? "class has" : "classes have"} a time that is not a slot in Settings: ${offGrid.slice(0, 3).join("; ")}${offGrid.length > 3 ? " …" : ""}. Move them to a slot first.`,
    );
  }
  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(`${getEngineBaseUrl()}/api/timetable/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({ rows: classes, config: JSON.parse(configJson) as unknown }),
  });
  if (!res.ok) throw new Error(await readErrorDetail(res));
  return res.blob();
}

export function triggerBrowserDownload(data: Blob | string, filename: string): void {
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: "application/json;charset=utf-8" })
      : data;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new EngineJobError("network", "Polling cancelled."));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new EngineJobError("network", "Polling cancelled."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function fetchRecentSolverJobs({
  limit = 10,
  signal,
}: {
  limit?: number;
  signal?: AbortSignal;
} = {}): Promise<DurableSolverJobSummary[]> {
  const baseUrl = getEngineBaseUrl();
  const params = new URLSearchParams({ limit: String(limit) });

  const authHeaders = await getEngineAuthHeaders();
  const res = await fetchWithTimeout(
    `${baseUrl}/api/timetable/jobs?${params.toString()}`,
    {
      method: "GET",
      headers: { Accept: "application/json", ...authHeaders },
    },
    signal,
  );
  if (!res.ok) {
    const detail = await readErrorDetail(res);
    throw new EngineJobError(
      res.status === 401 || res.status === 403 ? "auth" : "http",
      `Could not list recent solver jobs (${res.status}): ${detail}`,
      res.status,
    );
  }
  const body = (await res.json()) as { jobs?: unknown[] };
  const rawList = Array.isArray(body?.jobs) ? body.jobs : [];
  const jobs: DurableSolverJobSummary[] = [];
  for (const item of rawList) {
    const parsed = DurableSolverJobSummarySchema.safeParse(item);
    if (parsed.success) {
      jobs.push(parsed.data as DurableSolverJobSummary);
    }
  }
  return jobs;
}

export function extractOutcomeDiagnostics(
  source: Pick<
    EngineStatusResponse | EngineResultResponse,
    | "outcome"
    | "raw_status"
    | "termination_reason"
    | "proven_infeasible"
    | "conflicts"
    | "error"
    | "stats"
    | "validation"
    | "soft_metrics"
  >,
): SolverOutcomeDiagnostics | undefined {
  const rawOutcome =
    source.outcome ??
    source.stats?.outcome ??
    (typeof source.stats?.status === "string" &&
    (source.stats.status === "OPTIMAL" ||
      source.stats.status === "FEASIBLE" ||
      source.stats.status === "INFEASIBLE")
      ? (source.stats.status as SolverOutcomeStatus)
      : undefined);

  if (!rawOutcome && !source.conflicts?.length) return undefined;

  const outcome: SolverOutcomeStatus = rawOutcome ?? "INFEASIBLE";
  const resolvedOffDays = (
    source.stats?.resolved_faculty_off_days ??
    source.validation?.resolved_faculty_off_days ??
    (source.soft_metrics as { resolved_faculty_off_days?: unknown } | null)
      ?.resolved_faculty_off_days ??
    (source.validation?.soft_metrics as { resolved_faculty_off_days?: unknown } | null)
      ?.resolved_faculty_off_days
  ) as ResolvedFacultyOffDay[] | undefined;

  return {
    outcome,
    raw_status: source.raw_status ?? source.stats?.status ?? outcome,
    termination_reason:
      source.termination_reason ??
      source.stats?.termination_reason ??
      outcome.toLowerCase(),
    proven_infeasible: Boolean(
      source.proven_infeasible ?? outcome === "INFEASIBLE",
    ),
    conflicts: (source.conflicts ?? []) as SolverConflictItem[],
    error: source.error ?? null,
    soft_metrics: (source.soft_metrics ??
      source.validation?.soft_metrics ??
      null) as SolverSoftMetrics | null,
    ...(Array.isArray(resolvedOffDays)
      ? { resolved_faculty_off_days: resolvedOffDays }
      : {}),
  };
}

function isTransientPollError(err: unknown): boolean {
  if (err instanceof EngineJobError) {
    if (err.kind === "network" || err.kind === "timeout") return true;
    if (err.status === 502 || err.status === 503 || err.status === 504) return true;
  }
  return false;
}

export async function runResilientJobPolling({
  jobId,
  onStatus,
  onBackoff,
  onReconnecting,
  signal,
  sleepFn = defaultSleep,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  maxPolls = DEFAULT_MAX_POLLS,
  timeLimitS,
  backoffMs = RATE_LIMIT_BACKOFF_MS,
  transientBackoffScheduleMs = TRANSIENT_POLL_BACKOFF_MS,
}: {
  jobId: string;
  onStatus?: (status: EngineStatusResponse) => void;
  onBackoff?: (active: boolean) => void;
  onReconnecting?: (info: PollReconnectState) => void;
  signal?: AbortSignal;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  pollIntervalMs?: number;
  maxPolls?: number;
  timeLimitS?: number;
  backoffMs?: number;
  transientBackoffScheduleMs?: readonly number[];
}): Promise<EngineResultResponse> {
  const effectiveMaxPolls =
    typeof timeLimitS === "number" && timeLimitS > 0 && pollIntervalMs > 0
      ? Math.max(maxPolls, Math.ceil(((timeLimitS + 300) * 1000) / pollIntervalMs))
      : maxPolls;
  let consecutiveErrors = 0;
  let consecutiveTransientErrors = 0;
  const maxTransientRetries = Math.max(1, transientBackoffScheduleMs.length);
  let lastSeen = "";

  for (let attempt = 0; attempt < effectiveMaxPolls; attempt++) {
    if (signal?.aborted) {
      throw new EngineJobError("network", "Polling cancelled.");
    }

    let status: EngineStatusResponse | null = null;
    try {
      status = await pollJobStatus(jobId, signal);
      consecutiveErrors = 0;
      if (consecutiveTransientErrors > 0) {
        consecutiveTransientErrors = 0;
        onReconnecting?.({
          active: false,
          attempt: 0,
          maxAttempts: maxTransientRetries,
        });
      }
      onBackoff?.(false);
    } catch (err) {
      if (signal?.aborted) {
        throw new EngineJobError("network", "Polling cancelled.");
      }
      if (
        err instanceof EngineJobError &&
        (err.kind === "engine-restart" || err.kind === "auth")
      ) {
        throw err;
      }
      const is429 =
        (err instanceof EngineJobError && err.kind === "rate-limited") ||
        (err instanceof Error && err.message.includes("429"));
      if (is429) {
        onBackoff?.(true);
        await sleepFn(backoffMs, signal);
        continue;
      }
      if (isTransientPollError(err)) {
        consecutiveTransientErrors += 1;
        const reason =
          err instanceof Error ? err.message : formatEngineNetworkError(err);
        if (consecutiveTransientErrors > maxTransientRetries) {
          onReconnecting?.({
            active: false,
            attempt: maxTransientRetries,
            maxAttempts: maxTransientRetries,
          });
          throw new EngineJobError(
            "network",
            `Lost connection to the timetable engine after ${maxTransientRetries} reconnect attempts (${reason}). Use "Check Job Status" to see if Job ${jobId} finished on the server, or retry generation.`,
            err instanceof EngineJobError ? err.status : undefined,
          );
        }
        onReconnecting?.({
          active: true,
          attempt: consecutiveTransientErrors,
          maxAttempts: maxTransientRetries,
          reason,
        });
        const delayMs =
          transientBackoffScheduleMs[
            Math.min(consecutiveTransientErrors - 1, transientBackoffScheduleMs.length - 1)
          ] ?? pollIntervalMs;
        await sleepFn(delayMs, signal);
        continue;
      }
      consecutiveErrors += 1;
      if (consecutiveErrors > MAX_CONSECUTIVE_POLL_ERRORS) {
        throw err;
      }
    }

    if (status) {
      onStatus?.(status);
      // A resumed routine can take longer than one time limit. Keep waiting as
      // long as it moves; give up only when nothing has changed for a whole limit.
      const seen = JSON.stringify([
        status.state,
        status.progress,
        status.progress_detail ?? null,
        status.resume_count ?? 0,
      ]);
      if (seen !== lastSeen) {
        lastSeen = seen;
        attempt = 0;
      }
      if (status.state === "failed") {
        const diagnostics = extractOutcomeDiagnostics(status);
        const isRestart = status.termination_reason === "engine_restarted";
        throw new EngineJobError(
          isRestart ? "engine-restart" : "solver-failed",
          status.error ||
            (isRestart
              ? "Engine restarted mid-solve (likely memory or timeout limit). Please retry generation."
              : "The solver could not build a timetable."),
          undefined,
          undefined,
          isRestart ? undefined : diagnostics,
          Boolean(status.can_resume),
        );
      }
      if (status.state === "done") {
        return await fetchJobResult(jobId, signal);
      }
    }

    await sleepFn(pollIntervalMs, signal);
  }

  throw new EngineJobError(
    "timeout",
    "The solver has not reported any progress for too long. Use Check Job Status to look again.",
  );
}

export function buildStorageWorkbookPath(semesterLabel: string | null): string {
  const safe =
    (semesterLabel ?? "timetable")
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/\.{2,}/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[_.-]+|[_.-]+$/g, "") || "timetable";
  return `CSE_Routine_${safe}_${Date.now()}.xlsx`;
}

export function toPublishRpcRow(row: RoutineRow): Record<string, unknown> {
  const codes = extractRowTeacherCodes(row);
  return {
    day: row.day,
    time_start: ClockTime.toHms(row.time_start),
    time_end: ClockTime.toHms(row.time_end),
    subject: row.subject,
    subject_code: row.subject_code,
    teacher_name: row.teacher_name,
    teacher_code: row.teacher_code ?? codes[0] ?? null,
    teacher_codes: codes,
    room: row.room,
    batch: row.batch,
    section: row.section,
    semester: row.semester,
    is_active: row.is_active !== false,
    is_service: Boolean(row.is_service),
  };
}

export async function retryRecordTimetableRun(
  params: RetryAuditParams,
  isDevPreview: boolean,
): Promise<void> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return;
  }

  const { error } = await supabase.from("timetable_runs").insert({
    semester_label: params.semesterLabel,
    file_path: params.filePath,
    stats: params.stats,
    validation: params.validation,
    row_count: params.rowCount,
    status: "published",
    created_by: params.createdBy,
  });

  if (error) {
    throw new Error(error.message);
  }
}

export async function publishRoutinePipeline({
  jobId,
  result,
  workbookBlob,
  semesterLabel,
  notes,
  notifyUsers,
  baselineCounts,
  isPrivatePreview,
  createdBy,
  isDevPreview,
  source = "engine",
  allowEmptyBaselineConfirm = false,
  allowCoTeachers = false,
  onStepChange,
}: {
  jobId: string | null;
  result: Pick<EngineResultResponse, "rows" | "service_rows" | "validation"> & {
    stats: EngineStats | Record<string, unknown>;
  };
  workbookBlob: Blob | null;
  semesterLabel: string | null;
  notes?: string | null;
  notifyUsers: boolean;
  baselineCounts: BaselineConfigCounts | null;
  isPrivatePreview: boolean;
  createdBy: string | null;
  isDevPreview: boolean;
  source?: "engine" | "upload";
  allowEmptyBaselineConfirm?: boolean;
  allowCoTeachers?: boolean;
  onStepChange?: (step: "uploading" | "publishing" | "recording") => void;
}): Promise<PublishPipelineResult> {
  if (isPrivatePreview) {
    throw new Error(
      "Private preview only: source profile is a rehearsal, not publication approval.",
    );
  }
  const allRows = [...result.rows, ...result.service_rows];
  if (allRows.length === 0) {
    throw new Error("Refusing to publish an empty routine.");
  }

  const validationBlocker = blockingValidationErrorFor(
    result.validation,
    (result as { outcome?: string }).outcome,
  );
  if (validationBlocker) {
    throw new Error(validationBlocker);
  }

  const coTeacherBlockers = findCoTeacherBlockers(
    result.rows,
    result.service_rows,
    { coTeacherStorageLive: allowCoTeachers },
  );
  if (coTeacherBlockers.length > 0) {
    throw new Error(
      "Shared faculty must be saved in a draft; current hosted storage cannot retain every teacher.",
    );
  }

  const configCheck = assessBaselineConfigForPublish(baselineCounts);
  if (!configCheck.canPublish && !allowEmptyBaselineConfirm) {
    throw new Error(
      `Empty-config pre-publish guard blocked publication: ${configCheck.blockingReasons.join(" ")}`,
    );
  }

  // Step 1: Upload rendered .xlsx to Supabase Storage bucket `timetables`
  onStepChange?.("uploading");
  let resolvedBlob = workbookBlob;
  if (!resolvedBlob && jobId && !isDevPreview) {
    resolvedBlob = await downloadJobWorkbook(jobId);
  }

  const filePath = buildStorageWorkbookPath(semesterLabel);
  const uploadedWorkbook = Boolean(
    !isDevPreview && isSupabaseConfigured && supabase && resolvedBlob,
  );
  if (!isDevPreview && isSupabaseConfigured && supabase && resolvedBlob) {
    const { error: uploadError } = await supabase.storage
      .from("timetables")
      .upload(filePath, resolvedBlob, {
        upsert: true,
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    if (uploadError) {
      throw new Error(`Storage upload failed (timetables): ${uploadError.message}`);
    }
  }

  // Step 2: Atomic publish via RPC `publish_routine`
  onStepChange?.("publishing");
  const rpcRows = allRows.map(toPublishRpcRow);
  let versionId = "";
  let rowCount = rpcRows.length;

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    versionId = `preview-ver-${Date.now()}`;
    const normalizedRows: RoutineRow[] = allRows.map((r, idx) => ({
      ...r,
      id: r.id || `pub-${idx}`,
      time_start: ClockTime.toHms(r.time_start),
      time_end: ClockTime.toHms(r.time_end),
      teacher_codes: extractRowTeacherCodes(r),
      routine_version_id: versionId,
    }));
    replaceDevPreviewRoutines(normalizedRows, {
      id: versionId,
      semester_label: semesterLabel ?? "Spring 2026",
      source,
      is_active: true,
      row_count: normalizedRows.length,
      stats: result.stats as Record<string, unknown>,
      validation: result.validation as Record<string, unknown>,
      notes: notes?.trim() || null,
      published_at: new Date().toISOString(),
      published_by: createdBy,
      created_at: new Date().toISOString(),
    });
  } else {
    const rpcPayload: Record<string, unknown> = {
      p_rows: rpcRows,
      p_semester_label: semesterLabel,
      p_source: source,
      p_stats: result.stats,
      p_validation: result.validation,
      p_notes: notes?.trim() || null,
    };
    if (allowCoTeachers) rpcPayload.p_storage_path = uploadedWorkbook ? filePath : null;

    const { data, error: rpcError } = await supabase.rpc(
      "publish_routine",
      rpcPayload,
    );

    if (rpcError) {
      throw new Error(`publish_routine RPC failed: ${rpcError.message}`);
    }

    const resMap = (data ?? {}) as Record<string, unknown>;
    versionId = resMap.version_id ? String(resMap.version_id) : "";
    rowCount =
      typeof resMap.row_count === "number" ? resMap.row_count : rpcRows.length;
  }

  // Step 3: Best-effort audit log (`timetable_runs`) + optional broadcast (`notifications`)
  onStepChange?.("recording");
  const retryAuditParams: RetryAuditParams = {
    semesterLabel,
    filePath: resolvedBlob || isDevPreview ? filePath : null,
    stats: result.stats,
    validation: result.validation,
    rowCount,
    createdBy,
  };

  let secondaryAuditError: string | null = null;
  try {
    await retryRecordTimetableRun(retryAuditParams, isDevPreview);
  } catch (err) {
    secondaryAuditError =
      err instanceof Error
        ? err.message
        : "Could not insert timetable_runs audit log.";
  }

  let secondaryBroadcastError: string | null = null;
  if (notifyUsers && !isDevPreview && isSupabaseConfigured && supabase) {
    try {
      const { error: notifError } = await supabase.from("notifications").insert({
        type: "university",
        title: "New class routine published",
        body: `${semesterLabel ?? "The new"} class routine is now live. Open your routine to see the updated schedule.`,
        sent_by: createdBy,
        target_role: null,
        target_batch: null,
        target_section: null,
      });
      if (notifError) {
        secondaryBroadcastError = notifError.message;
      }
    } catch (err) {
      secondaryBroadcastError =
        err instanceof Error ? err.message : "Broadcast failed.";
    }
  }

  return {
    published: true,
    versionId,
    rowCount,
    filePath: retryAuditParams.filePath,
    secondaryAuditError,
    secondaryBroadcastError,
    retryAuditParams: secondaryAuditError ? retryAuditParams : null,
  };
}

export type { EngineConfigPayload, EngineStats, EngineValidation };
