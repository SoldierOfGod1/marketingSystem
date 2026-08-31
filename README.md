# Claude AI Marketing System

An always-on marketing orchestration platform, built precisely to the layered
architecture in the source diagram. A "team of Claude AI" drives Social Media,
Local SEO, Ads, Content, and Operations from one Core / Orchestration layer,
and reports up to an Analytics Dashboard + Owner Summary Reports.

Every integration ships as a **real vendor adapter with a mock fallback**, so the
whole system boots and the dashboard works with **zero vendor credentials**. Add
keys to `.env` and each box flips from mock to live automatically.

It is **multi-business**: one deployment runs ExpressBNB, NovaVida and Dripfontein
side by side. Each is a row in `businesses`, registered from its workspace folder
in `businesses/{slug}/`, and every database method takes `businessId` as its first
argument — so an unscoped query is a TypeScript compile error rather than one
business's customers appearing in another's dashboard.

## System architecture

Read it top to bottom: the owner sits above the machine, not inside it. Nothing
reaches a real customer without passing through the approval gate in the middle.

```
   ┌──────────────────────────────────────────────────────────────────────────┐
   │  DASHBOARD  (Next.js :3000)                                              │
   │  [ ALL ]  ExpressBNB · NovaVida · Dripfontein      ← business switcher   │
   │  roll-up KPIs · approval queue · connected accounts · owner report       │
   └───────────────────────────────┬──────────────────────────────────────────┘
                                   │  every request carries a businessId
   ┌───────────────────────────────▼──────────────────────────────────────────┐
   │  API  (Express :4000)   api-key auth · rate limit · Zod · resolveBusiness │
   └───────┬───────────────────────────────────────┬──────────────────────────┘
           │                                       │
   ┌───────▼────────────────────┐          ┌───────▼──────────────────────────┐
   │  CORE / ORCHESTRATION      │          │  APPROVAL GATE                   │
   │  always-on loop · task     │  drafts  │  pending → approved → published  │
   │  queue (retry · backoff ·  ├─────────►│  nothing publishes without a tap │
   │  dead-letter) · vector     │          │  double-tap is a no-op           │
   │  memory · webhook router   │◄─────────┤  failed keeps its reason         │
   │  Claude (drafting)         │ approved └───────┬──────────────────────────┘
   └───────┬────────────────────┘                  │
           │                                       │ publish
   ┌───────▼───────────────────────────────────────▼──────────────────────────┐
   │  PROVIDERS — 15 marketing boxes, each real-adapter + mock fallback       │
   │                                                                          │
   │   SOCIAL          LOCAL SEO        ADS            CONTENT     OPERATIONS │
   │   Meta·IG         GBP·Maps         Meta Ads       AI Writer   Twilio SMS │
   │   TikTok·YouTube  Reviews          Google Ads     WordPress   SendGrid   │
   │   Buffer                                                      CRM        │
   └──────────────────────────────────────────────────────────────────────────┘

   ┌──────────────────────────────────────────────────────────────────────────┐
   │  MEASUREMENT — read-only, live per business                              │
   │  GA4 · Search Console   ──ingest (hourly)──►  measurements only,         │
   │                                               never mock output          │
   └───────────────────────────────┬──────────────────────────────────────────┘
                                   ▼
   ┌──────────────────────────────────────────────────────────────────────────┐
   │  POSTGRES — business_id on every row, cascade delete, no default tenant  │
   │  businesses · contacts · reviews · drafts · campaigns · events           │
   │  metrics · approvals · credentials (encrypted vault)                     │
   └──────────────────────────────────────────────────────────────────────────┘
```

**The two load-bearing constraints**, both enforced by the compiler or the
database rather than by discipline:

1. Every `db` method takes `businessId` as its first parameter, with no default.
   An unscoped query is a TypeScript compile error, not a runtime leak of
   Dripfontein's customers into ExpressBNB's dashboard.
2. The orchestrator cannot publish. It can only enqueue an approval. That
   coupling is the entire point of the draft-and-approve design.

## Stack

| Layer | Tech |
|-------|------|
| Backend | Node + TypeScript, Express |
| AI | `@anthropic-ai/claude-agent-sdk` — drafting via the signed-in Claude Code CLI |
| Task Queue | in-memory (default) → BullMQ when `REDIS_URL` set |
| Vector Memory | in-process cosine store → pgvector later |
| CRM Database | Postgres — every row scoped to a `businessId` |
| Dashboard | Next.js 14 (App Router) + React |

Redis is optional (the queue falls back to in-process). Postgres is required — it is what makes three businesses in one deployment safe.

