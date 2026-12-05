// Typed client for the VeriGate local API (verigate/server).
//
// In production the UI is served by `verigate serve` itself, so requests go
// to the same origin. Under `next dev` the API runs separately on :8765 and
// allows the dev origin explicitly.

export const API_BASE =
  process.env.NEXT_PUBLIC_VERIGATE_API ??
  (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8765" : "");

export type Verdict =
  | "VERIFIED"
  | "PARTIALLY VERIFIED"
  | "UNVERIFIED"
  | "FAILED TO BUILD"
  | "NOT VERIFIED"
  | "NOT CHECKED";

export type GateStatus = "PASS" | "FAIL" | "SKIP" | "ERROR";

export interface Finding {
  severity: "info" | "low" | "medium" | "high" | "critical";
  code: string;
  message: string;
  file: string | null;
  line: number | null;
}

export interface GateResult {
  gate_id: string;
  name: string;
  status: GateStatus;
  summary: string;
  score: number | null;
  findings: Finding[];
  duration_s: number;
  blocking: boolean;
  evidence: string | null;
  note: string | null;
}

export interface GateReport {
  run_id: string;
  workspace: string;
  sandbox: string;
  results: GateResult[];
  duration_s: number;
  passed: boolean;
  verdict: Verdict;
  counts: Record<GateStatus, number>;
  notes?: string[];
  /** False when there was no code to check (no Python source files). */
  checked?: boolean;
}

export interface FileBadge {
  path: string;
  badge: "VERIFIED" | "PARTIALLY VERIFIED" | "UNVERIFIED";
  reasons: string[];
  notes: string[];
}

export interface SourceFileView {
  path: string;
  role: "source" | "test";
  lines: number;
  content: string;
  truncated: boolean;
}

export interface RunResult {
  verdict: Verdict;
  verdict_note: string | null;
  initial_verdict: string | null;
  passed: boolean;
  failure: string | null;
  mode: string;
  provider: string;
  duration_s: number;
  workspace: string;
  report: GateReport | null;
  badges: FileBadge[];
  files: SourceFileView[];
  usage: string | null;
}

export type JobStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "done"
  | "failed"
  | "cancelled";

export interface TraceEvent {
  kind: string;
  t?: number;
  [key: string]: unknown;
}

export interface JobSummary {
  id: string;
  kind: "build" | "verify" | "repair";
  status: JobStatus;
  workspace: string;
  created: number;
  started: number | null;
  finished: number | null;
  title: string;
  verdict: Verdict | null;
  error: string | null;
}

export interface JobDetail extends JobSummary {
  params: Record<string, unknown>;
  result: RunResult | null;
  events: TraceEvent[];
  next: number;
}

export interface Health {
  version: string;
  python?: string;
  providers: { name: string; ready: boolean; reason: string }[];
  replays: string[];
  sandbox: { docker: boolean };
  tools?: { ready: boolean; path: string };
  roots: string[];
}

export interface WorkspaceSummary {
  name: string;
  path: string;
  modified: number;
  verdict: Verdict | null;
}

export type PolicyPreset = "default" | "ai-audit" | "web-api" | "library";

export interface VerifyOptions {
  profile: "quick" | "full";
  preset?: PolicyPreset;
  only?: string[];
  disable?: string[];
  min_coverage?: number;
  min_mutation?: number;
  max_mutants?: number;
  changed_only?: boolean;
  base_ref?: string;
}

export interface ExportPayload {
  format: "sarif" | "markdown" | "json" | "ci";
  filename: string;
  content_type: string;
  content: string;
}

export interface InitResponse {
  written: string[];
  kept: string[];
  notes: string[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(
      "Cannot reach the VeriGate API. Start it with `python -m verigate serve`.",
      0,
    );
  }
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new ApiError(data.error ?? `HTTP ${response.status}`, response.status);
  }
  return data as T;
}

