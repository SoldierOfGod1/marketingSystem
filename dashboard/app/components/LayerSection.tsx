/**
 * Per-layer sections for the Social, Local SEO and Ads nav entries.
 *
 * These exist to answer one question honestly: *is this channel actually
 * doing anything?* Until a provider is connected nothing has measured
 * anything, so these panels report connection state and say plainly that
 * there is no measurement — they never synthesise a number to fill space.
 */
import type { ReactNode } from "react";
import type { Analytics, Layer, ProviderStatus, Review, Campaign } from "../lib/api";
import { LAYER_META, MODE_BADGE } from "../lib/constants";
import { Badge, Empty, Panel } from "./primitives";
import { IconShare, IconPin, IconMegaphone } from "./icons";

const LAYER_ICON: Record<string, ReactNode> = {
  social: <IconShare width={16} height={16} />,
  seo: <IconPin width={16} height={16} />,
  ads: <IconMegaphone width={16} height={16} />,
};

/** Heading + live count, coloured by the layer's accent. */
function LayerHeading({ layer, providers }: { layer: Layer; providers: ProviderStatus[] }) {
  const meta = LAYER_META[layer];
  const live = providers.filter((p) => p.mode === "live").length;
  return (
    <div className="between" style={{ marginBottom: 16 }}>
      <div className="row" style={{ gap: 9 }}>
        <span aria-hidden style={{ color: `var(${meta.varName})` }}>{LAYER_ICON[layer]}</span>
        <h2 style={{ fontSize: 15, fontWeight: 600 }}>{meta.label}</h2>
      </div>
      <span className={live ? "badge b-green" : "badge b-amber"}>
        {live}/{providers.length} connected
      </span>
    </div>
  );
}

/**
 * One row per provider. `detail` is the server's own explanation of what is
 * missing, so the fix is visible without leaving the page.
 */
