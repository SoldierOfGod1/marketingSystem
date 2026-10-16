// tests/domain/dates.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { nights, validateStay, eachNight, johannesburgToday, StayError, MAX_NIGHTS } from "../../src/domain/dates";

// These tests use fixed calendar dates. validateStay rejects a check-in before
// today, so the clock is pinned (Date only) to keep them from rotting.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-12-31T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("dates", () => {
  it("counts nights, not days", () => {
    expect(nights("2026-12-01", "2026-12-05")).toBe(4);
    expect(nights("2026-12-01", "2026-12-02")).toBe(1);
  });

  it("lists each night, excluding check-out day", () => {
    expect(eachNight("2026-12-01", "2026-12-04"))
      .toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
  });

  // Review Focus 4: a person must get a usable message, not a database error.
  it("rejects check-out on the same day as check-in", () => {
    expect(() => validateStay("2026-12-01", "2026-12-01"))
      .toThrow(StayError);
    expect(() => validateStay("2026-12-01", "2026-12-01"))
      .toThrow(/at least one night/);
  });

  it("rejects check-out before check-in", () => {
    expect(() => validateStay("2026-12-05", "2026-12-01")).toThrow(StayError);
  });

  it("rejects a malformed date", () => {
    expect(() => validateStay("5 December", "2026-12-09")).toThrow(/YYYY-MM-DD/);
  });

  it("counts nights correctly across a month boundary", () => {
    expect(nights("2026-12-29", "2027-01-02")).toBe(4);
  });

  it("counts nights correctly across a leap day", () => {
    expect(nights("2028-02-27", "2028-03-01")).toBe(3);
  });
});

// Regression: the regex accepts these shapes, and Date.parse silently rolls
// impossible days over (2026-02-30 becomes 2026-03-02), which would yield a
// plausible but wrong night count instead of an error.
describe("dates rejects impossible calendar dates", () => {
  it.each([
    ["2026-13-45", "2026-12-09"],
    ["2026-02-30", "2026-03-05"],
    ["2026-12-05", "2026-02-31"],
    ["2025-02-29", "2025-03-05"],
    ["2026-00-10", "2026-12-09"],
    ["2026-12-00", "2027-01-02"],
  ])("nights(%s, %s) throws StayError", (checkIn, checkOut) => {
    expect(() => nights(checkIn, checkOut)).toThrow(StayError);
  });

  it("eachNight throws on an impossible date instead of listing nights", () => {
    expect(() => eachNight("2026-02-28", "2026-02-30")).toThrow(StayError);
  });
});

// Review finding: without a ceiling, a public endpoint can ask eachNight() to
// enumerate millions of nights from one line of JSON. The boundary is derived
// from MAX_NIGHTS so these tests pin the limit, not a hand-counted date.
function plusNights(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

describe("dates caps a stay at MAX_NIGHTS", () => {
  const checkIn = "2026-01-01";

  it("accepts a stay of exactly MAX_NIGHTS", () => {
    const checkOut = plusNights(checkIn, MAX_NIGHTS);
    expect(nights(checkIn, checkOut)).toBe(MAX_NIGHTS);
    expect(() => validateStay(checkIn, checkOut)).not.toThrow();
  });

  it("rejects a stay of MAX_NIGHTS + 1 and names the limit", () => {
    const checkOut = plusNights(checkIn, MAX_NIGHTS + 1);
    expect(() => validateStay(checkIn, checkOut)).toThrow(StayError);
    expect(() => validateStay(checkIn, checkOut))
      .toThrow(`a stay cannot exceed ${MAX_NIGHTS} nights`);
  });

  it("eachNight over a MAX_NIGHTS stay returns exactly MAX_NIGHTS strings", () => {
    const nightsList = eachNight(checkIn, plusNights(checkIn, MAX_NIGHTS));
    expect(nightsList).toHaveLength(MAX_NIGHTS);
    expect(nightsList[0]).toBe(checkIn);
    expect(nightsList[MAX_NIGHTS - 1]).toBe(plusNights(checkIn, MAX_NIGHTS - 1));
  });

  it("eachNight over a MAX_NIGHTS + 1 stay throws instead of allocating", () => {
    expect(() => eachNight(checkIn, plusNights(checkIn, MAX_NIGHTS + 1)))
      .toThrow(StayError);
  });
});

describe("a stay may not start in the past", () => {
  const today = "2026-10-16";

  it("accepts a stay starting today", () => {
    expect(() => validateStay("2026-10-16", "2026-10-18", today)).not.toThrow();
  });

  it("refuses a stay that started yesterday, with a message a person can act on", () => {
    expect(() => validateStay("2026-10-15", "2026-10-18", today)).toThrow(StayError);
    expect(() => validateStay("2026-10-15", "2026-10-18", today)).toThrow(/in the past.*2026-10-16/);
  });

  it("refuses a stay far in the past", () => {
    expect(() => validateStay("2020-01-01", "2020-01-05", today)).toThrow(/in the past/);
  });

  it("applies through eachNight, which is what pricing uses", () => {
    expect(() => eachNight("2020-01-01", "2020-01-05")).toThrow(StayError);
  });

  // Johannesburg is UTC+2. At 22:30Z on the 16th it is 00:30 on the 17th there.
  it("defaults to the Johannesburg civil date, not the UTC date", () => {
    vi.setSystemTime(new Date("2026-10-16T22:30:00Z"));
    expect(johannesburgToday()).toBe("2026-10-17");
    expect(() => validateStay("2026-10-17", "2026-10-19")).not.toThrow();
    // Still the 16th in UTC, so a UTC default would wrongly accept this.
    expect(() => validateStay("2026-10-16", "2026-10-19")).toThrow(/in the past/);
  });

  it("accepts a stay starting on the Johannesburg today under the real clock", () => {
    vi.useRealTimers();
    const sastToday = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
    expect(johannesburgToday()).toBe(sastToday);
    expect(() => validateStay(sastToday, plusNights(sastToday, 2))).not.toThrow();
  });
});
