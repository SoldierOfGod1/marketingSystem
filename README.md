# Claude AI Marketing System

An always-on marketing orchestration platform, built precisely to the layered
architecture in the source diagram. A "team of Claude AI" drives Social Media,
Local SEO, Ads, Content, and Operations from one Core / Orchestration layer,
and reports up to an Analytics Dashboard + Owner Summary Reports.

Every integration ships as a **real vendor adapter with a mock fallback**, so the
whole system boots and the dashboard works with **zero credentials**. Add keys to
`.env` and each box flips from mock to live automatically.

```
┌──────────────────────────────────────────────────────────────────────┐
│  CORE / ORCHESTRATION LAYER                                            │
│  Always-On Orchestrator · Claude API · Vector Memory · Task Queue ·    │
│  Webhook Router                                                       │
└───────┬───────────────┬──────────────┬───────────────┬───────────────┘
        ▼               ▼              ▼               ▼
   SOCIAL MEDIA     LOCAL SEO        ADS           CONTENT
   Meta·IG·TikTok   GBP·Maps·        Meta Ads·     AI Writer·
   YouTube·Buffer   Reviews          Google Ads    WordPress
        │               │              │               │
        └───────────────┴──────┬───────┴───────────────┘
                               ▼
        OPERATIONS: Twilio SMS · SendGrid Email · CRM
                               ▼
        DATA / REPORTING: CRM Database · Analytics Dashboard · Owner Reports
```

## Stack

| Layer | Tech |
|-------|------|
| Backend | Node + TypeScript, Express |
| AI | `@anthropic-ai/sdk` (Claude) |
| Task Queue | in-memory (default) → BullMQ when `REDIS_URL` set |
| Vector Memory | in-process cosine store → pgvector later |
| CRM Database | lowdb JSON file (default) → Postgres when `DATABASE_URL` set |
| Dashboard | Next.js 14 (App Router) + React |

Zero-setup defaults mean no Redis/Postgres/native builds are required to run.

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

## Project layout

```
server/src
├── core/                    CORE / ORCHESTRATION LAYER
│   ├── orchestrator.ts      Always-on loop + task handlers (wires every layer)
│   ├── claude.ts            Claude API client (mock-fallback)
│   ├── memory/vectorStore   Vector Database (Context Memory)
│   ├── queue/taskQueue      Task Queue (retry + backoff + dead-letter)
│   └── webhooks/router      Webhook Router
├── providers/               15 integration boxes, one file each
│   ├── base.ts              BaseProvider: real-adapter + mock-fallback contract
│   ├── social/              meta, instagram, tiktok, youtube, buffer
│   ├── seo/                 googleBusinessProfile, googleMaps, reviews
│   ├── ads/                 metaAds, googleAds
│   ├── content/             aiWriter, wordpress
│   └── operations/          twilio, sendgrid, crm
├── data/                    DATA / REPORTING LAYER
│   ├── db.ts                CRM Database (lowdb → Postgres)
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
| Claude / AI Writer / Reports | `ANTHROPIC_API_KEY` |
| Meta / Instagram | `META_ACCESS_TOKEN`, `META_PAGE_ID`, `INSTAGRAM_BUSINESS_ID` |
| TikTok / YouTube / Buffer | `TIKTOK_ACCESS_TOKEN`, `YOUTUBE_API_KEY`, `BUFFER_ACCESS_TOKEN` |
| Google Business / Maps / Reviews | `GOOGLE_ACCESS_TOKEN`, `GOOGLE_BUSINESS_LOCATION_ID`, `GOOGLE_MAPS_API_KEY` |
| Meta Ads / Google Ads | `META_AD_ACCOUNT_ID`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CUSTOMER_ID` |
| WordPress | `WORDPRESS_BASE_URL`, `WORDPRESS_USERNAME`, `WORDPRESS_APP_PASSWORD` |
| Twilio / SendGrid | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `SENDGRID_API_KEY` |

## API

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness |
| GET | `/api/status` | Whole stack: core + every layer's live/mock state |
| GET | `/api/analytics` | KPIs, funnel, channel reach, task stats |
| GET | `/api/report` | Owner summary (Claude-written) |
| GET | `/api/tasks` `/api/events` `/api/contacts` `/api/reviews` `/api/campaigns` `/api/drafts` | CRM + orchestration reads |
| POST | `/api/actions` | Enqueue an orchestrator task |
| POST | `/api/run` | Drain the queue now |
| POST | `/webhooks/:source` | Inbound events → tasks |

## Tests

```bash
cd server && npm test
```

Smoke tests cover provider mock-fallback, queue retry/dead-letter, vector ranking,
and orchestrator task execution — all runnable with zero credentials.
