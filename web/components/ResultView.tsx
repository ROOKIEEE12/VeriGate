"use client";

import { useMemo, useState } from "react";

import type { FileBadge, GateResult, RunResult } from "@/lib/api";

import { Pill, VerdictBanner, VerdictPill, toneOf } from "./Verdict";

type Tab = "gates" | "files" | "ci";

export function ResultView({
  result,
  workflow,
  onLoadWorkflow,
}: {
  result: RunResult;
  workflow?: string | null;
  onLoadWorkflow?: () => void;
}) {
  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: "gates", label: "Gates & Findings", show: !!result.report },
    { key: "files", label: `Files (${result.files.length})`, show: result.files.length > 0 },
    { key: "ci", label: "GitHub Actions CI", show: !!onLoadWorkflow },
  ];
  const visible = tabs.filter((t) => t.show);
  const [tab, setTab] = useState<Tab>(visible[0]?.key ?? "gates");

  return (
    <div className="space-y-4">
      <VerdictBanner
        verdict={result.verdict}
        note={result.verdict_note}
        initial={result.initial_verdict}
        detail={result.report?.checked === false ? result.report.notes?.at(-1) : null}
      />

      {result.failure ? (
        <div className="card border-bad/40 bg-bad-soft p-4 text-sm text-bad">
          <strong>Stopped:</strong> {result.failure}
        </div>
      ) : null}

      <Facts result={result} />

      {visible.length > 0 ? (
        <div className="card overflow-hidden">
          <div role="tablist" className="flex flex-wrap gap-1 border-b border-line bg-surface-2/40 px-3 pt-2">
            {visible.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => {
                  setTab(t.key);
                  if (t.key === "ci" && !workflow) onLoadWorkflow?.();
                }}
                className={`rounded-t-md px-3 py-2 text-xs font-medium ${
                  tab === t.key
                    ? "border-b-2 border-accent text-accent font-semibold"
                    : "text-muted hover:text-fg"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="p-4">
            {tab === "gates" && result.report ? <Gates results={result.report.results} /> : null}
            {tab === "files" ? <Files result={result} /> : null}
            {tab === "ci" ? <Ci workflow={workflow} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Facts({ result }: { result: RunResult }) {
  const counts = useMemo(() => {
    const out = { VERIFIED: 0, "PARTIALLY VERIFIED": 0, UNVERIFIED: 0 };
    for (const b of result.badges) out[b.badge] += 1;
    return out;
  }, [result.badges]);

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
      {result.badges.length > 0 ? (
        <div className="flex items-center gap-2">
          <span className="text-muted">Files:</span>
          {counts.VERIFIED ? <Pill tone="ok">{counts.VERIFIED} verified</Pill> : null}
          {counts["PARTIALLY VERIFIED"] ? <Pill tone="warn">{counts["PARTIALLY VERIFIED"]} partial</Pill> : null}
          {counts.UNVERIFIED ? <Pill tone="bad">{counts.UNVERIFIED} unverified</Pill> : null}
        </div>
      ) : null}
      {result.duration_s ? (
        <div>
          <span className="text-muted">Duration: </span>
          <span className="font-mono font-semibold tabular-nums">{result.duration_s.toFixed(1)}s</span>
        </div>
      ) : null}
      {result.report ? (
        <div>
          <span className="text-muted">Sandbox: </span>
          <span className="font-mono font-semibold">{result.report.sandbox}</span>
        </div>
      ) : null}
    </div>
  );
}

function Files({ result }: { result: RunResult }) {
  const byPath = new Map<string, FileBadge>();
  for (const b of result.badges) byPath.set(b.path, b);
  const [selected, setSelected] = useState(result.files[0]?.path ?? "");
  const active = result.files.find((f) => f.path === selected) ?? result.files[0];
  const badge = active ? byPath.get(active.path) : undefined;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <ul className="space-y-1">
        {result.files.map((f) => {
          const b = byPath.get(f.path);
          return (
            <li key={f.path}>
              <button
                onClick={() => setSelected(f.path)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs ${
                  active?.path === f.path
                    ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                    : "border-transparent hover:bg-surface-2"
                }`}
              >
                <span className="truncate font-mono">{f.path}</span>
                {b ? <VerdictPill verdict={b.badge} /> : <Pill tone="muted">{f.role}</Pill>}
              </button>
            </li>
          );
        })}
      </ul>

      {active ? (
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono font-semibold">{active.path}</span>
            <div className="flex items-center gap-2">
              <span className="text-muted">{active.lines} lines</span>
              {badge ? <VerdictPill verdict={badge.badge} /> : null}
            </div>
          </div>
          {badge?.reasons.length ? (
            <ul className="rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-warn">
              {badge.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          ) : null}
          <pre className="code max-h-[460px] overflow-auto">{active.content}</pre>
        </div>
      ) : null}
    </div>
  );
}

function Gates({ results }: { results: GateResult[] }) {
  return (
    <ul className="space-y-2.5">
      {results.map((g) => (
        <li key={g.gate_id} className="panel p-3.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted">{g.gate_id}</span>
            <span className="font-semibold">{g.name}</span>
            <Pill tone={toneOf(g.status)}>{g.status}</Pill>
            {!g.blocking ? <Pill tone="muted">advisory</Pill> : null}
            <span className="ml-auto font-mono text-xs text-muted tabular-nums">
              {g.duration_s.toFixed(2)}s
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">{g.summary}</p>
          {g.note ? <p className="mt-1 text-xs text-warn">{g.note}</p> : null}
          {g.findings.length > 0 ? (
            <ul className="mt-2.5 space-y-1.5 border-t border-line pt-2 text-xs">
              {g.findings.slice(0, 20).map((f, i) => (
                <li key={i} className="flex flex-wrap gap-2">
                  <Pill tone={f.severity === "high" || f.severity === "critical" ? "bad" : "warn"}>
                    {f.severity}
                  </Pill>
                  {f.file ? (
                    <span className="font-mono text-muted">
                      {f.file}
                      {f.line ? `:${f.line}` : ""}
                    </span>
                  ) : null}
                  <span className="font-mono text-accent">{f.code}</span>
                  <span>{f.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Ci({ workflow }: { workflow: string | null | undefined }) {
  const [copied, setCopied] = useState(false);
  if (!workflow) return <p className="text-xs text-muted">Generating workflow…</p>;

  async function copy() {
    await navigator.clipboard.writeText(workflow!);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted">
          Save to <code className="font-mono">.github/workflows/verigate.yml</code> for deterministic CI gates.
        </span>
        <div className="flex gap-2">
          <button className="btn text-xs" onClick={copy}>
            {copied ? "Copied ✓" : "Copy YAML"}
          </button>
          <a
            className="btn btn-primary text-xs"
            download="verigate.yml"
            href={`data:text/yaml;charset=utf-8,${encodeURIComponent(workflow)}`}
          >
            Download
          </a>
        </div>
      </div>
      <pre className="code max-h-[400px] overflow-auto">{workflow}</pre>
    </div>
  );
}
