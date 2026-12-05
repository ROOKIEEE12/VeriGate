"""Runs the gate layer over a workspace and aggregates a verdict."""

from __future__ import annotations

import time
import uuid
from pathlib import Path
from typing import Callable

from ..config import WORK_DIR_NAME, GateConfig
from ..results import GateReport, GateResult, Status
from ..sandbox import Sandbox, get_sandbox
from .base import Gate, GateContext
from .conformance import ConformanceGate
from .coverage import CoverageGate
from .dependencies import DependencyGate
from .mutation import MutationGate
from .properties import PropertyGate
from .security import SecurityGate
from .syntax import SyntaxGate
from .tests import TestGate

#: Execution order. Cheap and broad first, slow and deep last, so that a
#: failing patch gets feedback in seconds rather than minutes.
GATE_CLASSES: tuple[type[Gate], ...] = (
    SyntaxGate,
    DependencyGate,
    ConformanceGate,
    TestGate,
    CoverageGate,
    SecurityGate,
    MutationGate,
    PropertyGate,
)


def all_gate_ids() -> list[str]:
    return [cls.gate_id for cls in GATE_CLASSES]


class GateRunner:
    """Owns one verification pass over a workspace."""

    def __init__(
        self,
        workspace: Path,
        config: GateConfig | None = None,
        sandbox: Sandbox | None = None,
        progress: Callable[[dict], None] | None = None,
        project=None,
    ) -> None:
        self.workspace = workspace.resolve()
        self.config = config or GateConfig()
        self._sandbox = sandbox
        #: verigate.project.Project: layout and exclusions. Its *settings*
        #: are folded into the config by the caller (see project.load_config),
        #: never silently here.
        self.project = project
        #: Told when each gate starts and finishes. Purely an observer: it
        #: receives copies of the outcome and cannot change it.
        self._progress = progress

    def _notify(self, **event) -> None:
        if self._progress is None:
            return
        try:
            self._progress(event)
        except Exception:  # noqa: BLE001 - a UI must never break a verdict
            pass

    def run(
        self,
        only: list[str] | None = None,
        run_id: str | None = None,
        *,
        changed_only: bool = False,
        base_ref: str = "HEAD",
    ) -> GateReport:
        from ..git_diff import collect_git_diff
        from ..languages import discover_non_python, merge_gate_results, run_non_python_gate

        run_id = run_id or time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
        started = time.monotonic()

        project = self.project
        if project is None:
            from ..project import Project, ProjectConfigError
            try:
                project = Project.detect(self.workspace)
            except ProjectConfigError:
                project = None  # layout still falls back to the defaults

        changed_files: set[str] | None = None
        changed_lines: dict[str, set[int]] | None = None
        diff_error: str | None = None
        if changed_only:
            diff = collect_git_diff(self.workspace, base_ref)
            if diff.error:
                diff_error = diff.error
                changed_files = set()
                changed_lines = {}
            else:
                changed_files = diff.changed_files
                changed_lines = diff.added_lines

        sandbox = self._sandbox or get_sandbox(self.workspace, self.config.sandbox,
                                               project=project)
        evidence_dir = self.workspace / WORK_DIR_NAME / "evidence" / run_id
        ctx = GateContext.build(
            self.workspace, sandbox, self.config, evidence_dir,
            project=project, changed_files=changed_files, changed_lines=changed_lines,
        )

        # Respect explicit [tool.verigate].languages override when set.
        allowed_langs = set(project.settings.get("languages", ())) if project else set()
        run_python = not allowed_langs or "python" in allowed_langs
        if not run_python:
            ctx.source_files = []
            ctx.test_files = []

        non_python = discover_non_python(
            self.workspace, project=project, changed_files=changed_files,
        )
        if allowed_langs:
            filtered_np = {}
            for lang, lf in non_python.items():
                if lang == "javascript" and ({"javascript", "typescript"} & allowed_langs):
                    filtered_np[lang] = lf
                elif lang in allowed_langs:
                    filtered_np[lang] = lf
            non_python = filtered_np

        if ctx.source_files or ctx.test_files:
            self._notify(phase="setup", gate="", name="preparing the environment")
            sandbox.ensure()

        all_sources = [p.as_posix() for p in ctx.source_files]
        for lf in non_python.values():
            all_sources.extend(p.as_posix() for p in lf.source_files)
        all_sources = sorted(dict.fromkeys(all_sources))

        report = GateReport(
            run_id=run_id,
            workspace=str(self.workspace),
            sandbox=sandbox.name if (ctx.source_files or ctx.test_files) else "host-toolchain",
            diff_scoped=changed_only,
        )
        report.sources = all_sources
        if diff_error:
            report.checked = False
            report.notes.append(f"diff check unavailable: {diff_error}")
        elif not all_sources:
            report.checked = False
            report.notes.append(
                f"No modified source files found against {base_ref}."
                if changed_only else _nothing_to_check(self.workspace)
            )
        if changed_only and not diff_error:
            report.notes.append(
                f"diff-scoped ({base_ref}): checked {len(all_sources)} modified source file(s) only"
            )
        if getattr(sandbox, "environment_note", "") and (ctx.source_files or ctx.test_files):
            report.notes.append(sandbox.environment_note)
        if project is not None:
            if project.languages:
                report.notes.append("languages: " + ", ".join(project.languages))
            if project.source_root:
                report.notes.append(f"src layout: code under {project.source_root}/")
            if project.settings_file:
                report.notes.append(f"configuration: {project.settings_file}")
            report.notes += project.warnings
        if self.config.disabled:
            report.notes.append(
                "disabled in configuration: " + ", ".join(self.config.disabled))

        if not report.checked:
            report.duration_s = time.monotonic() - started
            return report

        has_python = bool(ctx.source_files or ctx.test_files)
        statuses: dict[str, Status] = {}
        for gate_cls in GATE_CLASSES:
            gate = gate_cls()
            gate_id = gate.gate_id

            if only and gate_id not in only:
                continue

            py_applicable = has_python and gate.applicable(ctx)
            np_langs = [lang for lang, lf in non_python.items()
                        if lf.source_files or lf.test_files]
            if not py_applicable and not np_langs:
                continue

            if not self.config.is_enabled(gate_id):
                result = _disabled(gate, self.config)
            elif blocker := _unmet_dependency(gate, statuses):
                result = _blocked(gate, self.config, blocker)
            else:
                self._notify(phase="start", gate=gate_id, name=gate.name)
                parts: list[tuple[str, GateResult]] = []
                if py_applicable:
                    parts.append(("python", gate.execute(ctx)))
                for lang in np_langs:
                    np_res = run_non_python_gate(
                        lang, gate_id, self.workspace, non_python[lang],
                        self.config, evidence_dir,
                    )
                    if np_res is not None:
                        parts.append((lang, np_res))
                if not parts:
                    continue
                result = merge_gate_results(
                    gate_id, gate.name, gate.blocking, self.config, parts,
                )
            report.results.append(result)
            statuses[gate_id] = result.status
            self._notify(phase="end", gate=gate_id, name=gate.name,
                         status=result.status.value, summary=result.summary,
                         score=result.score, blocking=result.blocking,
                         note=result.note)

        report.duration_s = time.monotonic() - started
        return report


