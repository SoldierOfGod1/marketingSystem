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

**One OAuth client, then one connection per business.** The client id and secret are
the only Google values that go in `.env`. Everything per-business is entered in the
dashboard and stored encrypted, because each business authorises its own Google account.

- [ ] **Google Cloud project** — one, shared by all three businesses
  - [ ] Enable the **Google Analytics Data API** and the **Search Console API**
  - [ ] Create an **OAuth 2.0 client** (type: Web application)
  - [ ] Add the authorised redirect URI **exactly** as the server reports it:
        `http://localhost:4000/oauth/google/callback`
        (confirm with `curl -H "x-api-key: $API_KEY" localhost:4000/api/oauth/google/redirect-uri`)
        Google compares this as a string — a trailing slash or wrong port is the most
        common reason the flow fails.
  - [ ] While the app is unverified, add yourself under **Audience → Test users**,
        or Google blocks the consent screen
  - → `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` in `.env`, then restart the server
- [ ] **Google Analytics 4** — one property per site (3 total) at analytics.google.com
  - [ ] Note each **property id** — GA4 → Admin → Property details. The bare number,
        e.g. `480123456`
- [ ] **Google Search Console** — verify all 3 domains (DNS TXT record is easiest)
  - [ ] Note each **property** exactly as Search Console lists it — usually
        `sc-domain:expressbnb.co.za`, not the https URL
- [ ] **Connect each business** — dashboard → Portfolio → pick a business → Connected accounts
  - [ ] Type the property id and site URL, click **Connect with Google**, approve
  - That is the whole step. You never handle a token: Google issues it, the server's
    callback writes it straight to the encrypted vault, and it never passes through
    the browser. Ingest runs immediately on return, so numbers appear while you watch.
  - Sign in with the Google account that can actually see that business's property.
    Three businesses, three consents.

> Why per-business OAuth rather than one service account: a service account key is a
> single long-lived secret that reads all three properties, so leaking it leaks all three.
> These grants are revoked one business at a time from Google's own side
> (myaccount.google.com/permissions), without touching the others.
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
- [ ] **Content generation** — nothing to buy. Copy is drafted through the Claude Code
      CLI you are already signed in to, billed against that subscription rather than an
      API key (`CLAUDE_BACKEND=agent`, the default). On a deployed server, where Claude
      Code is not installed, set `CLAUDE_BACKEND=off` and drafting falls back to the
      deterministic mock.
- [ ] **API key for the dashboard itself** — any 32+ char random string → `API_KEY`
- [ ] **Credential encryption key** — any 32+ char random string → `CREDENTIAL_KEY`.
      Without it the vault is unavailable and per-business connections cannot be stored.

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
