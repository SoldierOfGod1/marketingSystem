/**
 * Toni's posting slot: weekdays 15:30 and weekends 09:00, South African time
 * (UTC+2, no daylight saving), never less than 15 minutes away.
 */
import { describe, it, expect } from "vitest";
import { nextSlot } from "../../core/toni/slot.js";

// SAST is UTC+2: 15:30 SAST is 13:30Z, 09:00 SAST is 07:00Z.
describe("toni posting slot", () => {
  it("uses today's after-school slot on a weekday morning", () => {
    expect(nextSlot(new Date("2026-10-29T08:00:00Z")).toISOString()).toBe("2026-10-29T13:30:00.000Z"); // Thu
  });

  it("moves to the next slot when today's has passed or is too close", () => {
    expect(nextSlot(new Date("2026-10-29T13:20:00Z")).toISOString()).toBe("2026-10-30T13:30:00.000Z"); // Thu 15:20 → Fri
    expect(nextSlot(new Date("2026-10-30T16:00:00Z")).toISOString()).toBe("2026-10-31T07:00:00.000Z"); // Fri → Sat 09:00
  });

  it("uses the weekend morning slot on Saturday and Sunday", () => {
    expect(nextSlot(new Date("2026-10-31T05:00:00Z")).toISOString()).toBe("2026-10-31T07:00:00.000Z"); // Sat
    expect(nextSlot(new Date("2026-11-01T10:00:00Z")).toISOString()).toBe("2026-11-02T13:30:00.000Z"); // Sun after 09:00 → Mon
  });
});
