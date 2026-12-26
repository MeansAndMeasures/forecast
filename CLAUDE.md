# CLAUDE.md

Map of the `forecast-v2` repo.

## What this is

A time-resolved, multi-source observational field generator. Sources are fetched on a cadence, validated with Zod, persisted as atomic snapshots, and collated into time-windowed cross-source indexes. Runs both as a long-lived Node process (local dev) and as a Cloudflare Worker with a cron trigger (production). See `docs/architecture.md` for the data flow and `docs/api.md` for endpoints.

## How changes land

One person runs this. Work on `prime`: build and test, commit, push. Cloudflare builds, tests and deploys every push to `prime`, and a failed build leaves the live site as it was. No pull requests, reviews, phases or release steps. `README.md` tells visitors how to use the site; keep it that way.

## Repo map

```
src/
  config.ts            env-driven config for the Node entry
  sources/
    types.ts           Source interface (name, cadenceMs, schema, isEnabled, fetch, observedAt)
    registry.ts        the registry of Sources, consumed by both runtimes
    metar.ts           METAR fetcher + Zod schema
    airnow.ts          AirNow fetcher + Zod schema
    firms.ts           NASA FIRMS active-fire detections (env-gated)
    hrrr_smoke.ts      HRRR Smoke proxy fetcher (env-gated)
    nexrad.ts          NEXRAD L2 metadata via S3 (env-gated)
    nldn.ts            NLDN lightning (env-gated, subscription)
    events.ts          canonical local event context, initially PredictHQ (env-gated)
    nws_alerts.ts      NWS active alerts: every metro county, or one point
    notam.ts           NOTAM polled from the FAA NMS API (env-gated, OAuth client)
    nws_forecast.ts    NWS forecast grid, one point per metro county (context)
    nwps.ts            NOAA creek and river gauges (context)
    ridekc.ts          RideKC service alerts and live buses (context)
    road_events.ts     MoDOT and KDOT work zones and closures, WZDx (context)
    cdc_ed.ts          CDC flu/COVID/RSV share of ER visits by county (context)
  metro.ts             the 11 metro counties, both states: the one list to edit; how far sources reach, what is near downtown
  road_words.ts        road names and work descriptions as signs put them
  around.ts            plain-language "Around the metro" cards from the context sources
  credits.ts           credit for every feed and dataset, worded as its terms ask: the one list
  pages/layers.ts      what each map layer holds and where; pages/map.tsx lists it, web/src/canvas.tsx draws it
  sources_page.ts      older /sources HTML, served only when web/ isn't built
  public/              what the pages read: contract, wording, times, assemble() (GET /public/current)
  pages/               the site, as Preact components drawn from data alone; PAGES in shell.tsx is the site map. Feed status, station details and gauges go on /data only; the other pages use each card's `plain` line
  notam-schema.ts      Canonical NOTAM Zod schema (NMS source, Worker ingest, relay)
  temporal.ts          time contract: observed/retrieved/effective/expiry stamps, ages, availability
  source_policy.ts     per-source and per-metric freshness policy; upstream timestamps per record
  source_health.ts     source health and coverage (valid zero vs missing data) from source_runs
  store.ts             better-sqlite3 store (Node only)
  collate.ts           cross-source collation (Node)
  latents.ts           derived signals from a collation
  places.ts            place registry: prefers measured places.generated.json, falls back to seed
  places.generated.json  MEASURED registry (OSM geometry + NLCD canopy/impervious + HOLC grade)
  parks.ts             Park Crowd-Cast deriver (per-place correlation + public voice)
  crowdcast_page.ts    older /crowdcast HTML, served only when web/ isn't built
  server.ts            Node HTTP server
  index.ts             Node entry: tick loop + setInterval + HTTP
  worker/
    store.ts           D1 store (async mirror of store.ts)
    collate.ts         D1 collation (async mirror)
    context.ts         context sources: when to ask again, stored answers for pages
    pages.ts           draws each public page from current readings into web-dist/index.html
    index.ts           Worker entry: fetch() + scheduled() cron
web/                   the browser's half: styles, fonts, and the script that takes over the drawn page. basemap.tar is every street in the metro as vector tiles; the build unpacks it to web-dist/tiles
migrations/
  0001_init.sql        snapshots + collations tables
  0002_latents.sql     latents table
  0003_places.sql      places (static registry) + place_signals (crowd-cast, foot_traffic seam)
  0004_rollup.sql      place_signals_hourly rollup + maintenance_state
  0005_source_runs.sql last outcome per source (ok/empty/disabled/error), served at /sources/status
  0006_source_run_times.sql  source_run_times: last_success_at and last_observed_at per source
scripts/
  basemap/             makes web/basemap.tar: overture.py reads Overture Maps, tiles.mjs cuts the tiles (rerun when streets change)
  regenerate-places.mjs  OSM parks + NLCD canopy/impervious + HOLC grade (free, keyless)
  holc-canopy-audit.mjs  NEIGHBORHOOD canopy per HOLC polygon — where the redlining signal lives
  build-registry.mjs     merges the above into src/places.generated.json
relay/
  notam/               optional SWIM JMS consumer; not deployed, NOTAM is polled from NMS
docs/
  presentation.md      public presentation tiers and the interpretation layer (plan steps 61-78)
  temporal.md          temporal and source-health contracts (plan steps 79-114)
test/
  helpers/d1.ts        in-memory D1 stand-in over better-sqlite3, schema from migrations/
  worker.test.ts       Worker route contracts + one runTick with stubbed upstreams
  storage.test.ts      migrations, append-only storage, D1 collation, wrangler cron/route
  decoding.test.ts     adapter decoding against fixed upstream bodies
  collate.test.ts      node:test
  server.test.ts       node:test
  latents.test.ts      node:test
  sources.test.ts      METAR bbox, AirNow parsing, NEXRAD newest volume, NMS mapping + auth
  temporal.test.ts     time contract, per-source timestamps, the step-99 AirNow case
  metro_sources.test.ts  the metro feeds against fixed upstream bodies (helpers/metro_feeds.ts)
  metro_reach.test.ts  every source reaches all 11 counties; far stations never speak for downtown
  around.test.ts       the metro cards' wording, missing feeds included
  credits.test.ts      every source credited once; the /sources page
  public.test.ts       the public field, from one real evening's records
  map.test.ts          the map page: every reading placed, and the same list in words
  frontend.test.ts     the page's own script against a stand-in DOM
  source_health.test.ts  source health, coverage, policy coverage of every source
wrangler.toml          Worker + D1 bindings + 5-min cron + meansandmeasures.com route
```

