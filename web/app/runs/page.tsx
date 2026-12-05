"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Pill, VerdictPill, toneOf } from "@/components/Verdict";
import { api, type JobSummary } from "@/lib/api";
import { timeAgo } from "@/lib/fixprompt";

export default function RunsPage() {
  const [jobs, setJobs] = useState<JobSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () =>
      api
        .jobs()
        .then((r) => {
          setJobs(r.jobs);
          setError(null);
        })
        .catch((err) => setError(err instanceof Error ? err.message : String(err)));
    void load();
    const timer = setInterval(load, 2500);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-4">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Verification Runs</h1>
        <p className="mt-1 text-sm text-muted">
          Active queue and session runs since <code className="font-mono">verigate serve</code> started. Completed
          reports stay saved in each project&apos;s <code className="font-mono">.verigate/reports/</code> history.
        </p>
      </header>

      {error ? <p className="rounded-lg border border-bad/40 bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error}</p> : null}
      {jobs === null && !error ? <div className="skeleton h-44 w-full" aria-hidden /> : null}

      {jobs?.length === 0 ? (
        <div className="card p-8 text-center text-sm">
          <p className="font-semibold">No runs in this session yet.</p>
          <p className="mt-1 text-muted">
            Launch a verification run from{" "}
            <Link href="/" className="text-accent hover:underline">
              Projects
            </Link>{" "}
            to watch gates execute live.
          </p>
        </div>
      ) : null}

      {jobs && jobs.length > 0 ? (
        <div className="card overflow-hidden">
          <ul className="divide-y divide-line">
            {jobs.map((job) => (
              <li key={job.id}>
                <Link
                  href={`/job/?id=${job.id}`}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm hover:bg-surface-2"
                >
                  <Pill tone={toneOf(job.status)}>{job.status.replace("_", " ")}</Pill>
                  <span className="font-mono text-xs text-muted">{job.id}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{job.title}</span>
                  <span className="font-mono text-xs text-muted">{timeAgo(job.created)}</span>
                  {job.verdict ? <VerdictPill verdict={job.verdict} /> : null}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
