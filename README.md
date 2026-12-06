# VeriGate

**Deterministic code verification for AI-generated and human-written software.**

> **Core rule: No AI agent may declare its own success.** Every verdict comes from real deterministic tools — compilers, linters, type-checkers, dependency audits, test runners, branch coverage, security scanners, and mutation testing — never an LLM grading its own output.

---

## Why VeriGate Exists

Modern AI coding assistants generate code and tests in seconds, creating **verification debt**: suites that turn green while hiding off-by-one bugs, untested error branches, hallucinated packages, or hardcoded secrets.

| Evidence | Source |
|---|---|
| ~44% of AI code-generation tasks introduce a security vulnerability; pass rate moved 55% → 56% in a year | [Veracode 2026 GenAI Code Security Report](https://www.veracode.com/blog/2026-genai-code-security-report-ai-risk/) |
| 45–70% of AI-generated samples fail security tests; hardcoded credentials and authorization flaws dominate | [Cloud Security Alliance](https://labs.cloudsecurityalliance.org/research/csa-research-note-ai-codegen-vulnerability-debt-20260406-csa/) |
| CVEs traced directly to AI-generated code: 6 (Jan 2026) → 15 (Feb) → 35 (Mar) | [CSA CVE surge note](https://labs.cloudsecurityalliance.org/research/csa-research-note-ai-generated-code-vulnerability-surge-2026/) |
| Security *degrades* across iterative LLM debug loops | [Security Degradation in Iterative AI Code Generation](https://arxiv.org/pdf/2506.11022) |
| Passing functional tests is not sufficient evidence of correctness | [SWE-Gate](https://arxiv.org/pdf/2609.04167) |

VeriGate separates **verification** from **generation** and gives every repository an honest, reproducible verdict:
- **`VERIFIED`** — every applicable blocking gate ran and passed.
- **`PARTIALLY VERIFIED`** — nothing blocking failed, but at least one check was skipped (e.g., `--profile quick` or `--changed` diff scope).
- **`UNVERIFIED`** — a blocking gate failed or errored.
- **`NOT CHECKED`** — no supported source files were found.

---

## Quick Start

Checking your own code requires **no AI model and no API key**.

```bash
# Install from GitHub (or `pip install -e .` from a local checkout)
pip install "verigate @ git+https://github.com/ROOKIEEE12/VeriGate.git"

# Set up a repository (config, .gitignore, CI workflow + PR comment bot, pre-commit hook)
cd your-project
python -m verigate init --ci --pr-comment --pre-commit

# Run fast checks while coding (skips mutation testing)
python -m verigate verify . --profile quick

# Run every gate (including mutation testing)
python -m verigate verify . --strict

# Launch the Web Verification Control Center (http://127.0.0.1:8765)
python -m verigate serve
```

> **Windows note:** If Windows Application Control blocks `.exe` shims (`verigate.exe`), invoke commands with `python -m verigate <command>`.
> **From a source checkout:** Build the static Web UI once with `cd web && npm ci && npm run build` (Node 20+); `verigate serve` hosts `web/out/` directly with no Node server needed at runtime.

---

## Key Capabilities

### 1. Multi-Language & Polyglot Verification (`verigate/languages/`)
VeriGate automatically detects languages in a repository (including full-stack monorepos) and merges results and per-file trust badges into one unified report:

| Gate | Python | TypeScript / JavaScript (`Node 20+`) | Go / Rust *(when toolchain installed)* |
|---|---|---|---|
| **G1** Syntax, lint & types | `compileall`, `ruff`, `mypy` | `tsc --noEmit`, `node --check` | `go vet`, `cargo check` |
| **G8** Dependencies | Undeclared imports + PyPI existence, vulns, age | `package.json` import check + `npm audit` | — |
| **G7** Spec conformance | Executes spec examples against code | — | — |
| **G2** Test execution | `pytest` in sandbox (**no tests = FAIL**) | `npm test` / `node --test` | `go test`, `cargo test` |
| **G3** Branch coverage | `coverage.py` (`--cov-branch`) | `node --test --experimental-test-coverage` | `go test -cover` |
| **G5** Security scan | `bandit` + `detect-secrets` | Static JS/TS security & secret patterns | — |
| **G4** Mutation score | Custom Python AST mutator (`verigate/mutation.py`) | Scratch-copy JS/TS operator mutator | — |
| **G6** Property tests *(advisory)* | `hypothesis` reachability | — | — |

Missing toolchains (`tsc`, `go`, `cargo`, `npm`) always report **`SKIP`** (never a false `PASS`).

### 2. Web Verification Control Center (`verigate serve`)
Built with Next.js (`web/`) and served locally on `http://127.0.0.1:8765`:
- **Projects Hub:** Fleet KPIs (Tracked Projects, Verified Rate, Avg Coverage, Avg Mutation), verdict filters, and per-project `Quick`, `Full`, and `Custom…` triggers.
- **Custom Gate Runner Modal:** Select any subset of `G1`–`G8`, apply a policy preset, override coverage/mutation thresholds, or toggle `--changed` diff scope.
- **Findings & Code Split-Pane Viewer:** Filter findings by severity/gate/search, click any issue to jump straight to the highlighted source line, or click **Copy Fix Prompt** to generate a structured remediation prompt for Cursor, Copilot, or Claude without weakening tests.
- **Per-File Trust Badges (`verigate/badges.py`):** Every source file receives `VERIFIED`, `PARTIALLY VERIFIED`, or `UNVERIFIED`, capped by the workspace verdict.
- **Compare Runs:** Select any two historical runs to inspect coverage/mutation/test deltas alongside **Resolved** vs **Newly Introduced** findings.
- **Interactive Settings & Repo Setup:** Edit `[tool.verigate]` directly from the UI, run `verigate init`, or export **SARIF 2.1.0**, **Markdown**, **JSON**, or **GitHub Actions YAML**.

### 3. Git-Aware Diff Mode (`--changed`) & Live Watch (`verigate watch`)
```bash
# Check only git-modified files against HEAD (fast; honestly marked diff-scoped / PARTIALLY VERIFIED)
python -m verigate verify . --changed --base HEAD

# Watch workspace and re-run checks automatically on file save (syncs with UI Live Sync)
python -m verigate watch . --profile quick --changed
```

### 4. Verification Policy Presets (`--preset`)
Apply ready-made thresholds via `--preset <name>` or `[tool.verigate]`:
- `default`: `min-coverage = 70`, `min-mutation = 50`, `max-mutants = 40`
- `ai-audit`: `min-coverage = 80`, `min-mutation = 70`, `max-mutants = 60`
- `web-api`: `min-coverage = 75`, `min-mutation = 55`, `max-mutants = 40`
- `library`: `min-coverage = 85`, `min-mutation = 70`, `max-mutants = 60`

### 5. Team & IDE Integration (GitHub PR Bot, SARIF, Pre-Commit, VS Code)
- **GitHub Actions + Sticky PR Comment Bot:**
  ```bash
  python -m verigate ci-export . --pr-comment --code-scanning
  ```
  Re-runs deterministic gates on every push/PR (no AI key needed), uploads SARIF annotations to Code Scanning, and posts/updates a sticky PR comment with the gate table and per-file trust badges.
- **Pre-commit Hooks (`.pre-commit-hooks.yaml`):** `verigate-quick` (fast pre-commit check) and `verigate-full` (pre-push).
- **VS Code Extension (`integrations/vscode/`):** Status bar verdict + active file trust badge, SARIF Problems panel diagnostics, and quick/diff/full commands.

---

## Configuration (`[tool.verigate]`)

All settings are optional and can live in `pyproject.toml` under `[tool.verigate]` (or in a standalone `verigate.toml` file):

```toml
[tool.verigate]
preset = "default"               # default | ai-audit | web-api | library
profile = "full"                 # full | quick (quick skips G4)
# languages = ["python", "typescript"]  # optional override; auto-detected by default
min-coverage = 70                # branch coverage percent
min-mutation = 50                # mutation score percent
max-mutants = 40                 # deterministic sampled cap
exclude = ["migrations/*"]       # glob patterns
disable = []                     # gate ids to skip, e.g. ["G6"]
non-blocking = []                # gates that report but never block
install-dependencies = "auto"    # auto | true | false
sandbox = "auto"                 # auto | docker | local
test-timeout = 60                # seconds per test
```

**Exit codes:** `0` (`VERIFIED` or `PARTIALLY VERIFIED`; with `--strict`, only `VERIFIED`), `1` (failed / `UNVERIFIED` / `NOT CHECKED`), `2` (usage or configuration error).

---

## Gate Policies & Mutation Testing

VeriGate's central metric is **G4 (Mutation Score)**:
- **G2 (Tests)** proves tests pass on the code as written.
- **G4 (Mutation)** injects small behavioral mutations (`>` ↔ `<`, `==` ↔ `!=`, arithmetic/boolean flips, return edits) on a scratch copy and checks whether tests **fail** (`killed`) or **keep passing** (`survived`).
- **Equivalent mutant filtering:** Docstrings, type annotations, and exception message strings are excluded so suites are not penalized for noise.

Reproducible sample comparison (`samples/strength_good` vs `samples/strength_vibe`):
```bash
python -m verigate.gates run samples/strength_good    # -> VERIFIED     (G2: 16 passed, G3: 100.0%, G4: 95.7%)
python -m verigate.gates run samples/strength_vibe    # -> UNVERIFIED   (G2:  3 passed, G3:  71.8%, G4: 30.8%, 4 security findings)
```

### Design Rules
- **Gate layer is LLM-free:** Zero model calls inside `verigate/gates/`.
- **`SKIP` is never a pass:** Any skipped *blocking* gate downgrades the verdict to `PARTIALLY VERIFIED`.
- **Advisory gates never decide the verdict:** G6 reports signal without blocking or forcing `PARTIALLY VERIFIED`.
- **Environment issues ≠ code defects:** Missing stubs or uninstalled dependencies read as notes or `ERROR`, not fake test failures.
- **Code without tests `FAIL`s:** An un-tested codebase cannot pass verification.
- **Project files are never modified by gates:** Mutation runs on a scratch copy; project dependencies install into isolated cached environments under `~/.verigate/envs`.

---

## Sandboxing & Local API Security

- **Execution backends (`verigate/sandbox/`):**
  - `docker` (auto-detected when available): `--network none`, read-only root filesystem, CPU/memory/PID caps, non-root user.
  - `local-venv` (fallback): isolates Python dependencies in `~/.verigate/venv` and per-project cached envs; generated code can still reach host network/filesystem (disclosed on every report).
- **Local HTTP Server (`verigate/server/`):**
  - Binds to `127.0.0.1` by default, validates loopback `Host` headers (DNS rebinding protection), enforces browser `Origin` allowlists, requires `application/json` on `POST` writes, validates git refs, and confines all file/project reads/writes to `--root` and registered paths in `~/.verigate/projects.json`.

---

## AI Build Pipeline & Empirical Study (CLI)

VeriGate also includes an isolated multi-agent Python build & evaluation harness in the CLI (`verigate build`, `verigate bench`, `verigate eval`, `verigate calibrate`, `verigate compare`) for studying **false confidence** (claiming code works when hidden tests fail):

- **Providers (`verigate doctor`):** `groq`, `gemini`, `ollama`, `anthropic` (excluded from `auto`), and offline `scripted` replays (`verigate/replays/`).
- **Context Isolation (`verigate/agents/`):** `SpecAgent` → human approval → `ImplementerAgent` & `TestAuthorAgent` (both receive `spec` only, enforced via `allowed_context`).
- **Reconciliation (`verigate/repair.py`):** `Diagnostician` classifies `code_defect` / `test_defect` / `spec_defect`, `Patcher` applies guarded edits, and all gates re-run after every patch.

### Measured Results (Stated Plainly)

1. **Multi-Agent vs Single-Agent (10 tasks, 1 run each, Groq `openai/gpt-oss-120b`):**
   - Hidden tests passed: `10/10` (`single`) vs `10/10` (`multi`)
   - Own tests green: `8/10` (`single`) vs `4/10` (`multi`, 6 false alarms from spec/test mismatches at 2.5× tokens)
   - *Conclusion:* Hypothesis not supported at `n=10`; led to Phase 3 reconciliation and Phase 6 harder tasks (`semver`, `csv_line`, `expr_eval`, `token_bucket`).
2. **Gate Calibration (`verigate calibrate`, 14 tasks, offline, `--mutants 1`):**
   - Correct code + real tests passed: **14/14** (0 false alarms)
   - Wrong code + happy-path tests caught: **10/16** (62%) vs **0/16** for "tests pass"
   - Wrong code + near-complete tests caught: **5/16** (31%) vs **0/16** for "tests pass"
   - Hand-written subtle bugs under passing tests caught: **0/6** (proving gates measure code against its *tests*, not the unwritten *requirement*).
3. **Phase 6 Live Study (`verigate eval`):** Harness built and tested; full 14-task × 3-condition × 3-rep study is partial under free-tier daily quotas.

---

## Repository Layout

```text
verigate/
  config.py          Thresholds, timeouts, and gate toggles
  results.py         GateReport, Finding, Status, Severity, verdict policy
  project.py         Layout discovery, [tool.verigate], presets, multi-language detection
  git_diff.py        Git diff discovery & safe ref validation (--changed)
  watch.py           Live file watcher (verigate watch)
  badges.py          Per-file trust badges (VERIFIED / PARTIALLY VERIFIED / UNVERIFIED)
  mutation.py        Python AST mutation engine with equivalent-mutant filtering
  report.py          Terminal, JSON, and GitHub Markdown report renderers
  sarif.py           SARIF 2.1.0 output for editors & GitHub Code Scanning
  ci_export.py       GitHub Actions CI + sticky PR comment workflow generator
  init.py            `verigate init` repository setup
  docs.py            Deterministic USAGE.md generation from approved specs
  languages/         Multi-language gate adapters (javascript.py, go.py, rust.py)
  gates/             Deterministic checks G1–G8 and GateRunner
  sandbox/           Docker & local-venv execution isolation
  server/            Stdlib HTTP API (app.py, jobs.py, projects.py)
  agents/            Context-isolated AI build & repair agents (CLI)
  llm/               Provider-agnostic urllib client + retries
  bench/             Tasks, hidden tests, ablation & gate calibration harness
web/                 Next.js Verification Control Center UI (static export -> web/out/)
integrations/vscode/ VS Code extension for status bar badges & SARIF diagnostics
samples/             Reference passing (strength_good) vs failing (strength_vibe) repos
tests/               Automated test suite
```

---

## Known Limitations

- **Without Docker, isolation is dependency-only.** `local-venv` does not block network or filesystem access for executed tests. The Docker backend has not yet been tested end-to-end on Windows hardware and does not install declared project dependencies.
- **Supported languages:** Python and JS/TS are tested end-to-end; Go and Rust adapters require `go`/`cargo` installed locally and currently skip when missing. Other languages (Java, PHP, Ruby, C#) report `NOT CHECKED`.
- **Mutation testing samples:** Above `max_mutants` (default 40), mutation sites are deterministically sampled for speed.
- **`verify` is bounded by test quality:** When checking existing repos, VeriGate verifies code against its tests and static/security analyzers; subtle spec-logic bugs missed by tests are only flagged if coverage/mutation drops below threshold.
- **Local single-user UI:** `verigate serve` stores active jobs in memory (completed reports persist in `.verigate/reports/`). Team visibility relies on GitHub Actions PR comments and SARIF uploads.
- **Non-Python live runs:** In the AI build pipeline (`verigate build`), only Groq has live benchmark runs; Gemini and Ollama are tested via offline request/response assertions.

---

## Running VeriGate's Own Tests

```bash
# Fast Python suite
python -m pytest tests -q -m "not slow" -p no:cacheprovider

# Full Python suite (includes slow mutation & Stop-hook tests)
python -m pytest tests -q -p no:cacheprovider

# Web UI typecheck, unit tests, and static build
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build
```
