/**
 * The Privacy Policy and Terms of Service TikTok (and later Meta and Google)
 * ask for before approving the posting app. Two plain static pages, written
 * from the settings below, so a change of contact address is one edit.
 *
 *     node legal/build.mjs      writes legal/out/privacy.html and terms.html
 *
 * Upload both files anywhere public; the review forms want their https links.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));

/* ---- the only things to change ---- */
const SITE = {
  name: 'Curiosity Chronicles',
  operator: 'Baptista Manuel',          // the responsible party under POPIA
  email: process.env.CC_CONTACT_EMAIL || 'batimanuel@gmail.com',
  country: 'South Africa',
  effective: '27 October 2026',
  youtube: 'https://www.youtube.com/@CuriosityChronicles_1',
};

if (SITE.email === 'CONTACT-EMAIL-NOT-SET') {
  console.warn('No contact email set. Run with CC_CONTACT_EMAIL=you@example.com before publishing.');
}

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — ${SITE.name}</title>
<meta name="description" content="${title} for ${SITE.name}.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@800&family=Nunito:wght@400;700;800&display=swap" rel="stylesheet">
<style>
  :root{--night:#1D2B53;--sunrise:#FF8C1A;--cream:#FFF6E5;--muted:#4a5778}
  *{box-sizing:border-box}
  body{margin:0;background:var(--cream);color:var(--night);font:17px/1.65 Nunito,system-ui,sans-serif}
  main{max-width:720px;margin:0 auto;padding:40px 16px 64px}
  header{display:flex;align-items:center;gap:14px;margin-bottom:28px}
  header a{color:inherit;text-decoration:none;font:800 24px/1 'Baloo 2',system-ui,sans-serif}
  header a span{color:var(--sunrise)}
  h1{font:800 40px/1.1 'Baloo 2',system-ui,sans-serif;margin:0 0 6px}
  h2{font:800 23px/1.2 'Baloo 2',system-ui,sans-serif;margin:34px 0 6px}
  .eff{color:var(--muted);margin:0 0 24px}
  a{color:var(--night)}
  ul{padding-left:22px}
  li{margin:4px 0}
  .box{background:#fff;border:2px solid #f0e2c4;border-radius:16px;padding:16px 20px}
  footer{margin-top:44px;color:var(--muted);font-size:15px}
  nav a{margin-right:16px}
</style>
</head>
<body><main>
<header><a href="${SITE.youtube}">Curiosity <span>Chronicles</span></a></header>
${body}
<footer><nav><a href="privacy.html">Privacy Policy</a><a href="terms.html">Terms of Service</a></nav>
<p>${SITE.name} · ${SITE.country} · <a href="mailto:${SITE.email}">${SITE.email}</a></p></footer>
</main></body></html>
`;

const privacy = page('Privacy Policy', `
<h1>Privacy Policy</h1>
<p class="eff">Effective ${SITE.effective}</p>

<div class="box"><p><strong>In short:</strong> ${SITE.name} makes short learning videos for
children. We do not collect information from the children, or anyone else, who watch them.
Our only software use of personal information is a private tool that connects our own
TikTok, YouTube and Instagram accounts so we can publish our own videos.</p></div>

<h2>Who we are</h2>
<p>${SITE.name} is run by ${SITE.operator} in ${SITE.country}, who is the responsible party
for any personal information described here under the Protection of Personal Information
Act, 2013 (POPIA). Contact: <a href="mailto:${SITE.email}">${SITE.email}</a>.</p>

<h2>Watching our videos</h2>
<p>You watch our videos on YouTube, TikTok or Instagram. Those platforms decide what they
collect, under their own privacy policies; we receive only the totals they show every
channel owner, such as how many times a video was viewed. We never receive the name,
contact details or location of any viewer.</p>

<h2>Children</h2>
<p>Our videos are made for children aged 6 to 11, to watch with a parent or teacher.
We do not knowingly collect personal information from children. On YouTube our videos are
marked "Made for kids", which switches off comments and personalised advertising. TikTok
and Instagram are for people aged 13 and over; there we speak to parents and teachers.
We never ask children to contact us, comment, or share anything about themselves, and we
never show a child in a video without written permission from a parent.</p>

<h2>Our publishing tool</h2>
<p>We use a private tool, not offered to the public, to publish our own videos to our own
accounts. When we connect an account (for example through TikTok Login Kit), the platform
gives the tool:</p>
<ul>
  <li>our account's basic profile (display name, profile picture and account ID);</li>
  <li>a list of our own published videos and their public statistics;</li>
  <li>permission to upload and publish videos to our own account.</li>
</ul>
<p>We use this only to publish our videos and to see how they perform. Access tokens are
stored encrypted, are used by nobody but us, and are never sold, shared or used for
advertising. We delete them when we disconnect an account, and you can revoke the
connection at any time in the platform's own settings.</p>

<h2>If you email us</h2>
<p>We use your email only to reply, keep it no longer than needed to deal with it, and
never add you to a mailing list.</p>

<h2>Your rights</h2>
<p>Under POPIA you may ask what personal information we hold about you, and ask us to
correct or delete it. Email <a href="mailto:${SITE.email}">${SITE.email}</a>. You may also
complain to the Information Regulator of South Africa (inforegulator.org.za).</p>

<h2>Changes</h2>
<p>If this policy changes, we will update this page and its effective date.</p>
`);

const terms = page('Terms of Service', `
<h1>Terms of Service</h1>
<p class="eff">Effective ${SITE.effective}</p>

<div class="box"><p><strong>In short:</strong> our videos are free learning material for
children to watch with an adult. Our publishing tool is private and used only by us.</p></div>

<h2>Who we are</h2>
<p>${SITE.name} is run by ${SITE.operator} in ${SITE.country}.
Contact: <a href="mailto:${SITE.email}">${SITE.email}</a>.</p>

<h2>Our videos</h2>
<ul>
  <li>Our videos are short lessons in maths, English and science for children aged 6 to 11.
      We check every fact before publishing, but they are a fun supplement to school, not a
      replacement for it.</li>
  <li>"Try it at home" activities use everyday, safe materials and are meant to be done
      with an adult present.</li>
  <li>You may watch and share our videos through the platforms' own share buttons. Teachers
      may play them in class. Please do not re-upload, edit or sell them.</li>
  <li>The ${SITE.name} name, Zuri the chameleon and our artwork belong to us.</li>
</ul>

<h2>Our publishing tool</h2>
<p>We use a private application to publish our own videos to our own TikTok, YouTube and
Instagram accounts through their official interfaces. It is not offered to, sold to or
used by anyone else, and has no public sign-up. We use it in line with each platform's
terms and developer policies.</p>

<h2>The platforms</h2>
<p>When you watch on YouTube, TikTok or Instagram, that platform's own terms apply to your
use of it.</p>

<h2>Liability</h2>
<p>Our videos are provided as they are, free of charge. To the extent the law allows, we
are not liable for any loss arising from watching them or doing their activities.</p>

<h2>Law</h2>
<p>These terms are governed by the laws of the Republic of South Africa.</p>

<h2>Changes</h2>
<p>If these terms change, we will update this page and its effective date.</p>
`);

const out = join(HERE, 'out');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'privacy.html'), privacy);
writeFileSync(join(out, 'terms.html'), terms);
console.log(`written: legal/out/privacy.html, legal/out/terms.html (contact: ${SITE.email})`);
