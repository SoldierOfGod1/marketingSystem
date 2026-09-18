"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ThemeToggle } from "./ThemeToggle";
import { Sidebar, type AppPage } from "./Sidebar";
import { IconBell, IconMenu, IconOrbit, IconRefresh, IconBolt } from "./icons";

/**
 * Sidebar + mobile bar + content column. Every page renders inside this so the
 * navigation never changes shape between routes.
 */
export function AppFrame({
  page, active, onNavigate, pendingCount, rail, mobileAction, children,
}: {
  page: AppPage;
  active: string;
  onNavigate?: (id: string) => void;
  pendingCount?: number;
  rail?: ReactNode;
  /** Primary action repeated in the phone-width top bar. */
  mobileAction?: ReactNode;
  children: ReactNode;
}) {
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  return (
    <div className={`app ${rail ? "with-rail" : ""}`}>
      <Sidebar
        page={page}
        active={active}
        onNavigate={onNavigate}
        pendingCount={pendingCount}
        open={drawer}
        onClose={() => setDrawer(false)}
      />

      <div className="center">
        <div className="mobile-bar">
          <button className="btn icon-btn" onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer}>
            <IconMenu width={18} height={18} />
          </button>
          <span className="brand-mark" aria-hidden style={{ width: 28, height: 28, borderRadius: 8 }}>
            <IconOrbit width={15} height={15} />
          </span>
          <span className="brand-name" style={{ fontSize: 15 }}>Marketing<span>OS</span></span>
          <span style={{ marginLeft: "auto" }} className="row">{mobileAction}</span>
        </div>
        {children}
      </div>

      {rail && <aside className="rail">{rail}</aside>}
    </div>
  );
}

/** Large page title on the left, actions on the right. */
export function TopBar({
  title, subtitle, actions,
}: {
  title: ReactNode; subtitle?: ReactNode; actions?: ReactNode;
}) {
  return (
    <header className="topbar">
      <div style={{ minWidth: 0 }}>
        <h1 className="topbar-title">{title}</h1>
        {subtitle && <div className="topbar-sub">{subtitle}</div>}
      </div>
      {actions && <div className="topbar-actions">{actions}</div>}
    </header>
  );
}

/** Overview page shell. Same props as before the redesign. */
export function Shell({
  live, total, onRefresh, refreshing, onThemeChange, rail, children,
}: {
  live: number; total: number;
  onRefresh: () => void; refreshing: boolean;
  onThemeChange: (t: string) => void;
  rail: ReactNode; children: ReactNode;
}) {
  const [active, setActive] = useState("overview");

  return (
    <AppFrame
      page="home"
      active={active}
      onNavigate={setActive}
      rail={rail}
      mobileAction={<ThemeToggle onChange={onThemeChange} />}
    >
      <TopBar
        title="Overview"
        subtitle={
          <span className="row" style={{ gap: 8, display: "inline-flex" }}>
            <span className="badge b-live" title="Integrations running live vs in demo mode">
              <span className="live-dot" /> {live}/{total} integrations live
            </span>
            <span className="hide-sm">Contacts, channels and the work queue across the system</span>
          </span>
        }
        actions={
          <>
            <a href="#content" className="btn btn-primary btn-lg" onClick={() => setActive("content")}>
              <IconBolt width={17} height={17} /> Run an action
            </a>
            <button className="btn icon-btn" onClick={onRefresh} disabled={refreshing} aria-label="Refresh data">
              <IconRefresh width={17} height={17} className={refreshing ? "spin" : ""} />
            </button>
            <a href="#notifications" className="btn icon-btn" aria-label="Notifications">
              <IconBell width={17} height={17} />
            </a>
            <span className="hide-sm"><ThemeToggle onChange={onThemeChange} /></span>
          </>
        }
      />
      <main className="content">{children}</main>
    </AppFrame>
  );
}
