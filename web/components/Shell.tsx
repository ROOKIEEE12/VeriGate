"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { api, type Health } from "@/lib/api";

import { ToastProvider } from "./Toast";

const NAV = [
  { href: "/", label: "Projects", icon: "◫", hint: "Codebases & verdicts" },
  { href: "/runs/", label: "Runs", icon: "▷", hint: "Queue & job logs" },
  { href: "/setup/", label: "Environment", icon: "⚙", hint: "Gate tools & CLI" },
];

type Theme = "dark" | "light" | "system";

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "/";
  const [online, setOnline] = useState<boolean | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("verigate-theme") as Theme | null;
      const initial = saved ?? "dark";
      setTheme(initial);
      applyTheme(initial);
    } catch {
      applyTheme("dark");
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const ping = () =>
      api
        .health()
        .then((h) => {
          if (!alive) return;
          setOnline(true);
          setHealth(h);
        })
        .catch(() => alive && setOnline(false));
    void ping();
    const timer = setInterval(ping, 12000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  function cycleTheme() {
    const next: Theme = theme === "dark" ? "light" : theme === "light" ? "system" : "dark";
    setTheme(next);
    applyTheme(next);
    try {
      localStorage.setItem("verigate-theme", next);
    } catch {
      /* ignore */
    }
  }

  const active = (href: string) =>
    href === "/"
      ? path === "/" || path.startsWith("/project") || path.startsWith("/workspace")
      : path.startsWith(href) || (href === "/runs/" && path.startsWith("/job"));

  return (
    <ToastProvider>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className="min-h-screen lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
        <aside className="flex flex-col border-b border-line bg-surface lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-2.5 border-b border-line px-4 py-3.5">
            <Link href="/" className="flex items-center gap-2.5 font-bold tracking-tight">
              <span
                aria-hidden
                className="grid h-7 w-7 place-items-center rounded-md bg-accent text-xs font-extrabold text-bg"
              >
                VG
              </span>
              <span className="leading-tight">
                <span className="block text-sm font-bold">VeriGate</span>
                <span className="block text-[10px] font-medium uppercase tracking-wider text-muted">
                  Verification IDE
                </span>
              </span>
            </Link>
            <button
              onClick={cycleTheme}
              className="btn ml-auto px-2 py-1 text-xs lg:hidden"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? "● Dark" : theme === "light" ? "○ Light" : "◐ Auto"}
            </button>
          </div>

          <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-2.5 py-2.5 lg:flex-col">
            {NAV.map((item) => {
              const current = active(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={current ? "page" : undefined}
                  className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                    current
                      ? "border border-accent/30 bg-accent-soft font-semibold text-accent"
                      : "border border-transparent text-muted hover:bg-surface-2 hover:text-fg"
                  }`}
                >
                  <span aria-hidden className="w-4 text-center text-xs">
                    {item.icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block leading-tight">{item.label}</span>
                    <span className="hidden text-[11px] font-normal text-muted lg:block">
                      {item.hint}
                    </span>
                  </span>
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto hidden space-y-3 border-t border-line p-3.5 text-xs lg:block">
            <div className="panel space-y-2 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-muted">Daemon</span>
                <span className="flex items-center gap-1.5 font-medium">
                  <span
                    aria-hidden
                    className={`h-2 w-2 rounded-full ${
                      online === null ? "bg-line" : online ? "bg-ok" : "bg-bad"
                    }`}
                  />
                  {online === null ? "checking" : online ? "online" : "offline"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Gate tools</span>
                <span className={health?.tools?.ready ? "font-medium text-ok" : "text-muted"}>
                  {health ? (health.tools?.ready ? "ready" : "pending") : "–"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Sandbox</span>
                <span className="font-mono text-[11px]">
                  {health ? (health.sandbox.docker ? "docker" : "local-venv") : "–"}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between text-muted">
              <span className="font-mono">{health?.version ? `v${health.version}` : "VeriGate"}</span>
              <button onClick={cycleTheme} className="btn px-2 py-1 text-[11px]">
                {theme === "dark" ? "● Dark" : theme === "light" ? "○ Light" : "◐ Auto"}
              </button>
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex flex-col">
          {online === false ? (
            <div className="border-b border-bad/40 bg-bad-soft px-4 py-2 text-xs text-bad sm:px-8">
              API server offline — start it in your terminal with{" "}
              <code className="font-mono font-semibold">python -m verigate serve</code>
            </div>
          ) : null}

          <main id="main" className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-7">
            {children}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
