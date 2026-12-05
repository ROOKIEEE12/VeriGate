"use client";

import { useEffect, useState } from "react";

import { projectsApi, type FindingView } from "@/lib/api";

import { Pill } from "./Verdict";

const SEV_LINE_BG: Record<FindingView["severity"], string> = {
  critical: "bg-bad-soft/80 border-l-2 border-bad",
  high: "bg-bad-soft/70 border-l-2 border-bad",
  medium: "bg-warn-soft/70 border-l-2 border-warn",
  low: "bg-surface-2 border-l-2 border-muted",
  info: "bg-surface-2 border-l-2 border-muted",
};

export function CodeViewer({
  projectPath,
  file,
  focusLine,
  findings = [],
}: {
  projectPath: string;
  file: string;
  focusLine?: number | null;
  findings?: FindingView[];
}) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setContent(null);
    setError(null);
    projectsApi
      .file(projectPath, file)
      .then((res) => {
        if (active) setContent(res.content);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [projectPath, file]);

  const byLine = new Map<number, FindingView[]>();
  for (const f of findings) {
    if (f.line) byLine.set(f.line, [...(byLine.get(f.line) ?? []), f]);
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg border border-line bg-code">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-2 text-xs">
        <span className="truncate font-mono font-medium" title={file}>
          {file}
        </span>
        {focusLine ? (
          <Pill tone="accent">line {focusLine}</Pill>
        ) : content !== null ? (
          <span className="text-muted tabular-nums">{content.split("\n").length} lines</span>
        ) : null}
      </div>

      {error ? (
        <p className="p-4 text-xs text-bad">{error}</p>
      ) : content === null ? (
        <div className="space-y-2 p-4">
          <div className="skeleton h-4 w-3/4" />
          <div className="skeleton h-4 w-1/2" />
          <div className="skeleton h-4 w-5/6" />
        </div>
      ) : (
        <div className="max-h-[560px] overflow-auto font-mono text-xs leading-5">
          <table className="w-full border-collapse">
            <tbody>
              {content.split("\n").map((lineText, idx) => {
                const lineNo = idx + 1;
                const lineFindings = byLine.get(lineNo) ?? [];
                const topSeverity = lineFindings[0]?.severity;
                const isFocused = focusLine === lineNo;
                const rowClass = topSeverity
                  ? SEV_LINE_BG[topSeverity]
                  : isFocused
                    ? "bg-accent-soft/60 border-l-2 border-accent"
                    : "hover:bg-surface-2/40";
                return (
                  <tr key={lineNo} className={rowClass}>
                    <td className="w-11 select-none px-2.5 py-0.5 text-right text-[11px] text-muted tabular-nums">
                      {lineNo}
                    </td>
                    <td className="whitespace-pre pr-4 py-0.5">
                      {lineText || " "}
                      {lineFindings.length > 0 ? (
                        <div className="mt-1 mb-1.5 space-y-1 whitespace-normal rounded border border-line bg-surface px-2.5 py-1.5 font-sans text-[11px]">
                          {lineFindings.map((lf, k) => (
                            <div key={k} className="flex flex-wrap items-baseline gap-1.5">
                              <span className="font-mono font-semibold text-accent">{lf.gate}</span>
                              <span className="font-mono text-muted">{lf.code}</span>
                              <span className="text-fg">{lf.message}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
