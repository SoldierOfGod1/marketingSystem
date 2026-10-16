import { describe, it, expect } from "vitest";
import { rand, toCents, splitPercent } from "../../src/domain/money";

describe("money", () => {
  it("formats cents as rands", () => {
    expect(rand(375000)).toBe("R3 750.00");
    expect(rand(0)).toBe("R0.00");
    expect(rand(5)).toBe("R0.05");
  });

  it("formats negatives with a leading minus sign", () => {
    expect(rand(-5)).toBe("-R0.05");
  });

  it("uses a space as the thousands separator at scale", () => {
    expect(rand(100000000)).toBe("R1 000 000.00");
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

  it("returns integer parts that sum to the input when rounding is needed", () => {
    const { part, rest } = splitPercent(1001, 12);
    expect(part + rest).toBe(1001);
    expect(Number.isInteger(part)).toBe(true);
    expect(Number.isInteger(rest)).toBe(true);
  });

  it("rounds a fractional part up and puts the rest on the other side", () => {
    // 1005 * 12% = 120.6, which rounds up to 121
    expect(splitPercent(1005, 12)).toEqual({ part: 121, rest: 884 });
  });

  it("pins where a tie lands: half a cent goes to part", () => {
    // 1 * 50% = 0.5, Math.round sends it up to 1
    expect(splitPercent(1, 50)).toEqual({ part: 1, rest: 0 });
  });

  it("refuses a non-integer amount", () => {
    expect(() => rand(12.5)).toThrow(/integer cents/);
  });

  it("refuses an unsafe integer amount", () => {
    expect(() => rand(2 ** 60)).toThrow(/integer cents/);
    expect(() => rand(1e300)).toThrow(/integer cents/);
  });

  it("refuses a conversion that is NaN", () => {
    expect(() => toCents(NaN)).toThrow(/safe integer cents/);
  });

  it("refuses a conversion that is Infinity", () => {
    expect(() => toCents(Infinity)).toThrow(/safe integer cents/);
  });

  it("refuses a conversion that overflows the safe integer range", () => {
    expect(() => toCents(1e300)).toThrow(/safe integer cents/);
  });

  it("refuses a NaN percent", () => {
    expect(() => splitPercent(1000, NaN)).toThrow(/percent.*NaN/);
  });

  it("refuses an Infinity percent", () => {
    expect(() => splitPercent(1000, Infinity)).toThrow(/percent.*Infinity/);
  });

  it("refuses a percent below 0", () => {
    expect(() => splitPercent(1000, -1)).toThrow(/percent.*-1/);
  });

  it("refuses a percent above 100", () => {
    expect(() => splitPercent(1000, 101)).toThrow(/percent.*101/);
  });

  it("accepts the boundaries 0 and 100", () => {
    expect(splitPercent(1000, 0)).toEqual({ part: 0, rest: 1000 });
    expect(splitPercent(1000, 100)).toEqual({ part: 1000, rest: 0 });
  });
});