#: Marker file -> what kind of project it suggests.
_OTHER_LANGUAGES = (
    ("pom.xml", "a Java project"),
    ("build.gradle", "a Java/Kotlin project"),
    ("composer.json", "a PHP project"),
    ("Gemfile", "a Ruby project"),
)


def _nothing_to_check(workspace: Path) -> str:
    kind = next((what for marker, what in _OTHER_LANGUAGES
                 if (workspace / marker).exists()), None)
    found = f"This looks like {kind}. " if kind else ""
    return (f"No supported source files (Python, JS/TS, Go, Rust) were found, so nothing was checked. {found}")


def _unmet_dependency(gate: Gate, statuses: dict[str, Status]) -> str | None:
    """A dependency counts as unmet unless it explicitly passed."""
    for dep in gate.depends_on:
        if statuses.get(dep) not in (Status.PASS, None):
            return dep
    return None


def _disabled(gate: Gate, config: GateConfig) -> GateResult:
    # ``blocking`` records what the gate *would* have been: a blocking gate
    # that did not run leaves the verdict partial; a SKIP can never block.
    return GateResult(
        gate_id=gate.gate_id, name=gate.name, status=Status.SKIP,
        summary="not run", blocking=config.is_blocking(gate.gate_id, gate.blocking),
        note="disabled in configuration",
    )


def _blocked(gate: Gate, config: GateConfig, blocker: str) -> GateResult:
    return GateResult(
        gate_id=gate.gate_id, name=gate.name, status=Status.SKIP,
        summary="not run", blocking=config.is_blocking(gate.gate_id, gate.blocking),
        note=f"blocked by {blocker}",
    )
