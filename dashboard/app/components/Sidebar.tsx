"use client";
/**
 * Persistent left navigation, shared by every page.
 *
 * Links on the overview page are in-page anchors; from any other page the
 * same entries point back at `/#section`, so the nav means the same thing
 * wherever you are. The search box filters these entries — it does not
 * search data, and says so in its placeholder.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRecent } from "../lib/useRecent";
import {
  IconOrbit, IconGrid, IconShare, IconPin, IconMegaphone, IconUsers, IconPen,
  IconInbox, IconDoc, IconSearch, IconChart, IconChevron, IconBriefcase,
  IconDatabase, IconCpu, IconX,
} from "./icons";

export type AppPage = "home" | "portfolio" | "kairo";

interface Entry {
  id: string;
  label: string;
  icon: ReactNode;
  /** Real route; otherwise an anchor on the overview page. */
  route?: string;
}

const I = { width: 18, height: 18 };

const GENERAL: Entry[] = [
  { id: "kairo", label: "Kairo", icon: <IconOrbit {...I} />, route: "/kairo" },
  { id: "overview", label: "Overview", icon: <IconGrid {...I} /> },
  { id: "portfolio", label: "Approvals & portfolio", icon: <IconBriefcase {...I} />, route: "/portfolio" },
];
const CHANNELS: Entry[] = [
  { id: "social", label: "Social", icon: <IconShare width={15} height={15} /> },
  { id: "seo", label: "Local SEO", icon: <IconPin width={15} height={15} /> },
  { id: "ads", label: "Ads", icon: <IconMegaphone width={15} height={15} /> },
];
const WORKSPACE: Entry[] = [
  { id: "crm", label: "CRM contacts", icon: <IconUsers {...I} /> },
  { id: "content", label: "Run an action", icon: <IconPen {...I} /> },
  { id: "activity", label: "Task queue", icon: <IconInbox {...I} /> },
  { id: "reports", label: "Owner report", icon: <IconDoc {...I} /> },
];
const SUPPORT: Entry[] = [
  { id: "connect", label: "Connect accounts", icon: <IconDatabase {...I} />, route: "/portfolio#connect" },
  { id: "stack", label: "Tech stack", icon: <IconCpu {...I} /> },
];
const ALL: Entry[] = [...GENERAL, ...CHANNELS, ...WORKSPACE, ...SUPPORT];
const BY_ID = new Map(ALL.map((e) => [e.id, e]));

export function Sidebar({
  page, active, onNavigate, pendingCount, open, onClose,
}: {
  page: AppPage;
  active: string;
  onNavigate?: (id: string) => void;
  /** Items awaiting approval, when the page knows it. */
  pendingCount?: number;
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [channelsOpen, setChannelsOpen] = useState(true);
  const [mac, setMac] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { recent, visit } = useRecent();

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const onKey = (e: KeyboardEvent) => {
      // First press focuses the nav filter; a second press while it is focused
      // falls through to the browser's own find.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && document.activeElement !== searchRef.current) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const hrefFor = (e: Entry) => e.route ?? (page === "home" ? `#${e.id}` : `/#${e.id}`);
  const isActive = (e: Entry) => active === e.id;

  const go = (e: Entry) => {
    if (!e.route) visit(e.id);
    onNavigate?.(e.id);
    onClose();
  };

  const Item = ({ e, trail }: { e: Entry; trail?: ReactNode }) => (
    <a
      href={hrefFor(e)}
      className={`nav-item ${isActive(e) ? "active" : ""}`}
      aria-current={isActive(e) ? "page" : undefined}
      onClick={() => go(e)}
    >
      {e.icon}
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.label}</span>
      {trail && <span className="trail">{trail}</span>}
    </a>
  );

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? ALL.filter((e) => e.label.toLowerCase().includes(q)) : null;
  }, [query]);

  const pendingTrail = pendingCount && pendingCount > 0
    ? <span className="count-pill" aria-label={`${pendingCount} waiting`}>{pendingCount}</span>
    : undefined;

  const recentEntries = recent
    .map((id) => BY_ID.get(id))
    .filter((e): e is Entry => !!e)
    .slice(0, 3);

  return (
    <>
      <div className={`scrim ${open ? "open" : ""}`} onClick={onClose} aria-hidden />
      <aside className={`sidebar ${open ? "open" : ""}`} aria-label="Main navigation">
        <div className="brand">
          <span className="brand-mark" aria-hidden><IconOrbit width={19} height={19} /></span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="brand-name">Marketing<span>OS</span></div>
            <div className="brand-sub">ExpressBNB · NovaVida · Dripfontein</div>
          </div>
          <button className="btn icon-btn mobile-only" onClick={onClose} aria-label="Close menu" style={{ width: 32, height: 32 }}>
            <IconX width={16} height={16} />
          </button>
        </div>

        <label className="side-search">
          <IconSearch width={16} height={16} style={{ color: "var(--muted)", flex: "none" }} />
          <input
            ref={searchRef}
            aria-label="Filter navigation"
            placeholder="Jump to…"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            onKeyDown={(ev) => { if (ev.key === "Escape") setQuery(""); }}
          />
          <span className="kbd">{mac ? "⌘F" : "Ctrl F"}</span>
        </label>

        {matches ? (
          <nav>
            <div className="nav-group-label">Matches</div>
            {matches.length === 0
              ? <div className="muted" style={{ fontSize: 12.5, padding: "4px 12px" }}>No section called “{query}”.</div>
              : matches.map((e) => <Item key={e.id} e={e} />)}
          </nav>
        ) : (
          <nav>
            <div className="nav-group-label">General</div>
            <Item e={GENERAL[0]} />
            <Item e={GENERAL[1]} trail={pendingTrail} />

            <button
              className="nav-item"
              aria-expanded={channelsOpen}
              onClick={() => setChannelsOpen((v) => !v)}
            >
              <IconChart {...I} />
              <span>Channels</span>
              <span className="trail"><IconChevron width={15} height={15} className={`chev ${channelsOpen ? "open" : ""}`} /></span>
            </button>
            {channelsOpen && CHANNELS.map((e) => (
              <a key={e.id} href={hrefFor(e)} className={`nav-sub ${isActive(e) ? "active" : ""}`} onClick={() => go(e)}>
                {e.icon}{e.label}
              </a>
            ))}

            <div className="nav-group-label">Workspace</div>
            {WORKSPACE.map((e) => <Item key={e.id} e={e} />)}

            <div className="nav-group-label">Support</div>
            <Item e={SUPPORT[0]} trail={<span className="pill-beta">Beta</span>} />
            <Item e={SUPPORT[1]} />

            {recentEntries.length > 0 && (
              <>
                <div className="nav-group-label">Recent</div>
                {recentEntries.map((e) => (
                  <a key={e.id} href={hrefFor(e)} className="nav-sub" onClick={() => go(e)}>
                    <span className="dot" style={{ background: "var(--border-2)", width: 6, height: 6 }} />{e.label}
                  </a>
                ))}
              </>
            )}
          </nav>
        )}

        <div className="side-foot">
          <div className="side-status">
            <div className="row" style={{ gap: 8, fontWeight: 600, color: "var(--text)" }}>
              <span className="live-dot" /> Dashboard online
            </div>
            <div className="muted" style={{ marginTop: 4, lineHeight: 1.45 }}>
              Nothing publishes without your approval.
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
