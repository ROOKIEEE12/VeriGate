# VeriGate VS Code Extension

Deterministic verification badges and SARIF diagnostics directly inside VS Code.

## Features
- **Status Bar Trust Verdict:** Shows workspace verdict (`VERIFIED` / `PARTIALLY VERIFIED` / `UNVERIFIED`) and the active file's badge from `.verigate/badges.json`.
- **Problems Panel Diagnostics:** Loads `.verigate/verigate.sarif` directly into VS Code's Problems panel.
- **Commands:**
  - `VeriGate: Verify Workspace (Quick)`
  - `VeriGate: Verify Changed Files (--changed)`
  - `VeriGate: Verify Workspace (Full)`
- Optional `verigate.verifyOnSave` setting for automatic diff-scoped checks.

## Build & Package
```bash
cd integrations/vscode
npm install
npm run compile
```
