import type { Metadata } from "next";
import type { ReactNode } from "react";

import { Shell } from "@/components/Shell";

import "./globals.css";

export const metadata: Metadata = {
  title: "VeriGate — Code Verification Control Center",
  description:
    "Deterministic code verification: syntax, types, dependencies, tests, branch coverage, security, and mutation testing.",
};

// Applied before first paint so a saved theme never flashes the wrong palette.
const THEME_SCRIPT = `try{var t=localStorage.getItem("verigate-theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t;else document.documentElement.dataset.theme="dark"}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
