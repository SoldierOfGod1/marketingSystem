/**
 * Zuri's news for kids: proposes the week's stories, waits for the owner's
 * yes, then builds and schedules the Sunday video.
 *
 *     npx tsx --env-file=../.env src/cli/toniNews.ts                 whichever step is due
 *     npx tsx --env-file=../.env src/cli/toniNews.ts --approve       approve, build, schedule
 *     ... toniNews.ts --approve --drop 2 --drop 4                    approve without stories 2 and 4
 *     ... toniNews.ts --sunday 2026-11-08                            that Sunday, not the next one due
 *
 * With no flags it does the right thing for where the week stands: no
 * proposal yet means fetch the feeds and propose; a proposal waiting means
 * print it again; an approved one means build and schedule. News never
 * publishes unapproved: the weekend task only ever gets as far as proposing.
 * Safe to run again at every step.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { businesses } from "../data/repos/businesses.js";
import { complete } from "../core/claude.js";
import {
  approvedStories, articleText, fetchCandidates, MIN_LEAD_MS, newsPublishAt, NewsProposalSchema,
  targetSunday, type NewsProposal, type NewsStoryPick,
} from "../core/toni/news.js";
import { buildNews, checkedStory, composeNews, selectStories, type NewsDeps } from "../core/toni/newsPlan.js";
import { buildStatus, postShort, saveScript, startBuild, VIDEO_DIR } from "../core/toni/studio.js";
import type { ExplainerPlan } from "../core/toni/explainer.js";

const BUSINESS = "curiosity-chronicles";
const PLANS = path.join(VIDEO_DIR, "plans");
const POLL_MS = 10_000;
const FEWEST_CANDIDATES = 8;
const FEWEST_STORIES = 3;

const say = (line: string): void => void process.stdout.write(`${new Date().toISOString()} ${line}\n`);
const proposalPath = (sunday: string): string => path.join(PLANS, `news-${sunday}.json`);
const slugFor = (sunday: string): string => `d${sunday}-kids-news`;
const builtMark = (slug: string): string => path.join(VIDEO_DIR, "out", slug, "built.txt");
const posted = (slug: string): boolean => existsSync(path.join(VIDEO_DIR, "out", slug, "posted.json"));

const deps: NewsDeps = { complete };

function readProposal(sunday: string): NewsProposal | null {
  const file = proposalPath(sunday);
  return existsSync(file) ? NewsProposalSchema.parse(JSON.parse(readFileSync(file, "utf8"))) : null;
}

function save(proposal: NewsProposal): void {
  writeFileSync(proposalPath(proposal.sunday), JSON.stringify(proposal, null, 1));
}

function show(proposal: NewsProposal): void {
  proposal.stories.forEach((s, i) => say(`  ${i + 1}. ${s.headline} — ${s.why} (${s.source})`));
  proposal.spares.forEach((s, i) => say(`  spare ${i + 1}: ${s.headline} — ${s.why} (${s.source})`));
}

async function propose(sunday: string, now: Date): Promise<NewsProposal> {
  say("reading the week's feeds");
  const { candidates, failures } = await fetchCandidates(now);
  failures.forEach((f) => say(`feed not read: ${f}`));
  if (candidates.length < FEWEST_CANDIDATES) {
    throw new Error(`only ${candidates.length} stories came back from the feeds — not enough to choose from`);
  }
  say(`${candidates.length} stories this week; choosing`);
  const { stories, spares } = await selectStories(candidates, deps);
  const proposal: NewsProposal = { sunday, proposedAt: now.toISOString(), stories, spares };
  save(proposal);
  return proposal;
}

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

/** Each story written and checked against its article; one that fails is dropped, not fatal. */
async function writeStories(stories: NewsStoryPick[]): Promise<ExplainerPlan[]> {
  const plans: ExplainerPlan[] = [];
  for (const story of stories) {
    try {
      say(`writing: ${story.headline}`);
      plans.push(await checkedStory(story, await articleText(story), deps));
    } catch (err) {
      say(`STORY DROPPED "${story.headline}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (plans.length < FEWEST_STORIES) throw new Error(`only ${plans.length} stories survived the check — need at least ${FEWEST_STORIES}`);
  return plans;
}

async function produce(proposal: NewsProposal, now: Date): Promise<void> {
  const slug = slugFor(proposal.sunday);
  const publishAt = newsPublishAt(proposal.sunday);
  if (Date.parse(publishAt) - now.getTime() < MIN_LEAD_MS) {
    say(`${slug}: too late to schedule for ${publishAt}, skipped`);
    return;
  }
  if (!existsSync(builtMark(slug))) {
    const plans = proposal.plans ?? (await writeStories(proposal.stories));
    if (!proposal.plans) save({ ...proposal, plans });
    saveScript(buildNews(composeNews(plans), slug));
    say(`${slug}: building`);
    await buildToEnd(slug);
  }
  const business = await businesses.getBySlug(BUSINESS);
  if (!business) throw new Error(`no business "${BUSINESS}" in the database`);
  const result = await postShort(business.id, slug, "public", new Date(publishAt));
  say(`${slug}: scheduled for ${publishAt} ${result.url}`);
}

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

function drops(): number[] {
  return process.argv.flatMap((a, i) => (a === "--drop" ? [Number(process.argv[i + 1])] : []));
}

async function main(): Promise<void> {
  mkdirSync(PLANS, { recursive: true });
  const now = new Date();
  const sunday = flag("--sunday") ?? targetSunday(now);
  const approve = process.argv.includes("--approve");

  if (posted(slugFor(sunday))) {
    say(`news for ${sunday}: already scheduled`);
    return;
  }

  let proposal = readProposal(sunday);
  if (approve) {
    if (!proposal) throw new Error(`nothing to approve — no proposal for ${sunday} yet; run without --approve first`);
    if (!proposal.approvedAt) {
      proposal = { ...proposal, stories: approvedStories(proposal, drops()), spares: [], approvedAt: now.toISOString() };
      save(proposal);
      say(`approved ${proposal.stories.length} stories for ${sunday}`);
    }
  }

  if (!proposal) {
    proposal = await propose(sunday, now);
    say(`proposed ${proposal.stories.length} stories for Sunday ${sunday}:`);
    show(proposal);
    say(`waiting for the owner: approve with --approve (drop one with --approve --drop N)`);
    return;
  }

  if (!proposal.approvedAt) {
    say(`news for ${sunday}: still waiting for the owner's approval. The proposal:`);
    show(proposal);
    say(`approve with --approve (drop one with --approve --drop N)`);
    return;
  }

  await produce(proposal, now);
}

main().then(() => process.exit(0), (err: unknown) => {
  // An AggregateError (a refused database connection, usually) has an empty message.
  const reason = err instanceof Error ? err.message || `${err.name}${err instanceof AggregateError && err.errors[0] instanceof Error ? `: ${err.errors[0].message}` : ""}` : String(err);
  process.stderr.write(`${reason}\n`);
  process.exit(1);
});
