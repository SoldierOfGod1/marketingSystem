/**
 * The visual heart: the tech-stack diagram, live.
 * Core / Orchestration bar on top, then the five channel layers as columns,
 * each provider box showing live/mock. Mirrors the source architecture image.
 */
import type { SystemStatus, Layer, ProviderStatus } from "../lib/api";
import { LAYER_META } from "../lib/api";
import { ModePill } from "./primitives";
import {
  IconOrbit, IconCpu, IconDatabase, IconBolt, IconShare, IconPin,
  IconMegaphone, IconPen, IconInbox,
} from "./icons";

const LAYER_ICON: Record<Layer, React.ReactNode> = {
  social: <IconShare />,
  seo: <IconPin />,
  ads: <IconMegaphone />,
  content: <IconPen />,
  operations: <IconInbox />,
};

function CoreNode({ icon, label, on }: { icon: React.ReactNode; label: string; on: boolean }) {
  return (
    <div
      className="row"
      style={{
        gap: 9, padding: "9px 12px", borderRadius: 10,
        background: "var(--surface-2)", border: "1px solid var(--border)",
        flex: "1 1 160px", minWidth: 150,
      }}
    >
      <span aria-hidden style={{ color: on ? "var(--accent)" : "var(--text-3)" }}>{icon}</span>
      <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
      <span className={`dot ${on ? "dot-live" : "dot-mock"}`} style={{ marginLeft: "auto" }} />
    </div>
  );
}

function ProviderBox({ p }: { p: ProviderStatus }) {
  const live = p.mode === "live";
  return (
    <div
      title={p.detail}
      className="between"
      style={{
        padding: "9px 11px", borderRadius: 9,
        background: "var(--surface-2)",
        border: `1px solid ${live ? "rgba(52,211,153,.35)" : "var(--border)"}`,
      }}
    >
      <span style={{ fontSize: 13, fontWeight: 550 }}>{p.name}</span>
      <span className={`dot ${live ? "dot-live" : "dot-mock"}`} />
    </div>
  );
}

function LayerColumn({ layer, providers }: { layer: Layer; providers: ProviderStatus[] }) {
  const meta = LAYER_META[layer];
  const live = providers.filter((p) => p.mode === "live").length;
  return (
    <div
      className="card"
      style={{ background: "var(--surface)", borderTop: `3px solid ${meta.hue}`, display: "flex", flexDirection: "column" }}
    >
      <div className="card-pad" style={{ paddingBottom: 12 }}>
        <div className="row" style={{ gap: 9, marginBottom: 3 }}>
          <span aria-hidden style={{ color: meta.hue }}>{LAYER_ICON[layer]}</span>
          <h4 style={{ fontSize: 14 }}>{meta.label}</h4>
        </div>
        <div className="dim tnum" style={{ fontSize: 12 }}>{live}/{providers.length} live</div>
      </div>
      <div className="grid" style={{ gap: 8, padding: "0 14px 16px" }}>
        {providers.map((p) => <ProviderBox key={p.key} p={p} />)}
      </div>
    </div>
  );
}

export function StackDiagram({ status }: { status: SystemStatus }) {
  const layers: Layer[] = ["social", "seo", "ads", "content", "operations"];
  const core = status.core;
  return (
    <div className="grid" style={{ gap: 14 }}>
      {/* Core / Orchestration layer */}
      <div className="card" style={{ borderTop: "3px solid var(--accent)" }}>
        <div className="card-pad">
          <div className="between" style={{ marginBottom: 12 }}>
            <div className="row" style={{ gap: 10 }}>
              <IconOrbit width={20} height={20} style={{ color: "var(--accent)" }} />
              <h3 style={{ fontSize: 15 }}>Core / Orchestration Layer</h3>
            </div>
            <ModePill mode={core.claude.configured ? "live" : "mock"} />
          </div>
          <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
            <CoreNode icon={<IconRefreshMini />} label="Always-On Orchestration" on />
            <CoreNode icon={<IconCpu />} label={`Claude · ${core.claude.model.replace("claude-", "")}`} on={core.claude.configured} />
            <CoreNode icon={<IconDatabase />} label={`Vector Memory (${status.core.memory.records})`} on />
            <CoreNode icon={<IconBolt />} label={`Task Queue · ${core.queue.backend}`} on />
            <CoreNode icon={<IconShare />} label={`Webhook Router (${core.webhookRoutes.length})`} on />
          </div>
        </div>
      </div>

      {/* Channel layers */}
      <div
        className="grid"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14 }}
      >
        {layers.map((l) => (
          <LayerColumn key={l} layer={l} providers={status.layers[l] ?? []} />
        ))}
      </div>
    </div>
  );
}

function IconRefreshMini() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className="pulse">
      <path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v4h-4" />
    </svg>
  );
}
