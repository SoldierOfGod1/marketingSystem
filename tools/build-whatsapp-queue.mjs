/**
 * Turns prospects-verified.csv into a tap-to-send WhatsApp queue.
 *
 *   node tools/build-whatsapp-queue.mjs
 *
 * Output: whatsapp-queue.html — open it, tap a row, WhatsApp opens with the
 * message already written. Read it, send it, tick it off.
 *
 * Nothing sends automatically and nothing should. WhatsApp bans numbers that
 * behave like software, and losing the number costs more than these leads are
 * worth. This only saves the typing.
 *
 * Every message carries the sender's name and an opt-out, because POPIA s69
 * treats a WhatsApp exactly like an email: one unsolicited approach, and the
 * recipient must be able to stop it.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const SENDER = "Baptista, NovaVida";
const SITE = "novavidabusinesssolutions.co.za";
const OPTOUT = "Reply STOP and I won't message again.";

/** kind -> [demo path, the opening line]. The opener is a customer's complaint,
 *  not a pitch — it is the only part that earns a reply. */
const SCRIPTS = {
  restaurant: ["demo/restaurant/", (n) => `I went looking for your menu online last night and couldn't find one anywhere.`],
  fast_food:  ["demo/restaurant/", (n) => `I went looking for your menu online last night and couldn't find one anywhere.`],
  cafe:       ["demo/restaurant/", (n) => `I looked you up online this morning and couldn't find your hours or what you serve.`],
  pub:        ["demo/restaurant/", (n) => `I went looking for your menu and specials online and couldn't find either.`],
  butcher:    ["demo/restaurant/", (n) => `Do you take braai and Christmas orders? I went looking online to place one and there was nowhere to look.`],
  hairdresser:["demo/salon/",      (n) => `Someone asked me where to get their hair done nearby and I couldn't send them anything for you — no prices, no pictures, no booking.`],
  beauty:     ["demo/salon/",      (n) => `I looked you up online and couldn't find prices or a way to book.`],
  veterinary: ["demo/guesthouse/", (n) => `I looked for your clinic online this week. There's a phone number on a directory and not much else.`],
  doctors:    ["demo/guesthouse/", (n) => `I looked for your practice online and couldn't find your hours or how to book.`],
  dentist:    ["demo/guesthouse/", (n) => `I looked for your practice online and couldn't find your hours or how to book.`],
  kindergarten:["demo/guesthouse/",(n) => `A parent looking for a crèche in your area can't find anything about you online — no photos, no fees, no way to book a visit.`],
  childcare:  ["demo/guesthouse/", (n) => `A parent looking for childcare in your area can't find anything about you online.`],
  guest_house:["demo/guesthouse/", (n) => `I went looking for your rooms and rates online and couldn't find them.`],
  laundry:    ["demo/salon/",      (n) => `I looked you up online for prices and turnaround time and couldn't find either.`],
  car_repair: ["demo/plumber/",    (n) => `I looked you up online to ask about a quote and there was nothing to look at.`],
  tyres:      ["demo/plumber/",    (n) => `I looked you up online for prices and opening hours and couldn't find them.`],
};

const file = existsSync("prospects-verified.csv") ? "prospects-verified.csv" : null;
if (!file) { console.error("prospects-verified.csv not found — run the finder and verifier first."); process.exit(1); }

const rows = readFileSync(file, "utf8").trim().split("\n").slice(1).map((l) => {
  const m = [...l.matchAll(/"((?:[^"]|"")*)"/g)].map((x) => x[1].replace(/""/g, '"'));
  return { name: m[0], kind: m[1], area: m[2], phone: m[3], street: m[4] };
});

/** wa.me wants bare international digits. A landline cannot receive WhatsApp. */
const waNumber = (p) => {
  const d = String(p).replace(/\D/g, "").replace(/^0/, "27");
  return /^27\d{9}$/.test(d) ? d : null;
};
const isMobile = (d) => /^27(6\d|7[1-9]|8[1-4])/.test(d);

const queue = [];
let noScript = 0, landline = 0, badNumber = 0;

