import { johannesburgToday } from "../src/domain/dates";

/**
 * A YYYY-MM-DD this many days after today in Johannesburg. createHold refuses
 * a check-in in the past, so tests that go through it must not hardcode dates
 * or they stop passing the day those dates arrive.
 */
export function daysFromToday(days: number): string {
  return new Date(Date.parse(`${johannesburgToday()}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
