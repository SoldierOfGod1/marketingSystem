/**
 * When Toni's Shorts go live, South African time.
 *
 * Weekdays 15:30 (home from school), weekends 09:00. For Shorts the minute
 * matters far less than retention and replays — the feed tests each Short on
 * a small audience and widens it if they watch — so this is a consistent
 * default to compare days against, not a growth lever. Revisit it from
 * YouTube Studio's "When your viewers are on YouTube" after ~30 posts.
 */
const SAST_OFFSET_H = 2; // South Africa has no daylight saving.
const WEEKDAY = { h: 15, m: 30 };
const WEEKEND = { h: 9, m: 0 };
const MIN_LEAD_MS = 15 * 60_000;

export function nextSlot(now: Date = new Date()): Date {
  for (let day = 0; day < 8; day++) {
    // Midnight SAST of the candidate day, expressed in UTC.
    const local = new Date(now.getTime() + SAST_OFFSET_H * 3600_000);
    const y = local.getUTCFullYear(), mo = local.getUTCMonth(), d = local.getUTCDate() + day;
    const weekday = new Date(Date.UTC(y, mo, d)).getUTCDay();
    const { h, m } = weekday === 0 || weekday === 6 ? WEEKEND : WEEKDAY;
    const slot = new Date(Date.UTC(y, mo, d, h - SAST_OFFSET_H, m));
    if (slot.getTime() - now.getTime() >= MIN_LEAD_MS) return slot;
  }
  throw new Error("no posting slot in the next week");
}
