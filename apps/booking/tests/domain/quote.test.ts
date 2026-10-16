// tests/domain/quote.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { quote, assertAmountMatches, QuoteError } from "../../src/domain/quote";

const cottage = { baseRateCents: 85000, cleaningFeeCents: 35000, minNights: 1, maxGuests: 4 };

// These tests use fixed calendar dates. validateStay rejects a check-in before
// today, so the clock is pinned (Date only) to keep them from rotting.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-12-31T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("quote", () => {
  it("prices nights at the base rate plus the cleaning fee", () => {
    const q = quote(cottage, [], "2026-11-02", "2026-11-06", 2);
    expect(q.nights).toBe(4);
    expect(q.nightlyCents).toBe(340000);
    expect(q.feesCents).toBe(35000);
    expect(q.totalCents).toBe(375000);
  });

  it("uses a seasonal rate for nights it covers", () => {
    const december = [{ startsOn: "2026-12-01", endsOn: "2027-01-10", rateCents: 150000 }];
    const q = quote(cottage, december, "2026-12-20", "2026-12-23", 2);
    expect(q.nightlyCents).toBe(450000);
  });

  it("mixes seasonal and base rates across the boundary", () => {
    const december = [{ startsOn: "2026-12-01", endsOn: "2027-01-10", rateCents: 150000 }];
    // 29, 30 Nov at base; 1, 2 Dec at the season rate
    const q = quote(cottage, december, "2026-11-29", "2026-12-03", 2);
    expect(q.nightlyCents).toBe(85000 * 2 + 150000 * 2);
  });

  it("refuses more guests than the property takes", () => {
    expect(() => quote(cottage, [], "2026-11-02", "2026-11-06", 9))
      .toThrow(/takes up to 4/);
  });

  it("refuses a guest count that is not a whole number of at least one", () => {
    expect(() => quote(cottage, [], "2026-11-02", "2026-11-06", 0))
      .toThrow(QuoteError);
    expect(() => quote(cottage, [], "2026-11-02", "2026-11-06", 2.5))
      .toThrow(/whole people/);
  });

  it("refuses a stay shorter than the minimum", () => {
    const strict = { ...cottage, minNights: 3 };
    expect(() => quote(strict, [], "2026-11-02", "2026-11-04", 2))
      .toThrow(/at least 3 nights/);
  });

  it("applies a seasonal minimum stay over the property's own", () => {
    const december = [{ startsOn: "2026-12-01", endsOn: "2027-01-10", rateCents: 150000, minNights: 5 }];
    expect(() => quote(cottage, december, "2026-12-20", "2026-12-23", 2))
      .toThrow(/at least 5 nights/);
  });

  it("returns lines that add up to the total", () => {
    const q = quote(cottage, [], "2026-11-02", "2026-11-06", 2);
    expect(q.lines.reduce((s, l) => s + l.cents, 0)).toBe(q.totalCents);
  });
});

describe("amount tampering", () => {
  it("refuses a claimed total that is not the server's own", () => {
    const q = quote(cottage, [], "2026-11-02", "2026-11-06", 2);
    expect(() => assertAmountMatches(q, 100)).toThrow(/does not match/);
  });

  it("accepts the server's own total", () => {
    const q = quote(cottage, [], "2026-11-02", "2026-11-06", 2);
    expect(() => assertAmountMatches(q, q.totalCents)).not.toThrow();
  });
});
