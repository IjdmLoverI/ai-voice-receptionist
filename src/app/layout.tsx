import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Instrument_Sans } from "next/font/google";
import { AppNav } from "@/components/app-nav";
import { describeIntegrations } from "@/core/runtime";
import "./globals.css";

const sans = Instrument_Sans({ subsets: ["latin"], variable: "--font-instrument", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Copper Fern AI Receptionist", template: "%s · Copper Fern AI Receptionist" },
  description: "AI phone receptionist demo for a fictional salon: books, moves and cancels appointments, answers questions, takes messages and transfers calls.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f3ee" },
    { media: "(prefers-color-scheme: dark)", color: "#15120f" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const integrations = describeIntegrations(process.env);
  const live = integrations.filter((i) => i.mode === "live");
  const demo = live.length === 0;
  const modeLabel = demo ? "Demo mode" : `Live: ${live.map((i) => i.label.toLowerCase()).join(", ")}`;
  const modeDetail = demo
    ? "No API keys: deterministic NLU, local SMS outbox and calendar. Sample data is fictional."
    : "Real providers are configured. Anything not listed still runs in demo mode.";

  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="min-h-dvh antialiased">
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <div className="lg:grid lg:min-h-dvh lg:grid-cols-[248px_minmax(0,1fr)]">
          <AppNav demo={demo} modeLabel={modeLabel} modeDetail={modeDetail} />
          <main id="main" className="min-w-0 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
