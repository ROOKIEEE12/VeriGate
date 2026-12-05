"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { CodeViewer } from "@/components/CodeViewer";
import { CustomRunModal } from "@/components/CustomRunModal";
import { Findings } from "@/components/Findings";
import { useToast } from "@/components/Toast";
import { TrendChart, VerdictDots } from "@/components/Trend";
import { Pill, VerdictBanner, VerdictPill, toneOf } from "@/components/Verdict";
import {
  projectsApi,
  type ExportPayload,
  type FileBadge,
  type GateResult,
  type InitResponse,
  type PolicyPreset,
  type ProjectDetail,
  type RunComparison,
  type VerifyOptions,
} from "@/lib/api";
import { timeAgo } from "@/lib/fixprompt";
import { requestNotifications } from "@/lib/notify";
import { GATES } from "@/lib/progress";

type Tab = "overview" | "findings" | "files" | "history" | "settings";

export function ProjectView() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const path = params.get("path") ?? "";
  const run = params.get("run") ?? undefined;
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const initialTab = params.get("tab") as Tab | null;
  const [tab, setTabState] = useState<Tab>(
    initialTab && ["overview", "findings", "files", "history", "settings"].includes(initialTab)
      ? initialTab
      : "overview",
  );
  const [starting, setStarting] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [watchSync, setWatchSync] = useState(false);

  const setTab = (next: Tab) => {
    setTabState(next);
    const query = new URLSearchParams(params.toString());
    if (next === "overview") query.delete("tab");
    else query.set("tab", next);
    router.replace(`/project/?${query.toString()}`, { scroll: false });
  };

  const load = useCallback(() => {
    if (!path) return;
    projectsApi
      .detail(path, run)
      .then((d) => {
        setDetail(d);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [path, run]);

  useEffect(() => {
    setDetail(null);
    load();
  }, [load]);

  useEffect(() => {
    if (!watchSync) return;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [watchSync, load]);

  async function runCheck(options: VerifyOptions | "quick" | "full") {
    setStarting(true);
    requestNotifications();
    try {
      const job = await projectsApi.verify(path, options);
      setCustomOpen(false);
      router.push(`/job/?id=${job.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
      setStarting(false);
    }
  }

  async function handleExport(format: ExportPayload["format"], mode: "download" | "copy") {
    setExportOpen(false);
    try {
      const payload = await projectsApi.exportReport(path, format, run);
      if (mode === "copy") {
        await navigator.clipboard.writeText(payload.content);
        toast(`Copied ${payload.filename} to clipboard.`, "ok");
      } else {
        const blob = new Blob([payload.content], { type: payload.content_type });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = payload.filename;
        a.click();
        URL.revokeObjectURL(url);
        toast(`Downloaded ${payload.filename}.`, "ok");
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    }
  }

  async function remove() {
    if (!detail) return;
    try {
      await projectsApi.remove(detail.path);
      toast(`Removed ${detail.name} from VeriGate. Files on disk were not touched.`, "ok");
      router.push("/");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    }
  }

  if (!path) return <p className="text-muted">No project selected.</p>;
  if (error) {
    return (
      <div className="space-y-4">
        <Link href="/" className="text-xs text-muted hover:text-fg">
          ← Projects
        </Link>
        <p className="rounded-lg border border-bad/40 bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error}</p>
      </div>
    );
  }
  if (!detail) return <DetailSkeleton />;

  const report = detail.report;
  const problems = detail.findings.filter((f) => ["critical", "high", "medium"].includes(f.severity)).length;
  const tabs: { key: Tab; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "findings", label: `Findings & Code${problems ? ` (${problems})` : ""}` },
    { key: "files", label: `Files & Badges${detail.badges.length ? ` (${detail.badges.length})` : ""}` },
    { key: "history", label: `History & Compare (${detail.history.length})` },
    { key: "settings", label: "Settings & Setup" },
  ];
  const isLatest = !run || detail.history[0]?.run_id === run;

  return (
    <div className="space-y-5">
      <header className="border-b border-line pb-4">
        <div className="flex items-center justify-between gap-2">
          <Link href="/" className="text-xs text-muted hover:text-fg">
            ← Projects
          </Link>
          <button
            type="button"
            onClick={() => setWatchSync((w) => !w)}
            aria-pressed={watchSync}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              watchSync ? "border-ok/40 bg-ok-soft text-ok" : "border-line bg-surface-2 text-muted"
            }`}
            title="Auto-refresh every 5s to sync with `verigate watch`"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${watchSync ? "bg-ok pulse" : "bg-muted"}`} />
            {watchSync ? "Live Sync ON" : "Live Sync"}
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{detail.name}</h1>
              {detail.info.languages?.map((lang) => (
                <Pill key={lang} tone="accent">
                  {lang}
                </Pill>
              ))}
              {detail.info.source_root ? (
                <Pill tone="muted">{detail.info.source_root}/ layout</Pill>
              ) : null}
              {detail.info.dependencies ? (
                <Pill tone="muted">{detail.info.dependencies} deps</Pill>
              ) : null}
            </div>
            <p className="truncate font-mono text-xs text-muted" title={detail.path}>
              {detail.path}
            </p>
          </div>

          {detail.history.length > 1 ? (
            <select
              aria-label="Select verification run"
              className="field w-auto py-1.5 text-xs"
              value={run ?? detail.history[0]?.run_id ?? ""}
              onChange={(e) => {
                const chosen = e.target.value;
                const q = new URLSearchParams(params.toString());
                if (chosen === detail.history[0]?.run_id) q.delete("run");
                else q.set("run", chosen);
                router.push(`/project/?${q.toString()}`);
              }}
            >
              {detail.history.map((h, i) => (
                <option key={h.run_id} value={h.run_id}>
                  {i === 0 ? "Latest · " : ""}
                  {timeAgo(h.time)} ({h.verdict ?? "–"})
                </option>
              ))}
            </select>
          ) : null}

          <div className="relative">
            <button
              type="button"
              className="btn text-xs"
              onClick={() => setExportOpen((o) => !o)}
              aria-expanded={exportOpen}
            >
              Export ▾
            </button>
            {exportOpen ? (
              <div className="card absolute right-0 z-30 mt-1.5 w-56 space-y-1 p-1.5 text-xs shadow-xl">
                {(
                  [
                    ["sarif", "SARIF 2.1.0 (.sarif)", !!report],
                    ["markdown", "Markdown Summary (.md)", !!report],
                    ["json", "Raw Report (.json)", !!report],
                    ["ci", "GitHub Actions CI (.yml)", true],
                  ] as const
                ).map(([fmt, label, enabled]) => (
                  <div key={fmt} className="flex items-center justify-between gap-1 rounded px-2 py-1 hover:bg-surface-2">
                    <button
                      type="button"
                      disabled={!enabled}
                      className="flex-1 text-left font-medium disabled:opacity-40"
                      onClick={() => void handleExport(fmt, "download")}
                    >
                      {label}
                    </button>
                    <button
                      type="button"
                      disabled={!enabled}
                      className="text-[11px] text-accent hover:underline disabled:opacity-40"
                      onClick={() => void handleExport(fmt, "copy")}
                    >
                      copy
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <button className="btn text-xs" disabled={starting} onClick={() => setCustomOpen(true)}>
            Custom Run…
          </button>
          <button
            className="btn text-xs"
            disabled={starting}
            onClick={() => void runCheck({ profile: "quick", changed_only: true, base_ref: "HEAD" })}
            title="Verify only git-modified files against HEAD (fast, marked diff-scoped)"
          >
            Diff Check
          </button>
          <button
            className="btn text-xs"
            disabled={starting}
            onClick={() => void runCheck("quick")}
            title="Skips mutation testing for fast feedback"
          >
            Quick Check
          </button>
          <button
            className="btn btn-primary text-xs"
            disabled={starting}
            onClick={() => void runCheck("full")}
          >
            {starting ? "Starting…" : "Full Check"}
          </button>
        </div>
      </header>

      {!report ? (
        <div className="space-y-4">
          <div className="card space-y-2 p-6 text-sm">
            <p className="font-semibold">This project has not been verified yet.</p>
            <p className="text-muted">
              Click <strong>Quick Check</strong>, <strong>Full Check</strong>, or <strong>Diff Check</strong> above,
              or run <code className="font-mono">python -m verigate verify &quot;{detail.path}&quot;</code> from your terminal.
            </p>
          </div>
          <Settings detail={detail} onSaved={load} onRemove={remove} />
        </div>
      ) : (
        <>
          {!isLatest ? (
            <p className="rounded-lg border border-accent/30 bg-accent-soft px-3.5 py-2 text-xs text-accent">
              Viewing historical run ({timeAgo(detail.history.find((h) => h.run_id === run)?.time ?? 0)}).{" "}
              <Link href={`/project/?path=${encodeURIComponent(path)}`} className="font-semibold underline">
                Jump to latest
              </Link>
            </p>
          ) : null}

          <VerdictBanner
            verdict={report.verdict}
            note={detail.verdict_note}
            detail={report.checked === false ? report.notes?.at(-1) : null}
          />

          <div role="tablist" aria-label="Project sections" className="flex flex-wrap gap-1 border-b border-line">
            {tabs.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`-mb-px border-b-2 px-3.5 py-2 text-xs font-medium transition-colors sm:text-sm ${
                  tab === t.key
                    ? "border-accent font-semibold text-accent"
                    : "border-transparent text-muted hover:text-fg"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === "overview" ? <Overview detail={detail} onOpenFindings={() => setTab("findings")} /> : null}
          {tab === "findings" ? (
            <Findings
              findings={detail.findings}
              project={detail.name}
              projectPath={detail.path}
              verdict={report.verdict}
            />
          ) : null}
          {tab === "files" ? <Files detail={detail} /> : null}
          {tab === "history" ? <History detail={detail} currentRun={run} /> : null}
          {tab === "settings" ? <Settings detail={detail} onSaved={load} onRemove={remove} /> : null}
        </>
      )}

      {customOpen ? (
        <CustomRunModal
          projectName={detail.name}
          initialSettings={detail.info.settings}
          busy={starting}
          onClose={() => setCustomOpen(false)}
          onRun={(opts) => void runCheck(opts)}
        />
      ) : null}
    </div>
  );
}

function Overview({
  detail,
  onOpenFindings,
}: {
  detail: ProjectDetail;
  onOpenFindings: () => void;
}) {
  const report = detail.report!;
  const settings = detail.info.settings ?? {};
  const minCov = typeof settings["min-coverage"] === "number" ? settings["min-coverage"] : 70;
  const minMut = typeof settings["min-mutation"] === "number" ? settings["min-mutation"] : 50;

  const byId = new Map(report.results.map((r) => [r.gate_id, r]));
  const g2 = byId.get("G2");
  const g3 = byId.get("G3");
  const g4 = byId.get("G4");
  const problems = detail.findings.filter((f) => ["critical", "high", "medium"].includes(f.severity)).length;
  const chronological = [...detail.history].reverse();

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricTile
          label="Tests Passed (G2)"
          value={g2?.score !== null && g2?.score !== undefined ? String(g2.score) : g2?.status ?? "–"}
          sub={g2?.summary ?? "Not run"}
        />
        <MetricTile
          label="Branch Coverage (G3)"
          value={g3?.score !== null && g3?.score !== undefined ? `${g3.score.toFixed(1)}%` : g3?.status ?? "–"}
          sub={`Target ≥ ${minCov}%`}
        />
        <MetricTile
          label="Mutation Score (G4)"
          value={g4?.score !== null && g4?.score !== undefined ? `${g4.score.toFixed(1)}%` : g4?.status ?? "–"}
          sub={g4?.status === "SKIP" ? g4.note ?? "Skipped" : `Target ≥ ${minMut}%`}
        />
        <button
          type="button"
          onClick={onOpenFindings}
          className="card p-4 text-left transition-colors hover:border-accent/50"
        >
          <div className="text-xs font-medium text-muted">Open Problems</div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${problems > 0 ? "text-bad" : "text-ok"}`}>
            {problems}
          </div>
          <div className="mt-1 text-[11px] text-accent">Inspect findings &amp; code →</div>
        </button>
      </div>

      {report.notes?.length ? (
        <div className="panel flex flex-wrap gap-2 px-3.5 py-2.5 text-xs text-muted">
          {report.notes.map((n, i) => (
            <span key={i} className="rounded bg-surface px-2 py-0.5 border border-line">
              {n}
            </span>
          ))}
        </div>
      ) : null}

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2/40 px-4 py-3 text-xs">
          <h2 className="text-sm font-semibold">Deterministic Gate Matrix</h2>
          <span className="font-mono text-muted">
            sandbox: {report.sandbox} · duration: {report.duration_s.toFixed(1)}s · run: {report.run_id}
          </span>
        </div>
        <ul className="divide-y divide-line">
          {report.results.map((g: GateResult) => (
            <li key={g.gate_id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <span className="w-7 font-mono text-xs font-bold text-accent">{g.gate_id}</span>
              <span className="w-44 font-medium">{g.name}</span>
              <Pill tone={toneOf(g.status)}>{g.status}</Pill>
              {!g.blocking ? <Pill tone="muted">advisory</Pill> : null}
              <span className="min-w-0 flex-1 truncate text-xs text-muted" title={g.note ?? g.summary}>
                {g.summary}
                {g.note ? ` — ${g.note}` : ""}
              </span>
              <span className="font-mono text-xs text-muted tabular-nums">{g.duration_s.toFixed(2)}s</span>
            </li>
          ))}
        </ul>
      </section>

      {chronological.length > 0 ? (
        <section className="card grid grid-cols-1 gap-6 p-4 md:grid-cols-2">
          <TrendChart runs={chronological} pick={(r) => r.coverage} title="Branch coverage trend" threshold={minCov} />
          <TrendChart runs={chronological} pick={(r) => r.mutation} title="Mutation score trend" threshold={minMut} />
        </section>
      ) : null}
    </div>
  );
}

function MetricTile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      <div className="mt-1 truncate text-[11px] text-muted">{sub}</div>
    </div>
  );
}

function Files({ detail }: { detail: ProjectDetail }) {
  const [selected, setSelected] = useState(detail.badges[0]?.path ?? "");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return detail.badges.filter((b) => !q || b.path.toLowerCase().includes(q));
  }, [detail.badges, query]);

  const activeBadge: FileBadge | undefined =
    detail.badges.find((b) => b.path === selected) ?? filtered[0];

  const fileFindings = useMemo(
    () => (activeBadge ? detail.findings.filter((f) => f.file === activeBadge.path) : []),
    [detail.findings, activeBadge],
  );

  if (detail.badges.length === 0) {
    return (
      <div className="card p-8 text-center text-sm text-muted">
        No supported source files were discovered under this workspace.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
      <div className="card flex flex-col overflow-hidden">
        <div className="border-b border-line p-2.5">
          <input
            type="search"
            aria-label="Filter files"
            placeholder="Filter source files…"
            className="field py-1 text-xs"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <ul className="max-h-[560px] divide-y divide-line/60 overflow-y-auto">
          {filtered.map((b) => (
            <li key={b.path}>
              <button
                type="button"
                onClick={() => setSelected(b.path)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs ${
                  activeBadge?.path === b.path ? "bg-accent-soft font-semibold text-accent" : "hover:bg-surface-2"
                }`}
              >
                <span className="truncate font-mono" title={b.path}>
                  {b.path}
                </span>
                <VerdictPill verdict={b.badge} />
              </button>
            </li>
          ))}
        </ul>
      </div>

      {activeBadge ? (
        <div className="min-w-0 space-y-3">
          {activeBadge.reasons.length > 0 || activeBadge.notes.length > 0 ? (
            <div className="card space-y-1 p-3 text-xs">
              {activeBadge.reasons.map((r, i) => (
                <p key={i} className="text-warn">
                  • {r}
                </p>
              ))}
              {activeBadge.notes.map((n, i) => (
                <p key={i} className="text-muted">
                  • {n}
                </p>
              ))}
            </div>
          ) : null}
          <CodeViewer projectPath={detail.path} file={activeBadge.path} findings={fileFindings} />
        </div>
      ) : null}
    </div>
  );
}

