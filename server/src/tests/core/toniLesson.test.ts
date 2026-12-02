/**
 * Toni's lesson builder: a small plan in, a whole Short script out, with every
 * number on screen and in Zuri's mouth computed here rather than written by
 * the model.
 */
import { describe, it, expect } from "vitest";
import { buildShort, LessonPlanSchema, numberWord } from "../../core/toni/lesson.js";

const PLAN = {
  kind: "groups" as const,
  name: "Lerato",
  place: "at the market",
  item: "apple" as const,
  container: "plate" as const,
  groups: 4,
  per: 3,
  title: "How many apples on 4 plates? 🍎 | Maths for Kids",
  description: "Lerato has four plates of apples. Count in threes with Zuri!",
  tags: ["maths for kids", "counting in threes"],
};

describe("toni lesson builder", () => {
  it("spells numbers the way Zuri says them", () => {
    expect([numberWord(2), numberWord(12), numberWord(20), numberWord(21)]).toEqual(["two", "twelve", "twenty", "twenty-one"]);
  });

  it("builds a Short whose skip count and answer are computed, not written", () => {
    const s = buildShort(PLAN, "d2026-10-29-apple-4x3");
    const says = s.segments.map((x) => x.say);
    expect(says[0]).toBe("Can you count faster than Zuri? Lerato has four plates at the market, with three apples on each.");
    expect(says[3]).toBe("Let's count in threes: three... six... nine... twelve!");
    expect(says[4]).toBe("Twelve apples! Four groups of three is twelve. So, four times three equals twelve.");

    const counts = s.segments[3]!.frames;
    expect(counts.at(-1)).toMatchObject({ scene: "count", lit: 4, badges: ["3", "6", "9", "12"], total: "3 … 6 … 9 … 12" });
    expect(s.segments[4]!.frames[0]).toMatchObject({ scene: "answer", equation: "4 × 3 = 12", groups: 4, per: 3 });
    expect(s).toMatchObject({ slug: "d2026-10-29-apple-4x3", subject: "maths", madeForKids: true, title: PLAN.title });
  });

  it("keeps hens at two legs whatever the plan says", () => {
    const s = buildShort({ ...PLAN, item: "legs", container: "hen", per: 5, groups: 3 }, "x");
    expect(s.segments[4]!.frames[0]).toMatchObject({ equation: "3 × 2 = 6" });
    expect(s.segments[0]!.say).toBe("Can you count faster than Zuri? Lerato has three chickens at the market.");
  });

  it("asks a different question in the challenge than the one answered", () => {
    const s = buildShort(PLAN, "x");
    expect(s.segments[5]!.frames[0]).toMatchObject({ scene: "challenge", groups: 3 });
  });

  it("rejects plans the scenes cannot draw or a child should not count to", () => {
    expect(LessonPlanSchema.safeParse({ ...PLAN, groups: 6 }).success).toBe(false);
    expect(LessonPlanSchema.safeParse({ ...PLAN, per: 7 }).success).toBe(false);
    expect(LessonPlanSchema.safeParse({ ...PLAN, item: "spider" }).success).toBe(false);
    expect(LessonPlanSchema.safeParse({ ...PLAN, title: "a <b>" }).success).toBe(false);
    expect(LessonPlanSchema.safeParse(PLAN).success).toBe(true);
  });
});