for (const r of rows) {
  const script = SCRIPTS[r.kind];
  if (!script) { noScript += 1; continue; }
  const d = waNumber(r.phone);
  if (!d) { badNumber += 1; continue; }
  const mobile = isMobile(d);
  if (!mobile) landline += 1;
  const [demo, opener] = script;
  const msg =
    `Hi — ${opener(r.name)}\n\n` +
    `Built this so you can see what it looks like on a phone: ${SITE}/${demo}\n\n` +
    `R3 500 once-off, live in 10 working days. You'd own it.\n\n` +
    `Worth a chat? — ${SENDER}. ${OPTOUT}`;
  queue.push({ ...r, wa: d, mobile, msg, link: `https://wa.me/${d}?text=${encodeURIComponent(msg)}` });
}

queue.sort((a, b) => Number(b.mobile) - Number(a.mobile) || a.area.localeCompare(b.area));

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WhatsApp queue — ${queue.length} prospects</title>
<style>
:root{--ink:#0b1224;--line:#e3e7ee;--green:#10b981;--muted:#64748b}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,sans-serif;
  background:#f7f9fc;color:var(--ink);line-height:1.5}
header{background:var(--ink);color:#fff;padding:18px 20px}
h1{margin:0;font-size:19px}header p{margin:6px 0 0;color:#a9bad2;font-size:13.5px}
.wrap{max-width:820px;margin:0 auto;padding:16px 20px 60px}
.rule{background:#fff8e6;border:1px solid #f0d99b;border-radius:10px;padding:14px 16px;
  margin:16px 0;font-size:14px}
.rule b{display:block;margin-bottom:4px}
.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:12px}
.card.done{opacity:.45}
.top{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.nm{font-weight:700;font-size:16px}
.meta{color:var(--muted);font-size:13px;margin-top:2px}
.tag{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;
  padding:4px 9px;border-radius:999px;background:#e8f7f1;color:#047857;white-space:nowrap}
.tag.land{background:#fdeceb;color:#b91c1c}
pre{white-space:pre-wrap;background:#f4f6fa;border:1px solid var(--line);border-radius:9px;
  padding:12px;font-size:13.5px;font-family:inherit;margin:12px 0}
.acts{display:flex;gap:10px;flex-wrap:wrap}
a.btn,button{display:inline-flex;align-items:center;justify-content:center;min-height:44px;
  padding:11px 18px;border-radius:9px;font-size:14.5px;font-weight:600;text-decoration:none;
  border:1px solid var(--line);background:#fff;color:var(--ink);cursor:pointer;font-family:inherit}
a.send{background:var(--green);color:#04231a;border-color:var(--green)}
</style></head><body>
<header><h1>WhatsApp queue — ${queue.length} prospects</h1>
<p>Tap Send, read it, send it, then tick it off. Ten a day, weekdays, 09:00–17:00.</p></header>
<div class="wrap">
<div class="rule"><b>One message per business, ever.</b>
POPIA s69 covers WhatsApp the same as email. No follow-ups unless they reply —
a reply is consent. Never send more than about ten a day: WhatsApp bans numbers
that behave like software.</div>
${queue.map((q, i) => `
<div class="card" id="c${i}">
  <div class="top">
    <div><div class="nm">${esc(q.name)}</div>
      <div class="meta">${esc(q.kind)} · ${esc(q.area)} · ${esc(q.phone)}</div></div>
    <span class="tag ${q.mobile ? "" : "land"}">${q.mobile ? "mobile" : "landline — may not work"}</span>
  </div>
  <pre>${esc(q.msg)}</pre>
  <div class="acts">
    <a class="btn send" href="${esc(q.link)}" target="_blank" rel="noopener">Send on WhatsApp</a>
    <button onclick="document.getElementById('c${i}').classList.toggle('done')">Mark done</button>
  </div>
</div>`).join("")}
</div></body></html>`;

writeFileSync("whatsapp-queue.html", html, "utf8");

console.log(`${queue.length} messages queued -> whatsapp-queue.html`);
console.log(`  ${queue.filter((q) => q.mobile).length} mobile numbers (WhatsApp will work)`);
console.log(`  ${landline} landlines (listed last — WhatsApp probably will not reach them)`);
console.log(`  ${noScript} skipped: no script for that trade`);
console.log(`  ${badNumber} skipped: number not a usable SA format`);
