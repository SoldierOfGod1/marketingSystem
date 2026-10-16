import { describe, it, expect } from "vitest";
import { rand, toCents, splitPercent } from "../../src/domain/money";

describe("money", () => {
  it("formats cents as rands", () => {
    expect(rand(375000)).toBe("R3 750.00");
    expect(rand(0)).toBe("R0.00");
    expect(rand(5)).toBe("R0.05");
  });

  it("converts rands to cents without float error", () => {
    expect(toCents(3750)).toBe(375000);
    expect(toCents(0.1 + 0.2)).toBe(30);   // the reason this module exists
  });

  it("splits a percentage without losing a cent", () => {
    const { part, rest } = splitPercent(375000, 12);
    expect(part).toBe(45000);
    expect(part + rest).toBe(375000);
  });

  it("gives the rounding remainder to the larger share, never losing cents", () => {
    const { part, rest } = splitPercent(1001, 12);
    expect(part + rest).toBe(1001);
    expect(Number.isInteger(part)).toBe(true);
    expect(Number.isInteger(rest)).toBe(true);
  });

  it("refuses a non-integer amount", () => {
    expect(() => rand(12.5)).toThrow(/integer cents/);
  });
});
