"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { GateBoard } from "@/components/GateBoard";
import { ResultView } from "@/components/ResultView";
import { Pill, toneOf } from "@/components/Verdict";
import { api, type JobDetail, type TraceEvent } from "@/lib/api";
import { describe, gateBoard } from "@/lib/progress";
import { notify, setTitle } from "@/lib/notify";

const ENDED = new Set(["done", "failed", "cancelled"]);

export function JobView() {
  const id = useSearchParams().get("id") ?? "";
  const [job, setJob] = useState<JobDetail | null>(null);
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [workflow, setWorkflow] = useState<string | null>(null);
  const next = useRef(0);

  const poll = useCallback(async () => {
    if (!id) return;
    try {
      const detail = await api.job(id, next.current);
      next.current = detail.next;
      if (detail.events.length) setEvents((prev) => [...prev, ...detail.events]);
      setJob(detail);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [id]);

  useEffect(() => {
    next.current = 0;
    setEvents([]);
    void poll();
  }, [poll]);

  const ended = job ? ENDED.has(job.status) : false;
  useEffect(() => {
    if (ended) return;
    const timer = setInterval(poll, 800);
    return () => clearInterval(timer);
  }, [poll, ended]);

  const status = job?.status;
  const verdict = job?.result?.verdict;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!status) return;
    if (status === "running" || status === "queued") setTitle("Verifying…");
    else setTitle(verdict ?? status);
    const key = `${status}:${verdict ?? ""}`;
    if (seen.current !== null && seen.current !== key) {
      if (status === "done") notify(`VeriGate: ${verdict ?? "done"}`, job?.title ?? "");
      if (status === "failed") notify("VeriGate: run failed", job?.error ?? "");
    }
    seen.current = key;
    return () => setTitle(null);
  }, [status, verdict, job?.title, job?.error]);

  if (!id) return <p className="text-muted">No job id provided.</p>;
  if (!job) return <p className="text-muted">{error ?? "Loading run…"}</p>;

  const board = gateBoard(events, ended);
  const gateEvents = events.filter((e) => e.kind === "gate_progress");
  const lastGate = gateEvents[gateEvents.length - 1];
  const preparing = !ended && lastGate?.phase === "setup";
  const log = events.map((e) => ({ e, text: describe(e) })).filter((x) => x.text);

  return (
    <div className="space-y-5">
      <div className="border-b border-line pb-4">
        <Link href="/runs/" className="text-xs text-muted hover:text-fg">
          ← All Runs
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 flex-1 break-words text-xl font-bold">{job.title}</h1>
          <Pill tone={toneOf(job.status)}>{job.status.replace("_", " ")}</Pill>
          {job.status === "queued" ? (
            <button className="btn text-bad" onClick={() => api.cancel(job.id).then(poll)}>
              Cancel
            </button>
          ) : null}
          {ended && job.status === "done" && job.workspace ? (
            <Link
              href={`/project/?path=${encodeURIComponent(job.workspace)}`}
              className="btn btn-primary text-xs"
            >
              Open Control Center →
            </Link>
          ) : null}
        </div>
        {job.workspace ? (
          <p className="mt-1 truncate font-mono text-xs text-muted" title={job.workspace}>
            {job.workspace}
          </p>
        ) : null}
      </div>

      {preparing ? (
        <div className="card flex items-center gap-3 p-4 text-sm" aria-live="polite">
          <span className="pulse h-2.5 w-2.5 rounded-full bg-accent" aria-hidden />
          Preparing isolated dependency &amp; gate environment. Cached automatically for subsequent runs.
        </div>
      ) : null}

      {error ? <p className="rounded-lg border border-bad/40 bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error}</p> : null}

      {job.status === "queued" ? (
        <p className="card p-4 text-sm text-muted">
          Waiting in queue behind an active verification run (jobs execute serially to protect sandbox state).
        </p>
      ) : null}

      {job.error ? (
        <div className="card border-bad/40 bg-bad-soft p-4 text-sm text-bad">
          <strong>Run failed:</strong> {job.error}
        </div>
      ) : null}

      {job.result ? (
        <ResultView
          result={job.result}
          workflow={workflow}
          onLoadWorkflow={() => api.workflow(job.id).then((w) => setWorkflow(w.workflow))}
        />
      ) : null}

      <GateBoard board={board} />

      <details className="card p-4" open={!ended}>
        <summary className="cursor-pointer text-sm font-semibold">
          Execution Console ({log.length} {log.length === 1 ? "event" : "events"})
        </summary>
        {log.length === 0 ? (
          <p className="mt-2 text-xs text-muted">Waiting for runner telemetry…</p>
        ) : (
          <ol className="mt-3 max-h-64 space-y-1 overflow-y-auto font-mono text-xs">
            {log.map((item, i) => (
              <li key={i} className="flex gap-2.5 border-b border-line/40 py-1 last:border-b-0">
                <span className="w-12 shrink-0 text-muted tabular-nums">
                  {typeof item.e.t === "number" ? `+${item.e.t.toFixed(1)}s` : ""}
                </span>
                <span className="min-w-0 flex-1 text-fg">{item.text}</span>
              </li>
            ))}
          </ol>
        )}
      </details>
    </div>
  );
}
