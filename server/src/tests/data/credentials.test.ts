/**
 * The credential vault against a real database.
 *
 * The crypto suite proves the algorithm. This proves the storage around it:
 * that the ciphertext is what actually lands in Postgres, that one business
 * cannot read another's tokens, and that removing a credential really removes
 * the ability to use it rather than merely hiding it from a list.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { credentials } from "../../data/repos/credentials.js";
import { businesses } from "../../data/repos/businesses.js";
import { resetTestDb } from "../helpers/testDb.js";
import { query, closePool } from "../../data/pg.js";
import type { Business } from "../../types.js";

const TOKEN = "EAAG9ZBk-express-instagram-token";

describe("credential vault", () => {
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

  it("stores and reveals a secret", async () => {
    await credentials.put(alpha.id, "instagram", TOKEN);
    expect(await credentials.reveal(alpha.id, "instagram")).toBe(TOKEN);
  });

  it("what lands in the database is ciphertext, not the token", async () => {
    await credentials.put(alpha.id, "instagram", TOKEN);

    // Read the raw column, bypassing the repo entirely — this is the check
    // that matters if someone ever dumps the table.
    const rows = await query<{ ciphertext: Buffer }>(
      "SELECT ciphertext FROM credentials WHERE business_id = $1",
      [alpha.id],
    );
    const raw = rows[0]?.ciphertext;
    if (!raw) throw new Error("expected a stored credential");
    expect(raw.toString("utf8")).not.toContain("EAAG9ZBk");
    expect(raw.toString("utf8")).not.toBe(TOKEN);
  });

  it("never exposes a secret through the list the dashboard reads", async () => {
    await credentials.put(alpha.id, "instagram", TOKEN);

    const list = await credentials.list(alpha.id);
    expect(list).toHaveLength(1);
    expect(list[0]?.provider).toBe("instagram");
    // The whole serialised summary must not contain the token anywhere.
    expect(JSON.stringify(list)).not.toContain("EAAG9ZBk");
  });

  it("never returns another business's credential", async () => {
    await credentials.put(alpha.id, "instagram", TOKEN);

    expect(await credentials.reveal(beta.id, "instagram")).toBeNull();
    expect(await credentials.list(beta.id)).toHaveLength(0);
  });

  it("reports not-connected as null rather than throwing", async () => {
    expect(await credentials.reveal(alpha.id, "instagram")).toBeNull();
  });

  it("rotation replaces the secret and leaves no usable old one", async () => {
    await credentials.put(alpha.id, "instagram", TOKEN);
    const rotated = await credentials.put(alpha.id, "instagram", "new-token-after-rotation");

    expect(rotated.rotatedAt).not.toBeNull();
    expect(await credentials.reveal(alpha.id, "instagram")).toBe("new-token-after-rotation");

    // Exactly one row — an old ciphertext left behind is a live token for an
    // account the owner believes they rotated away from.
    const rows = await query("SELECT id FROM credentials WHERE business_id = $1 AND provider = $2", [
      alpha.id, "instagram",
    ]);
    expect(rows).toHaveLength(1);
  });

  it("two businesses can hold the same provider independently", async () => {
    await credentials.put(alpha.id, "instagram", "alpha-token");
    await credentials.put(beta.id, "instagram", "beta-token");

    expect(await credentials.reveal(alpha.id, "instagram")).toBe("alpha-token");
    expect(await credentials.reveal(beta.id, "instagram")).toBe("beta-token");
  });

  it("removing a credential removes the ability to use it", async () => {
    await credentials.put(alpha.id, "instagram", TOKEN);

    expect(await credentials.remove(alpha.id, "instagram")).toBe(true);
    expect(await credentials.reveal(alpha.id, "instagram")).toBeNull();
    // Removing again is honest about having done nothing.
    expect(await credentials.remove(alpha.id, "instagram")).toBe(false);
  });

  it("cannot remove another business's credential", async () => {
    await credentials.put(alpha.id, "instagram", TOKEN);

    expect(await credentials.remove(beta.id, "instagram")).toBe(false);
    expect(await credentials.reveal(alpha.id, "instagram")).toBe(TOKEN);
  });

  it("deleting a business takes its credentials with it", async () => {
    await credentials.put(alpha.id, "instagram", TOKEN);
    await query("DELETE FROM businesses WHERE id = $1", [alpha.id]);

    const left = await query("SELECT id FROM credentials WHERE business_id = $1", [alpha.id]);
    expect(left).toHaveLength(0);
  });
});
