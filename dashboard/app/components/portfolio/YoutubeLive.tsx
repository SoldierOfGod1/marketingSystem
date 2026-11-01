"use client";
/**
 * The connected YouTube channel, live: subscribers, views and the latest
 * uploads, newest first.
 *
 * Views are the sum over the uploads listed. YouTube's channel-wide view
 * count lags (it read 0 beside videos with hundreds of views), and a wrong
 * headline number is worse than a clearly-labelled narrower one.
 */
import { useCallback, useEffect, useState } from "react";
import { Panel, Skeleton, timeAgo } from "../primitives";
import { api, type YoutubeSnapshot } from "../../lib/api";
import type { BusinessSlug } from "../../lib/businesses";

const REFRESH_MS = 5 * 60_000;

export function YoutubeLive({ slug, refreshKey = 0 }: { slug: BusinessSlug; refreshKey?: number }) {
  const [snap, setSnap] = useState<YoutubeSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (fresh: boolean) => {
    try {
      setSnap(await api.youtube(slug, fresh));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "YouTube did not answer");
    }
  }, [slug]);

  useEffect(() => {
    void load(refreshKey > 0);
    const t = setInterval(() => void load(false), REFRESH_MS);
    return () => clearInterval(t);
  }, [load, refreshKey]);

  const right = snap?.connected
    ? <span className="badge b-green">live · {timeAgo(snap.fetchedAt)}</span>
    : null;

  if (error) {
    return (
      <Panel title="YouTube channel">
        <div className="badge b-red" style={{ display: "block", whiteSpace: "normal", padding: "10px 12px", borderRadius: 10 }}>{error}</div>
      </Panel>
    );
  }
  if (!snap) return <Panel title="YouTube channel"><Skeleton h={140} /></Panel>;
  if (!snap.connected) {
    return (
      <Panel title="YouTube channel">
        <div className="muted" style={{ fontSize: 13 }}>Not connected — use Connect YouTube below.</div>
      </Panel>
    );
  }

  const views = snap.videos.reduce((s, v) => s + v.views, 0);
  const stats: ReadonlyArray<[string, number]> = [
    ["Subscribers", snap.channel.subscribers],
    ["Views, latest uploads", views],
    ["Shorts listed", snap.videos.filter((v) => v.isShort).length],
  ];

  return (
    <Panel title="YouTube channel" right={right}>
      <div className="row" style={{ gap: 10, marginBottom: 16 }}>
        {stats.map(([label, value]) => (
          <div key={label} style={{ flex: 1, minWidth: 0 }}>
            <div className="tnum" style={{ fontSize: 22, fontWeight: 650 }}>{value.toLocaleString()}</div>
            <div className="muted" style={{ fontSize: 11.5 }}>{label}</div>
          </div>
        ))}
      </div>
      <div className="grid" style={{ gap: 0 }}>
        {snap.videos.slice(0, 6).map((v) => (
          <a
            key={v.id}
            href={v.isShort ? `https://www.youtube.com/shorts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}`}
            target="_blank"
            rel="noreferrer"
            className="between"
            style={{ padding: "9px 0", borderBottom: "1px solid var(--border)", fontSize: 12.5, gap: 10, color: "inherit", textDecoration: "none" }}
          >
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.title}</span>
            <span className="muted tnum" style={{ flexShrink: 0 }}>{v.views.toLocaleString()} views · {timeAgo(v.publishedAt)}</span>
          </a>
        ))}
      </div>
    </Panel>
  );
}