Sources are shared between Node and Worker via `src/sources/`. The two storage modules differ because `better-sqlite3` is synchronous and D1 is async; the schema and JSON encoding match exactly so migrations are shared.

## Dev commands

```bash
npm install
npm run build           # tsc -> dist/, then web/ -> web-dist/
npm run dev             # ts-node src/index.ts (Node tick loop)
npm test                # node --test on test/*.test.ts
npx wrangler dev        # Worker locally against D1
npx wrangler deploy --dry-run --outdir=dist-worker   # check the Worker bundle
npx wrangler d1 migrations apply forecast   # apply pending migrations
```

## Required env

| Var | Used by | Notes |
|---|---|---|
| `AIRNOW_API_KEY` | both | required to enable AirNow; free key at https://docs.airnowapi.org/account/request/ |
| `USER_LAT` | both | default 39.0997 (KC) |
| `USER_LON` | both | default -94.5786 |
| `RADIUS_MILES` | both | default 30; what counts as near downtown. Sources cover the metro counties (`docs/sources.md`, Reach) |
| `COLLATION_MAX_AGE_MS` | both | default 3_600_000 (snapshot freshness cutoff for collation) |
| `FIRMS_MAP_KEY` | both | optional; enables FIRMS — https://firms.modaps.eosdis.nasa.gov/api/area/ |
| `HRRR_SMOKE_ENDPOINT` | both | optional; HTTP proxy returning JSON HRRR-Smoke samples |
| `NEXRAD_STATIONS` | both | optional; comma-separated station IDs (e.g. `KEAX,KTWX`) |
| `NLDN_TOKEN`, `NLDN_ENDPOINT` | both | optional; subscription-gated lightning |
| `PREDICTHQ_API_KEY` | both | optional; enables EVENTS source |
| `SWIFTLY_API_KEY` | both | turns on the RideKC bus feeds and card; key from Swiftly, which runs RideKC's real-time feed |
| `EVENTS_TIMEZONE` | both | default `America/Chicago` |
| `EVENTS_LOOKAHEAD_HOURS` | both | default `24` |
| `PREDICTHQ_CATEGORIES`, `PREDICTHQ_LIMIT` | both | optional event query tuning |
| `FAA_NMS_CLIENT_ID`, `FAA_NMS_CLIENT_SECRET` | both | optional; enables NOTAM from the FAA NMS API. Issued by the FAA on request |
| `FAA_NMS_BASE_URL`, `FAA_NMS_AUTH_URL` | both | optional overrides; default production `https://api-nms.aim.faa.gov/nmsapi` and `/v1/auth/token` |
| `INGEST_TOKEN` | Worker | only for the optional relay: bearer token required by `POST /ingest/notam` |
| `PLACE_SIGNALS_RETENTION_DAYS` | Worker | optional; days of raw `place_signals` to keep. **Unset/0 = never prune** (hourly rollup still runs, additive only). Set to a positive number to enable destructive pruning. |
| `TICK_MS` | Node only | default 300_000 (Worker uses cron) |
| `RUN_ONCE` | Node only | `1` = one tick, then exit |
| `PORT` | Node only | default 3000 |
| `SERVE` | Node only | `0` to skip HTTP server |
| `DB_PATH` | Node only | default `./data/forecast.db` |

