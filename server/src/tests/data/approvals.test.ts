/**
 * The approval state machine.
 *
 * Alongside tenant scoping, this is the suite the plan marks as needing to be
 * exhaustive — it is the gate between "the AI wrote something" and "a customer
 * read it". The cases that matter are not the happy path but the ones where a
 * human and a retrying worker touch the same row: double taps, a publish
 * callback arriving twice, an approve racing a reject.
 *
 * The 2am-Friday property, stated as a test: every item ends up either
 * published exactly once or sitting in the queue. Never both, never neither.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { approvals } from "../../data/repos/approvals.js";
import { businesses } from "../../data/repos/businesses.js";
import { resetTestDb } from "../helpers/testDb.js";
import { query, closePool } from "../../data/pg.js";
import type { Business } from "../../types.js";

/** First row, or a named failure rather than an undefined-property crash. */
const first = <T>(rows: readonly T[]): T => {
  const row = rows[0];
  if (!row) throw new Error("expected at least one row, got none");
  return row;
};

const post = (title: string, over: Partial<Parameters<typeof approvals.add>[1]> = {}) => ({
  kind: "social_post" as const,
  channel: "instagram",
  payload: { title, excerpt: "…" },
  urgent: false,
  ...over,
});

describe("approval state machine", () => {
  let alpha: Business;
  let beta: Business;

  beforeEach(async () => {
    await resetTestDb();
    alpha = await businesses.create({ name: "Alpha", slug: "alpha" });
    beta = await businesses.create({ name: "Beta", slug: "beta" });
  });

  afterAll(async () => {
    await closePool();
  });

  // ── Creation ──────────────────────────────────────────────────────────────

  it("new approvals start pending and undecided", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));

    expect(created.status).toBe("pending");
    expect(created.decidedAt).toBeNull();
    expect(created.decidedBy).toBeNull();
    expect(created.publishedAt).toBeNull();
    expect(created.externalRef).toBeNull();
    expect(created.failureReason).toBeNull();
    expect(created.payload).toEqual({ title: "Spring launch", excerpt: "…" });
  });

  // ── Tenant isolation ──────────────────────────────────────────────────────

  it("never returns another business's approvals", async () => {
    await approvals.add(alpha.id, post("Alpha post"));
    await approvals.add(beta.id, post("Beta post"));

    const alphaList = await approvals.list(alpha.id);
    expect(alphaList).toHaveLength(1);
    expect(first(alphaList).payload.title).toBe("Alpha post");
  });

  it("refuses to decide another business's approval even with the right id", async () => {
    const mine = await approvals.add(alpha.id, post("Alpha post"));

    // Beta guesses Alpha's id. The scope is part of the WHERE, so there is
    // nothing to guess your way into.
    const hijack = await approvals.decide(beta.id, mine.id, "approved", "beta-owner");
    expect(hijack).toBeNull();

    const untouched = await approvals.get(alpha.id, mine.id);
    expect(untouched?.status).toBe("pending");
  });

  it("returns null rather than throwing for an unknown id", async () => {
    expect(await approvals.get(alpha.id, "does-not-exist")).toBeNull();
    expect(await approvals.decide(alpha.id, "does-not-exist", "approved", "owner")).toBeNull();
  });

  // ── The decision ──────────────────────────────────────────────────────────

  it("approving stamps who decided and when", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));
    const result = await approvals.decide(alpha.id, created.id, "approved", "owner");

    expect(result?.changed).toBe(true);
    expect(result?.approval.status).toBe("approved");
    expect(result?.approval.decidedBy).toBe("owner");
    expect(result?.approval.decidedAt).not.toBeNull();
  });

  it("rejecting is terminal — it never publishes", async () => {
    const created = await approvals.add(alpha.id, post("Off-brand draft"));
    await approvals.decide(alpha.id, created.id, "rejected", "owner");

    const published = await approvals.markPublished(alpha.id, created.id, "ig_123");
    expect(published?.changed).toBe(false);
    expect(published?.approval.status).toBe("rejected");
    expect(published?.approval.externalRef).toBeNull();
  });

  it("double-approve is a no-op, not an error and not a second publish", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));

    const one = await approvals.decide(alpha.id, created.id, "approved", "owner");
    const two = await approvals.decide(alpha.id, created.id, "approved", "owner");

    expect(one?.changed).toBe(true);
    expect(two?.changed).toBe(false);
    // The second tap must not move the timestamp — that would look like a
    // fresh decision in the audit trail.
    expect(two?.approval.decidedAt).toBe(one?.approval.decidedAt);
  });

  it("approve then reject does not flip the decision", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));
    await approvals.decide(alpha.id, created.id, "approved", "owner");

    const flip = await approvals.decide(alpha.id, created.id, "rejected", "owner");
    expect(flip?.changed).toBe(false);
    expect(flip?.approval.status).toBe("approved");
  });

  it("two simultaneous approve taps produce exactly one decision", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));

    // The guard is in SQL, so this holds under real concurrency rather than
    // only when the taps happen to be sequential.
    const results = await Promise.all([
      approvals.decide(alpha.id, created.id, "approved", "owner"),
      approvals.decide(alpha.id, created.id, "approved", "owner"),
    ]);

    expect(results.filter((r) => r?.changed).length).toBe(1);
    expect(results.every((r) => r?.approval.status === "approved")).toBe(true);
  });

  // ── Publishing ────────────────────────────────────────────────────────────

  it("only an approved item can publish", async () => {
    const created = await approvals.add(alpha.id, post("Not yet yours"));

    const early = await approvals.markPublished(alpha.id, created.id, "ig_123");
    expect(early?.changed).toBe(false);
    expect(early?.approval.status).toBe("pending");
  });

  it("publishing records the external ref that makes rollback possible", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));
    await approvals.decide(alpha.id, created.id, "approved", "owner");

    const done = await approvals.markPublished(alpha.id, created.id, "ig_123");
    expect(done?.changed).toBe(true);
    expect(done?.approval.status).toBe("published");
    expect(done?.approval.externalRef).toBe("ig_123");
    expect(done?.approval.publishedAt).not.toBeNull();
  });

  it("a publish callback arriving twice does not republish", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));
    await approvals.decide(alpha.id, created.id, "approved", "owner");

    const one = await approvals.markPublished(alpha.id, created.id, "ig_123");
    const two = await approvals.markPublished(alpha.id, created.id, "ig_456");

    expect(one?.changed).toBe(true);
    expect(two?.changed).toBe(false);
    // Critically the ref must not be overwritten — rollback targets the first.
    expect(two?.approval.externalRef).toBe("ig_123");
  });

  // ── Failure and recovery ──────────────────────────────────────────────────

  it("a failed publish keeps the reason where the owner can read it", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));
    await approvals.decide(alpha.id, created.id, "approved", "owner");

    const failed = await approvals.markFailed(alpha.id, created.id, "WordPress credentials rejected");
    expect(failed?.changed).toBe(true);
    expect(failed?.approval.status).toBe("failed");
    expect(failed?.approval.failureReason).toBe("WordPress credentials rejected");
    // Still visible, never silently dropped.
    expect(await approvals.list(alpha.id, { status: "failed" })).toHaveLength(1);
  });

  it("approve → publish fails → retry → succeeds", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));
    await approvals.decide(alpha.id, created.id, "approved", "owner");
    await approvals.markFailed(alpha.id, created.id, "ECONNREFUSED");

    const requeued = await approvals.requeue(alpha.id, created.id);
    expect(requeued?.changed).toBe(true);
    expect(requeued?.approval.status).toBe("approved");
    // The old reason must not linger and re-alarm the owner.
    expect(requeued?.approval.failureReason).toBeNull();

    const done = await approvals.markPublished(alpha.id, created.id, "wp_77");
    expect(done?.approval.status).toBe("published");
  });

  it("a rejected media returns to the queue carrying its reason", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));
    await approvals.decide(alpha.id, created.id, "approved", "owner");

    const back = await approvals.revertToPending(alpha.id, created.id, "Image below 320px");
    expect(back?.changed).toBe(true);
    expect(back?.approval.status).toBe("pending");
    expect(back?.approval.failureReason).toBe("Image below 320px");
    // Undecided again — it needs a fresh tap, not the stale one.
    expect(back?.approval.decidedAt).toBeNull();
    expect(back?.approval.decidedBy).toBeNull();
  });

  it("a published item can never be requeued or reverted", async () => {
    const created = await approvals.add(alpha.id, post("Spring launch"));
    await approvals.decide(alpha.id, created.id, "approved", "owner");
    await approvals.markPublished(alpha.id, created.id, "ig_123");

    expect((await approvals.requeue(alpha.id, created.id))?.changed).toBe(false);
    expect((await approvals.revertToPending(alpha.id, created.id, "nope"))?.changed).toBe(false);
    expect((await approvals.get(alpha.id, created.id))?.status).toBe("published");
  });

  // ── Queue reads ───────────────────────────────────────────────────────────

  it("urgent items sort above newer ordinary ones", async () => {
    await approvals.add(alpha.id, post("Scheduled post"));
    await approvals.add(alpha.id, post("One-star review", { kind: "review_reply", urgent: true }));
    await approvals.add(alpha.id, post("Newer scheduled post"));

    const queue = await approvals.list(alpha.id, { status: "pending" });
    expect(first(queue).payload.title).toBe("One-star review");
  });

  it("filters by status and paginates", async () => {
    for (let i = 0; i < 5; i += 1) await approvals.add(alpha.id, post(`Post ${i}`));
    const all = await approvals.list(alpha.id);
    await approvals.decide(alpha.id, first(all).id, "approved", "owner");

    expect(await approvals.list(alpha.id, { status: "pending" })).toHaveLength(4);
    expect(await approvals.list(alpha.id, { status: "approved" })).toHaveLength(1);
    expect(await approvals.list(alpha.id, { limit: 2 })).toHaveLength(2);
    expect(await approvals.list(alpha.id, { limit: 2, offset: 4 })).toHaveLength(1);
  });

  it("counts pending per business without leaking any content across them", async () => {
    await approvals.add(alpha.id, post("A1"));
    await approvals.add(alpha.id, post("A2"));
    await approvals.add(beta.id, post("B1"));
    const betaRows = await approvals.list(beta.id);
    await approvals.decide(beta.id, first(betaRows).id, "approved", "owner");

    const counts = await approvals.pendingCounts();
    expect(counts[alpha.id]).toBe(2);
    // Decided, so no longer pending — and absent rather than reported as stale.
    expect(counts[beta.id] ?? 0).toBe(0);
  });

  // ── Cascade ───────────────────────────────────────────────────────────────

  it("deleting a business removes its queued approvals", async () => {
    await approvals.add(alpha.id, post("Spring launch"));
    await approvals.add(beta.id, post("Survives"));

    await query("DELETE FROM businesses WHERE id = $1", [alpha.id]);

    expect(await approvals.list(alpha.id)).toHaveLength(0);
    expect(await approvals.list(beta.id)).toHaveLength(1);
  });
});
