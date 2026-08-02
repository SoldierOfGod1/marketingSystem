import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { businesses } from "../../data/repos/businesses.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";

describe("businesses repository", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await closePool();
  });

  it("creates a business and reads it back by id and slug", async () => {
    const created = await businesses.create({ name: "Express BNB", slug: "expressbnb" });

    expect(created.id).toBeTruthy();
    expect(created.slug).toBe("expressbnb");
    expect(created.status).toBe("active");
    expect(created.timezone).toBe("UTC");
    expect(typeof created.createdAt).toBe("string");

    expect((await businesses.get(created.id))?.name).toBe("Express BNB");
    expect((await businesses.getBySlug("expressbnb"))?.id).toBe(created.id);
  });

  it("honours an explicit timezone", async () => {
    const b = await businesses.create({
      name: "Dripfontein",
      slug: "dripfontein",
      timezone: "Africa/Johannesburg",
    });
    expect(b.timezone).toBe("Africa/Johannesburg");
  });

  it("returns null for ids and slugs that do not exist", async () => {
    expect(await businesses.getBySlug("nope")).toBeNull();
    expect(await businesses.get("nope")).toBeNull();
  });

  it("rejects a duplicate slug", async () => {
    await businesses.create({ name: "First", slug: "dupe" });
    await expect(businesses.create({ name: "Second", slug: "dupe" })).rejects.toThrow();
  });

  it("rejects an invalid status at the database level", async () => {
    await expect(
      // Bypasses the TS union deliberately — the CHECK constraint is the real guard.
      businesses.create({ name: "Bad", slug: "bad", status: "deleted" as "active" }),
    ).rejects.toThrow();
  });

  it("lists businesses newest first", async () => {
    await businesses.create({ name: "One", slug: "one" });
    await businesses.create({ name: "Two", slug: "two" });
    await businesses.create({ name: "Three", slug: "three" });

    const all = await businesses.list();
    expect(all.map((b) => b.slug)).toEqual(["three", "two", "one"]);
  });
});