## Quick start

```bash
# 1. install
cd server && npm install
cd ../dashboard && npm install

# 2. secrets — the server fails closed without these three
cd .. && node -e "const c=require('crypto');console.log(
  'API_KEY='+c.randomBytes(32).toString('hex')+'\n'+
  'WEBHOOK_SECRET='+c.randomBytes(32).toString('hex')+'\n'+
  'CORS_ORIGINS=http://localhost:3000')" >> .env

# 3. Postgres (tenant model). Host port 55433, not 5432 — this machine
#    already runs other Postgres instances on 5432 and 5433, and a second
#    listener on an occupied port produces confusing auth failures rather
#    than a clean "port in use" error.
docker run --name marketing-pg -e POSTGRES_PASSWORD=devpass \
  -e POSTGRES_USER=marketing -e POSTGRES_DB=marketing \
  -p 55433:5432 -d postgres:16
docker exec marketing-pg psql -U marketing -d marketing \
  -c "CREATE DATABASE marketing_test;"

# 4. run the backend (orchestrator + API on :4000)
cd server && npm run dev

# 5. in another terminal, run the dashboard (:3000)
cd ../dashboard && npm run dev
```

Open http://localhost:3000 for the single-business view, or
http://localhost:3000/portfolio for the three-business command centre.

**No vendor credentials needed.** Every provider runs in mock mode until you add its
keys — see `businesses/SETUP.md`. But `API_KEY`, `WEBHOOK_SECRET` and `CORS_ORIGINS`
are mandatory: `assertSecurityConfig()` in `server/src/config.ts` throws at boot if any
is missing, short, or a placeholder. That is deliberate — a permissive default is how
the old webhook verifier ended up accepting every request. There is no "open in
development" escape hatch.

Add `CREDENTIAL_KEY` (another 32+ char random string) too. Without it the vault is
unavailable and no business can connect an account — the dashboard says so rather
than failing quietly.

---

## How to use it

### 1. Verify it is alive

```bash
curl localhost:4000/health                                  # → {"status":"healthy",…}
curl -H "x-api-key: $API_KEY" localhost:4000/api/status      # → every provider's live/mock state
```

`/api/status` is the honest picture: 17 providers, each reporting `live` or `mock`
and, when mock, exactly which key is missing. On a fresh install everything except
the internal CRM is `mock`. That is correct, not broken.

### 2. Connect a business

Everything per-business is entered in the dashboard, not `.env` — three businesses
authorise three different Google and Meta accounts, so a shared key would be wrong
even if it were convenient.

**Portfolio → Connected accounts →** pick the business, then work down the panel.
It is ordered by what unblocks the most:

| Group | What it turns on |
|---|---|
| **Measurement** — GA4, Search Console | Every real number in the dashboard. Do these first. |
| **Works today** — WordPress, GBP, SendGrid, Twilio | Publishing to your own sites, review capture, messaging |
| **Social** — Instagram, Facebook, TikTok | Tokens can be stored now; publishing waits on Meta app review |

Secrets are encrypted before storage and never displayed again. To change one, paste
a new one — there is no reveal button, by design.

Google is one click. Type the two public identifiers, press **Connect with Google**,
approve:

- **GA4 property id** - the bare number from GA4 -> Admin -> Property details
- **Search Console property** - usually `sc-domain:example.co.za`, not the https URL

One consent covers both sources. You never handle a token: Google issues the refresh
token, the server's callback writes it straight to the encrypted vault, and it never
passes through the browser. Ingest fires on return, so numbers appear while you watch.

The callback is the one route that writes a credential while unauthenticated - it has
to be, because Google redirects a browser to it and a browser carries no API key. A
signed, short-lived `state` parameter is the whole trust boundary: forged state stores
nothing and never even calls Google.

Register the redirect URI on the OAuth client exactly as the server reports it:

```bash
curl -H "x-api-key: $API_KEY" localhost:4000/api/oauth/google/redirect-uri
```

### 3. Watch the numbers arrive

Ingest runs hourly on its own. To pull immediately:

```bash
curl -X POST -H "x-api-key: $API_KEY" localhost:4000/api/run   # drain the queue now
curl -H "x-api-key: $API_KEY" localhost:4000/api/tasks          # see the outcome
```

Each `ingest-metrics` task returns a per-business summary:

```json
{ "businessId": "…", "recorded": 84,
  "sources": { "ga4": "live", "gsc": "not-connected" }, "failures": [] }
```

