/**
 * Turns a week's lesson plans into Short scripts, ready for video/make.mjs.
 *
 *     npx tsx src/cli/writeScripts.ts ../businesses/curiosity-chronicles/video/plans/week-2026-11-02.json
 *
 * Each plan is checked exactly as a plan from Toni's chat is, and the script
 * is written by the same builders, so a plan written by hand gets no shortcut.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { buildShort, LessonPlanSchema } from "../core/toni/lesson.js";
import { buildLong, LongPlanSchema } from "../core/toni/longform.js";
import { saveScript } from "../core/toni/studio.js";

const WeekSchema = z.object({
  items: z.array(z.object({
    slug: z.string(),
    publishAt: z.string().datetime(),
    plan: z.union([LongPlanSchema, LessonPlanSchema]),
  })).min(1),
});

const file = process.argv[2];
if (!file) throw new Error("usage: writeScripts.ts <plans.json>");
const week = WeekSchema.parse(JSON.parse(readFileSync(file, "utf8")));
for (const { slug, publishAt, plan } of week.items) {
  const script = plan.kind === "long" ? buildLong(plan, slug) : buildShort(plan, slug);
  saveScript(script);
  process.stdout.write(`${slug}  ${plan.kind}  ${script.segments.length} lines  → ${publishAt}\n`);
}
