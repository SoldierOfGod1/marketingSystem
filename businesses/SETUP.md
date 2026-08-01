# Setup checklist — what I need from you, in order

Everything here is free unless marked. Work top to bottom; each block unlocks the next.
The dashboard has a live version of this checklist that turns green as keys land, so you
never have to guess what is still missing.

Keys go in `.env` at the repo root, prefixed per business: `EXPRESSBNB_`, `NOVAVIDA_`,
`DRIPFONTEIN_`. `.env` is gitignored and must stay that way.

---

## Block 1 — Measurement (do this first, unblocks every number)

Nothing in the dashboard is real until this is done. This is also the fastest win: data
starts flowing within about 24 hours.

- [ ] **Google Analytics 4** — create one property per site (3 total) at analytics.google.com
  - [ ] Enable the **GA4 Data API** in Google Cloud Console
  - [ ] Create a **service account**, download the JSON key
  - [ ] Add that service account's email as a **Viewer** on all 3 properties
  - → `GA4_SERVICE_ACCOUNT_JSON`, `EXPRESSBNB_GA4_PROPERTY_ID`, `NOVAVIDA_GA4_PROPERTY_ID`, `DRIPFONTEIN_GA4_PROPERTY_ID`
- [ ] **Google Search Console** — verify all 3 domains (DNS TXT record is easiest)
  - [ ] Add the same service account as a user on each property
  - → `EXPRESSBNB_GSC_SITE_URL`, `NOVAVIDA_GSC_SITE_URL`, `DRIPFONTEIN_GSC_SITE_URL`
- [ ] **Cloudflare Web Analytics** — free, unlimited, not blocked by ad blockers
  - [ ] One site token per domain at dash.cloudflare.com → Analytics → Web Analytics
  - → `{PREFIX}_CF_ANALYTICS_TOKEN`

**Tag installation** — I can do all three once I have the doors below:
| Site | How the tag goes on |
|---|---|
| ExpressBNB | WordPress — via REST once I have the app password |
| Dripfontein | WordPress — same |
| NovaVida | I edit `../NovaVida` source directly. No credential needed. |

---

## Block 2 — WordPress doors (unlocks publishing + revenue)

Application Passwords, not your real password. Generate at
**Users → Profile → Application Passwords** on each site.

- [ ] ExpressBNB → `EXPRESSBNB_WP_URL`, `EXPRESSBNB_WP_USER`, `EXPRESSBNB_WP_APP_PASSWORD`
- [ ] Dripfontein → `DRIPFONTEIN_WP_URL`, `DRIPFONTEIN_WP_USER`, `DRIPFONTEIN_WP_APP_PASSWORD`

- [ ] **WooCommerce REST keys** — WooCommerce → Settings → Advanced → REST API
  - **Read-only.** This system never writes to a live store.
  - → `{PREFIX}_WOO_CONSUMER_KEY`, `{PREFIX}_WOO_CONSUMER_SECRET`

---

## Block 3 — Meta (start early, it has the longest wait)

This is the only step with a queue you cannot skip. Submit it on day one and it approves
in the background while everything else gets built.

- [ ] Instagram accounts converted to **Business or Creator** (all that post)
- [ ] Each IG account **linked to a Facebook Page**
- [ ] Create an app at developers.facebook.com → Business type
- [ ] Request permissions: `instagram_content_publish`, `instagram_manage_insights`,
      `pages_manage_posts`, `pages_read_engagement`, `business_management`
- [ ] Submit for **App Review** ← the clock starts here
- → `META_APP_ID`, `META_APP_SECRET`, `{PREFIX}_META_PAGE_ID`, `{PREFIX}_META_IG_BUSINESS_ID`, `{PREFIX}_META_ACCESS_TOKEN`

> Meta tokens expire every 60 days. The dashboard will warn you before they do, so posting
> never stops silently.

---

## Block 4 — Local SEO (free, high value for ExpressBNB + Dripfontein)

- [ ] **Google Business Profile** claimed and verified
  - Dripfontein has a real address (13 Pascali St, Durbanville) — this one matters
  - [ ] Enable the Business Profile API, add the service account
  - → `{PREFIX}_GBP_LOCATION_ID`

---

## Block 5 — Infrastructure

- [ ] **Postgres** — free tier at neon.tech or supabase.com → `DATABASE_URL`
- [ ] **Anthropic API key** — powers all content generation → `ANTHROPIC_API_KEY`
- [ ] **API key for the dashboard itself** — any 32+ char random string → `API_KEY`

---

## Block 6 — Later, and it costs money

- [ ] **WhatsApp Business API** via Twilio. Separate approval, per-conversation billing.
  Deliberately last — everything above is free.
- [ ] **TikTok Content Posting API** — own approval track. Drafts queue up meanwhile.

---

## What works before any of this

Everything. Every adapter has a mock fallback, so the whole system boots and the dashboard
renders with realistic simulated data and zero credentials. Each box flips from `mock` to
`live` the moment its key lands — no redeploy, no code change.

That is deliberate: you get to see and judge the finished product before doing any of the
admin above.
