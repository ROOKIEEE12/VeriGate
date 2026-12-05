"use client";

import { useMemo, useState } from "react";

import type { FindingView } from "@/lib/api";
import { fixPrompt, sortFindings } from "@/lib/fixprompt";

import { CodeViewer } from "./CodeViewer";
import { useToast } from "./Toast";
import { Pill } from "./Verdict";

type Level = "problems" | "all";

const SEVERITY_TONE = {
  critical: "bad",
  high: "bad",
  medium: "warn",
  low: "muted",
  info: "muted",
} as const;

export function Findings({
  findings,
  project,
  projectPath,
  verdict,
}: {
  findings: FindingView[];
  project: string;
  projectPath: string;
  verdict: string;
}) {
  const toast = useToast();
  const [level, setLevel] = useState<Level>("problems");
  const [gate, setGate] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);

  const gates = useMemo(() => [...new Set(findings.map((f) => f.gate))].sort(), [findings]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortFindings(findings).filter((f) => {
      if (level === "problems" && !["critical", "high", "medium"].includes(f.severity)) return false;
      if (gate !== "all" && f.gate !== gate) return false;
      if (q) {
        const hay = `${f.file ?? ""} ${f.code} ${f.message} ${f.gate}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [findings, level, gate, query]);

  const groups = useMemo(() => {
    const map = new Map<string, FindingView[]>();
    for (const f of visible) {
      const key = f.file ?? "(project-wide)";
      map.set(key, [...(map.get(key) ?? []), f]);
    }
    return [...map.entries()];
  }, [visible]);

  const selectedFile = useMemo(() => {
    if (activeFile && groups.some(([file]) => file === activeFile && file !== "(project-wide)")) {
      return activeFile;
    }
    const firstReal = groups.find(([file]) => file !== "(project-wide)")?.[0];
    return firstReal ?? null;
  }, [activeFile, groups]);

  const selectedFileFindings = useMemo(
    () => (selectedFile ? findings.filter((f) => f.file === selectedFile) : []),
    [findings, selectedFile],
  );

  const problems = findings.filter((f) => ["critical", "high", "medium"].includes(f.severity)).length;

  async function copy() {
    const text = fixPrompt(findings, { project, verdict });
    try {
      await navigator.clipboard.writeText(text);
      toast("Fix prompt copied. Paste into your assistant, then re-verify.", "ok");
    } catch {
      toast("Clipboard blocked by browser.", "bad");
    }
  }

  if (findings.length === 0) {
    return (
      <div className="card p-8 text-center text-sm">
        <p className="font-semibold text-ok">Zero findings recorded.</p>
        <p className="mt-1 text-muted">Every executed gate reported zero line-level issues.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-2.5 p-3">
        <div role="radiogroup" aria-label="Severity filter" className="inline-flex rounded-lg border border-line bg-code p-0.5">
          {(
            [
              ["problems", `Problems (${problems})`],
              ["all", `All (${findings.length})`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              role="radio"
              aria-checked={level === value}
              onClick={() => setLevel(value)}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                level === value ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:text-fg"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by gate"
          className="field w-auto py-1 text-xs"
          value={gate}
          onChange={(e) => setGate(e.target.value)}
        >
          <option value="all">All gates</option>
          {gates.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>

        <input
          type="search"
          aria-label="Search findings"
          placeholder="Filter by file, code, or message…"
          className="field min-w-[180px] flex-1 py-1 text-xs"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <button
          className="btn btn-primary ml-auto text-xs"
          onClick={copy}
          disabled={problems === 0}
          title="Copy medium+ findings with line excerpts as a structured fix prompt"
        >
          ⧉ Copy Fix Prompt
        </button>
      </div>

      {groups.length === 0 ? (
        <p className="card p-6 text-center text-sm text-muted">
          No findings match your current filters.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div className="max-h-[610px] space-y-3 overflow-y-auto pr-1">
            {groups.map(([file, items]) => {
              const isRealFile = file !== "(project-wide)";
              const isSelected = selectedFile === file;
              return (
                <section
                  key={file}
                  className={`card overflow-hidden transition-colors ${
                    isSelected ? "border-accent/50" : ""
                  }`}
                >
                  <header className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-3 py-2">
                    <button
                      type="button"
                      disabled={!isRealFile}
                      onClick={() => {
                        if (!isRealFile) return;
                        setActiveFile(file);
                        setFocusLine(items[0]?.line ?? null);
                      }}
                      className="min-w-0 flex-1 truncate text-left font-mono text-xs font-semibold hover:text-accent disabled:cursor-default disabled:hover:text-fg"
                      title={file}
                    >
                      {file}
                    </button>
                    <span className="text-[11px] text-muted tabular-nums">
                      {items.length} {items.length === 1 ? "issue" : "issues"}
                    </span>
                  </header>

                  <ul className="divide-y divide-line/70">
                    {items.map((f, i) => (
                      <li
                        key={i}
                        onClick={() => {
                          if (!isRealFile) return;
                          setActiveFile(file);
                          setFocusLine(f.line ?? null);
                        }}
                        className={`space-y-1.5 px-3 py-2.5 text-xs ${
                          isRealFile ? "cursor-pointer hover:bg-surface-2/50" : ""
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Pill tone={SEVERITY_TONE[f.severity]}>{f.severity}</Pill>
                          <span className="font-mono font-semibold text-accent">{f.gate}</span>
                          <span className="font-mono text-muted">{f.code}</span>
                          {f.line ? (
                            <span className="ml-auto font-mono text-muted tabular-nums">:{f.line}</span>
                          ) : null}
                        </div>
                        <p className="text-sm leading-snug">{f.message}</p>
                        {f.excerpt ? (
                          <pre className="code px-2.5 py-1.5 text-[11px]">
                            {f.excerpt.lines.map((line, k) => {
                              const n = f.excerpt!.start + k;
                              const mark = n === f.excerpt!.line;
                              return (
                                <div key={n} className={mark ? "bg-bad-soft/70 text-fg -mx-2.5 px-2.5" : "text-muted"}>
                                  <span className="inline-block w-8 select-none pr-2 text-right opacity-70 tabular-nums">
                                    {n}
                                  </span>
                                  {line}
                                </div>
                              );
                            })}
                          </pre>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>

          <div className="min-w-0">
            {selectedFile ? (
              <CodeViewer
                projectPath={projectPath}
                file={selectedFile}
                focusLine={focusLine}
                findings={selectedFileFindings}
              />
            ) : (
              <div className="card p-8 text-center text-xs text-muted">
                Findings shown are project-wide; no specific source file is attached.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