function History({ detail, currentRun }: { detail: ProjectDetail; currentRun?: string }) {
  const current = currentRun ?? detail.history[0]?.run_id;
  const baseUrl = `/project/?path=${encodeURIComponent(detail.path)}`;
  const [baseId, setBaseId] = useState(detail.history[1]?.run_id ?? detail.history[0]?.run_id ?? "");
  const [headId, setHeadId] = useState(detail.history[0]?.run_id ?? "");
  const [comparison, setComparison] = useState<RunComparison | null>(null);
  const [comparing, setComparing] = useState(false);

  async function runCompare() {
    if (!baseId || !headId) return;
    setComparing(true);
    try {
      const res = await projectsApi.compare(detail.path, baseId, headId);
      setComparison(res);
    } finally {
      setComparing(false);
    }
  }

  return (
    <div className="space-y-5">
      {detail.history.length >= 2 ? (
        <section className="card space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold">Compare Runs</h2>
            <select
              aria-label="Base run"
              className="field w-auto py-1 text-xs font-mono"
              value={baseId}
              onChange={(e) => setBaseId(e.target.value)}
            >
              {detail.history.map((h) => (
                <option key={h.run_id} value={h.run_id}>
                  Base: {h.run_id} ({h.verdict ?? "–"})
                </option>
              ))}
            </select>
            <span className="text-xs text-muted">→</span>
            <select
              aria-label="Head run"
              className="field w-auto py-1 text-xs font-mono"
              value={headId}
              onChange={(e) => setHeadId(e.target.value)}
            >
              {detail.history.map((h) => (
                <option key={h.run_id} value={h.run_id}>
                  Head: {h.run_id} ({h.verdict ?? "–"})
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-primary text-xs" disabled={comparing} onClick={() => void runCompare()}>
              {comparing ? "Comparing…" : "Compare Delta"}
            </button>
          </div>

          {comparison ? (
            <div className="space-y-4 border-t border-line pt-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <DeltaTile label="Coverage Delta" value={comparison.deltas.coverage} unit="%" />
                <DeltaTile label="Mutation Delta" value={comparison.deltas.mutation} unit="%" />
                <DeltaTile label="Tests Delta" value={comparison.deltas.tests} unit="" />
                <div className="panel p-3 text-xs">
                  <div className="text-muted">Findings Diff</div>
                  <div className="mt-1 flex gap-2 font-mono font-semibold">
                    <span className="text-ok">-{comparison.fixed.length} fixed</span>
                    <span className="text-bad">+{comparison.introduced.length} new</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
                <div className="panel p-3 space-y-1.5">
                  <div className="font-semibold text-ok">Resolved ({comparison.fixed.length})</div>
                  {comparison.fixed.length === 0 ? (
                    <p className="text-muted">None resolved between these runs.</p>
                  ) : (
                    comparison.fixed.slice(0, 10).map((f, i) => (
                      <div key={i} className="truncate font-mono text-muted">
                        [{f.gate}] {f.file ?? "-"}: {f.message}
                      </div>
                    ))
                  )}
                </div>
                <div className="panel p-3 space-y-1.5">
                  <div className="font-semibold text-bad">Newly Introduced ({comparison.introduced.length})</div>
                  {comparison.introduced.length === 0 ? (
                    <p className="text-muted">Zero new findings introduced.</p>
                  ) : (
                    comparison.introduced.slice(0, 10).map((f, i) => (
                      <div key={i} className="truncate font-mono text-fg">
                        [{f.gate}] {f.file ?? "-"}: {f.message}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="card overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-2/40 text-xs text-muted">
              <th className="px-4 py-2.5 font-medium">Run Time</th>
              <th className="pr-3 font-medium">Verdict</th>
              <th className="pr-3 font-medium">Profile</th>
              <th className="pr-3 font-medium">Gates</th>
              <th className="pr-3 text-right font-medium">Tests</th>
              <th className="pr-3 text-right font-medium">Coverage</th>
              <th className="pr-3 text-right font-medium">Mutation</th>
              <th className="pr-4 text-right font-medium">Duration</th>
            </tr>
          </thead>
          <tbody>
            {detail.history.map((h) => (
              <tr key={h.run_id} className={`border-b border-line/60 ${h.run_id === current ? "bg-accent-soft/40" : ""}`}>
                <td className="px-4 py-2.5">
                  <Link href={`${baseUrl}&run=${encodeURIComponent(h.run_id)}`} className="font-medium hover:text-accent hover:underline">
                    {timeAgo(h.time)}
                  </Link>
                  <span className="block font-mono text-[11px] text-muted">{h.run_id}</span>
                </td>
                <td className="pr-3">
                  <VerdictPill verdict={h.verdict} />
                </td>
                <td className="pr-3 font-mono text-xs text-muted">{h.profile}</td>
                <td className="pr-3">
                  <VerdictDots runs={[h]} />
                </td>
                <td className="pr-3 text-right font-mono text-xs tabular-nums">{h.tests ?? "–"}</td>
                <td className="pr-3 text-right font-mono text-xs tabular-nums">
                  {h.coverage === null ? "–" : `${h.coverage.toFixed(0)}%`}
                </td>
                <td className="pr-3 text-right font-mono text-xs tabular-nums">
                  {h.mutation === null ? "–" : `${h.mutation.toFixed(0)}%`}
                </td>
                <td className="pr-4 text-right font-mono text-xs text-muted tabular-nums">{Math.round(h.duration_s)}s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DeltaTile({ label, value, unit }: { label: string; value: number | null; unit: string }) {
  const text = value === null ? "–" : `${value > 0 ? "+" : ""}${value}${unit}`;
  const color = value === null || value === 0 ? "text-fg" : value > 0 ? "text-ok" : "text-bad";
  return (
    <div className="panel p-3 text-xs">
      <div className="text-muted">{label}</div>
      <div className={`mt-1 font-mono text-base font-bold tabular-nums ${color}`}>{text}</div>
    </div>
  );
}

function Settings({
  detail,
  onSaved,
  onRemove,
}: {
  detail: ProjectDetail;
  onSaved: () => void;
  onRemove: () => void;
}) {
  const toast = useToast();
  const s = detail.info.settings ?? {};
  const [preset, setPreset] = useState<PolicyPreset>(
    (typeof s.preset === "string" ? s.preset : "default") as PolicyPreset,
  );
  const [profile, setProfile] = useState<"full" | "quick">(s.profile === "quick" ? "quick" : "full");
  const [minCov, setMinCov] = useState(String(s["min-coverage"] ?? 70));
  const [minMut, setMinMut] = useState(String(s["min-mutation"] ?? 50));
  const [maxMutants, setMaxMutants] = useState(String(s["max-mutants"] ?? 40));
  const [testTimeout, setTestTimeout] = useState(String(s["test-timeout"] ?? 60));
  const [installDeps, setInstallDeps] = useState<string>(
    s["install-dependencies"] === true ? "true" : s["install-dependencies"] === false ? "false" : "auto",
  );
  const [excludeText, setExcludeText] = useState(
    Array.isArray(s.exclude) ? (s.exclude as string[]).join(", ") : "",
  );
  const [disabled, setDisabled] = useState<string[]>(
    Array.isArray(s.disable) ? (s.disable as string[]).map((g) => g.toUpperCase()) : [],
  );
  const [nonBlocking, setNonBlocking] = useState<string[]>(
    Array.isArray(s["non-blocking"]) ? (s["non-blocking"] as string[]).map((g) => g.toUpperCase()) : [],
  );
  const [saving, setSaving] = useState(false);

  const [initCi, setInitCi] = useState(true);
  const [initPreCommit, setInitPreCommit] = useState(true);
  const [initScanning, setInitScanning] = useState(false);
  const [initPrComment, setInitPrComment] = useState(true);
  const [initializing, setInitializing] = useState(false);
  const [initResult, setInitResult] = useState<InitResponse | null>(null);

  const toggleIn = (list: string[], id: string, setFn: (next: string[]) => void) => {
    setFn(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  async function save() {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        preset,
        profile,
        "min-coverage": Number(minCov),
        "min-mutation": Number(minMut),
        "max-mutants": Math.round(Number(maxMutants)),
        "test-timeout": Math.round(Number(testTimeout)),
        "install-dependencies": installDeps === "true" ? true : installDeps === "false" ? false : "auto",
        exclude: excludeText
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        disable: disabled,
        "non-blocking": nonBlocking,
      };
      await projectsApi.saveSettings(detail.path, payload);
      toast("Saved [tool.verigate] configuration to repository.", "ok");
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setSaving(false);
    }
  }

  async function runInit() {
    setInitializing(true);
    try {
      const res = await projectsApi.initRepo(detail.path, {
        ci: initCi,
        pre_commit: initPreCommit,
        code_scanning: initScanning,
        pr_comment: initPrComment,
      });
      setInitResult(res);
      toast("Repository initialization complete.", "ok");
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setInitializing(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className="card space-y-4 p-5 text-sm">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-semibold">Verification Policy ([tool.verigate])</h2>
          <span className="font-mono text-xs text-muted">
            {detail.info.settings_file ?? "defaults (not yet written)"}
          </span>
        </div>

        {detail.info.config_error ? (
          <p className="rounded-lg border border-bad/40 bg-bad-soft px-3 py-2 text-xs text-bad">
            {detail.info.config_error}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-muted">Policy Preset</span>
            <select
              className="field"
              value={preset}
              onChange={(e) => setPreset(e.target.value as PolicyPreset)}
            >
              <option value="default">default</option>
              <option value="ai-audit">ai-audit (80% cov, 70% mut)</option>
              <option value="web-api">web-api (75% cov, 55% mut)</option>
              <option value="library">library (85% cov, 70% mut)</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-muted">Default Profile</span>
            <select
              className="field"
              value={profile}
              onChange={(e) => setProfile(e.target.value as "full" | "quick")}
            >
              <option value="full">full (all gates + mutation)</option>
              <option value="quick">quick (skips G4 mutation)</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-muted">Install Dependencies</span>
            <select
              className="field"
              value={installDeps}
              onChange={(e) => setInstallDeps(e.target.value)}
            >
              <option value="auto">auto</option>
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-muted">Test Timeout (seconds)</span>
            <input type="number" min={1} max={600} className="field font-mono" value={testTimeout} onChange={(e) => setTestTimeout(e.target.value)} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-muted">Min Branch Coverage (%)</span>
            <input type="number" min={0} max={100} className="field font-mono" value={minCov} onChange={(e) => setMinCov(e.target.value)} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-muted">Min Mutation Score (%)</span>
            <input type="number" min={0} max={100} className="field font-mono" value={minMut} onChange={(e) => setMinMut(e.target.value)} />
          </label>
          <label className="space-y-1 text-xs sm:col-span-2">
            <span className="block font-medium text-muted">Max Mutants Sampled</span>
            <input type="number" min={1} max={500} className="field font-mono" value={maxMutants} onChange={(e) => setMaxMutants(e.target.value)} />
          </label>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="block font-medium text-muted">Exclude Globs (comma-separated)</span>
          <input
            className="field font-mono"
            placeholder="migrations/*, scripts/*"
            value={excludeText}
            onChange={(e) => setExcludeText(e.target.value)}
          />
        </label>

        <div className="space-y-2 text-xs">
          <span className="block font-medium text-muted">Disabled Gates</span>
          <div className="flex flex-wrap gap-1.5">
            {GATES.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => toggleIn(disabled, g.id, setDisabled)}
                className={`rounded border px-2 py-1 font-mono ${
                  disabled.includes(g.id)
                    ? "border-warn bg-warn-soft text-warn font-semibold"
                    : "border-line bg-code text-muted"
                }`}
              >
                {g.id}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2 text-xs">
          <span className="block font-medium text-muted">Non-Blocking (Advisory) Gates</span>
          <div className="flex flex-wrap gap-1.5">
            {GATES.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => toggleIn(nonBlocking, g.id, setNonBlocking)}
                className={`rounded border px-2 py-1 font-mono ${
                  nonBlocking.includes(g.id)
                    ? "border-accent bg-accent-soft text-accent font-semibold"
                    : "border-line bg-code text-muted"
                }`}
              >
                {g.id}
              </button>
            ))}
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save Configuration"}
          </button>
        </div>
      </section>

      <div className="space-y-5">
        <section className="card space-y-3 p-5 text-sm">
          <h2 className="font-semibold">Repository Integration (verigate init)</h2>
          <p className="text-xs text-muted">
            Safely add VeriGate config, <code className="font-mono">.verigate/</code> gitignore, GitHub Actions CI,
            PR Comment Bot, and pre-commit hooks without overwriting existing files.
          </p>
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={initCi} onChange={(e) => setInitCi(e.target.checked)} />
              Write GitHub Actions workflow (<code className="font-mono">.github/workflows/verigate.yml</code>)
            </label>
            <label className="flex items-center gap-2 pl-5 text-muted">
              <input
                type="checkbox"
                disabled={!initCi}
                checked={initPrComment}
                onChange={(e) => setInitPrComment(e.target.checked)}
              />
              Post sticky Trust Badges summary comment on Pull Requests
            </label>
            <label className="flex items-center gap-2 pl-5 text-muted">
              <input
                type="checkbox"
                disabled={!initCi}
                checked={initScanning}
                onChange={(e) => setInitScanning(e.target.checked)}
              />
              Upload SARIF findings to GitHub Code Scanning
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={initPreCommit} onChange={(e) => setInitPreCommit(e.target.checked)} />
              Write <code className="font-mono">.pre-commit-config.yaml</code> (<code className="font-mono">verigate-quick</code>)
            </label>
          </div>
          <button type="button" className="btn" disabled={initializing} onClick={() => void runInit()}>
            {initializing ? "Initializing…" : "Initialize Repository Files"}
          </button>

          {initResult ? (
            <div className="panel space-y-1.5 p-3 text-xs">
              {initResult.written.length > 0 ? (
                <p className="text-ok">Written: {initResult.written.join(", ")}</p>
              ) : null}
              {initResult.kept.length > 0 ? (
                <p className="text-muted">Kept existing: {initResult.kept.join(", ")}</p>
              ) : null}
              {initResult.notes.map((n, i) => (
                <pre key={i} className="code mt-1 px-2.5 py-1.5 text-[11px]">{n}</pre>
              ))}
            </div>
          ) : null}
        </section>

        {detail.registered ? (
          <section className="card space-y-2 p-5 text-sm">
            <h2 className="font-semibold text-bad">Registry</h2>
            <p className="text-xs text-muted">
              Stop tracking this folder in VeriGate. Your repository files and <code className="font-mono">.verigate/</code> history stay untouched on disk.
            </p>
            <button type="button" className="btn text-bad" onClick={onRemove}>
              Remove from VeriGate
            </button>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="skeleton h-10 w-1/3" />
      <div className="skeleton h-24 w-full" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="skeleton h-72" />
        <div className="skeleton h-72" />
      </div>
    </div>
  );
}
