"""Multi-language gate orchestration helpers."""

from __future__ import annotations

from pathlib import Path

from ..config import GateConfig
from ..results import GateResult
from . import go, javascript, rust
from .base import LanguageFiles, merge_gate_results

__all__ = [
    "LanguageFiles",
    "discover_non_python",
    "merge_gate_results",
    "run_non_python_gate",
]


def discover_non_python(
    workspace: Path,
    *,
    project=None,
    changed_files: set[str] | None = None,
) -> dict[str, LanguageFiles]:
    found: dict[str, LanguageFiles] = {}
    js = javascript.discover_js_ts(workspace, project=project, changed_files=changed_files)
    if js.source_files or js.test_files:
        found["javascript"] = js
    go_files = go.discover_go(workspace, project=project, changed_files=changed_files)
    if go_files.source_files or go_files.test_files:
        found["go"] = go_files
    rs_files = rust.discover_rust(workspace, project=project, changed_files=changed_files)
    if rs_files.source_files or rs_files.test_files:
        found["rust"] = rs_files
    return found


def run_non_python_gate(
    lang: str,
    gate_id: str,
    workspace: Path,
    files: LanguageFiles,
    config: GateConfig,
    evidence_dir: Path,
) -> GateResult | None:
    if lang == "javascript":
        dispatch = {
            "G1": javascript.run_g1,
            "G8": javascript.run_g8,
            "G2": javascript.run_g2,
            "G3": javascript.run_g3,
            "G5": javascript.run_g5,
            "G4": javascript.run_g4,
        }
        fn = dispatch.get(gate_id)
        return fn(workspace, files, config, evidence_dir) if fn else None
    if lang == "go":
        return go.run_go_gate(gate_id, workspace, files, config, evidence_dir)
    if lang == "rust":
        return rust.run_rust_gate(gate_id, workspace, files, config, evidence_dir)
    return None
