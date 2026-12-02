import { describe, expect, it } from "vitest";
import { buildExplainer, type ExplainerPlan } from "../../core/toni/explainer.js";
import { buildShort, type LessonPlan } from "../../core/toni/lesson.js";
import { englishScript, languageTime, scriptTexts, translateScript, uploadFrom, withTexts } from "../../core/toni/language.js";

const step = (n: number) => ({ say: `Step number ${n} of the answer.`, emoji: "🔵", caption: `Step ${n}` });
const PLAN: ExplainerPlan = {
  kind: "explainer", question: "Why do cats purr?", emoji: "🐱", hook: "Purr purr! Why do cats do that?",
  steps: [{ ...step(1), more: [{ emoji: "🌈", caption: "All the colours" }] }, step(2), step(3)],
  wow: step(4), recap: "Cats purr when they feel calm.",
  title: "Why Do Cats Purr? 🐱 | Science for Kids", description: "A friendly answer for parents and teachers.",
  tags: ["cats"],
};
const GROUPS: LessonPlan = {
  kind: "groups", name: "Sipho", place: "at the shop", item: "apple", container: "box", groups: 3, per: 4,
  title: "3 Boxes of 4 Apples | Maths for Kids", description: "A friendly maths Short.", tags: ["maths"],
};
const SCRIPT = buildExplainer(PLAN, "d2026-11-09-why-cats-purr");
const upper = async (_: string, prompt: string): Promise<string> =>
  JSON.stringify((JSON.parse(prompt) as string[]).map((t) => t.toUpperCase()));

describe("translating a script", () => {
  it("changes every word and nothing else", async () => {
    const out = await translateScript(SCRIPT, "af", upper);
    expect(scriptTexts(out)).toEqual(scriptTexts(SCRIPT).map((t) => t.toUpperCase()));
    expect(out.segments.flatMap((s) => s.frames.map((f) => f.emoji))).toEqual(SCRIPT.segments.flatMap((s) => s.frames.map((f) => f.emoji)));
    expect(out.segments.flatMap((s) => s.frames.map((f) => f.scene))).toEqual(SCRIPT.segments.flatMap((s) => s.frames.map((f) => f.scene)));
  });

  it("gets its own slug, shares the English pictures and carries its on-screen words", async () => {
    const out = await translateScript(SCRIPT, "zu", upper);
    expect(out).toMatchObject({ slug: `${SCRIPT.slug}-zu`, basedOn: SCRIPT.slug, language: "zu", madeForKids: true });
    expect(out.words).toHaveProperty("SCIENCE", "ISAYENSI");
  });

  it("covers the words in a maths Short, and leaves its numbers to the code", async () => {
    const maths = buildShort(GROUPS, "d2026-11-10-apple-3x4");
    const out = await translateScript(maths, "st", upper);
    const answer = out.segments.flatMap((s) => s.frames).find((f) => f.scene === "answer")!;
    expect(answer.line).toBe("12 APPLES!");
    expect(answer.equation).toBe("3 × 4 = 12");
  });

  it("sends a short reply back once with the reason", async () => {
    const prompts: string[] = [];
    const reply = async (s: string, p: string): Promise<string> => {
      prompts.push(p);
      return prompts.length === 1 ? "[\"too short\"]" : upper(s, p.split("\n\n")[0]!);
    };
    await translateScript(SCRIPT, "af", reply);
    expect(prompts[1]).toContain("exactly");
  });

  it("refuses to use a translation that never matches", async () => {
    await expect(translateScript(SCRIPT, "af", async () => "not json")).rejects.toThrow(/usable/);
  });

  it("keeps tags within YouTube's limit", async () => {
    const long = await translateScript(SCRIPT, "af", async (_, p) => JSON.stringify((JSON.parse(p) as string[]).map((t, i) => (i === 2 ? "x".repeat(50) : t))));
    expect(long.tags[0]!.length).toBeLessThanOrEqual(30);
  });

  it("puts texts back in the order it took them out", () => {
    expect(withTexts(SCRIPT, scriptTexts(SCRIPT))).toEqual(SCRIPT);
  });
});

describe("the week in other languages", () => {
  const phonics = { slug: "d2026-11-12-letter-c", publishAt: "2026-11-12T13:30:00.000Z", plan: { kind: "phonics", letter: "c", title: "Letter C Sound | Phonics", description: "A friendly phonics Short.", tags: [] } as LessonPlan };
  const spare = { slug: "d2026-11-02-why-cats-purr", publishAt: "2026-11-02T13:30:00.000Z", plan: PLAN };

  it("shows an explainer on a phonics day", () => {
    expect(englishScript(phonics, spare).slug).toBe("d2026-11-02-why-cats-purr");
    expect(englishScript(spare, phonics).subject).toBe("science");
  });

  it("publishes each language an hour apart after the English", () => {
    const at = (code: "af" | "st" | "zu") => languageTime("2026-11-09T13:30:00.000Z", code).toISOString();
    expect([at("af"), at("st"), at("zu")]).toEqual(["2026-11-09T14:30:00.000Z", "2026-11-09T15:30:00.000Z", "2026-11-09T16:30:00.000Z"]);
  });

  it("holds uploads until the Saturday before", () => {
    expect(new Date(uploadFrom("2026-11-09")).toISOString()).toBe("2026-11-07T00:00:00.000Z");
  });
});
