import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildLong, LongPlanSchema } from "../../core/toni/longform.js";
import { chapterLines, VIDEO_DIR } from "../../core/toni/studio.js";

const week = JSON.parse(readFileSync(path.join(VIDEO_DIR, "plans", "week-2026-11-02.json"), "utf8")) as {
  items: Array<{ plan: { kind: string } }>;
};
const plan = LongPlanSchema.parse(week.items.find((i) => i.plan.kind === "long")!.plan);

describe("Toni's long video", () => {
  it("is wide, one chapter and one voice part per question", () => {
    const script = buildLong(plan, "t-long");
    expect(script.format).toBe("wide");
    const chapters = script.segments.filter((s) => s.chapter).map((s) => s.chapter);
    expect(chapters).toEqual([...plan.questions.map((q) => q.question), "Your turn!"]);
    const parts = new Set(script.segments.map((s) => s.part));
    expect([...parts]).toEqual(plan.questions.map((_, i) => i + 1));
  });

  it("numbers the questions and keeps every step", () => {
    const script = buildLong(plan, "t-long");
    const asks = script.segments.flatMap((s) => s.frames).filter((f) => f.scene === "ask");
    expect(asks.map((f) => f.number)).toEqual([1, 2, 3, 4]);
    expect(script.segments[1]!.say).toMatch(/^Question number one!/);
    const explains = script.segments.flatMap((s) => s.frames).filter((f) => f.scene === "explain");
    expect(explains).toHaveLength(plan.questions.reduce((n, q) => n + q.steps.length, 0));
  });

  it("refuses fewer than three questions", () => {
    expect(LongPlanSchema.safeParse({ ...plan, questions: plan.questions.slice(0, 2) }).success).toBe(false);
  });
});

describe("chapterLines", () => {
  it("starts at 0:00 and folds in a chapter under ten seconds", () => {
    const lines = chapterLines([
      { at: 3.2, title: "Sky" }, { at: 61.4, title: "Too short" }, { at: 66, title: "Belly" }, { at: 130, title: "Zebras" },
    ]);
    expect(lines).toBe("0:00 Sky\n1:06 Belly\n2:10 Zebras");
  });

  it("gives nothing with fewer than three chapters", () => {
    expect(chapterLines([{ at: 0, title: "A" }, { at: 30, title: "B" }])).toBe("");
  });
});
