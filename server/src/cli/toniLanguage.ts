/**
 * The week of 9 November in Afrikaans, Southern Sotho and isiZulu. Run daily
 * by server/scripts/toni-week.ps1 -Languages until every video is scheduled.
 *
 *     npx tsx --env-file=../.env src/cli/toniLanguage.ts 2026-11-09
 *
 * Safe to run again: each run translates, builds and uploads only what is
 * missing, and stops on a day's voice or upload limit. Zuri's lines are cached,
 * so a video rebuilt for its Gemini pictures uses no voice requests.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { businesses } from "../data/repos/businesses.js";
import { englishScript, LANGUAGES, languageTime, translateScript, uploadFrom, type LanguageCode } from "../core/toni/language.js";
import { buildStatus, postShort, saveScript, startBuild, VIDEO_DIR } from "../core/toni/studio.js";
import type { WeekItem } from "../core/toni/week.js";

const BUSINESS = "curiosity-chronicles";
const POLL_MS = 10_000;
const MIN_LEAD_MS = 15 * 60_000;
const LIMIT = /quota|limit/i;
const CODES = Object.keys(LANGUAGES) as LanguageCode[];

const say = (line: string): void => void process.stdout.write(`${new Date().toISOString()} ${line}\n`);
const items = (monday: string): WeekItem[] =>
  (JSON.parse(readFileSync(path.join(VIDEO_DIR, "plans", `week-${monday}.json`), "utf8")) as { items: WeekItem[] }).items;
const out = (slug: string, file: string): string => path.join(VIDEO_DIR, "out", slug, file);

/** A Gemini picture that arrived after the video was built. */
function newPicture(slug: string, basedOn: string): boolean {
  const built = statSync(out(slug, `${slug}.mp4`)).mtimeMs;
  const pictures = path.join(VIDEO_DIR, "pictures");
  return readdirSync(pictures).some((f) => f.startsWith(`${basedOn}-s`) && statSync(path.join(pictures, f)).mtimeMs > built);
}

async function buildToEnd(slug: string): Promise<void> {
  startBuild(slug);
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const status = buildStatus(slug);
    if (status?.state === "failed") throw new Error(status.error ?? "the build failed");
    if (status?.state === "done") break;
  }
  writeFileSync(out(slug, "built.txt"), new Date().toISOString());
}

async function produce(businessId: string, item: WeekItem, spare: WeekItem, code: LanguageCode, monday: string): Promise<void> {
  const english = englishScript(item, spare);
  const slug = `${english.slug}-${code}`;
  if (existsSync(out(slug, "posted.json"))) return;
  const scriptFile = path.join(VIDEO_DIR, "shorts", `${slug}.json`);
  if (!existsSync(scriptFile)) saveScript(await translateScript(english, code));
  if (!existsSync(out(slug, "built.txt")) || newPicture(slug, english.slug)) {
    say(`${slug}: building`);
    await buildToEnd(slug);
  }
  if (Date.now() < uploadFrom(monday)) { say(`${slug}: built, uploads start Saturday`); return; }
  const publishAt = languageTime(item.publishAt, code);
  if (publishAt.getTime() - Date.now() < MIN_LEAD_MS) { say(`${slug}: too late to schedule, skipped`); return; }
  const result = await postShort(businessId, slug, "public", publishAt);
  say(`${slug}: scheduled for ${publishAt.toISOString()} ${result.url}`);
}

async function main(): Promise<void> {
  const monday = process.argv[2];
  if (!monday) throw new Error("usage: toniLanguage.ts <monday>");
  const spare = items("2026-11-02").find((i) => i.plan.kind === "explainer");
  if (!spare) throw new Error("no explainer to show on phonics days");
  const business = await businesses.getBySlug(BUSINESS);
  if (!business) throw new Error(`no business "${BUSINESS}" in the database`);

  const errors: string[] = [];
  for (const item of items(monday)) {
    for (const code of CODES) {
      try {
        await produce(business.id, item, spare, code, monday);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        say(`FAILED ${item.slug} ${code}: ${reason}`);
        errors.push(reason);
        if (LIMIT.test(reason)) throw new Error("today's limit is used up; tomorrow's run carries on");
      }
    }
  }
  if (errors.length) throw new Error(`${errors.length} problem(s) this run; run again to retry`);
}

main().then(() => process.exit(0), (err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
