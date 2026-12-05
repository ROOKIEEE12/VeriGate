import { GATES, type Board, type BoardState } from "@/lib/progress";

const STYLE: Record<BoardState, { dot: string; label: string; text: string }> = {
  PENDING: { dot: "bg-line", label: "waiting", text: "text-muted" },
  RUNNING: { dot: "bg-accent pulse", label: "running", text: "text-accent" },
  PASS: { dot: "bg-ok", label: "pass", text: "text-ok" },
  FAIL: { dot: "bg-bad", label: "fail", text: "text-bad" },
  ERROR: { dot: "bg-bad", label: "error", text: "text-bad" },
  SKIP: { dot: "bg-warn", label: "skipped", text: "text-warn" },
  "N/A": { dot: "bg-surface-2 border border-line", label: "n/a", text: "text-muted" },
};

export function GateBoard({ board }: { board: Board }) {
  return (
    <section className="card p-4">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">Deterministic Gate Pipeline</h2>
        <span className="text-xs text-muted">
          {board.pass > 1 ? `verification pass ${board.pass}` : "cheapest-first execution"}
        </span>
      </div>
      <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {board.cells.map((cell) => {
          const gate = GATES.find((g) => g.id === cell.id);
          const style = STYLE[cell.state];
          return (
            <li key={cell.id} className="panel flex flex-col gap-1.5 p-3">
              <div className="flex items-center gap-2 text-xs">
                <span className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`} aria-hidden />
                <span className="font-mono font-semibold text-muted">{cell.id}</span>
                <span className={`ml-auto font-semibold uppercase tracking-wide ${style.text}`}>
                  {style.label}
                </span>
              </div>
              <div className="text-sm font-medium leading-snug">{gate?.name}</div>
              <p className="truncate text-xs text-muted" title={cell.summary ?? gate?.what}>
                {cell.summary ?? gate?.what}
              </p>
              <div className="mt-auto flex items-center justify-between pt-1 text-[11px] text-muted">
                <span>{cell.blocking === false ? "advisory" : "blocking"}</span>
                {cell.score !== null && cell.score !== undefined ? (
                  <span className="font-mono tabular-nums text-fg">{cell.score}</span>
                ) : null}
              </div>
              {cell.note && cell.state === "SKIP" ? (
                <p className="text-[11px] text-warn">{cell.note}</p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