`not-connected` is deliberately distinct from `failed`. On day one every business is
the former, and calling that a failure would bury the one source that genuinely broke.
GA4 backfills 28 days on first connect; Search Console lags two to three days and
simply omits days it has not finished processing.

### 4. Approve work

The orchestrator drafts; it cannot publish. Anything bound for a real customer lands
in **Portfolio → approval queue** as `pending`, and stays there until you tap it.

- Approving twice is a no-op, not a double-post.
- If publishing fails, the item becomes `failed` **with its reason attached** and
  stays visible — never silently dropped.
- If the underlying content changed after you approved it, the item returns to
  `pending`, because what you approved is no longer what would publish.

### 5. Queue work yourself

```bash
curl -X POST -H "x-api-key: $API_KEY" -H "content-type: application/json" \
  -H "x-business-slug: dripfontein" \
  -d '{"type":"generate-content","payload":{"topic":"Spring drop","channel":"wordpress"}}' \
  localhost:4000/api/actions
```

Every `/api/*` route below `/api/businesses` answers for exactly one business. Name it
with the `x-business-slug` header or `?business=<slug>`; otherwise `DEFAULT_BUSINESS_SLUG`
applies. An unknown slug is a 404, never a silent fallback to the wrong tenant.

### Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Server exits at boot with a config error | `API_KEY`, `WEBHOOK_SECRET` or `CORS_ORIGINS` missing, short, or a placeholder | Generate real values — there is no dev escape hatch |
| Tests fail with `ECONNREFUSED` | Postgres is not running | Start the container from step 3 |
| Tests refuse to start | `DATABASE_URL` does not contain "test" | Guard against truncating your dev database — check `vitest.config.ts` |
| "Credential storage is not configured" | `CREDENTIAL_KEY` unset | Add it and restart |
| A business shows `not-connected` after connecting | Connection stored under a different business | The switcher scopes everything — check which business was selected |
| Copy generation returns obvious mock text | `CLAUDE_BACKEND=off`, or Claude Code not signed in | `claude login`, or accept the mock (see below) |

**Known gap:** `CLAUDE_BACKEND=agent` drafts through your local, signed-in Claude Code
CLI, billed to that subscription rather than an API key. On a deployed server Claude
Code is not installed, so every call falls back to the deterministic mock. Production
copy generation is an open decision, not a solved problem.

---

## Project layout

```
server/src
├── core/                    CORE / ORCHESTRATION LAYER
│   ├── orchestrator.ts      Always-on loop + task handlers (wires every layer)
│   ├── ingest.ts            Metric ingest cycle — stores measurements, never mocks
│   ├── claude.ts            Drafting via the Claude Agent SDK (mock-fallback)
│   ├── memory/vectorStore   Vector Database (Context Memory)
│   ├── queue/taskQueue      Task Queue (retry + backoff + dead-letter)
│   └── webhooks/router      Webhook Router
├── providers/               15 integration boxes + 2 measurement sources
│   ├── base.ts              BaseProvider: real-adapter + mock-fallback contract
│   ├── social/              meta, instagram, tiktok, youtube, buffer
│   ├── seo/                 googleBusinessProfile, googleMaps, reviews
│   ├── ads/                 metaAds, googleAds
│   ├── content/             aiWriter, wordpress
│   ├── operations/          twilio, sendgrid, crm
│   └── analytics/           ga4, searchConsole — read-only, live *per business*
├── data/                    DATA / REPORTING LAYER
│   ├── db.ts                CRM Database facade — businessId first on every method
│   ├── repos/               one repository per entity, all business-scoped
│   ├── pg.ts                pool + parameterised query helpers
│   ├── migrate.ts           SQL migration runner
│   ├── analytics.ts         Analytics Dashboard data
│   └── reports.ts           Owner Summary Reports (Claude-written)
├── agents/registry.ts       The "team of Claude AI" (one agent per layer)
└── api/server.ts            REST API consumed by the dashboard
```

## How mock → live works

Each provider extends `BaseProvider`. Its `configured` getter checks whether the
relevant keys are present. The `call()` helper runs the real vendor request when
configured, otherwise returns a deterministic mock — and never throws across the
boundary (errors are caught, logged with full context, returned as `ok:false`).

Go live by filling in the matching keys in `.env` (see `.env.example`):

