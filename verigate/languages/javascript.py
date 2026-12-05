"""JavaScript and TypeScript deterministic gate adapter (G1, G8, G2, G3, G5, G4)."""

from __future__ import annotations

import json
import os
import random
import re
import shutil
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

from ..config import GateConfig
from ..results import Finding, GateResult, Severity, Status
from .base import LanguageFiles, run_host_cmd, save_lang_evidence

JS_TS_EXTS = frozenset({".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"})
JS_ONLY_EXTS = frozenset({".js", ".mjs", ".cjs"})
_CONFIG_PATTERNS = ("next.config.", "postcss.config.", "tailwind.config.",
                    "eslint.config.", "vite.config.", "vitest.config.", "jest.config.")
_IGNORED_DIRS = frozenset({
    "node_modules", ".next", "out", "dist", "build", "coverage", ".git",
    ".verigate", "__pycache__", ".venv", "venv",
})

_NODE_BUILTINS = frozenset({
    "assert", "buffer", "child_process", "cluster", "console", "constants",
    "crypto", "dgram", "dns", "domain", "events", "fs", "http", "http2", "https",
    "inspector", "module", "net", "os", "path", "perf_hooks", "process",
    "punycode", "querystring", "readline", "repl", "stream", "string_decoder",
    "sys", "test", "timers", "tls", "tty", "url", "util", "v8", "vm",
    "worker_threads", "zlib",
})

_IMPORT_RE = re.compile(
    r"""(?:import\s+(?:[^'"]*\s+from\s+)?|require\s*\(\s*)['"]([^'"]+)['"]""",
    re.MULTILINE,
)
_TSC_ERR = re.compile(r"^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$")
_NODE_TEST_PASS = re.compile(r"^[ℹ#]\s+pass\s+(\d+)", re.MULTILINE)
_NODE_TEST_FAIL = re.compile(r"^[ℹ#]\s+fail\s+(\d+)", re.MULTILINE)
_NODE_COV_ALL = re.compile(
    r"^all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|",
    re.MULTILINE | re.IGNORECASE,
)

_SECURITY_PATTERNS: tuple[tuple[str, Severity, re.Pattern[str], str], ...] = (
    ("js-eval", Severity.HIGH, re.compile(r"\beval\s*\("),
     "Avoid eval() on runtime input (code injection risk)."),
    ("js-new-function", Severity.HIGH, re.compile(r"\bnew\s+Function\s*\("),
     "Avoid new Function() dynamic code execution."),
    ("js-exec-interp", Severity.HIGH, re.compile(r"\bchild_process\b.*\bexec\s*\("),
     "Use execFile/spawn with arg arrays instead of shell exec()."),
    ("js-innerhtml", Severity.MEDIUM, re.compile(r"\.innerHTML\s*="),
     "Assigning innerHTML can introduce XSS; use textContent or sanitize."),
    ("js-hardcoded-secret", Severity.HIGH,
     re.compile(r"""(?:api[_-]?key|secret|password|token)\s*[:=]\s*['"][A-Za-z0-9_\-]{12,}['"]""", re.I),
     "Possible hardcoded credential literal in JS/TS source."),
)

_JS_MUTATIONS: tuple[tuple[str, str], ...] = (
    ("===", "!=="),
    ("!==", "==="),
    (" >= ", " < "),
    (" <= ", " > "),
    (" > ", " < "),
    (" < ", " > "),
    (" + ", " - "),
    (" - ", " + "),
    ("&&", "||"),
    ("||", "&&"),
    (" true", " false"),
    (" false", " true"),
)


def _is_js_test(rel: Path) -> bool:
    name = rel.name.lower()
    if ".test." in name or ".spec." in name:
        return True
    parts = {p.lower() for p in rel.parts[:-1]}
    return bool(parts & {"__tests__", "tests", "test"})


