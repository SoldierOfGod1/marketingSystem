/**
 * Toni's phonics lesson: the model picks only a letter, and every word,
 * picture and sound comes from the checked table.
 */
import { describe, it, expect } from "vitest";
import { buildShort, LessonPlanSchema } from "../../core/toni/lesson.js";
import { LETTERS } from "../../core/toni/phonics.js";

const PLAN = {
  kind: "phonics" as const,
  letter: "b",
  title: "The letter B and its sound! 🐝 | Phonics for Kids",
  description: "Learn the sound B makes. Learn something new every day with Zuri the chameleon.",
  tags: ["phonics", "letter b"],
};

describe("toni phonics lesson", () => {
  it("builds an English Short from the table, not from the model", () => {
    const s = buildShort(PLAN, "d2026-10-30-letter-b");
    const says = s.segments.map((x) => x.say);
    expect(s).toMatchObject({ subject: "english", madeForKids: true, title: PLAN.title });
    expect(s.voiceStyle).toMatch(/phonics sound/);
    expect(says[0]).toBe("Can you guess the sound B makes? Today's letter is B!");
    expect(says[2]).toBe("B says buh. Buh... buh... buh!");
    expect(says.slice(3, 6)).toEqual(["Buh... buh... ball!", "Buh... buh... banana!", "Buh... buh... bus!"]);
    expect(s.segments[2]!.frames[0]).toMatchObject({ scene: "sound", shown: "/b/" });
    expect(s.segments[3]!.frames[0]).toMatchObject({ scene: "word", word: "ball", emoji: "⚽" });
    expect(s.segments.at(-1)!.frames[0]).toMatchObject({ scene: "end" });
  });

  it("teaches x as the sound at the end of a word", () => {
    const s = buildShort({ ...PLAN, letter: "x" }, "x");
    expect(s.segments[3]!.say).toBe("Fox! Fox ends with ks.");
    expect(s.segments[2]!.frames[0]).toMatchObject({ shown: "/ks/" });
  });

  it("has three words for every letter, each starting with it (x: ending)", () => {
    expect(Object.keys(LETTERS)).toHaveLength(26);
    for (const [letter, { words, ends }] of Object.entries(LETTERS)) {
      expect(words).toHaveLength(3);
      for (const [word] of words) expect(ends ? word.endsWith(letter) : word.startsWith(letter)).toBe(true);
    }
  });

  it("accepts one letter only, in either case", () => {
    expect(LessonPlanSchema.safeParse({ ...PLAN, letter: "B" }).success).toBe(true);
    expect(LessonPlanSchema.safeParse({ ...PLAN, letter: "bb" }).success).toBe(false);
    expect(LessonPlanSchema.safeParse({ ...PLAN, letter: "1" }).success).toBe(false);
  });
});
