"""Rust verification gate adapter (runs when `cargo` toolchain is installed)."""

from __future__ import annotations

import shutil
import time
from pathlib import Path

from ..config import GateConfig
from ..results import Finding, GateResult, Severity, Status
from .base import LanguageFiles, run_host_cmd, save_lang_evidence

_IGNORED = frozenset({".git", ".verigate", "target"})


def discover_rust(workspace: Path, *, project=None,
                  changed_files: set[str] | None = None) -> LanguageFiles:
    sources: list[Path] = []
    tests: list[Path] = []
    excluded = getattr(project, "is_excluded", None)
    for path in sorted(workspace.rglob("*.rs")):
        rel = path.relative_to(workspace)
        if any(p in _IGNORED for p in rel.parts):
            continue
        if excluded is not None and excluded(rel.as_posix()):
            continue
        if "tests" in rel.parts[:-1]:
            tests.append(rel)
        else:
            if changed_files is None or rel.as_posix() in changed_files:
                sources.append(rel)
            try:
                if "#[test]" in path.read_text(encoding="utf-8", errors="ignore"):
                    tests.append(rel)
            except OSError:
                pass
    return LanguageFiles(language="rust", source_files=sources, test_files=tests)


def run_rust_gate(gate_id: str, workspace: Path, files: LanguageFiles,
                  config: GateConfig, evidence_dir: Path) -> GateResult | None:
    blocking = config.is_blocking(gate_id, True)
    cargo = shutil.which("cargo")
    if gate_id == "G1":
        if not cargo:
            return GateResult(gate_id="G1", name="Syntax, lint and types", status=Status.SKIP,
                              summary="not run", blocking=blocking, note="cargo toolchain not installed")
        t0 = time.monotonic()
        run = run_host_cmd([cargo, "check", "--quiet"], workspace, timeout=config.thresholds.command_timeout_s)
        ev = save_lang_evidence(evidence_dir, "G1", "-rust", [run])
        if not run.ok:
            return GateResult(gate_id="G1", name="Syntax, lint and types", status=Status.FAIL,
                              summary="cargo check failed",
                              findings=[Finding(severity=Severity.HIGH, code="cargo-check", message=run.tail(1000))],
                              duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)
        return GateResult(gate_id="G1", name="Syntax, lint and types", status=Status.PASS,
                          summary=f"{len(files.source_files)} Rust file(s) passed cargo check",
                          duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)

    if gate_id == "G2":
        if not files.test_files:
            return GateResult(gate_id="G2", name="Test execution", status=Status.FAIL,
                              summary="no Rust tests found",
                              findings=[Finding(severity=Severity.HIGH, code="no-tests",
                                                message="Rust source files found without tests.")],
                              blocking=blocking)
        if not cargo:
            return GateResult(gate_id="G2", name="Test execution", status=Status.SKIP,
                              summary="not run", blocking=blocking, note="cargo toolchain not installed")
        t0 = time.monotonic()
        run = run_host_cmd([cargo, "test", "--quiet"], workspace, timeout=config.thresholds.command_timeout_s)
        ev = save_lang_evidence(evidence_dir, "G2", "-rust", [run])
        if not run.ok:
            return GateResult(gate_id="G2", name="Test execution", status=Status.FAIL,
                              summary="cargo test failed",
                              findings=[Finding(severity=Severity.HIGH, code="cargo-test-fail", message=run.tail(1000))],
                              duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)
        return GateResult(gate_id="G2", name="Test execution", status=Status.PASS,
                          summary="cargo test passed", score=float(len(files.test_files)),
                          duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)
    return None
