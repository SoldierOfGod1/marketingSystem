"use client";
import { useState } from "react";
import { api } from "../lib/api";
import { IconBolt } from "./icons";

type ActionType =
  | "generate-content" | "publish-social" | "launch-ad"
  | "send-email" | "send-sms" | "sync-reviews" | "generate-report";

const ACTIONS: { value: ActionType; label: string }[] = [
  { value: "generate-content", label: "Generate content (Claude)" },
  { value: "publish-social", label: "Social post (goes to approval queue)" },
  { value: "launch-ad", label: "Launch ad campaign" },
  { value: "send-email", label: "Send email (SendGrid)" },
  { value: "send-sms", label: "Send SMS (Twilio)" },
  { value: "sync-reviews", label: "Sync reviews" },
  { value: "generate-report", label: "Generate owner report" },
];

export function ActionComposer({ onDone }: { onDone: () => void }) {
  const [type, setType] = useState<ActionType>("generate-content");
  const [fields, setFields] = useState<Record<string, string>>({ topic: "Grand opening special", channel: "instagram" });
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const set = (k: string, v: string) => setFields((f) => ({ ...f, [k]: v }));

  async function submit() {
    setBusy(true);
    setFlash(null);
    try {
      const payload = buildPayload(type, fields);
      const r = await api.action(type, payload);
      // Run the queue immediately so the user sees the effect.
      await api.runNow();
      setFlash(!r.ok ? "Failed to queue" : type === "publish-social" ? "Added to your approval queue ✓" : "Queued and executed ✓");
      onDone();
    } catch {
      setFlash("Request failed");
    } finally {
      setBusy(false);
      setTimeout(() => setFlash(null), 4000);
    }
  }

  return (
    <div className="grid" style={{ gap: 12 }}>
      <div className="grid" style={{ gap: 6 }}>
        <label htmlFor="action-type">Action</label>
        <select id="action-type" value={type} onChange={(e) => setType(e.target.value as ActionType)}>
          {ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </div>

      {renderFields(type, fields, set)}

      <button className="btn btn-primary" onClick={submit} disabled={busy} style={{ justifyContent: "center" }}>
        {busy ? <IconBolt className="spin" /> : <IconBolt />}
        {busy ? "Running…" : "Run action"}
      </button>
      {flash && (
        <div aria-live="polite" style={{ fontSize: 13, textAlign: "center", color: flash.includes("✓") ? "var(--green)" : "var(--red)" }}>
          {flash}
        </div>
      )}
    </div>
  );
}

function Field({ label, k, val, set, placeholder }: { label: string; k: string; val: string; set: (k: string, v: string) => void; placeholder?: string; }) {
  return (
    <div className="grid" style={{ gap: 6 }}>
      <label htmlFor={`f-${k}`}>{label}</label>
      <input id={`f-${k}`} value={val ?? ""} placeholder={placeholder} onChange={(e) => set(k, e.target.value)} />
    </div>
  );
}

function Select({ label, k, val, set, options }: { label: string; k: string; val: string; set: (k: string, v: string) => void; options: string[]; }) {
  return (
    <div className="grid" style={{ gap: 6 }}>
      <label htmlFor={`f-${k}`}>{label}</label>
      <select id={`f-${k}`} value={val ?? options[0]} onChange={(e) => set(k, e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

function renderFields(type: ActionType, f: Record<string, string>, set: (k: string, v: string) => void) {
  switch (type) {
    case "generate-content":
      return (<>
        <Field label="Topic" k="topic" val={f.topic ?? ""} set={set} placeholder="Grand opening special" />
        <Select label="Channel" k="channel" val={f.channel ?? "instagram"} set={set} options={["instagram", "meta", "tiktok", "youtube", "wordpress", "email"]} />
      </>);
    case "publish-social":
      return (<>
        <Select label="Channel" k="channel" val={f.channel ?? "meta"} set={set} options={["meta", "instagram", "tiktok", "youtube", "buffer"]} />
        <Field label="Message" k="message" val={f.message ?? ""} set={set} placeholder="We're open Saturday 9–5!" />
      </>);
    case "launch-ad":
      return (<>
        <Select label="Platform" k="platform" val={f.platform ?? "meta-ads"} set={set} options={["meta-ads", "google-ads"]} />
        <Field label="Campaign name" k="name" val={f.name ?? ""} set={set} placeholder="Fall Promo" />
        <Field label="Daily budget ($)" k="dailyBudget" val={f.dailyBudget ?? "40"} set={set} placeholder="40" />
      </>);
    case "send-email":
      return (<>
        <Field label="To" k="to" val={f.to ?? ""} set={set} placeholder="customer@example.com" />
        <Field label="Subject" k="subject" val={f.subject ?? ""} set={set} placeholder="Your appointment" />
        <Field label="Message (HTML)" k="html" val={f.html ?? ""} set={set} placeholder="<p>See you soon!</p>" />
      </>);
    case "send-sms":
      return (<>
        <Field label="To" k="to" val={f.to ?? ""} set={set} placeholder="+14165550100" />
        <Field label="Message" k="body" val={f.body ?? ""} set={set} placeholder="Reminder: your appt is tomorrow" />
      </>);
    default:
      return <div className="dim" style={{ fontSize: 13 }}>No inputs needed — runs against current data.</div>;
  }
}

function buildPayload(type: ActionType, f: Record<string, string>): Record<string, unknown> {
  switch (type) {
    case "generate-content": return { topic: f.topic, channel: f.channel };
    case "publish-social": return { channel: f.channel, message: f.message };
    case "launch-ad": return { platform: f.platform, name: f.name, objective: "LEADS", dailyBudget: Number(f.dailyBudget) || 40 };
    case "send-email": return { to: f.to, subject: f.subject, html: f.html };
    case "send-sms": return { to: f.to, body: f.body };
    default: return {};
  }
}
