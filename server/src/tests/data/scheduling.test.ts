/**
 * Scheduled publishing.
 *
 * The owner approves once and names a time; the post goes out then, whether or
 * not anyone is at a screen. The risks this pins down are the ones that would
 * embarrass a live Page: a scheduled post going out the moment it is approved,
 * a due post being published twice by overlapping ticks, and one business's
 * scheduler reaching into another's queue.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { approvals } from "../../data/repos/approvals.js";
import { businesses } from "../../data/repos/businesses.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";

const MINUTE = 60_000;
let alphaId: string;
let betaId: string;

const future = (ms: number) => new Date(Date.now() + ms).toISOString();
const past = (ms: number) => new Date(Date.now() - ms).toISOString();

const post = (title: string) => ({
  kind: "social_post" as const,
  channel: "meta",
  payload: { title, message: title },
});

beforeEach(async () => {
  await resetTestDb();
  alphaId = (await businesses.create({ name: "Alpha", slug: "alpha" })).id;
  betaId = (await businesses.create({ name: "Beta", slug: "beta" })).id;
});

afterAll(async () => {
  await closePool();
});

describe("approving with a time", () => {
  it("records the schedule and leaves the post unpublished", async () => {
    const item = await approvals.add(alphaId, post("Ballito"));
    const when = future(60 * MINUTE);

    const result = await approvals.decide(alphaId, item.id, "approved", "owner", when);

    expect(result?.changed).toBe(true);
    expect(result?.approval.status).toBe("approved");
    expect(result?.approval.scheduledFor).toBe(new Date(when).toISOString());
    expect(result?.approval.publishedAt).toBeNull();
  });

  it("leaves scheduledFor null when the owner approves without a time", async () => {
    const item = await approvals.add(alphaId, post("Now"));
    const result = await approvals.decide(alphaId, item.id, "approved", "owner");
    expect(result?.approval.scheduledFor).toBeNull();
  });
});

describe("due()", () => {
  async function scheduled(businessId: string, title: string, when: string) {
    const item = await approvals.add(businessId, post(title));
    await approvals.decide(businessId, item.id, "approved", "owner", when);
    return item;
  }

  it("returns only approved posts whose time has arrived", async () => {
    const overdue = await scheduled(alphaId, "Overdue", past(5 * MINUTE));
    await scheduled(alphaId, "Later", future(60 * MINUTE));

    const due = await approvals.due(10);

    expect(due.map((d) => d.id)).toEqual([overdue.id]);
    expect(due[0]?.businessId).toBe(alphaId);
  });

  it("covers every business, so one owner's queue is not starved by another's", async () => {
    const a = await scheduled(alphaId, "Alpha due", past(2 * MINUTE));
    const b = await scheduled(betaId, "Beta due", past(MINUTE));

    const due = await approvals.due(10);

    expect(due.map((d) => d.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("ignores anything already published, rejected or still pending", async () => {
    const published = await scheduled(alphaId, "Gone out", past(MINUTE));
    await approvals.markPublished(alphaId, published.id, "fb_1");
    const pending = await approvals.add(alphaId, post("Untouched"));
    await approvals.decide(alphaId, pending.id, "rejected", "owner");

    expect(await approvals.due(10)).toEqual([]);
  });

  it("returns the earliest first, so a backlog goes out in the order it was meant to", async () => {
    const second = await scheduled(alphaId, "Second", past(MINUTE));
    const first = await scheduled(alphaId, "First", past(10 * MINUTE));

    expect((await approvals.due(10)).map((d) => d.id)).toEqual([first.id, second.id]);
  });
});

describe("unschedule()", () => {
  it("returns a scheduled post to the queue and clears the decision", async () => {
    const item = await approvals.add(alphaId, post("Changed my mind"));
    await approvals.decide(alphaId, item.id, "approved", "owner", future(60 * MINUTE));

    const result = await approvals.unschedule(alphaId, item.id);

    expect(result?.changed).toBe(true);
    expect(result?.approval.status).toBe("pending");
    expect(result?.approval.scheduledFor).toBeNull();
    expect(result?.approval.decidedAt).toBeNull();
    expect(await approvals.due(10)).toEqual([]);
  });

  it("will not touch a post that has already gone out", async () => {
    const item = await approvals.add(alphaId, post("Already live"));
    await approvals.decide(alphaId, item.id, "approved", "owner", past(MINUTE));
    await approvals.markPublished(alphaId, item.id, "fb_2");

    const result = await approvals.unschedule(alphaId, item.id);

    expect(result?.changed).toBe(false);
    expect(result?.approval.status).toBe("published");
  });

  it("cannot reach another business's post", async () => {
    const item = await approvals.add(alphaId, post("Alpha only"));
    await approvals.decide(alphaId, item.id, "approved", "owner", future(MINUTE));

    expect(await approvals.unschedule(betaId, item.id)).toBeNull();
  });
});
