"use client";

import { useEffect, useState, type ReactNode } from "react";

import { useToast } from "@/components/Toast";
import { Pill } from "@/components/Verdict";
import { api, type Health } from "@/lib/api";

export default function SetupPage() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-4">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Environment &amp; Diagnostics</h1>
        <p className="mt-1 text-sm text-muted">
          Deterministic verification requires no LLM or API key. Check local gate tools, sandbox isolation, and CLI workflows.
        </p>
      </header>

      {error ? <p className="rounded-lg border border-bad/40 bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error}</p> : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted">Runtime &amp; Sandbox</h2>
          {health ? (
            <ul className="space-y-3.5 text-sm">
              <Row label="VeriGate Core" ok>
                v{health.version}
                {health.python ? ` · Python ${health.python}` : ""}
              </Row>
              <Row label="Gate Tool Venv" ok={!!health.tools?.ready} warn={!health.tools?.ready}>
                {health.tools?.ready ? (
                  <span className="break-all font-mono text-xs">{health.tools.path}</span>
                ) : (
                  <>Auto-provisioned on the first verification run (ruff, mypy, pytest, bandit, detect-secrets, hypothesis).</>
                )}
              </Row>
              <Row label="Execution Sandbox" ok={health.sandbox.docker} warn={!health.sandbox.docker}>
                {health.sandbox.docker
                  ? "Docker active: network disabled, read-only root FS, resource caps."
                  : "Local virtualenv isolation: isolates Python dependencies per project. Install Docker for full OS-level isolation."}
              </Row>
              <Row label="Workspace Roots" ok>
                <span className="break-all font-mono text-xs">{health.roots.join(", ")}</span>
              </Row>
            </ul>
          ) : (
            <div className="skeleton h-44 w-full" aria-hidden />
          )}
        </section>

        <section className="card space-y-3 p-5 text-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">Gate Pipeline (G1 – G8)</h2>
          <p className="text-xs text-muted">
            Gates execute cheapest-first. Any skipped or failed blocking gate prevents a <code className="font-mono">VERIFIED</code> verdict.
          </p>
          <ul className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
            {[
              ["G1", "Syntax, ruff & mypy", "Blocking"],
              ["G8", "Dependency audit", "Blocking"],
              ["G7", "Spec conformance", "Blocking"],
              ["G2", "Pytest execution", "Blocking"],
              ["G3", "Branch coverage", "Blocking"],
              ["G5", "Bandit & secrets", "Blocking"],
              ["G4", "AST mutation score", "Blocking"],
              ["G6", "Hypothesis coverage", "Advisory"],
            ].map(([id, desc, policy]) => (
              <li key={id} className="panel flex items-center justify-between px-3 py-2">
                <span>
                  <span className="font-mono font-bold text-accent">{id}</span>{" "}
                  <span className="text-fg">{desc}</span>
                </span>
                <span className="text-[11px] text-muted">{policy}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card p-5 text-sm">
        <h2 className="mb-1 text-sm font-semibold uppercase tracking-wider text-muted">Terminal &amp; CI Workflows</h2>
        <p className="mb-4 text-xs text-muted">
          Run the exact same deterministic checks from your terminal, pre-commit hook, or GitHub Actions.
        </p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Recipe title="Initialize a repository" text="Writes [tool.verigate], ignores .verigate/, adds CI workflow, PR bot & pre-commit hook.">
            <Command text="python -m verigate init --ci --pr-comment --pre-commit" />
          </Recipe>
          <Recipe title="Live Watch Mode" text="Re-runs verification automatically whenever you save a file.">
            <Command text="python -m verigate watch . --profile quick" />
          </Recipe>
          <Recipe title="Diff-scoped PR / local check" text="Verifies only git-modified files with policy preset enforcement.">
            <Command text="python -m verigate verify . --changed --preset ai-audit" />
          </Recipe>
          <Recipe title="SARIF & VS Code Extension" text="Load SARIF diagnostics in VS Code (see integrations/vscode/) or GitHub code scanning.">
            <Command text="python -m verigate verify . --sarif verigate.sarif" />
          </Recipe>
        </div>
      </section>
    </div>
  );
}

function Row({
  label,
  ok,
  warn,
  children,
}: {
  label: string;
  ok?: boolean;
  warn?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-baseline gap-2 border-b border-line/60 pb-2.5 last:border-b-0 last:pb-0">
      <span className="w-36 shrink-0 font-medium text-muted">{label}</span>
      <Pill tone={ok ? "ok" : warn ? "warn" : "muted"}>{ok ? "ready" : warn ? "info" : "pending"}</Pill>
      <span className="min-w-0 flex-1 text-xs text-fg">{children}</span>
    </li>
  );
}

function Recipe({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="panel space-y-1.5 p-3.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-xs text-muted">{text}</p>
      {children}
    </div>
  );
}

function Command({ text }: { text: string }) {
  const toast = useToast();
  async function copy() {
    await navigator.clipboard.writeText(text);
    toast("Command copied.", "ok");
  }
  return (
    <div className="mt-1.5 flex items-center gap-2 rounded-md border border-line bg-code px-2.5 py-1.5 font-mono text-xs">
      <code className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap">{text}</code>
      <button type="button" className="btn px-2 py-0.5 text-[11px]" onClick={copy}>
        Copy
      </button>
    </div>
  );
}
