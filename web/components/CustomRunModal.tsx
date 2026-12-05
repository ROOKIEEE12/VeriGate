"use client";

import { useState } from "react";

import type { PolicyPreset, VerifyOptions } from "@/lib/api";
import { GATES } from "@/lib/progress";

const PRESET_DEFAULTS: Record<PolicyPreset, { cov: string; mut: string; maxM: string; desc: string }> = {
  default: { cov: "70", mut: "50", maxM: "40", desc: "Balanced defaults" },
  "ai-audit": { cov: "80", mut: "70", maxM: "60", desc: "Strict mutation & security for AI code" },
  "web-api": { cov: "75", mut: "55", maxM: "40", desc: "API & service reliability focus" },
  library: { cov: "85", mut: "70", maxM: "60", desc: "High coverage & mutation for libraries" },
};

export function CustomRunModal({
  projectName,
  initialSettings,
  busy,
  onClose,
  onRun,
}: {
  projectName: string;
  initialSettings?: Record<string, unknown>;
  busy?: boolean;
  onClose: () => void;
  onRun: (options: VerifyOptions) => void;
}) {
  const defaultDisabled = new Set(
    Array.isArray(initialSettings?.disable) ? (initialSettings.disable as string[]).map((g) => g.toUpperCase()) : [],
  );
  const [selected, setSelected] = useState<string[]>(
    GATES.map((g) => g.id).filter((id) => !defaultDisabled.has(id)),
  );
  const [preset, setPreset] = useState<PolicyPreset>(
    (typeof initialSettings?.preset === "string" ? initialSettings.preset : "default") as PolicyPreset,
  );
  const [minCoverage, setMinCoverage] = useState<string>(
    String(initialSettings?.["min-coverage"] ?? 70),
  );
  const [minMutation, setMinMutation] = useState<string>(
    String(initialSettings?.["min-mutation"] ?? 50),
  );
  const [maxMutants, setMaxMutants] = useState<string>(
    String(initialSettings?.["max-mutants"] ?? 40),
  );
  const [changedOnly, setChangedOnly] = useState(false);
  const [baseRef, setBaseRef] = useState("HEAD");

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function applyPresetChoice(next: PolicyPreset) {
    setPreset(next);
    const d = PRESET_DEFAULTS[next];
    setMinCoverage(d.cov);
    setMinMutation(d.mut);
    setMaxMutants(d.maxM);
  }

  function applyGatePreset(kind: "full" | "quick" | "fast-static") {
    if (kind === "full") setSelected(GATES.map((g) => g.id));
    else if (kind === "quick") setSelected(GATES.map((g) => g.id).filter((id) => id !== "G4"));
    else setSelected(["G1", "G8", "G5"]);
  }

  function submit() {
    if (selected.length === 0) return;
    const cov = Number(minCoverage);
    const mut = Number(minMutation);
    const maxM = Number(maxMutants);
    const allIds = GATES.map((g) => g.id);
    const isAll = selected.length === allIds.length;
    onRun({
      profile: selected.includes("G4") ? "full" : "quick",
      preset,
      only: isAll ? undefined : selected,
      min_coverage: Number.isFinite(cov) ? Math.max(0, Math.min(100, cov)) : undefined,
      min_mutation: Number.isFinite(mut) ? Math.max(0, Math.min(100, mut)) : undefined,
      max_mutants: Number.isFinite(maxM) ? Math.max(1, Math.min(500, Math.round(maxM))) : undefined,
      changed_only: changedOnly,
      base_ref: changedOnly ? baseRef.trim() || "HEAD" : undefined,
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-run-title"
    >
      <div className="card w-full max-w-xl shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div>
            <h2 id="custom-run-title" className="text-base font-bold">
              Custom Verification Run
            </h2>
            <p className="font-mono text-xs text-muted">{projectName}</p>
          </div>
          <button className="btn px-2.5 py-1 text-xs" onClick={onClose} aria-label="Close modal">
            ✕
          </button>
        </div>

        <div className="max-h-[75vh] space-y-5 overflow-y-auto p-5 text-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="block font-semibold uppercase tracking-wider text-muted">Policy Preset</span>
              <select
                className="field"
                value={preset}
                onChange={(e) => applyPresetChoice(e.target.value as PolicyPreset)}
              >
                {Object.entries(PRESET_DEFAULTS).map(([key, val]) => (
                  <option key={key} value={key}>
                    {key} — {val.desc}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1 text-xs">
              <span className="block font-semibold uppercase tracking-wider text-muted">Git Diff Scope</span>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 py-1.5">
                  <input
                    type="checkbox"
                    checked={changedOnly}
                    onChange={(e) => setChangedOnly(e.target.checked)}
                  />
                  <span>--changed only</span>
                </label>
                {changedOnly ? (
                  <input
                    aria-label="Git base ref"
                    className="field flex-1 py-1 font-mono text-xs"
                    value={baseRef}
                    onChange={(e) => setBaseRef(e.target.value)}
                    placeholder="HEAD"
                  />
                ) : null}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                Select gates ({selected.length}/{GATES.length})
              </span>
              <div className="flex gap-1.5 text-xs">
                <button type="button" className="btn px-2 py-1 text-xs" onClick={() => applyGatePreset("full")}>
                  All gates
                </button>
                <button type="button" className="btn px-2 py-1 text-xs" onClick={() => applyGatePreset("quick")}>
                  Quick (no G4)
                </button>
                <button type="button" className="btn px-2 py-1 text-xs" onClick={() => applyGatePreset("fast-static")}>
                  Static + Sec
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {GATES.map((g) => {
                const active = selected.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => toggle(g.id)}
                    aria-pressed={active}
                    className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                      active
                        ? "border-accent/60 bg-accent-soft/60"
                        : "border-line bg-surface-2/40 opacity-70 hover:opacity-100"
                    }`}
                  >
                    <span
                      className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border text-[10px] font-bold ${
                        active ? "border-accent bg-accent text-bg" : "border-line"
                      }`}
                    >
                      {active ? "✓" : ""}
                    </span>
                    <span className="min-w-0">
                      <span className="block font-medium leading-tight">
                        <span className="font-mono text-xs text-accent">{g.id}</span> {g.name}
                      </span>
                      <span className="block truncate text-[11px] text-muted">{g.what}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="block font-medium text-muted">Min coverage (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                className="field font-mono"
                value={minCoverage}
                onChange={(e) => setMinCoverage(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="block font-medium text-muted">Min mutation (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                className="field font-mono"
                value={minMutation}
                onChange={(e) => setMinMutation(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="block font-medium text-muted">Max mutants</span>
              <input
                type="number"
                min={1}
                max={500}
                className="field font-mono"
                value={maxMutants}
                onChange={(e) => setMaxMutants(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || selected.length === 0}
            onClick={submit}
          >
            {busy
              ? "Launching…"
              : `Run ${selected.length} gate${selected.length === 1 ? "" : "s"}${changedOnly ? " (diff)" : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}
