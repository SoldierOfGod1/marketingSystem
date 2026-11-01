/**
 * Posts one finished Curiosity Chronicles Short to the connected channel.
 *
 *     npx tsx --env-file=../.env src/cli/postShort.ts w1-mon-chickens            uploads, public
 *     npx tsx --env-file=../.env src/cli/postShort.ts w1-mon-chickens --private  uploads, private
 *     npx tsx --env-file=../.env src/cli/postShort.ts w1-mon-chickens --at 2026-11-02T13:30:00Z
 *                                                          uploads private; YouTube makes it public then
 *     npx tsx --env-file=../.env src/cli/postShort.ts --check                    grant check only
 *
 * The title, description, tags and kids' declaration come from the Short's
 * script file; the video from video/out/<slug>/<slug>.mp4. A Short that has
 * been posted once is recorded beside its MP4 and never posted twice.
 */
import { businesses } from "../data/repos/businesses.js";
import { youtubeContextFor } from "../providers/analytics/connection.js";
import { accessTokenFor } from "../providers/analytics/googleAuth.js";
import { channelOverview } from "../providers/social/youtubeChannel.js";
import { postShort } from "../core/toni/studio.js";

const BUSINESS = "curiosity-chronicles";
const UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";

const say = (line: string): void => void process.stdout.write(`${line}\n`);

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const business = await businesses.getBySlug(BUSINESS);
  if (!business) throw new Error(`no business "${BUSINESS}" in the database`);
  const ctx = await youtubeContextFor(business.id);
  if (!ctx) throw new Error("YouTube is not connected for Curiosity Chronicles — connect it from the dashboard");

  const channel = await channelOverview(ctx);
  const token = await accessTokenFor(ctx.refreshToken);
  const info = await (await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${token}`)).json() as { scope?: string };
  const canUpload = (info.scope ?? "").split(" ").includes(UPLOAD_SCOPE);
  say(`channel: ${channel.title} (${channel.videos} videos) — upload permission: ${canUpload ? "yes" : "NO"}`);
  if (!canUpload) throw new Error("the grant cannot upload — reconnect YouTube and tick every permission");
  if (args.includes("--check")) return;

  const at = args.includes("--at") ? new Date(args[args.indexOf("--at") + 1] ?? "") : undefined;
  if (at && (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 15 * 60_000)) {
    throw new Error("--at needs an ISO time at least 15 minutes from now");
  }
  const slug = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--at");
  if (!slug) throw new Error("usage: postShort.ts <short-slug> [--private] | --check");
  const privacy = args.includes("--private") ? "private" : "public";
  say(`uploading ${slug}.mp4 ${at ? `to go public at ${at.toISOString()}` : `as ${privacy}`}…`);
  const posted = await postShort(business.id, slug, privacy, at);
  say(`posted: ${posted.url}`);
}

main().then(() => process.exit(0), (err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
