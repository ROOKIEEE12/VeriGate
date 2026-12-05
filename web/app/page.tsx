"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { CustomRunModal } from "@/components/CustomRunModal";
import { useToast } from "@/components/Toast";
import { VerdictDots } from "@/components/Trend";
import { Pill, VerdictPill } from "@/components/Verdict";
import { projectsApi, type ProjectSummary, type Verdict, type VerifyOptions } from "@/lib/api";
import { timeAgo } from "@/lib/fixprompt";
import { requestNotifications } from "@/lib/notify";

type Filter = "all" | "VERIFIED" | "PARTIALLY VERIFIED" | "UNVERIFIED" | "UNCHECKED";

export default function ProjectsPage() {
  const router = useRouter();
  const toast = useToast();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState("");
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [customTarget, setCustomTarget] = useState<ProjectSummary | null>(null);

  const load = useCallback(() => {
    projectsApi
      .list()
      .then((r) => {
        setProjects(r.projects);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [load]);

  async function add() {
    if (!path.trim()) return;
    setAdding(true);
    try {
      const project = await projectsApi.add(path.trim());
      toast(`Added ${project.name} to VeriGate.`, "ok");
      setPath("");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setAdding(false);
    }
  }

  async function runVerify(project: ProjectSummary, options: VerifyOptions | "quick" | "full") {
    const tag = typeof options === "string" ? options : "custom";
    setStarting(`${project.path}:${tag}`);
    requestNotifications();
    try {
      const job = await projectsApi.verify(project.path, options);
      setCustomTarget(null);
      router.push(`/job/?id=${job.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
      setStarting(null);
    }
  }

  const registered = useMemo(() => projects?.filter((p) => p.registered) ?? [], [projects]);
  const workspaces = useMemo(() => projects?.filter((p) => !p.registered) ?? [], [projects]);

  const stats = useMemo(() => {
    let verified = 0;
    let partial = 0;
    let unverified = 0;
    const covs: number[] = [];
    const muts: number[] = [];
    for (const p of registered) {
      const v = p.latest?.verdict;
      if (v === "VERIFIED") verified += 1;
      else if (v === "PARTIALLY VERIFIED") partial += 1;
      else if (v === "UNVERIFIED") unverified += 1;
      if (p.latest?.coverage !== null && p.latest?.coverage !== undefined) covs.push(p.latest.coverage);
      if (p.latest?.mutation !== null && p.latest?.mutation !== undefined) muts.push(p.latest.mutation);
    }
    const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
    return { total: registered.length, verified, partial, unverified, avgCov: avg(covs), avgMut: avg(muts) };
  }, [registered]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return registered.filter((p) => {
      if (q && !`${p.name} ${p.path}`.toLowerCase().includes(q)) return false;
      if (filter === "UNCHECKED") return !p.latest;
      if (filter !== "all") return p.latest?.verdict === filter;
      return true;
    });
  }, [registered, query, filter]);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Verification Control Center</h1>
          <p className="mt-1 text-sm text-muted">
            Deterministic code checks: syntax, types, dependencies, tests, branch coverage, security, and mutation score.
          </p>
        </div>

        <form
          className="flex w-full gap-2 sm:w-auto"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label htmlFor="add-path" className="sr-only">
            Repository folder path
          </label>
          <input
            id="add-path"
            className="field font-mono text-xs sm:w-80"
            placeholder={"C:\\code\\my-project  or  /home/me/project"}
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
          <button className="btn btn-primary shrink-0" disabled={adding || !path.trim()}>
            {adding ? "Adding…" : "+ Add Project"}
          </button>
        </form>
      </header>

      {error ? <p className="rounded-lg border border-bad/40 bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error}</p> : null}

      {projects !== null && registered.length > 0 ? (
        <section aria-label="Fleet telemetry" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <TelemetryCard
            label="Tracked Projects"
            value={String(stats.total)}
            detail={`${stats.verified} verified · ${stats.partial} partial · ${stats.unverified} unverified`}
          />
          <TelemetryCard
            label="Verified Pass Rate"
            value={stats.total ? `${Math.round((stats.verified / stats.total) * 100)}%` : "–"}
            detail={`${stats.verified} of ${stats.total} passing all blocking gates`}
            tone={stats.verified === stats.total ? "ok" : stats.unverified > 0 ? "bad" : "warn"}
          />
          <TelemetryCard
            label="Avg Branch Coverage"
            value={stats.avgCov === null ? "–" : `${stats.avgCov.toFixed(1)}%`}
            detail="Gate G3 across checked projects"
          />
          <TelemetryCard
            label="Avg Mutation Score"
            value={stats.avgMut === null ? "–" : `${stats.avgMut.toFixed(1)}%`}
            detail="Gate G4 fault detection"
          />
        </section>
      ) : null}

      {projects === null && !error ? <CardSkeletons /> : null}

      {projects !== null && registered.length === 0 ? <Welcome /> : null}

      {registered.length > 0 ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="search"
              aria-label="Search projects"
              placeholder="Filter projects by name or path…"
              className="field min-w-[200px] flex-1 py-1.5 text-xs"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
              {(
                [
                  ["all", "All"],
                  ["VERIFIED", "Verified"],
                  ["PARTIALLY VERIFIED", "Partial"],
                  ["UNVERIFIED", "Unverified"],
                  ["UNCHECKED", "Unchecked"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setFilter(val)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    filter === val ? "bg-accent-soft text-accent" : "text-muted hover:text-fg"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="card p-8 text-center text-sm text-muted">No projects match this filter.</p>
          ) : (
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filtered.map((p) => (
                <ProjectCard
                  key={p.path}
                  project={p}
                  starting={starting}
                  onQuick={() => void runVerify(p, "quick")}
                  onFull={() => void runVerify(p, "full")}
                  onCustom={() => setCustomTarget(p)}
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {workspaces.length > 0 ? (
        <section aria-labelledby="local-ws" className="space-y-2.5 pt-2">
          <h2 id="local-ws" className="text-xs font-semibold uppercase tracking-wider text-muted">
            Discovered Workspaces ({workspaces.length})
          </h2>
          <ul className="card divide-y divide-line">
            {workspaces.slice(0, 12).map((b) => (
              <li key={b.path}>
                <Link
                  href={`/project/?path=${encodeURIComponent(b.path)}`}
                  className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm hover:bg-surface-2"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{b.name}</span>
                  <VerdictDots runs={b.history.slice(-6)} />
                  <VerdictPill verdict={b.latest?.verdict} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {customTarget ? (
        <CustomRunModal
          projectName={customTarget.name}
          busy={starting === `${customTarget.path}:custom`}
          onClose={() => setCustomTarget(null)}
          onRun={(opts) => void runVerify(customTarget, opts)}
        />
      ) : null}
    </div>
  );
}

function TelemetryCard({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string;
  detail: string;
  tone?: "ok" | "warn" | "bad";
}) {
  const color =
    tone === "ok" ? "text-ok" : tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : "text-fg";
  return (
    <div className="card p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${color}`}>{value}</div>
      <div className="mt-1 truncate text-[11px] text-muted">{detail}</div>
    </div>
  );
}

function ProjectCard({
  project,
  starting,
  onQuick,
  onFull,
  onCustom,
}: {
  project: ProjectSummary;
  starting: string | null;
  onQuick: () => void;
  onFull: () => void;
  onCustom: () => void;
}) {
  const latest = project.latest;
  const href = `/project/?path=${encodeURIComponent(project.path)}`;
  const busy = starting?.startsWith(`${project.path}:`) ?? false;

  const borderAccent: Record<Verdict, string> = {
    VERIFIED: "border-t-2 border-t-ok",
    "PARTIALLY VERIFIED": "border-t-2 border-t-warn",
    UNVERIFIED: "border-t-2 border-t-bad",
    "FAILED TO BUILD": "border-t-2 border-t-bad",
    "NOT VERIFIED": "",
    "NOT CHECKED": "",
  };

  return (
    <li className={`card flex flex-col justify-between p-4 ${latest?.verdict ? borderAccent[latest.verdict] : ""}`}>
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link href={href} className="block truncate text-base font-bold hover:text-accent">
              {project.name}
            </Link>
            <p className="truncate font-mono text-[11px] text-muted" title={project.path}>
              {project.path}
            </p>
          </div>
          {!project.exists ? (
            <Pill tone="bad">missing</Pill>
          ) : (
            <VerdictPill verdict={latest?.verdict} />
          )}
        </div>

        {latest ? (
          <>
            <dl className="grid grid-cols-3 gap-2 text-xs">
              <Metric label="Tests" value={latest.tests === null ? "–" : String(latest.tests)} />
              <Metric label="Coverage" value={latest.coverage === null ? "–" : `${latest.coverage.toFixed(0)}%`} />
              <Metric label="Mutation" value={latest.mutation === null ? "–" : `${latest.mutation.toFixed(0)}%`} />
            </dl>
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
              <VerdictDots runs={project.history} />
              <span className="tabular-nums">
                {timeAgo(latest.time)} · {project.runs} {project.runs === 1 ? "run" : "runs"}
              </span>
            </div>
          </>
        ) : (
          <p className="panel px-3 py-2.5 text-xs text-muted">
            Not verified yet. Run a Quick or Full check to inspect gates and per-file trust badges.
          </p>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
        <Link href={href} className="btn mr-auto px-3 py-1.5 text-xs">
          Inspect
        </Link>
        <button className="btn px-2.5 py-1.5 text-xs" disabled={!project.exists || busy} onClick={onCustom}>
          Custom…
        </button>
        <button
          className="btn px-2.5 py-1.5 text-xs"
          disabled={!project.exists || busy}
          onClick={onQuick}
          title="Syntax, deps, tests, branch coverage, security (skips mutation)"
        >
          Quick
        </button>
        <button
          className="btn btn-primary px-3 py-1.5 text-xs"
          disabled={!project.exists || busy}
          onClick={onFull}
        >
          {busy ? "Running…" : "Full"}
        </button>
      </div>
    </li>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="panel px-2.5 py-1.5">
      <dt className="text-[10px] uppercase tracking-wider text-muted">{label}</dt>
      <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Welcome() {
  return (
    <section className="card space-y-5 p-6">
      <div>
        <h2 className="text-lg font-bold">Register your first Python repository</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Paste a project folder path above to track its verification history, per-file trust badges, code findings,
          CI workflows, and deterministic fix prompts.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
        <div className="panel space-y-1 p-3.5">
          <div className="font-semibold text-fg">1. Zero-trust verification</div>
          <p className="text-muted">
            Runs ruff, mypy, pytest, branch coverage, bandit, secret detection, and AST mutation testing.
          </p>
        </div>
        <div className="panel space-y-1 p-3.5">
          <div className="font-semibold text-fg">2. Never modifies your code</div>
          <p className="text-muted">
            Dependencies install into isolated environments under <code className="font-mono">~/.verigate</code>;
            mutation runs in scratch copies.
          </p>
        </div>
        <div className="panel space-y-1 p-3.5">
          <div className="font-semibold text-fg">3. Fix prompts &amp; CI export</div>
          <p className="text-muted">
            Export SARIF, Markdown, or GitHub Actions workflows, or copy structured fix prompts for your editor.
          </p>
        </div>
      </div>
    </section>
  );
}

function CardSkeletons() {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="skeleton h-48" />
      ))}
    </div>
  );
}