function ProviderRows({ providers }: { providers: ProviderStatus[] }) {
  if (!providers.length) return <Empty title="No providers in this layer" />;
  return (
    <div className="grid" style={{ gap: 8 }}>
      {providers.map((p) => (
        <div
          key={p.key}
          style={{ padding: "11px 13px", borderRadius: 10, background: "var(--tint-grey)" }}
        >
          <div className="between" style={{ gap: 12 }}>
            <span style={{ fontSize: 13, fontWeight: 500 }}>{p.name}</span>
            <Badge label={p.mode} cls={MODE_BADGE[p.mode] ?? "b-grey"} />
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{p.detail}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * Reach per channel. A null metric means the adapter is not live — that is
 * rendered as "not measured", never as zero, because they are different
 * claims and only one of them is true.
 */
function ChannelReach({ channels }: { channels: Analytics["channels"] }) {
  if (!channels.length) return <Empty title="No channels in this layer" />;
  const measured = channels.filter((c) => c.metric !== null);
  if (!measured.length) {
    return (
      <Empty
        title="Nothing measured yet"
        message="No channel in this layer is connected, so there is no reach to report."
      />
    );
  }
  const max = Math.max(...measured.map((c) => c.metric ?? 0), 1);
  return (
    <div className="grid" style={{ gap: 11 }}>
      {channels.map((c) => (
        <div key={c.key}>
          <div className="between" style={{ fontSize: 12.5, marginBottom: 5 }}>
            <span>{c.name}</span>
            {c.metric === null
              ? <span className="muted" style={{ fontSize: 12 }}>not measured</span>
              : <span className="tnum" style={{ fontWeight: 600 }}>{c.metric.toLocaleString()}</span>}
          </div>
          <div style={{ height: 6, borderRadius: 999, background: "var(--tint-grey)", overflow: "hidden" }}>
            <div
              style={{
                height: "100%",
                width: c.metric === null ? 0 : `${Math.max((c.metric / max) * 100, 2)}%`,
                background: "var(--accent)",
                borderRadius: 999,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SocialSection({ status, analytics }: { status: SectionStatus; analytics: Analytics | null }) {
  const providers = status?.layers.social ?? [];
  const channels = analytics?.channels.filter((c) => c.layer === "social") ?? [];
  return (
    <section id="social" style={{ scrollMarginTop: 76, marginTop: 30 }}>
      <LayerHeading layer="social" providers={providers} />
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 18 }}>
        <Panel title="Accounts">
          <ProviderRows providers={providers} />
        </Panel>
        <Panel title="Reach by Channel">
          <ChannelReach channels={channels} />
        </Panel>
      </div>
    </section>
  );
}

/**
 * Reviews are the one part of Local SEO backed by real rows today, so they
 * are summarised from the database rather than from a provider.
 */
export function SeoSection({ status, reviews }: { status: SectionStatus; reviews: Review[] }) {
  const providers = status?.layers.seo ?? [];
  const unanswered = reviews.filter((r) => !r.respondedAt).length;
  const avg = reviews.length
    ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
    : null;

  return (
    <section id="seo" style={{ scrollMarginTop: 76, marginTop: 30 }}>
      <LayerHeading layer="seo" providers={providers} />
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 18 }}>
        <Panel title="Profile & Listings">
          <ProviderRows providers={providers} />
        </Panel>
        <Panel title="Reviews">
          {reviews.length ? (
            <div className="grid" style={{ gap: 12 }}>
              <div className="row" style={{ gap: 26, flexWrap: "wrap" }}>
                <Stat label="Reviews" value={reviews.length.toString()} />
                <Stat label="Average" value={avg ? `${avg.toFixed(1)} ★` : "—"} />
                <Stat label="Unanswered" value={unanswered.toString()} tone={unanswered ? "warn" : undefined} />
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                Rankings and search impressions stay blank until Google Business Profile is connected.
              </div>
            </div>
          ) : (
            <Empty
              title="No reviews yet"
              message="Connect Google Business Profile to sync reviews in."
            />
          )}
        </Panel>
      </div>
    </section>
  );
}

export function AdsSection({ status, campaigns }: { status: SectionStatus; campaigns: Campaign[] }) {
  const providers = status?.layers.ads ?? [];
  const active = campaigns.filter((c) => c.status === "active");
  const dailyBudget = active.reduce((sum, c) => sum + c.dailyBudget, 0);

  return (
    <section id="ads" style={{ scrollMarginTop: 76, marginTop: 30 }}>
      <LayerHeading layer="ads" providers={providers} />
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 18 }}>
        <Panel title="Ad Accounts">
          <ProviderRows providers={providers} />
        </Panel>
        <Panel
          title="Campaigns"
          right={<span className="muted tnum" style={{ fontSize: 12 }}>{campaigns.length} total</span>}
        >
          {campaigns.length ? (
            <div className="grid" style={{ gap: 10 }}>
              <div className="row" style={{ gap: 26, flexWrap: "wrap" }}>
                <Stat label="Active" value={active.length.toString()} />
                <Stat label="Daily budget" value={`R${dailyBudget.toLocaleString()}`} />
              </div>
              {campaigns.map((c) => (
                <div
                  key={c.id}
                  className="between"
                  style={{ padding: "10px 12px", borderRadius: 10, background: "var(--tint-grey)", gap: 12 }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{c.name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {c.platform} · {c.objective} · R{c.dailyBudget.toLocaleString()}/day
                    </div>
                  </div>
                  <Badge label={c.status} cls={CAMPAIGN_BADGE[c.status] ?? "b-grey"} />
                </div>
              ))}
              <div className="muted" style={{ fontSize: 12 }}>
                Spend, impressions and conversions stay blank until an ad account is connected —
                these are the campaigns on record, not measured performance.
              </div>
            </div>
          ) : (
            <Empty
              title="No campaigns yet"
              message="Nothing has been created for this business."
            />
          )}
        </Panel>
      </div>
    </section>
  );
}

const CAMPAIGN_BADGE: Record<string, string> = {
  draft: "b-grey",
  active: "b-green",
  paused: "b-amber",
  completed: "b-blue",
};

function Stat({ label, value, tone }: { label: string; value: string; tone?: "warn" }) {
  return (
    <div>
      <div className="muted" style={{ fontSize: 11.5, marginBottom: 2 }}>{label}</div>
      <div
        className="tnum"
        style={{ fontSize: 20, fontWeight: 600, color: tone === "warn" ? "var(--amber)" : undefined }}
      >
        {value}
      </div>
    </div>
  );
}

/** Status is null while the first load is in flight. */
type SectionStatus = { layers: Record<Layer, ProviderStatus[]> } | null;
