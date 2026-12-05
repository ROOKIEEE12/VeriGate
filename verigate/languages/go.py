"""Go verification gate adapter (runs when `go` toolchain is installed)."""

from __future__ import annotations

import re
import shutil
import time
from pathlib import Path

from ..config import GateConfig
from ..results import Finding, GateResult, Severity, Status
from .base import LanguageFiles, run_host_cmd, save_lang_evidence

_IGNORED = frozenset({".git", ".verigate", "vendor"})
_GO_COV = re.compile(r"coverage:\s+([\d.]+)%\s+of statements")


def discover_go(workspace: Path, *, project=None,
                changed_files: set[str] | None = None) -> LanguageFiles:
    sources: list[Path] = []
    tests: list[Path] = []
    excluded = getattr(project, "is_excluded", None)
    for path in sorted(workspace.rglob("*.go")):
        rel = path.relative_to(workspace)
        if any(p in _IGNORED for p in rel.parts):
            continue
        if excluded is not None and excluded(rel.as_posix()):
            continue
        if rel.name.endswith("_test.go"):
            tests.append(rel)
        elif changed_files is None or rel.as_posix() in changed_files:
            sources.append(rel)
    return LanguageFiles(language="go", source_files=sources, test_files=tests)


def run_go_gate(gate_id: str, workspace: Path, files: LanguageFiles,
                config: GateConfig, evidence_dir: Path) -> GateResult | None:
    blocking = config.is_blocking(gate_id, True)
    go_bin = shutil.which("go")
    if gate_id == "G1":
        if not go_bin:
            return GateResult(gate_id="G1", name="Syntax, lint and types", status=Status.SKIP,
                              summary="not run", blocking=blocking, note="go toolchain not installed")
        t0 = time.monotonic()
        run = run_host_cmd([go_bin, "vet", "./..."], workspace, timeout=config.thresholds.command_timeout_s)
        ev = save_lang_evidence(evidence_dir, "G1", "-go", [run])
        if not run.ok:
            return GateResult(gate_id="G1", name="Syntax, lint and types", status=Status.FAIL,
                              summary="go vet failed",
                              findings=[Finding(severity=Severity.HIGH, code="go-vet", message=run.tail(1000))],
                              duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)
        return GateResult(gate_id="G1", name="Syntax, lint and types", status=Status.PASS,
                          summary=f"{len(files.source_files)} Go file(s) passed go vet",
                          duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)

    if gate_id == "G2":
        if not files.test_files:
            return GateResult(gate_id="G2", name="Test execution", status=Status.FAIL,
                              summary="no *_test.go files found",
                              findings=[Finding(severity=Severity.HIGH, code="no-tests",
                                                message="Go source files found without tests.")],
                              blocking=blocking)
        if not go_bin:
            return GateResult(gate_id="G2", name="Test execution", status=Status.SKIP,
                              summary="not run", blocking=blocking, note="go toolchain not installed")
        t0 = time.monotonic()
        run = run_host_cmd([go_bin, "test", "./..."], workspace, timeout=config.thresholds.command_timeout_s)
        ev = save_lang_evidence(evidence_dir, "G2", "-go", [run])
        if not run.ok:
            return GateResult(gate_id="G2", name="Test execution", status=Status.FAIL,
                              summary="go test failed",
                              findings=[Finding(severity=Severity.HIGH, code="go-test-fail", message=run.tail(1000))],
                              duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)
        return GateResult(gate_id="G2", name="Test execution", status=Status.PASS,
                          summary="go test passed", score=float(len(files.test_files)),
                          duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)

    if gate_id == "G3":
        if not go_bin or not files.test_files:
            return GateResult(gate_id="G3", name="Branch coverage", status=Status.SKIP,
                              summary="not run", blocking=blocking,
                              note="go toolchain not installed" if not go_bin else "no tests")
        t0 = time.monotonic()
        run = run_host_cmd([go_bin, "test", "-cover", "./..."], workspace, timeout=config.thresholds.command_timeout_s)
        ev = save_lang_evidence(evidence_dir, "G3", "-go", [run])
        pcts = [float(m) for m in _GO_COV.findall(run.output())]
        if not pcts:
            return GateResult(gate_id="G3", name="Branch coverage", status=Status.SKIP,
                              summary="not run", blocking=blocking, evidence=ev,
                              note="no Go coverage percentages reported")
        pct = round(sum(pcts) / len(pcts), 1)
        thresh = config.thresholds.min_branch_coverage
        if pct + 1e-9 < thresh:
            return GateResult(gate_id="G3", name="Branch coverage", status=Status.FAIL,
                              summary=f"{pct:.1f}% Go coverage (threshold {thresh:.0f}%)",
                              score=pct, duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)
        return GateResult(gate_id="G3", name="Branch coverage", status=Status.PASS,
                          summary=f"{pct:.1f}% Go coverage", score=pct,
                          duration_s=time.monotonic() - t0, blocking=blocking, evidence=ev)
    return None
