import { describe, it, expect, afterEach, vi } from "vitest";

async function load(value: string | undefined) {
  vi.resetModules();
  if (value !== undefined) vi.stubEnv("PAYOUT_WINDOW_DAYS", value);
  return import("../../src/domain/payout");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("PAYOUT_WINDOW_DAYS", () => {
  it("defaults to 2", async () => {
    expect((await load(undefined)).PAYOUT_WINDOW_DAYS).toBe(2);
  });

  it("accepts a positive whole number", async () => {
    expect((await load("5")).PAYOUT_WINDOW_DAYS).toBe(5);
  });

  it.each(["0", "-1", "1.5", "abc", ""])("rejects %j, naming the variable and the value", async (bad) => {
    await expect(load(bad)).rejects.toThrow(new RegExp(`PAYOUT_WINDOW_DAYS.*got "${bad}"`));
  });
});