def _is_non_runtime(rel: Path) -> bool:
    name = rel.name.lower()
    if name.endswith(".d.ts"):
        return True
    return any(name.startswith(prefix) for prefix in _CONFIG_PATTERNS)


def discover_js_ts(workspace: Path, *, project=None,
                   changed_files: set[str] | None = None) -> LanguageFiles:
    sources: list[Path] = []
    tests: list[Path] = []
    excluded = getattr(project, "is_excluded", None)
    for path in sorted(workspace.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in JS_TS_EXTS:
            continue
        rel = path.relative_to(workspace)
        if any(p in _IGNORED_DIRS for p in rel.parts):
            continue
        if _is_non_runtime(rel):
            continue
        if excluded is not None and excluded(rel.as_posix()):
            continue
        if _is_js_test(rel):
            tests.append(rel)
        elif changed_files is None or rel.as_posix() in changed_files:
            sources.append(rel)
    return LanguageFiles(language="javascript", source_files=sources, test_files=tests)


def _package_roots(workspace: Path, files: LanguageFiles) -> list[Path]:
    """Find package.json directories covering the discovered JS/TS files."""
    roots: set[Path] = set()
    for rel in [*files.source_files, *files.test_files]:
        cur = (workspace / rel).parent
        while True:
            if (cur / "package.json").is_file():
                roots.add(cur)
                break
            if cur == workspace or workspace not in cur.parents:
                break
            cur = cur.parent
    if not roots and (workspace / "package.json").is_file():
        roots.add(workspace)
    return sorted(roots) or [workspace]


def _tool_bin(pkg_root: Path, name: str) -> str | None:
    suffix = ".cmd" if os.name == "nt" else ""
    local = pkg_root / "node_modules" / ".bin" / f"{name}{suffix}"
    if local.is_file():
        return str(local)
    return shutil.which(name)


def _npm_bin() -> str | None:
    return shutil.which("npm.cmd" if os.name == "nt" else "npm") or shutil.which("npm")


def _node_bin() -> str | None:
    return shutil.which("node")


def _has_ts(files: LanguageFiles) -> bool:
    return any(p.suffix.lower() in (".ts", ".tsx")
               for p in [*files.source_files, *files.test_files])


def _read_pkg(pkg_root: Path) -> dict:
    pkg = pkg_root / "package.json"
    if not pkg.is_file():
        return {}
    try:
        return json.loads(pkg.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _has_real_test_script(pkg_data: dict) -> bool:
    script = (pkg_data.get("scripts") or {}).get("test")
    if not isinstance(script, str) or not script.strip():
        return False
    return "no test specified" not in script.lower()


def _scoped_tests(workspace: Path, pkg_root: Path, files: LanguageFiles) -> list[str]:
    out = []
    for rel in files.test_files:
        full = (workspace / rel).resolve()
        try:
            out.append(full.relative_to(pkg_root.resolve()).as_posix())
        except ValueError:
            continue
    return out


def _result(gate_id: str, name: str, blocking: bool, status: Status, summary: str,
            *, score: float | None = None, findings: list[Finding] | None = None,
            evidence: str | None = None, note: str | None = None,
            duration_s: float = 0.0) -> GateResult:
    return GateResult(
        gate_id=gate_id, name=name, status=status, summary=summary,
        score=score, findings=findings or [], duration_s=duration_s,
        blocking=blocking, evidence=evidence, note=note,
    )


def run_g1(workspace: Path, files: LanguageFiles, config: GateConfig,
           evidence_dir: Path) -> GateResult:
    blocking = config.is_blocking("G1", True)
    started = time.monotonic()
    runs = []
    findings: list[Finding] = []
    roots = _package_roots(workspace, files)
    node = _node_bin()
    checked_roots = 0

    for pkg_root in roots:
        tsconfig = pkg_root / "tsconfig.json"
        if tsconfig.is_file():
            tsc = _tool_bin(pkg_root, "tsc")
            if not tsc:
                return _result("G1", "Syntax, lint and types", blocking, Status.SKIP,
                               "not run", note="tsc not installed",
                               duration_s=time.monotonic() - started)
            run = run_host_cmd([tsc, "--noEmit"], pkg_root,
                               timeout=config.thresholds.command_timeout_s)
            runs.append(run)
            checked_roots += 1
            if not run.ok:
                rel_prefix = pkg_root.resolve().relative_to(workspace.resolve()).as_posix()
                prefix = "" if rel_prefix == "." else rel_prefix + "/"
                for line in run.output().splitlines():
                    m = _TSC_ERR.match(line.strip())
                    if m:
                        fpath, lno, _, level, code, msg = m.groups()
                        findings.append(Finding(
                            severity=Severity.HIGH if level == "error" else Severity.LOW,
                            code=code, message=msg,
                            file=prefix + fpath.replace("\\", "/"),
                            line=int(lno),
                        ))
                if not findings:
                    findings.append(Finding(
                        severity=Severity.HIGH, code="tsc-error",
                        message=run.tail(1000),
                    ))
        else:
            js_files = [
                f for f in files.source_files
                if f.suffix.lower() in JS_ONLY_EXTS
            ]
            if js_files:
                if not node:
                    return _result("G1", "Syntax, lint and types", blocking, Status.SKIP,
                                   "not run", note="node not installed",
                                   duration_s=time.monotonic() - started)
                for rel in js_files:
                    run = run_host_cmd([node, "--check", str(workspace / rel)], workspace,
                                       timeout=config.thresholds.command_timeout_s)
                    runs.append(run)
                    if not run.ok:
                        findings.append(Finding(
                            severity=Severity.CRITICAL, code="js-syntax",
                            message=run.tail(600), file=rel.as_posix(),
                        ))
                checked_roots += 1

    ev = save_lang_evidence(evidence_dir, "G1", "-jsts", runs)
    dur = time.monotonic() - started
    if checked_roots == 0 and not runs:
        return _result("G1", "Syntax, lint and types", blocking, Status.SKIP,
                       "not run", note="no tsconfig.json or .js syntax targets",
                       duration_s=dur)
    if any(f.severity.rank >= Severity.MEDIUM.rank for f in findings):
        return _result("G1", "Syntax, lint and types", blocking, Status.FAIL,
                       f"{len(findings)} JS/TS static defect(s)",
                       findings=findings, evidence=ev, duration_s=dur)
    return _result("G1", "Syntax, lint and types", blocking, Status.PASS,
                   f"{len(files.source_files)} JS/TS file(s) type/syntax checked",
                   findings=findings, evidence=ev, duration_s=dur)


def run_g8(workspace: Path, files: LanguageFiles, config: GateConfig,
           evidence_dir: Path) -> GateResult:
    blocking = config.is_blocking("G8", True)
    started = time.monotonic()
    roots = _package_roots(workspace, files)
    declared: set[str] = set()
    has_pkg_json = False
    for pkg_root in roots:
        data = _read_pkg(pkg_root)
        if data:
            has_pkg_json = True
            for sec in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
                if isinstance(data.get(sec), dict):
                    declared.update(data[sec].keys())

    findings: list[Finding] = []
    for rel in files.source_files:
        try:
            text = (workspace / rel).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for match in _IMPORT_RE.finditer(text):
            spec = match.group(1)
            if spec.startswith((".", "/", "@/", "~/")) or spec.startswith("node:"):
                continue
            pkg_name = "/".join(spec.split("/")[:2]) if spec.startswith("@") else spec.split("/")[0]
            if pkg_name in _NODE_BUILTINS:
                continue
            if has_pkg_json and pkg_name not in declared:
                findings.append(Finding(
                    severity=Severity.HIGH,
                    code="undeclared-npm-dep",
                    message=f"Imports '{pkg_name}', which is not listed in package.json.",
                    file=rel.as_posix(),
                ))

    runs = []
    audit_note = None
    npm = _npm_bin()
    if npm and any((r / "package-lock.json").is_file() for r in roots):
        for r in roots:
            if not (r / "package-lock.json").is_file():
                continue
            run = run_host_cmd([npm, "audit", "--json", "--audit-level=high"], r,
                               timeout=30)
            runs.append(run)
            try:
                audit = json.loads(run.stdout or "{}")
            except ValueError:
                audit = {}
            vulns = (audit.get("metadata") or {}).get("vulnerabilities") or {}
            high = int(vulns.get("high", 0)) + int(vulns.get("critical", 0))
            if high > 0:
                findings.append(Finding(
                    severity=Severity.HIGH,
                    code="npm-audit-vuln",
                    message=f"npm audit reported {high} high/critical vulnerability(s) in {r.name}.",
                ))
            elif "ENOTFOUND" in run.output() or "EAI_AGAIN" in run.output():
                audit_note = "npm audit skipped (offline)"

    ev = save_lang_evidence(evidence_dir, "G8", "-jsts", runs)
    dur = time.monotonic() - started
    if findings:
        return _result("G8", "Dependency check", blocking, Status.FAIL,
                       f"{len(findings)} JS/TS dependency issue(s)",
                       findings=findings, evidence=ev, note=audit_note, duration_s=dur)
    return _result("G8", "Dependency check", blocking, Status.PASS,
                   "JS/TS imports match package.json" if has_pkg_json else "node builtins only",
                   evidence=ev, note=audit_note, duration_s=dur)


def run_g2(workspace: Path, files: LanguageFiles, config: GateConfig,
           evidence_dir: Path) -> GateResult:
    blocking = config.is_blocking("G2", True)
    started = time.monotonic()
    if not files.test_files:
        return _result("G2", "Test execution", blocking, Status.FAIL,
                       "no JS/TS test files found",
                       findings=[Finding(
                           severity=Severity.HIGH, code="no-tests",
                           message="JS/TS source files found without test files.",
                       )],
                       duration_s=time.monotonic() - started)

    roots = _package_roots(workspace, files)
    npm = _npm_bin()
    node = _node_bin()
    runs = []
    total_passed = 0
    total_failed = 0

    for pkg_root in roots:
        pkg = _read_pkg(pkg_root)
        scoped = _scoped_tests(workspace, pkg_root, files)
        if not scoped:
            continue
        if _has_real_test_script(pkg) and npm:
            cmd = [npm, "test", "--silent"]
        elif node:
            cmd = [node, "--test"]
            if any(p.endswith((".ts", ".tsx")) for p in scoped):
                cmd.append("--experimental-strip-types")
            cmd += scoped
        else:
            return _result("G2", "Test execution", blocking, Status.SKIP,
                           "not run", note="node/npm not installed",
                           duration_s=time.monotonic() - started)

        run = run_host_cmd(cmd, pkg_root, timeout=config.thresholds.command_timeout_s)
        runs.append(run)
        out = run.output()
        p_m = _NODE_TEST_PASS.findall(out)
        f_m = _NODE_TEST_FAIL.findall(out)
        total_passed += sum(int(x) for x in p_m)
        total_failed += sum(int(x) for x in f_m)
        if not run.ok and not f_m:
            total_failed += 1

    ev = save_lang_evidence(evidence_dir, "G2", "-jsts", runs)
    dur = time.monotonic() - started
    if not runs:
        return _result("G2", "Test execution", blocking, Status.FAIL,
                       "no runnable JS/TS tests", duration_s=dur)
    if total_failed > 0 or any(not r.ok for r in runs):
        return _result("G2", "Test execution", blocking, Status.FAIL,
                       f"{total_failed} failing, {total_passed} passing JS/TS test(s)",
                       findings=[Finding(severity=Severity.HIGH, code="js-test-fail",
                                         message=runs[-1].tail(800))],
                       evidence=ev, duration_s=dur)
    score = float(total_passed) if total_passed else float(len(files.test_files))
    return _result("G2", "Test execution", blocking, Status.PASS,
                   f"{int(score)} JS/TS test(s) passed",
                   score=score, evidence=ev, duration_s=dur)


def run_g3(workspace: Path, files: LanguageFiles, config: GateConfig,
           evidence_dir: Path) -> GateResult:
    blocking = config.is_blocking("G3", True)
    started = time.monotonic()
    if not files.test_files:
        return _result("G3", "Branch coverage", blocking, Status.SKIP,
                       "not run", note="no JS/TS tests", duration_s=0.0)
    node = _node_bin()
    if not node:
        return _result("G3", "Branch coverage", blocking, Status.SKIP,
                       "not run", note="node not installed", duration_s=0.0)

    roots = _package_roots(workspace, files)
    runs = []
    branch_scores: list[float] = []
    for pkg_root in roots:
        scoped = _scoped_tests(workspace, pkg_root, files)
        if not scoped:
            continue
        cmd = [node, "--test", "--experimental-test-coverage"]
        if any(p.endswith((".ts", ".tsx")) for p in scoped):
            cmd.append("--experimental-strip-types")
        cmd += scoped
        run = run_host_cmd(cmd, pkg_root, timeout=config.thresholds.command_timeout_s)
        runs.append(run)
        match = _NODE_COV_ALL.search(run.output())
        if match:
            # col 1 = line %, col 2 = branch %
            branch_scores.append(float(match.group(2)))

    ev = save_lang_evidence(evidence_dir, "G3", "-jsts", runs)
    dur = time.monotonic() - started
    if not branch_scores:
        return _result("G3", "Branch coverage", blocking, Status.SKIP,
                       "not run", evidence=ev,
                       note="node --experimental-test-coverage produced no summary",
                       duration_s=dur)
    pct = round(sum(branch_scores) / len(branch_scores), 1)
    thresh = config.thresholds.min_branch_coverage
    summary = f"{pct:.1f}% JS/TS branch coverage (threshold {thresh:.0f}%)"
    if pct + 1e-9 < thresh:
        return _result("G3", "Branch coverage", blocking, Status.FAIL, summary,
                       score=pct, findings=[Finding(
                           severity=Severity.MEDIUM, code="low-coverage",
                           message=summary,
                       )], evidence=ev, duration_s=dur)
    return _result("G3", "Branch coverage", blocking, Status.PASS, summary,
                   score=pct, evidence=ev, duration_s=dur)


def run_g5(workspace: Path, files: LanguageFiles, config: GateConfig,
           evidence_dir: Path) -> GateResult:
    blocking = config.is_blocking("G5", True)
    started = time.monotonic()
    findings: list[Finding] = []
    for rel in files.source_files:
        try:
            lines = (workspace / rel).read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for idx, line in enumerate(lines, 1):
            for code, sev, pat, msg in _SECURITY_PATTERNS:
                if pat.search(line):
                    findings.append(Finding(
                        severity=sev, code=code, message=msg,
                        file=rel.as_posix(), line=idx,
                    ))

    dur = time.monotonic() - started
    limit = Severity(config.thresholds.max_security_severity)
    blocking_f = [f for f in findings if f.severity.rank >= limit.rank]
    if blocking_f:
        return _result("G5", "Security scan", blocking, Status.FAIL,
                       f"{len(blocking_f)} JS/TS security finding(s)",
                       findings=findings, duration_s=dur)
    return _result("G5", "Security scan", blocking, Status.PASS,
                   f"no JS/TS findings at or above {limit.value}",
                   findings=findings, duration_s=dur)


def run_g4(workspace: Path, files: LanguageFiles, config: GateConfig,
           evidence_dir: Path) -> GateResult:
    blocking = config.is_blocking("G4", True)
    started = time.monotonic()
    if not files.test_files or not files.source_files:
        return _result("G4", "Mutation score", blocking, Status.SKIP,
                       "not run", note="no JS/TS source/test files", duration_s=0.0)
    node = _node_bin()
    if not node:
        return _result("G4", "Mutation score", blocking, Status.SKIP,
                       "not run", note="node not installed", duration_s=0.0)

    # Collect mutation sites across JS/TS source files
    sites: list[tuple[Path, int, str, str]] = []
    for rel in files.source_files:
        try:
            lines = (workspace / rel).read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for idx, line in enumerate(lines):
            stripped = line.strip()
            if not stripped or stripped.startswith(("//", "/*", "*", "import ", "export type ", "type ", "interface ")):
                continue
            for old, new in _JS_MUTATIONS:
                if old in line:
                    sites.append((rel, idx, old, new))
                    break

    if not sites:
        return _result("G4", "Mutation score", blocking, Status.SKIP,
                       "not run", note="no mutable JS/TS expressions found",
                       duration_s=time.monotonic() - started)

    rng = random.Random(0)
    if len(sites) > config.thresholds.max_mutants:
        sites = rng.sample(sites, config.thresholds.max_mutants)

    scratch = Path(tempfile.mkdtemp(prefix="verigate-js-mut-"))
    try:
        work = scratch / "w"
        shutil.copytree(
            workspace, work,
            ignore=shutil.ignore_patterns("node_modules", ".next", "out", ".git", ".verigate"),
        )
        roots = _package_roots(workspace, files)
        node_paths = [str((r / "node_modules").resolve()) for r in roots if (r / "node_modules").is_dir()]
        env_extra = {"NODE_PATH": os.pathsep.join(node_paths)} if node_paths else None

        def run_suite() -> bool:
            for pkg_root in _package_roots(work, files):
                scoped = _scoped_tests(work, pkg_root, files)
                if not scoped:
                    continue
                cmd = [node, "--test"]
                if any(p.endswith((".ts", ".tsx")) for p in scoped):
                    cmd.append("--experimental-strip-types")
                cmd += scoped
                res = run_host_cmd(cmd, pkg_root, timeout=config.thresholds.mutant_timeout_s,
                                   env_extra=env_extra)
                if not res.ok:
                    return False
            return True

        if not run_suite():
            return _result("G4", "Mutation score", blocking, Status.SKIP,
                           "not run", note="JS/TS baseline suite failed in scratch",
                           duration_s=time.monotonic() - started)

        killed = 0
        survived: list[Finding] = []
        deadline = time.monotonic() + config.thresholds.mutation_timeout_s
        for rel, line_idx, old, new in sites:
            if time.monotonic() > deadline:
                break
            target = work / rel
            lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
            orig_line = lines[line_idx]
            lines[line_idx] = orig_line.replace(old, new, 1)
            target.write_text("\n".join(lines) + "\n", encoding="utf-8")
            try:
                if not run_suite():
                    killed += 1
                else:
                    survived.append(Finding(
                        severity=Severity.MEDIUM,
                        code="survived-mutant",
                        message=f"Mutant survived: {old.strip()} -> {new.strip()}",
                        file=rel.as_posix(),
                        line=line_idx + 1,
                    ))
            finally:
                lines[line_idx] = orig_line
                target.write_text("\n".join(lines) + "\n", encoding="utf-8")

        evaluated = killed + len(survived)
        score = round((killed / evaluated) * 100.0, 1) if evaluated else 0.0
        thresh = config.thresholds.min_mutation_score
        summary = f"{score:.1f}% JS/TS mutation score ({killed}/{evaluated} killed, threshold {thresh:.0f}%)"
        dur = time.monotonic() - started
        if score + 1e-9 < thresh:
            return _result("G4", "Mutation score", blocking, Status.FAIL, summary,
                           score=score, findings=survived, duration_s=dur)
        return _result("G4", "Mutation score", blocking, Status.PASS, summary,
                       score=score, findings=survived, duration_s=dur)
    finally:
        shutil.rmtree(scratch, ignore_errors=True)
