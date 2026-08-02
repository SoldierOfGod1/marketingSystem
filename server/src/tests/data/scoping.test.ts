/**
 * Tenant isolation.
 *
 * This is the suite that matters most in the whole codebase: it is what stands
 * between three businesses sharing one deployment and one business's customers
 * appearing in another's dashboard.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { businesses } from "../../data/repos/businesses.js";
import { contacts } from "../../data/repos/contacts.js";
import { reviews } from "../../data/repos/reviews.js";
import { drafts } from "../../data/repos/drafts.js";
import { campaigns } from "../../data/repos/campaigns.js";
import { events } from "../../data/repos/events.js";
import { resetTestDb } from "../helpers/testDb.js";
import { query, closePool } from "../../data/pg.js";
import type { Business } from "../../types.js";

/**
 * First row, or a clear failure. `rows[0]` is `T | undefined` under
 * noUncheckedIndexedAccess, and a bare `!` would turn an empty result into an
 * unreadable "cannot read property of undefined" instead of naming the problem.
 */
const first = <T>(rows: readonly T[]): T => {
  const row = rows[0];
  if (!row) throw new Error("expected at least one row, got none");
  return row;
};

const contact = (name: string) => ({
  name,
  email: null,
  phone: null,
  stage: "lead" as const,
  source: "google",
  tags: [] as string[],
});

describe("tenant scoping", () => {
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

  it("never returns another business's contacts", async () => {
    await contacts.upsert(alpha.id, contact("Alpha Person"));
    await contacts.upsert(beta.id, contact("Beta Person"));

    const alphaList = await contacts.list(alpha.id);
    expect(alphaList).toHaveLength(1);
    expect(first(alphaList).name).toBe("Alpha Person");

    const betaList = await contacts.list(beta.id);
    expect(betaList).toHaveLength(1);
    expect(first(betaList).name).toBe("Beta Person");
  });

  it("upsert updates in place without crossing businesses", async () => {
    const created = await contacts.upsert(alpha.id, contact("Original"));

    const updated = await contacts.upsert(alpha.id, {
      ...contact("Renamed"),
      id: created.id,
      stage: "customer",
      tags: ["vip"],
    });

    expect(updated.id).toBe(created.id);
    expect(updated.name).toBe("Renamed");
    expect(updated.stage).toBe("customer");
    expect(updated.tags).toEqual(["vip"]);
    expect(await contacts.list(alpha.id)).toHaveLength(1);
  });

  it("refuses to hijack another business's contact by guessing its id", async () => {
    const alphaContact = await contacts.upsert(alpha.id, contact("Alpha Person"));

    // Beta knows the id and tries to overwrite it. The conflict branch is
    // scoped by business_id, so nothing matches and this must throw.
    await expect(
      contacts.upsert(beta.id, { ...contact("Stolen"), id: alphaContact.id }),
    ).rejects.toThrow(/wrong business/i);

    const stillMine = await contacts.list(alpha.id);
    expect(first(stillMine).name).toBe("Alpha Person");
    expect(await contacts.list(beta.id)).toHaveLength(0);
  });

  it("will not mark another business's review as responded", async () => {
    const r = await reviews.add(alpha.id, {
      author: "Someone",
      rating: 5,
      text: "Great",
      platform: "google",
      respondedAt: null,
    });

    await reviews.markResponded(beta.id, r.id);
    expect(first(await reviews.list(alpha.id)).respondedAt).toBeNull();

    await reviews.markResponded(alpha.id, r.id);
    expect(first(await reviews.list(alpha.id)).respondedAt).not.toBeNull();
  });

  it("scopes drafts and campaigns, and keeps NUMERIC budgets exact", async () => {
    await drafts.add(alpha.id, {
      title: "T",
      body: "B",
      channel: "instagram",
      tags: [],
      source: "ai-writer",
    });
    await campaigns.add(alpha.id, {
      name: "C",
      platform: "meta-ads",
      objective: "REACH",
      dailyBudget: 25.5,
      status: "paused",
    });

    expect(await drafts.list(alpha.id)).toHaveLength(1);
    expect(await drafts.list(beta.id)).toHaveLength(0);

    const camps = await campaigns.list(alpha.id);
    expect(first(camps).dailyBudget).toBe(25.5);
    expect(await campaigns.list(beta.id)).toHaveLength(0);
  });

  it("scopes events and returns them newest first", async () => {
    await events.log(alpha.id, "social.publish", { ok: true });
    await events.log(alpha.id, "email.sent", { ok: false });
    await events.log(beta.id, "social.publish", { ok: true });

    const alphaEvents = await events.list(alpha.id, 10);
    expect(alphaEvents).toHaveLength(2);
    expect(first(alphaEvents).type).toBe("email.sent");
    expect(first(alphaEvents).data).toEqual({ ok: false });

    expect(await events.list(beta.id, 10)).toHaveLength(1);
  });

  it("cascades deletes so no orphan rows survive a removed business", async () => {
    await contacts.upsert(alpha.id, contact("Doomed"));
    await reviews.add(alpha.id, {
      author: "A", rating: 4, text: "ok", platform: "google", respondedAt: null,
    });
    await events.log(alpha.id, "test", {});

    await query("DELETE FROM businesses WHERE id = $1", [alpha.id]);

    for (const table of ["contacts", "reviews", "events"]) {
      const left = await query(`SELECT id FROM ${table} WHERE business_id = $1`, [alpha.id]);
      expect(left).toHaveLength(0);
    }
    // Beta is untouched.
    expect(await businesses.get(beta.id)).not.toBeNull();
  });

  it("rejects a row whose business does not exist", async () => {
    await expect(contacts.upsert("no-such-business", contact("Ghost"))).rejects.toThrow();
  });
});
