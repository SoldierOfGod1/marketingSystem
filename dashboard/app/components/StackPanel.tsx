import type { SystemStatus, Layer, ProviderStatus } from "../lib/api";
import { LAYER_META, MODE_BADGE } from "../lib/constants";
import { Badge } from "./primitives";
import {
  IconOrbit, IconCpu, IconDatabase, IconBolt, IconShare, IconPin,
  IconMegaphone, IconPen, IconInbox,
} from "./icons";

const LAYER_ICON: Record<Layer, React.ReactNode> = {
  social: <IconShare width={15} height={15} />,
  seo: <IconPin width={15} height={15} />,
  ads: <IconMegaphone width={15} height={15} />,
  content: <IconPen width={15} height={15} />,
  operations: <IconInbox width={15} height={15} />,
};

function CoreNode({ icon, label, on }: { icon: React.ReactNode; label: string; on: boolean }) {
  return (
    <div className="row" style={{ gap: 9, padding: "10px 13px", borderRadius: 11, background: "var(--tint-grey)", border: "1px solid var(--border)", flex: "1 1 180px", minWidth: 158 }}>
      <span aria-hidden style={{ color: on ? "var(--accent)" : "var(--muted)" }}>{icon}</span>
      <span style={{ fontSize: 12.5, fontWeight: 500 }}>{label}</span>
      <span className={on ? "live-dot" : "dot"} style={on ? { marginLeft: "auto" } : { marginLeft: "auto", background: "var(--amber)" }} />
    </div>
  );
}

function LayerCard({ layer, providers, index }: { layer: Layer; providers: ProviderStatus[]; index: number }) {
  const meta = LAYER_META[layer];
  const live = providers.filter((p) => p.mode === "live").length;
  const color = `var(${meta.varName})`;
  return (
    <div className="panel fade-in-up" style={{ padding: 0, overflow: "hidden", animationDelay: `${index * 55}ms` }}>
      <div className="between" style={{ padding: "13px 15px 10px", borderTop: `3px solid ${color}` }}>
        <div className="row" style={{ gap: 8 }}>
          <span aria-hidden style={{ color }}>{LAYER_ICON[layer]}</span>
          <h4 style={{ fontSize: 13.5 }}>{meta.label}</h4>
        </div>
        <span className="tnum muted" style={{ fontSize: 11.5 }}>{live}/{providers.length}</span>
      </div>
      <div style={{ display: "grid", gap: 7, padding: "0 13px 14px" }}>
        {providers.map((p) => (
          <div key={p.key} className="between" title={p.detail} style={{ padding: "8px 11px", borderRadius: 9, background: "var(--tint-grey)" }}>
            <span style={{ fontSize: 12.5 }}>{p.name}</span>
            <Badge label={p.mode} cls={MODE_BADGE[p.mode] ?? "b-grey"} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function StackPanel({ status }: { status: SystemStatus }) {
  const layers: Layer[] = ["social", "seo", "ads", "content", "operations"];
  const core = status.core;
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="panel" style={{ padding: 20 }}>
        <div className="between" style={{ marginBottom: 14 }}>
          <div className="row" style={{ gap: 9 }}>
            <IconOrbit width={17} height={17} style={{ color: "var(--accent)" }} />
            <h3 className="panel-title">Core / Orchestration Layer</h3>
          </div>
          <Badge label={core.claude.configured ? "live" : "mock"} cls={core.claude.configured ? "b-green" : "b-amber"} />
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
          <CoreNode icon={<IconOrbit width={15} height={15} />} label="Always-On Orchestration" on />
          <CoreNode icon={<IconCpu width={15} height={15} />} label={`Claude · ${core.claude.model.replace("claude-", "")}`} on={core.claude.configured} />
          <CoreNode icon={<IconDatabase width={15} height={15} />} label={`Vector Memory · ${status.core.memory.records}`} on />
          <CoreNode icon={<IconBolt width={15} height={15} />} label={`Task Queue · ${core.queue.backend}`} on />
          <CoreNode icon={<IconShare width={15} height={15} />} label={`Webhook Router · ${core.webhookRoutes.length}`} on />
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 16 }}>
        {layers.map((l, i) => <LayerCard key={l} layer={l} providers={status.layers[l] ?? []} index={i} />)}
      </div>
    </div>
  );
}