export const api = {
  health: () => call<Health>("/api/health"),
  jobs: () => call<{ jobs: JobSummary[] }>("/api/jobs"),
  job: (id: string, since = 0) =>
    call<JobDetail>(`/api/jobs/${encodeURIComponent(id)}?since=${since}`),
  cancel: (id: string) =>
    call<JobSummary>(`/api/jobs/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
      body: "{}",
    }),
  workflow: (id: string) =>
    call<{ workflow: string }>(`/api/jobs/${encodeURIComponent(id)}/ci`),
  workspaces: () => call<{ workspaces: WorkspaceSummary[] }>("/api/workspaces"),
  workspace: (path: string) =>
    call<RunResult>(`/api/workspace?path=${encodeURIComponent(path)}`),
};

export interface RunSummary {
  run_id: string;
  verdict: Verdict | null;
  passed: boolean | null;
  time: number;
  duration_s: number;
  counts: Partial<Record<GateStatus, number>>;
  coverage: number | null;
  mutation: number | null;
  tests: number | null;
  profile: "quick" | "full";
  gates: Record<string, GateStatus>;
}

export interface ProjectSummary {
  name: string;
  path: string;
  registered: boolean;
  kind: "project" | "generated";
  exists: boolean;
  latest: RunSummary | null;
  /** Oldest first, for trends. */
  history: RunSummary[];
  runs: number;
}

export interface FindingView {
  gate: string;
  gate_name: string;
  gate_status: GateStatus;
  blocking: boolean;
  severity: Finding["severity"];
  code: string;
  message: string;
  file: string | null;
  line: number | null;
  excerpt: { start: number; line: number; lines: string[] } | null;
}

export interface ProjectInfo {
  config_error: string | null;
  source_root?: string;
  languages?: string[];
  settings?: Record<string, unknown>;
  settings_file?: string | null;
  dependencies?: number;
  requirement_files?: string[];
  generated?: boolean;
  install_dependencies?: boolean;
  warnings?: string[];
}

export interface RunComparison {
  base: RunSummary;
  head: RunSummary;
  deltas: {
    coverage: number | null;
    mutation: number | null;
    tests: number | null;
    duration_s: number | null;
  };
  fixed: FindingView[];
  introduced: FindingView[];
  unchanged_count: number;
}

export interface ProjectDetail extends Omit<ProjectSummary, "history"> {
  /** Newest first. */
  history: RunSummary[];
  info: ProjectInfo;
  report: (GateReport & { notes?: string[]; sources?: string[] }) | null;
  badges: FileBadge[];
  findings: FindingView[];
  verdict_note: string | null;
}

export const projectsApi = {
  list: () => call<{ projects: ProjectSummary[] }>("/api/projects"),
  add: (path: string) =>
    call<ProjectSummary>("/api/projects", { method: "POST", body: JSON.stringify({ path }) }),
  remove: (path: string) =>
    call<{ ok: true }>("/api/projects/remove", { method: "POST", body: JSON.stringify({ path }) }),
  detail: (path: string, run?: string) =>
    call<ProjectDetail>(
      `/api/project?path=${encodeURIComponent(path)}${run ? `&run=${encodeURIComponent(run)}` : ""}`,
    ),
  file: (path: string, file: string) =>
    call<{ path: string; content: string; modified: number }>(
      `/api/project/file?path=${encodeURIComponent(path)}&file=${encodeURIComponent(file)}`,
    ),
  verify: (path: string, options: VerifyOptions | "quick" | "full") => {
    const body =
      typeof options === "string"
        ? { kind: "verify", workspace: path, profile: options }
        : { kind: "verify", workspace: path, ...options };
    return call<JobDetail>("/api/jobs", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  exportReport: (path: string, format: ExportPayload["format"], run?: string) =>
    call<ExportPayload>(
      `/api/project/export?path=${encodeURIComponent(path)}&format=${encodeURIComponent(format)}${run ? `&run=${encodeURIComponent(run)}` : ""}`,
    ),
  initRepo: (
    path: string,
    opts: { ci: boolean; pre_commit: boolean; code_scanning: boolean; pr_comment?: boolean },
  ) =>
    call<InitResponse>("/api/project/init", {
      method: "POST",
      body: JSON.stringify({ path, ...opts }),
    }),
  compare: (path: string, base: string, head: string) =>
    call<RunComparison>(
      `/api/project/compare?path=${encodeURIComponent(path)}&base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}`,
    ),
  saveSettings: (path: string, settings: Record<string, unknown>) =>
    call<ProjectInfo>("/api/project/settings", {
      method: "POST",
      body: JSON.stringify({ path, settings }),
    }),
};