| Box | Keys |
|-----|------|
| Claude / AI Writer / Reports | none — drafting runs through the signed-in Claude Code CLI (`CLAUDE_BACKEND=agent`) |
| GA4 / Search Console | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` + a per-business connection in the dashboard |
| Meta / Instagram | `META_ACCESS_TOKEN`, `META_PAGE_ID`, `INSTAGRAM_BUSINESS_ID` |
| TikTok / YouTube / Buffer | `TIKTOK_ACCESS_TOKEN`, `YOUTUBE_API_KEY`, `BUFFER_ACCESS_TOKEN` |
| Google Business / Maps / Reviews | `GOOGLE_ACCESS_TOKEN`, `GOOGLE_BUSINESS_LOCATION_ID`, `GOOGLE_MAPS_API_KEY` |
| Meta Ads / Google Ads | `META_AD_ACCOUNT_ID`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CUSTOMER_ID` |
| WordPress | `WORDPRESS_BASE_URL`, `WORDPRESS_USERNAME`, `WORDPRESS_APP_PASSWORD` |
| Twilio / SendGrid | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `SENDGRID_API_KEY` |

## Measurement

GA4 and Search Console are the only providers that are **live per business rather
than globally**. One OAuth client authorises the application; each business then
connects its own Google account, so ExpressBNB can be measuring while NovaVida is
not, in the same cycle. The refresh token and the property it opens are stored as a
single credential — neither half is useful alone, and keeping them apart would let a
stale property id outlive the token it belonged to.

`core/ingest.ts` runs hourly (`METRICS_INGEST_INTERVAL_MS`), enqueuing one
`ingest-metrics` task per active business. Three rules it does not bend:

- **Only measurements are stored.** A provider in mock mode returns plausible data by
  design; writing that to the metrics table would be indistinguishable from a real
  number a week later. Mock results are discarded and the tile stays empty with its
  setup instruction, which is the honest answer.
- **Re-ingest replaces, never adds.** GA4 restates recent days for up to 48 hours, so
  the unique index in migration 003 makes a replayed cycle a no-op. An inflated total
  is worse than a missing one — it looks like growth.
- **Nothing is pooled.** Sources are never merged (GA4 and Cloudflare disagreeing *is*
  the ad-block rate) and amounts are never totalled across currencies.

A business that has not connected Google is `not-connected`, which is reported
separately from `failed`. On day one all three are the former, and calling that a
failure would bury the one source that genuinely broke.

## API

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness |
| GET | `/api/status` | Whole stack: core + every layer's live/mock state |
| GET | `/api/businesses` | Registered businesses (drives the dashboard switcher) |
| GET | `/api/analytics` | KPIs, funnel, channel reach, task stats |
| GET | `/api/report` | Owner summary (Claude-written) |
| GET | `/api/portfolio` | Roll-up across all businesses + pending approval counts |
| GET | `/api/tasks` `/api/events` `/api/contacts` `/api/reviews` `/api/campaigns` `/api/drafts` | CRM + orchestration reads |
| GET | `/api/approvals` `/api/approvals/:id` | The approval queue |
| POST | `/api/approvals/:id/decide` | Approve or reject — idempotent |
| GET | `/api/credentials` | Which providers this business has connected (never the secrets) |
| POST | `/api/credentials` | Store or rotate one credential |
| POST | `/api/credentials/:provider/disconnect` | Forget a credential |
| POST | `/api/actions` | Enqueue an orchestrator task |
| POST | `/api/run` | Drain the queue now |
| POST | `/webhooks/:source` | Inbound events → tasks |

Task types accepted by `/api/actions`: `publish-social`, `generate-content`,
`sync-reviews`, `respond-review`, `send-sms`, `send-email`, `launch-ad`,
`generate-report`, `ingest-metrics`, `webhook`. Each has a Zod payload schema, so
adding a task type without one is a compile error.

Every `/api/*` route below `/api/businesses` is answered for exactly one business.
Name it with the `x-business-slug` header or `?business=<slug>`; otherwise
`DEFAULT_BUSINESS_SLUG` applies. An unknown slug is a 404, never a silent fallback.
Webhooks carry it the same way: `/webhooks/inbound-sms?business=dripfontein`.

## Tests

```bash
cd server && npm test
```

165 tests. Provider mock-fallback, queue retry/dead-letter, vector ranking,
orchestrator execution, the approval state machine, the credential vault, the
metric store and ingest cycle, the full security surface (auth, HMAC webhooks,
replay, rate limiting, redaction), and — the load-bearing one — tenant isolation:
cross-business reads, id-guessing hijack attempts, cascade deletes, and a task
that lost its `businessId` dead-lettering rather than guessing a tenant.

Requires the Postgres from step 3; tests run against `marketing_test` and refuse
to start if `DATABASE_URL` does not look like a test database.
