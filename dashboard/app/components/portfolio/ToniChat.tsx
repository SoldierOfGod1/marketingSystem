"use client";
/**
 * Chat with Toni, who makes the Curiosity Chronicles Shorts.
 *
 * Type an idea → Toni plans it (Haiku) and shows the script → "Make the
 * video" builds it in 4K → watch it here → "Post to YouTube". Anything typed
 * while a plan is on the table changes that plan rather than starting over.
 *
 * Nothing posts without the button: the first Short's first build put the
 * answer on screen while Zuri was still counting, and this is where that is
 * caught.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Panel } from "../primitives";
import { api, type LessonPlan, type ToniBuild, type ToniScript } from "../../lib/api";

const POLL_MS = 3000;

type Message =
  | { id: number; from: "you"; text: string }
  | { id: number; from: "toni"; text: string; tone?: "error" }
  | { id: number; from: "toni"; plan: LessonPlan; script: ToniScript };

/** Omit that keeps each member of the union, so `say` accepts any message shape. */
type NewMessage = Message extends infer M ? (M extends Message ? Omit<M, "id"> : never) : never;

let nextId = 1;

function planSummary(plan: LessonPlan): string {
  if (plan.kind === "explainer") return `Science · explainer · ${plan.emoji} ${plan.question}`;
  if (plan.kind === "phonics") return `English · phonics · the letter ${plan.letter.toUpperCase()} and its sound`;
  const what = plan.container === "hen" ? "chickens" : `${plan.container}s`;
  return `Maths · ${plan.groups} ${what} × ${plan.per} ${plan.item} = ${plan.groups * plan.per} · ${plan.name}, ${plan.place}`;
}

export function ToniChat({ onPosted }: { onPosted: () => void }) {
  const [messages, setMessages] = useState<Message[]>([
    { id: 0, from: "toni", text: "Hi, I'm Toni. Tell me what today's Short should be about — maths, say \"oranges in baskets, count in fives\",, English, say \"the letter B and its sound\", or a science explainer, say \"why is the sky blue?\"." },
  ]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [plan, setPlan] = useState<LessonPlan | null>(null);
  const [build, setBuild] = useState<ToniBuild | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const say = useCallback((m: NewMessage) => setMessages((all) => [...all, { ...m, id: nextId++ } as Message]), []);
  // A block body on purpose: newer Chrome returns a Promise from
  // scrollIntoView, and React would try to call it as the effect's cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, build]);

  // Poll the build until it settles.
  useEffect(() => {
    if (build?.state !== "building") return;
    const t = setInterval(async () => {
      try {
        const next = await api.toni.status(build.slug);
        setBuild(next);
        if (next.state === "failed") say({ from: "toni", text: `The build stopped: ${next.error ?? "unknown reason"}`, tone: "error" });
      } catch { /* a missed poll is retried on the next tick */ }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [build, say]);

  async function sendIdea() {
    const idea = draft.trim();
    if (!idea || busy) return;
    setDraft("");
    say({ from: "you", text: idea });
    setBusy("Toni is planning…");
    try {
      const r = await api.toni.plan(idea, plan ?? undefined);
      setPlan(r.plan);
      setBuild(null);
      say({ from: "toni", plan: r.plan, script: r.script });
    } catch (err) {
      say({ from: "toni", text: err instanceof Error ? err.message : "Toni could not plan that", tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function makeVideo() {
    if (!plan || busy) return;
    setBusy("Starting the build…");
    try {
      const { slug } = await api.toni.build(plan);
      setBuild({ slug, state: "building", log: [], video: false, posted: null });
      say({ from: "toni", text: "Recording Zuri and drawing every frame in 4K. This takes a few minutes." });
    } catch (err) {
      say({ from: "toni", text: err instanceof Error ? err.message : "The build did not start", tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function post(when: "now" | "slot") {
    if (!build || busy) return;
    setBusy("Uploading to YouTube…");
    try {
      const posted = await api.toni.post(build.slug, when);
      setBuild({ ...build, posted });
      setPlan(null);
      const at = posted.publishAt
        ? new Date(posted.publishAt).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", weekday: "long", hour: "2-digit", minute: "2-digit" })
        : null;
      say({ from: "toni", text: at ? `Scheduled — YouTube makes it public ${at}: ${posted.url}` : `Posted: ${posted.url}` });
      onPosted();
    } catch (err) {
      say({ from: "toni", text: err instanceof Error ? err.message : "The upload failed", tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  const latestPlanId = [...messages].reverse().find((m) => "plan" in m)?.id;

  return (
    <Panel title="Toni · make today's Short" right={<span className="badge b-green">4K</span>}>
      <div style={{ display: "grid", gap: 10, maxHeight: 560, overflowY: "auto", paddingRight: 4 }}>
        {messages.map((m) => (
          <div key={m.id} style={{ justifySelf: m.from === "you" ? "end" : "start", maxWidth: "92%" }}>
            {"plan" in m ? (
              <div className="panel" style={{ padding: "12px 14px", fontSize: 13, lineHeight: 1.5 }}>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>{m.plan.title}</div>
                <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
                  {planSummary(m.plan)}
                </div>
                <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 3 }}>
                  {m.script.segments.map((s, i) => <li key={i}>{s.say}</li>)}
                </ol>
                {m.id === latestPlanId && !build && (
                  <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <button className="btn btn-primary" onClick={makeVideo} disabled={!!busy}>Make the video</button>
                    <span className="muted" style={{ fontSize: 12 }}>or type a change below</span>
                  </div>
                )}
              </div>
            ) : (
              <div
                className={m.from === "you" ? "badge b-green" : m.tone === "error" ? "badge b-red" : "panel"}
                style={{ display: "block", whiteSpace: "pre-wrap", padding: "9px 12px", borderRadius: 12, fontSize: 13, fontWeight: 500, lineHeight: 1.45, overflowWrap: "anywhere" }}
              >
                {m.text}
              </div>
            )}
          </div>
        ))}

        {build?.state === "building" && (
          <div className="muted" style={{ fontSize: 12.5 }}>Building… {build.log.at(-1) ?? ""}</div>
        )}
        {build?.video && build.state !== "failed" && (
          <div style={{ display: "grid", gap: 10, justifyItems: "start" }}>
            <video src={api.toni.videoUrl(build.slug)} controls playsInline style={{ height: 420, aspectRatio: "9 / 16", borderRadius: 14, background: "#000" }} />
            {build.posted ? (
              <a className="btn" href={build.posted.url} target="_blank" rel="noreferrer">Open on YouTube ↗</a>
            ) : (
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-primary" onClick={() => void post("slot")} disabled={!!busy}>Schedule for the next slot</button>
                <button className="btn" onClick={() => void post("now")} disabled={!!busy}>Post now</button>
                <span className="muted" style={{ fontSize: 12 }}>Slots: weekdays 15:30, weekends 09:00</span>
              </div>
            )}
          </div>
        )}
        {busy && <div className="muted" style={{ fontSize: 12.5 }}>{busy}</div>}
        <div ref={end} />
      </div>

      <form
        className="row"
        style={{ gap: 8, marginTop: 12 }}
        onSubmit={(e) => { e.preventDefault(); void sendIdea(); }}
      >
        <input
          className="input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={plan ? "Change it — \"make it eggs in nests\"" : "What should today's Short teach?"}
          maxLength={500}
          style={{ flex: 1, minWidth: 0, height: 38, padding: "0 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)" }}
        />
        <button className="btn btn-primary" type="submit" disabled={!!busy || !draft.trim()}>Send</button>
      </form>
    </Panel>
  );
}