Node env comes from `.env` via dotenv. Worker env comes from `[vars]` in `wrangler.toml` and `wrangler secret put` for secrets.

## Deployed resources (Cloudflare)

- **Worker**: `forecast` (id `d04c332378e5482280a38872a7f5ecef`), route `forecast.meansandmeasures.com/*`
- **D1**: `forecast` (uuid `f38eae1e-efe7-41d3-980a-aeb73480a76a`)
- **Cron**: `*/5 * * * *` triggers `scheduled()` which calls `runTick()`

## D1 schema

See `migrations/0001_init.sql`.

- `snapshots(id, source, fetched_at, observed_at_min, observed_at_max, data)` — `data` is JSON of the observation array.
- `collations(id, collated_at, observed_at_min, observed_at_max, sources)` — `sources` is JSON of `{ [SourceName]: { snapshot_id, fetched_at, record_count } }`.
- `latents(id, ts, name, value, collation_id, inputs, confidence)` — derived signals from a collation; `inputs` is JSON.

## NOTAM ingestion

NOTAM is a polled source in the registry (`src/sources/notam.ts`). It mints an OAuth2 client_credentials token from the FAA NMS API, asks `GET /v1/notams?latitude=&longitude=&radius=` (nautical miles, max 100) for GeoJSON, and maps each feature into the canonical `NotamRecord` in `src/notam-schema.ts`. It is disabled until `FAA_NMS_CLIENT_ID` and `FAA_NMS_CLIENT_SECRET` are set. No always-on process is involved.

`relay/notam/` (SWIM JMS) and `POST /ingest/notam` still exist as an optional second producer into the same `NOTAM` snapshots. The relay is not deployed anywhere.

## Tick semantics

One tick = invoke every source in the registry in parallel (`Promise.allSettled`). Each source:
1. Is skipped if its `cadenceMs` has not elapsed (in the Worker, only for sources marked `context`; it runs the rest every cron firing).
2. Is skipped if `isEnabled(ctx)` returns false (missing env/credentials).
3. Fetches, validates against its Zod schema, and appends one row to `snapshots`. An empty observation array is **NOT** persisted. The Worker also skips a `context` source's answer when it equals the last one stored.

The Worker then upserts each source's outcome into `source_runs` (best-effort; missing table before migration 0005 is logged, not fatal), served at `GET /sources/status` with each source's assessed health. From migration 0006 it also records the last successful run and the newest observation time the upstream stated in `source_run_times`; before 0006 it skips that table. See `docs/temporal.md`.

After ingestion, `collate()` reads the latest snapshot per registered source except `context` ones, drops any older than `COLLATION_MAX_AGE_MS`, and writes one collation row if at least one fresh source exists. `deriveLatents(c)` then produces zero or more `latents` rows from the collation.
