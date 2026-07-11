"use client";
import { useState, type ReactNode } from "react";
import { ThemeToggle } from "./ThemeToggle";
import {
  IconOrbit, IconGrid, IconCpu, IconUsers, IconStar, IconInbox, IconDoc,
  IconSearch, IconRefresh,
} from "./icons";

const NAV = [
  { id: "overview", label: "Overview", icon: <IconGrid /> },
  { id: "stack", label: "Tech Stack", icon: <IconCpu /> },
  { id: "crm", label: "CRM Contacts", icon: <IconUsers /> },
  { id: "reviews", label: "Reviews", icon: <IconStar /> },
  { id: "activity", label: "Activity", icon: <IconInbox /> },
  { id: "reports", label: "Owner Report", icon: <IconDoc /> },
];

export function Shell({
  live, total, onRefresh, refreshing, onThemeChange, children,
}: {
  live: number; total: number;
  onRefresh: () => void; refreshing: boolean;
  onThemeChange: (t: string) => void;
  children: ReactNode;
}) {
  const [active, setActive] = useState("overview");
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="row" style={{ gap: 11, padding: "4px 10px 16px" }}>
          <span aria-hidden style={{ display: "grid", placeItems: "center", width: 36, height: 36, borderRadius: 10, background: "rgba(74,158,255,.14)", color: "var(--c2)" }}>
            <IconOrbit width={21} height={21} />
          </span>
          <div style={{ lineHeight: 1.15 }}>
            <div style={{ fontWeight: 800, fontSize: 14.5 }}>Marketing System</div>
            <div className="muted mono" style={{ fontSize: 10.5, letterSpacing: ".08em" }}>COMMAND CENTER</div>
          </div>
        </div>
        <nav style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {NAV.map((n) => (
            <a
              key={n.id}
              href={`#${n.id}`}
              className={`nav-item ${active === n.id ? "active" : ""}`}
              onClick={() => setActive(n.id)}
            >
              {n.icon}
              {n.label}
            </a>
          ))}
        </nav>
        <div style={{ marginTop: "auto", padding: "10px", fontSize: 11 }} className="muted">
          <div className="row" style={{ gap: 7 }}>
            <span className="live-dot" /> Orchestrator online
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="row" style={{ gap: 12 }}>
            <span className="mobile-only" aria-hidden style={{ color: "var(--c2)" }}><IconOrbit /></span>
            <div>
              <h1 style={{ fontSize: 19, letterSpacing: "-0.02em" }}>Command Center</h1>
              <div className="muted" style={{ fontSize: 12 }}>Always-on orchestration · a team of Claude AI</div>
            </div>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <div className="row no-print" style={{ gap: 7, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 999, padding: "0 12px", height: 38, minWidth: 180 }}>
              <IconSearch width={15} height={15} style={{ color: "var(--muted)", flex: "none" }} />
              <input aria-label="Search" placeholder="Search…" style={{ border: "none", background: "transparent", padding: 0, height: 36 }} />
            </div>
            <span className="badge b-green" title="Live vs mock integrations">
              <span className="live-dot" style={{ width: 7, height: 7 }} /> {live}/{total} live
            </span>
            <button className="btn no-print" onClick={onRefresh} disabled={refreshing} aria-label="Refresh">
              <IconRefresh width={16} height={16} className={refreshing ? "spin" : ""} />
            </button>
            <ThemeToggle onChange={onThemeChange} />
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
