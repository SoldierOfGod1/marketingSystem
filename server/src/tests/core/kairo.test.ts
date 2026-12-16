/**
 * Kairo, the Grok orchestrator, run against a scripted mock model.
 *
 * What these prove, because they are the reasons it is safe to let a model
 * drive the dashboard:
 *   - its tool set has no way to publish, send, spend or delete
 *   - what it drafts lands as a PENDING approval, never published
 *   - it cannot reach another business's data
 *   - the draft cap, the per-run budget, one-run-per-business and cancel hold
 *   - every step is recorded, so the dashboard shows what it did
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import type { Business } from "../../types.js";

let resetTestDb: typeof import("../helpers/testDb.js").resetTestDb;
let businesses: typeof import("../../data/repos/businesses.js").businesses;
let agentRuns: typeof import("../../data/repos/agentRuns.js").agentRuns;
let db: typeof import("../../data/db.js").db;
let kairo: typeof import("../../core/kairo/kairo.js");
let tools: typeof import("../../core/kairo/tools.js");
let schedule: typeof import("../../core/kairo/schedule.js");

let alpha: Business;
let beta: Business;

type Usage = { input: number; output: number };
const usage = ({ input, output }: Usage = { input: 1000, output: 200 }) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});

let callId = 0;
const call = (toolName: string, input: unknown, u?: Usage) => ({
  content: [{ type: "tool-call", toolCallId: `c${++callId}`, toolName, input: JSON.stringify(input) }],
  finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage: usage(u), warnings: [],
});
const calls = (list: Array<[string, unknown]>) => ({
  content: list.map(([toolName, input]) => ({ type: "tool-call", toolCallId: `c${++callId}`, toolName, input: JSON.stringify(input) })),
  finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage: usage(), warnings: [],
});
const say = (text: string) => ({
  content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "stop" }, usage: usage(), warnings: [],
});
const script = (...steps: unknown[]) => new MockLanguageModelV4({ modelId: "grok-mock", doGenerate: steps as never });

const post = { channel: "meta", title: "Weekend special", message: "Book your weekend stay now and wake up to the sea." };
const noSpecialist = async () => "specialist answer";

beforeAll(async () => {
  ({ resetTestDb } = await import("../helpers/testDb.js"));
  ({ businesses } = await import("../../data/repos/businesses.js"));
  ({ agentRuns } = await import("../../data/repos/agentRuns.js"));
  ({ db } = await import("../../data/db.js"));
  kairo = await import("../../core/kairo/kairo.js");
  tools = await import("../../core/kairo/tools.js");
  schedule = await import("../../core/kairo/schedule.js");
});

beforeEach(async () => {
  await resetTestDb();
  alpha = await businesses.create({ name: "Alpha", slug: "alpha" });
  beta = await businesses.create({ name: "Beta", slug: "beta" });
});

afterAll(async () => {
  const { closePool } = await import("../../data/pg.js");
  await closePool();
});

describe("Kairo's tool set", () => {
  it("has nothing that publishes, sends, spends or deletes", () => {
    const names = Object.keys(tools.kairoTools({ business: { ...alpha, slug: "curiosity-chronicles" }, created: [] }));
    expect(names.sort()).toEqual([...tools.KAIRO_TOOL_NAMES].sort());
    for (const name of names) expect(name).not.toMatch(/publish|send|launch|spend|delete|decide|approve/);
  });

  it("only offers Toni's status to the channel Toni works for", () => {
    expect(Object.keys(tools.kairoTools({ business: alpha, created: [] }))).not.toContain("toni_status");
  });
});

describe("a run", () => {
  it("drafts a pending post, records every step and its cost, and publishes nothing", async () => {
    const model = script(
      call("list_approvals", {}),
      call("submit_social_post", post),
      say("Drafted one weekend post for your approval."),
    );
    const run = await kairo.startRun(alpha, "Plan this weekend", "owner", { model, askSpecialist: noSpecialist }, true);

    expect(run.status).toBe("succeeded");
    expect(run.summary).toBe("Drafted one weekend post for your approval.");
    expect(run.approvalIds).toHaveLength(1);
    expect(run.inputTokens).toBe(3000);
    expect(run.costUsd).toBeCloseTo(kairo.costOf(3000, 600), 6);

    const approval = await db.getApproval(alpha.id, run.approvalIds[0]!);
    expect(approval?.status).toBe("pending");
    expect(approval?.payload.message).toBe(post.message);

    const steps = await agentRuns.steps(run.id);
    expect(steps.map((s) => `${s.kind}:${s.name ?? ""}`)).toEqual([
      "tool_call:list_approvals", "tool_result:list_approvals",
      "tool_call:submit_social_post", "tool_result:submit_social_post",
      "text:",
    ]);

    const events = await db.listEvents(alpha.id);
    expect(events.some((e) => e.type === "social.publish")).toBe(false);
    expect(events.some((e) => e.type === "kairo.run")).toBe(true);
  });

  it("delegates to a specialist and hands them the business's name", async () => {
    const seen: string[] = [];
    const model = script(call("ask_specialist", { specialist: "nova", task: "Write a short weekend post." }), say("ok"));
    await kairo.startRun(alpha, "Ask Nova", "owner", {
      model, askSpecialist: async (system) => { seen.push(system); return "A post"; },
    }, true);
    expect(seen[0]).toContain("Nova");
    expect(seen[0]).toContain("Alpha");
  });

  it("cannot reply to another business's review", async () => {
    const theirs = await db.addReview(beta.id, { author: "Sam", rating: 1, text: "Cold room", platform: "google", respondedAt: null });
    const model = script(call("draft_review_reply", { reviewId: theirs.id, reply: "So sorry about the cold room, Sam." }), say("done"));
    const run = await kairo.startRun(alpha, "Answer reviews", "owner", { model }, true);

    expect(run.approvalIds).toHaveLength(0);
    expect(await db.listApprovals(alpha.id)).toHaveLength(0);
    expect(await db.listApprovals(beta.id)).toHaveLength(0);
    const steps = await agentRuns.steps(run.id);
    expect(steps.some((s) => s.kind === "error" && s.name === "draft_review_reply")).toBe(true);
  });

  it("drafts a reply to its own review as an urgent pending item", async () => {
    const mine = await db.addReview(alpha.id, { author: "Lee", rating: 2, text: "Noisy", platform: "google", respondedAt: null });
    const model = script(call("draft_review_reply", { reviewId: mine.id, reply: "Thank you Lee, we have fixed the window seals." }), say("done"));
    const run = await kairo.startRun(alpha, "Answer reviews", "owner", { model }, true);
    const approval = await db.getApproval(alpha.id, run.approvalIds[0]!);
    expect(approval).toMatchObject({ kind: "review_reply", status: "pending", urgent: true });
  });

  it("stops drafting at the cap", async () => {
    const eleven = Array.from({ length: tools.MAX_DRAFTS + 1 }, (_, i): [string, unknown] =>
      ["submit_social_post", { ...post, title: `Post ${i}` }]);
    const run = await kairo.startRun(alpha, "Flood the queue", "owner", { model: script(calls(eleven), say("done")) }, true);
    expect(await db.listApprovals(alpha.id)).toHaveLength(tools.MAX_DRAFTS);
    expect(run.approvalIds).toHaveLength(tools.MAX_DRAFTS);
  });

  it("stops at the per-run budget", async () => {
    const model = script(
      call("list_approvals", {}, { input: 10_000, output: 100_000 }), // $0.62 > $0.50
      call("list_approvals", {}),
      say("never reached"),
    );
    const run = await kairo.startRun(alpha, "Spend", "owner", { model }, true);
    expect(run.status).toBe("succeeded");
    expect(run.summary).toContain("per-run budget");
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("records a model failure as a failed run", async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => { throw new Error("grok is down"); } });
    const run = await kairo.startRun(alpha, "Anything", "owner", { model }, true);
    expect(run.status).toBe("failed");
    expect(run.error).toContain("grok is down");
  });

  it("allows one run at a time per business, but runs businesses side by side", async () => {
    await agentRuns.start(alpha.id, "already going", "owner", "grok-mock");
    await expect(kairo.startRun(alpha, "second", "owner", { model: script(say("x")) })).rejects.toBeInstanceOf(kairo.KairoBusyError);
    const other = await kairo.startRun(beta, "fine", "owner", { model: script(say("ok")) }, true);
    expect(other.status).toBe("succeeded");
  });

  it("can be cancelled, and the cancel is not overwritten", async () => {
    const run = await agentRuns.start(alpha.id, "long job", "owner", "grok-mock");
    const cancelled = await kairo.cancelRun(alpha.id, run!.id);
    expect(cancelled?.status).toBe("cancelled");
    expect(await agentRuns.finish(run!.id, "succeeded", "late", null)).toBe(false);
    expect((await agentRuns.get(alpha.id, run!.id))?.status).toBe("cancelled");
  });

  it("marks runs cut off by a restart as failed", async () => {
    await agentRuns.start(alpha.id, "interrupted", "owner", "grok-mock");
    expect(await agentRuns.failOrphans()).toBe(1);
    const run = (await agentRuns.list(alpha.id))[0]!;
    expect(run.status).toBe("failed");
  });

  it("does not show one business's runs to another", async () => {
    await kairo.startRun(alpha, "mine", "owner", { model: script(say("ok")) }, true);
    expect(await agentRuns.list(beta.id)).toHaveLength(0);
    expect(await agentRuns.get(beta.id, (await agentRuns.list(alpha.id))[0]!.id)).toBeNull();
  });
});

describe("the daily brief schedule", () => {
  it("is due when never run or older than the interval, and off at 0 hours", () => {
    const now = new Date("2026-12-15T10:00:00Z");
    expect(schedule.due(null, now, 24)).toBe(true);
    expect(schedule.due(new Date("2026-12-14T09:00:00Z"), now, 24)).toBe(true);
    expect(schedule.due(new Date("2026-12-15T09:00:00Z"), now, 24)).toBe(false);
    expect(schedule.due(null, now, 0)).toBe(false);
  });

  it("briefs each active business once, then not again until due", async () => {
    let n = 0;
    const deps = { model: new MockLanguageModelV4({ doGenerate: async () => { n++; return say(`brief ${n}`) as never; } }) };
    const now = new Date();
    expect(await schedule.briefDueBusinesses(now, deps)).toBe(2);
    expect(await schedule.briefDueBusinesses(now, deps)).toBe(0);
    const run = (await agentRuns.list(alpha.id))[0]!;
    expect(run.trigger).toBe("schedule");
  });
});
