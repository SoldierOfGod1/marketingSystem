import type { SystemStatus, Layer, ProviderStatus } from "../lib/api";
import { LAYER_META, MODE_BADGE } from "../lib/constants";
import { Badge } from "./primitives";
import {
  IconOrbit, IconCpu, IconDatabase, IconBolt, IconShare, IconPin,
  IconMegaphone, IconPen, IconInbox,
} from "./icons";

const LAYER_ICON: Record<Layer, React.ReactNode> = {
  social: <IconShare width={16} height={16} />,
  seo: <IconPin width={16} height={16} />,
  ads: <IconMegaphone width={16} height={16} />,
  content: <IconPen width={16} height={16} />,
  operations: <IconInbox width={16} height={16} />,
};

function CoreNode({ icon, label, on }: { icon: React.ReactNode; label: string; on: boolean }) {
  return (
    <div className="row" style={{ gap: 9, padding: "10px 13px", borderRadius: 10, background: "var(--surface)", border: "1px solid var(--border)", flex: "1 1 180px", minWidth: 160 }}>
      <span aria-hidden style={{ color: on ? "var(--c2)" : "var(--muted)" }}>{icon}</span>
      <span style={{ fontSize: 12.5, fontWeight: 600 }}>{label}</span>
      <span className={on ? "live-dot" : "dot"} style={on ? { marginLeft: "auto" } : { marginLeft: "auto", background: "var(--amber)" }} />
    </div>
  );
}

function ProviderRow({ p }: { p: ProviderStatus }) {
  return (
    <div className="between" title={p.detail} style={{ padding: "9px 12px", borderRadius: 9, background: "var(--surface)", border: "1px solid var(--border)" }}>
      <span style={{ fontSize: 13, fontWeight: 550 }}>{p.name}</span>
      <Badge label={p.mode} cls={MODE_BADGE[p.mode] ?? "b-grey"} />
    </div>
  );
}

function LayerCard({ layer, providers, index }: { layer: Layer; providers: ProviderStatus[]; index: number }) {
  const meta = LAYER_META[layer];
  const live = providers.filter((p) => p.mode === "live").length;
  const color = `var(${meta.varName})`;
  return (
    <div className="card fade-in-up" style={{ padding: 0, borderTop: `2px solid ${color}`, animationDelay: `${index * 60}ms`, display: "flex", flexDirection: "column" }}>
      <div className="between" style={{ padding: "14px 16px 10px" }}>
        <div className="row" style={{ gap: 9 }}>
          <span aria-hidden style={{ color }}>{LAYER_ICON[layer]}</span>
          <h4 style={{ fontSize: 14 }}>{meta.label}</h4>
        </div>
        <span className="mono muted" style={{ fontSize: 11.5 }}>{live}/{providers.length}</span>
      </div>
      <div style={{ display: "grid", gap: 8, padding: "0 14px 15px" }}>
        {providers.map((p) => <ProviderRow key={p.key} p={p} />)}
      </div>
    </div>
  );
}

export function StackPanel({ status }: { status: SystemStatus }) {
  const layers: Layer[] = ["social", "seo", "ads", "content", "operations"];
  const core = status.core;
  return (
    <div className="grid" style={{ gap: 14 }}>
      <div className="card" style={{ padding: 20, borderTop: "2px solid var(--c1)" }}>
        <div className="between" style={{ marginBottom: 14 }}>
          <h3 className="card-title"><IconOrbit width={18} height={18} style={{ color: "var(--c2)" }} /> Core / Orchestration Layer</h3>
          <Badge label={core.claude.configured ? "live" : "mock"} cls={core.claude.configured ? "b-green" : "b-amber"} />
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
          <CoreNode icon={<IconOrbit width={16} height={16} />} label="Always-On Orchestration" on />
          <CoreNode icon={<IconCpu width={16} height={16} />} label={`Claude · ${core.claude.model.replace("claude-", "")}`} on={core.claude.configured} />
          <CoreNode icon={<IconDatabase width={16} height={16} />} label={`Vector Memory · ${status.core.memory.records}`} on />
          <CoreNode icon={<IconBolt width={16} height={16} />} label={`Task Queue · ${core.queue.backend}`} on />
          <CoreNode icon={<IconShare width={16} height={16} />} label={`Webhook Router · ${core.webhookRoutes.length}`} on />
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(215px, 1fr))", gap: 14 }}>
        {layers.map((l, i) => <LayerCard key={l} layer={l} providers={status.layers[l] ?? []} index={i} />)}
      </div>
    </div>
  );
}
