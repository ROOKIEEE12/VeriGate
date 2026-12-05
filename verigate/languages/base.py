"""Shared contract and helpers for multi-language gate adapters."""

from __future__ import annotations

import os
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path

from ..config import GateConfig
from ..results import GateResult, Status
from ..sandbox.base import ExecResult


@dataclass
class LanguageFiles:
    language: str
    source_files: list[Path]
    test_files: list[Path]


def run_host_cmd(
    cmd: list[str],
    cwd: Path,
    *,
    timeout: int = 120,
    env_extra: dict[str, str] | None = None,
) -> ExecResult:
    """Execute a toolchain command (node/npm/go/cargo) and capture ExecResult."""
    env = os.environ.copy()
    if env_extra:
        env.update(env_extra)
    started = time.monotonic()
    try:
        done = subprocess.run(
            cmd,
            cwd=cwd,
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            shell=False,
        )
        return ExecResult(
            command=cmd,
            returncode=done.returncode,
            stdout=done.stdout,
            stderr=done.stderr,
            duration_s=time.monotonic() - started,
        )
    except subprocess.TimeoutExpired as exc:
        return ExecResult(
            command=cmd,
            returncode=-1,
            stdout=(exc.stdout or "") if isinstance(exc.stdout, str) else "",
            stderr=(exc.stderr or "") if isinstance(exc.stderr, str) else "",
            duration_s=time.monotonic() - started,
            timed_out=True,
        )
    except FileNotFoundError as exc:
        return ExecResult(
            command=cmd,
            returncode=127,
            stdout="",
            stderr=str(exc),
            duration_s=time.monotonic() - started,
        )


def save_lang_evidence(evidence_dir: Path, gate_id: str, suffix: str,
                       runs: list[ExecResult]) -> str | None:
    if not runs:
        return None
    evidence_dir.mkdir(parents=True, exist_ok=True)
    log = evidence_dir / f"{gate_id}{suffix}.log"
    chunks = []
    for run in runs:
        chunks.append(f"$ {' '.join(run.command)}\n"
                      f"exit={run.returncode} duration={run.duration_s:.2f}s"
                      f"{' TIMEOUT' if run.timed_out else ''}\n"
                      f"{run.output()}\n")
    log.write_text("\n---\n".join(chunks), encoding="utf-8")
    return str(log)


def merge_gate_results(
    gate_id: str,
    name: str,
    default_blocking: bool,
    config: GateConfig,
    labelled: list[tuple[str, GateResult]],
) -> GateResult:
    """Combine per-language GateResults for one gate ID into one honest result."""
    if len(labelled) == 1:
        return labelled[0][1]

    blocking = config.is_blocking(gate_id, default_blocking)
    statuses = [r.status for _, r in labelled]
    if Status.ERROR in statuses:
        status = Status.ERROR
    elif Status.FAIL in statuses:
        status = Status.FAIL
    elif Status.SKIP in statuses:
        status = Status.SKIP
    else:
        status = Status.PASS

    findings = [f for _, r in labelled for f in r.findings]
    duration_s = sum(r.duration_s for _, r in labelled)
    summary = " | ".join(f"{lang}: {r.summary}" for lang, r in labelled)
    notes = [f"{lang}: {r.note}" for lang, r in labelled if r.note]
    evidences = [r.evidence for _, r in labelled if r.evidence]

    scores = [r.score for _, r in labelled if r.score is not None]
    score: float | None = None
    if scores:
        score = sum(scores) if gate_id == "G2" else round(sum(scores) / len(scores), 1)

    return GateResult(
        gate_id=gate_id,
        name=name,
        status=status,
        summary=summary,
        score=score,
        findings=findings,
        duration_s=duration_s,
        blocking=blocking,
        evidence=evidences[0] if evidences else None,
        note="; ".join(notes) if notes else None,
    )
