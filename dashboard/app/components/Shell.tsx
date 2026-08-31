"use client";
import { useState, type ReactNode } from "react";
import { ThemeToggle } from "./ThemeToggle";
import { useRecent } from "../lib/useRecent";
import {
  IconOrbit, IconGrid, IconShare, IconPin, IconMegaphone, IconUsers, IconPen,
  IconInbox, IconDoc, IconStar, IconSearch, IconBell, IconClock, IconSidebar, IconRefresh,
  IconDatabase,
} from "./icons";

const FAVORITES = [
  { id: "overview", label: "Overview" },
  { id: "stack", label: "Tech Stack" },
];

const DASHBOARDS = [
  { id: "overview", label: "Overview", icon: <IconGrid width={16} height={16} /> },
  { id: "social", label: "Social", icon: <IconShare width={16} height={16} /> },
  { id: "seo", label: "Local SEO", icon: <IconPin width={16} height={16} /> },
  { id: "ads", label: "Ads", icon: <IconMegaphone width={16} height={16} /> },
];

const PAGES = [
  { id: "crm", label: "CRM Contacts", icon: <IconUsers width={16} height={16} /> },
  { id: "content", label: "Content", icon: <IconPen width={16} height={16} /> },
  { id: "activity", label: "Operations", icon: <IconInbox width={16} height={16} /> },
  { id: "reports", label: "Reports", icon: <IconDoc width={16} height={16} /> },
];

/** Every navigable section, so "Recently" can render a stored id as a label. */
interface NavItem { id: string; label: string; icon?: ReactNode }
const ALL_ITEMS: NavItem[] = [...FAVORITES, ...DASHBOARDS, ...PAGES];
const BY_ID = new Map<string, NavItem>(ALL_ITEMS.map((i) => [i.id, i]));

export function Shell({
  live, total, onRefresh, refreshing, onThemeChange, rail, children,
}: {
  live: number; total: number;
  onRefresh: () => void; refreshing: boolean;
  onThemeChange: (t: string) => void;
  rail: ReactNode; children: ReactNode;
}) {
  const [active, setActive] = useState("overview");
  const [favTab, setFavTab] = useState<"fav" | "recent">("fav");
  const { recent, visit } = useRecent();

  const Item = (i: { id: string; label: string; icon?: ReactNode }) => (
    <a
      href={`#${i.id}`}
      className={`nav-item ${active === i.id ? "active" : ""}`}
      onClick={() => { setActive(i.id); visit(i.id); }}
    >
      {i.icon ?? <span className="dot" style={{ background: "var(--muted)", opacity: .5 }} />}
      {i.label}
    </a>
  );

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="row" style={{ gap: 10, padding: "6px 8px 14px" }}>
          <span aria-hidden style={{ display: "grid", placeItems: "center", width: 30, height: 30, borderRadius: 9, background: "var(--accent-soft)", color: "var(--accent)" }}>
            <IconOrbit width={18} height={18} />
          </span>
          <span style={{ fontWeight: 700, fontSize: 14 }}>Marketing System</span>
        </div>

        <div className="row" style={{ gap: 14, padding: "2px 10px 4px" }}>
          <button onClick={() => setFavTab("fav")} style={{ fontSize: 12.5, fontWeight: 500, color: favTab === "fav" ? "var(--text-2)" : "var(--muted)" }}>Favorites</button>
          <button onClick={() => setFavTab("recent")} style={{ fontSize: 12.5, fontWeight: 500, color: favTab === "recent" ? "var(--text-2)" : "var(--muted)" }}>Recently</button>
        </div>
        <div style={{ padding: "2px 0 4px" }}>
          {favTab === "fav"
            ? FAVORITES.map((f) => <Item key={f.id} {...f} />)
            : recent.length
              ? recent.map((id) => <Item key={id} {...(BY_ID.get(id) ?? { id, label: id })} />)
              : (
                <div className="muted" style={{ fontSize: 12, padding: "8px 12px" }}>
                  Nothing visited yet.
                </div>
              )}
        </div>

        <div className="nav-group-label">Dashboards</div>
        {DASHBOARDS.map((d) => <Item key={d.id} {...d} />)}

        <div className="nav-group-label">Pages</div>
        {PAGES.map((p) => <Item key={p.id} {...p} />)}

        {/* A real route, not an in-page anchor like everything above — hence a
            plain link rather than <Item>. Without it /portfolio was reachable
            only by typing the URL, which is the same as not existing. */}
        <div className="nav-group-label">Businesses</div>
        <a href="/portfolio" className="nav-item">
          <IconOrbit width={16} height={16} />
          Portfolio
        </a>
        <a href="/portfolio#connect" className="nav-item">
          <IconDatabase width={16} height={16} />
          Connect accounts
        </a>

        <div className="row" style={{ gap: 8, marginTop: 18, padding: "10px", fontSize: 11.5 }}>
          <span className="live-dot" /> <span className="muted">Orchestrator online</span>
        </div>
      </aside>

      <div className="center">
        <header className="topbar">
          <div className="row" style={{ gap: 12 }}>
            <button className="btn icon-btn" aria-label="Toggle sidebar"><IconSidebar width={17} height={17} /></button>
            <button className="btn icon-btn" aria-label="Favorite"><IconStar width={17} height={17} /></button>
            <div className="row muted" style={{ gap: 6, fontSize: 13 }}>
              <span>Dashboards</span><span style={{ opacity: .5 }}>/</span>
              <span style={{ color: "var(--text)", fontWeight: 500 }}>Overview</span>
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 7, background: "var(--panel)", border: "1px solid var(--border-2)", borderRadius: 10, padding: "0 12px", height: 34, minWidth: 190 }}>
              <IconSearch width={15} height={15} style={{ color: "var(--muted)", flex: "none" }} />
              <input aria-label="Search" placeholder="Search" style={{ border: "none", background: "transparent", padding: 0, height: 32 }} />
              <kbd className="muted" style={{ fontSize: 11 }}>/</kbd>
            </div>
            <ThemeToggle onChange={onThemeChange} />
            <button className="btn icon-btn" onClick={onRefresh} disabled={refreshing} aria-label="Refresh"><IconRefresh width={16} height={16} className={refreshing ? "spin" : ""} /></button>
            <button className="btn icon-btn" aria-label="Notifications"><IconBell width={16} height={16} /></button>
            <span className="badge b-live" title="Live vs mock integrations"><span className="live-dot" /> {live}/{total}</span>
          </div>
        </header>
        <main className="content">{children}</main>
      </div>

      <aside className="rail">{rail}</aside>
    </div>
  );
}
