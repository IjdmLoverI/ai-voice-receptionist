"use client";

import { CalendarDays, Inbox, LayoutDashboard, Menu, PhoneCall, Settings, ScrollText, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Wordmark } from "./brand";

const LINKS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/call", label: "Try a call", icon: PhoneCall },
  { href: "/calls", label: "Call log", icon: ScrollText },
  { href: "/bookings", label: "Bookings", icon: CalendarDays },
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/settings", label: "Settings", icon: Settings },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function Links({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <ul className="space-y-0.5">
      {LINKS.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <li key={href}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active ? "bg-ink text-canvas" : "text-muted hover:bg-sunken hover:text-ink"
              }`}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AppNav({ modeLabel, modeDetail, demo }: { modeLabel: string; modeDetail: string; demo: boolean }) {
  const [open, setOpen] = useState(false);
  const badge = (
    <div className="rounded-xl border border-line bg-surface p-3 text-xs">
      <p className="flex items-center gap-2 font-semibold">
        <span className={`size-2 rounded-full ${demo ? "bg-amber" : "bg-fern"}`} aria-hidden="true" />
        {modeLabel}
      </p>
      <p className="mt-1 text-muted">{modeDetail}</p>
    </div>
  );

  return (
    <>
      <aside className="hidden border-r border-line bg-canvas lg:flex lg:flex-col lg:gap-6 lg:px-4 lg:py-6">
        <Link href="/" className="px-2" aria-label="Copper Fern AI receptionist, overview">
          <Wordmark />
        </Link>
        <nav aria-label="Main">
          <Links />
        </nav>
        <div className="mt-auto">{badge}</div>
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-canvas/95 px-4 py-3 backdrop-blur lg:hidden">
        <Link href="/" aria-label="Copper Fern AI receptionist, overview">
          <Wordmark />
        </Link>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="mobile-nav"
          className="inline-flex size-10 items-center justify-center rounded-lg border border-line bg-surface"
        >
          {open ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
          <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
        </button>
      </header>
      {open && (
        <div id="mobile-nav" className="border-b border-line bg-canvas px-4 pb-4 lg:hidden">
          <nav aria-label="Main">
            <Links onNavigate={() => setOpen(false)} />
          </nav>
          <div className="mt-3">{badge}</div>
        </div>
      )}
    </>
  );
}
