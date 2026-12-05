import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

interface FileBadge {
  path: string;
  badge: "VERIFIED" | "PARTIALLY VERIFIED" | "UNVERIFIED";
  reasons: string[];
}

interface SarifLocation {
  physicalLocation?: {
    artifactLocation?: { uri?: string };
    region?: { startLine?: number };
  };
}

interface SarifResult {
  ruleId?: string;
  level?: string;
  message?: { text?: string };
  locations?: SarifLocation[];
}

interface SarifDoc {
  runs?: Array<{
    properties?: { verdict?: string };
    results?: SarifResult[];
  }>;
}

const BADGE_ICON: Record<string, string> = {
  VERIFIED: "$(pass-filled)",
  "PARTIALLY VERIFIED": "$(warning)",
  UNVERIFIED: "$(error)",
};

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection("verigate");
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = "verigate.verifyQuick";
  statusBar.text = "$(shield) VeriGate";
  statusBar.tooltip = "Click to run VeriGate Quick Verification";
  statusBar.show();

  context.subscriptions.push(diagnostics, statusBar);

  async function runVerify(args: string[]): Promise<void> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      void vscode.window.showWarningMessage("Open a project folder to run VeriGate.");
      return;
    }
    const root = folder.uri.fsPath;
    const cfg = vscode.workspace.getConfiguration("verigate");
    const python = cfg.get<string>("pythonPath", "python");
    const sarifPath = path.join(root, ".verigate", "verigate.sarif");

    statusBar.text = "$(sync~spin) VeriGate: Checking…";
    await new Promise<void>((resolve) => {
      execFile(
        python,
        ["-m", "verigate", "verify", root, "--sarif", sarifPath, "--quiet", ...args],
        { cwd: root, timeout: 120000 },
        (_err, stdout, stderr) => {
          const line = (stdout || stderr || "").trim().split(/\r?\n/)[0] ?? "";
          loadSarif(root, sarifPath, diagnostics);
          updateStatusBar(root, statusBar, line);
          resolve();
        },
      );
    });
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("verigate.verifyQuick", () => runVerify(["--profile", "quick"])),
    vscode.commands.registerCommand("verigate.verifyChanged", () => runVerify(["--profile", "quick", "--changed"])),
    vscode.commands.registerCommand("verigate.verifyFull", () => runVerify(["--profile", "full"])),
    vscode.workspace.onDidSaveTextDocument(() => {
      if (vscode.workspace.getConfiguration("verigate").get<boolean>("verifyOnSave", false)) {
        void runVerify(["--profile", "quick", "--changed"]);
      }
    }),
    vscode.window.onDidChangeActiveTextEditor(() => {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (root) updateStatusBar(root, statusBar);
    }),
  );
}

function updateStatusBar(root: string, item: vscode.StatusBarItem, fallback?: string): void {
  const sarifPath = path.join(root, ".verigate", "verigate.sarif");
  const badgesPath = path.join(root, ".verigate", "badges.json");
  let verdict = fallback || "READY";

  if (fs.existsSync(sarifPath)) {
    try {
      const doc = JSON.parse(fs.readFileSync(sarifPath, "utf8")) as SarifDoc;
      verdict = doc.runs?.[0]?.properties?.verdict ?? verdict;
    } catch {
      /* ignore */
    }
  }

  const active = vscode.window.activeTextEditor?.document.uri.fsPath;
  let fileBadgeNote = "";
  if (active && fs.existsSync(badgesPath)) {
    try {
      const rel = path.relative(root, active).replace(/\\/g, "/");
      const badges = JSON.parse(fs.readFileSync(badgesPath, "utf8")) as FileBadge[];
      const match = badges.find((b) => b.path === rel);
      if (match) fileBadgeNote = ` | ${path.basename(rel)}: ${match.badge}`;
    } catch {
      /* ignore */
    }
  }

  const icon = BADGE_ICON[verdict] ?? "$(shield)";
  item.text = `${icon} VeriGate: ${verdict}${fileBadgeNote}`;
}

function loadSarif(root: string, sarifPath: string, collection: vscode.DiagnosticCollection): void {
  collection.clear();
  if (!fs.existsSync(sarifPath)) return;
  try {
    const doc = JSON.parse(fs.readFileSync(sarifPath, "utf8")) as SarifDoc;
    const grouped = new Map<string, vscode.Diagnostic[]>();
    for (const res of doc.runs?.[0]?.results ?? []) {
      const loc = res.locations?.[0]?.physicalLocation;
      const uriRel = loc?.artifactLocation?.uri;
      if (!uriRel) continue;
      const abs = path.resolve(root, uriRel);
      const line = Math.max(0, (loc?.region?.startLine ?? 1) - 1);
      const sev =
        res.level === "error"
          ? vscode.DiagnosticSeverity.Error
          : res.level === "warning"
            ? vscode.DiagnosticSeverity.Warning
            : vscode.DiagnosticSeverity.Information;
      const diag = new vscode.Diagnostic(
        new vscode.Range(line, 0, line, 200),
        `[${res.ruleId ?? "verigate"}] ${res.message?.text ?? ""}`,
        sev,
      );
      diag.source = "VeriGate";
      grouped.set(abs, [...(grouped.get(abs) ?? []), diag]);
    }
    for (const [abs, list] of grouped.entries()) {
      collection.set(vscode.Uri.file(abs), list);
    }
  } catch {
    /* ignore malformed SARIF */
  }
}

export function deactivate(): void {
  /* nothing to clean up */
}
