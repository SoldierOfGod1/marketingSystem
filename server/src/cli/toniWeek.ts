/**
 * Toni's weekly run: plans the coming week, builds each video, and schedules
 * it on YouTube. Run by the Windows task server/scripts/toni-week.ps1 sets up.
 *
 *     npx tsx --env-file=../.env src/cli/toniWeek.ts            plans, builds, schedules
 *     npx tsx --env-file=../.env src/cli/toniWeek.ts --plan     plans only
 *     ... toniWeek.ts --monday 2026-11-09                       that week, not the next one due
 *
 * Safe to run again: a planned day is not replanned, a built video is not
 * rebuilt, and a scheduled video is not uploaded twice. So a run stopped by a
 * voice quota or a reboot picks up where it left off.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { businesses } from "../data/repos/businesses.js";
import { LessonPlanSchema } from "../core/toni/lesson.js";
import { buildLong, LongPlanSchema } from "../core/toni/longform.js";
import { buildShort } from "../core/toni/lesson.js";
import { factCheck, planLesson } from "../core/toni/plan.js";
import { buildStatus, postShort, saveScript, startBuild, VIDEO_DIR } from "../core/toni/studio.js";
import { historyFrom, missingSlots, planWeek, targetMonday, weekFor, type WeekItem, type WeekPlan } from "../core/toni/week.js";

const BUSINESS = "curiosity-chronicles";
const PLANS = path.join(VIDEO_DIR, "plans");
const POLL_MS = 10_000;
const MIN_LEAD_MS = 15 * 60_000;

const WeekFile = z.object({
  about: z.string(),
  items: z.array(z.object({ slug: z.string(), publishAt: z.string().datetime(), plan: z.union([LongPlanSchema, LessonPlanSchema]) })),
});

const say = (line: string): void => void process.stdout.write(`${new Date().toISOString()} ${line}\n`);
const weekPath = (monday: string): string => path.join(PLANS, `week-${monday}.json`);
const readWeek = (file: string): WeekPlan => WeekFile.parse(JSON.parse(readFileSync(file, "utf8")));
const allWeeks = (): WeekPlan[] => readdirSync(PLANS).filter((f) => /^week-.*\.json$/.test(f)).map((f) => readWeek(path.join(PLANS, f)));

/** Marks a clean build: a failed ffmpeg can leave a part-written MP4 under the final name. */
const builtMark = (slug: string): string => path.join(VIDEO_DIR, "out", slug, "built.txt");
const posted = (slug: string): boolean => existsSync(path.join(VIDEO_DIR, "out", slug, "posted.json"));

async function buildToEnd(slug: string): Promise<void> {
  startBuild(slug);
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const status = buildStatus(slug);
    if (status?.state === "failed") throw new Error(status.error ?? "the build failed");
    if (status?.state === "done") break;
  }
  writeFileSync(builtMark(slug), new Date().toISOString());
}

async function produce(businessId: string, item: WeekItem): Promise<void> {
  const { slug, publishAt, plan } = item;
  if (posted(slug)) { say(`${slug}: already scheduled`); return; }
  if (Date.parse(publishAt) - Date.now() < MIN_LEAD_MS) { say(`${slug}: too late to schedule, skipped`); return; }
  saveScript(plan.kind === "long" ? buildLong(plan, slug) : buildShort(plan, slug));
  if (!existsSync(builtMark(slug))) {
    say(`${slug}: building`);
    await buildToEnd(slug);
  }
  const result = await postShort(businessId, slug, "public", new Date(publishAt));
  say(`${slug}: scheduled for ${publishAt} ${result.url}`);
}

async function main(): Promise<void> {
  mkdirSync(PLANS, { recursive: true });
  const now = new Date();
  const earliest = targetMonday(now, false);
  const finished = existsSync(weekPath(earliest)) && !missingSlots(earliest, readWeek(weekPath(earliest)), now).length;
  const asked = process.argv.includes("--monday") ? process.argv[process.argv.indexOf("--monday") + 1] : undefined;
  const monday = asked ?? (finished ? targetMonday(now, true) : earliest);

  const existing = existsSync(weekPath(monday)) ? readWeek(weekPath(monday)) : null;
  const slots = missingSlots(monday, existing, now);
  const history = historyFrom(allWeeks());
  const { items, failed } = await planWeek(slots, history, {
    plan: planLesson,
    check: factCheck,
  });
  failed.forEach((f) => say(`PLAN FAILED ${f.date}: ${f.reason}`));
  const week = weekFor(monday, existing, items);
  writeFileSync(weekPath(monday), JSON.stringify(week, null, 1));
  say(`week of ${monday}: ${week.items.length} of 5 planned`);
  if (process.argv.includes("--plan")) return;

  const business = await businesses.getBySlug(BUSINESS);
  if (!business) throw new Error(`no business "${BUSINESS}" in the database`);
  const errors: string[] = failed.map((f) => `${f.date}: ${f.reason}`);
  for (const item of week.items) {
    try {
      await produce(business.id, item);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      say(`FAILED ${item.slug}: ${reason}`);
      errors.push(`${item.slug}: ${reason}`);
    }
  }
  if (errors.length) throw new Error(`${errors.length} problem(s) this run; run again to retry`);
}

main().then(() => process.exit(0), (err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
