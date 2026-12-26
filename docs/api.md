> The system maintains parallel interpretation paths derived from shared observations.  
> These paths are updated iteratively and may diverge or converge over time, rather than being reduced to a single resolved state prematurely.  
> 
> Authoritative outputs and directives are produced as a time-bound coalescence of these paths, weighted according to their state at that point, and shall be acted upon within that context.

# API Reference

This document specifies the HTTP surface of `forecast-v2`. The surface returns stored material without transformation. It **DOES NOT** resolve uncertainty, adjudicate between sources, or recompute derived signals on demand.

> [!WARNING]
> Outputs are representations of observed data. They are **NOT** self-validating. See `ETHICS.md` before consuming this surface in safety-relevant contexts.

---

## General

- All endpoints are `GET`. Any other method returns `405` with body `{ "error": "method_not_allowed" }`.
- Responses are `application/json`.
- Both runtimes expose identical routes:
  - **Node**: `http://localhost:${PORT}` (default `:3000`)
  - **Worker**: `https://forecast.meansandmeasures.com`

---

## `GET /`

Enumerates available endpoints. The `snapshots/*` entries reflect the current source registry.

```json
{
  "endpoints": [
    "/healthz",
    "/sources",
    "/sources/status",
    "/field/current",
    "/public/current",
    "/snapshots/METAR",
    "/snapshots/AIRNOW",
    "/snapshots/FIRMS",
    "/snapshots/HRRR_SMOKE",
    "/snapshots/NEXRAD",
    "/snapshots/NLDN",
    "/snapshots/NOTAM",
    "/snapshots/NWS_FORECAST",
    "/snapshots/NWPS",
    "/snapshots/MODOT_ROADS",
    "/snapshots/KDOT_ROADS",
    "/snapshots/CDC_ED_VISITS",
    "/collations/latest",
    "/latents/latest",
    "/latents?name="
  ]
}
```

---

## Pages

A browser gets a finished page at `/`, `/weather`, `/air`, `/roads`, `/parks`, `/map`, `/data` and `/sources` (Worker only, after `npm run build`). `/crowdcast` redirects to `/parks` for browsers. A client that sends `Accept: application/json` gets JSON at `/`.

## `GET /public/current`

Worker only. The readings the pages show: alerts, stations nearest first, air quality highest first, the next few forecast periods, the metro cards, and each source's state. Shape: `src/public/contract.ts`. Every reading names an entry in `evidence`.

It reads what the scheduled runs last collected for the configured field, asks no feed, and takes no parameters. Before the first publication it returns 503 (`waiting_for_scheduled_field`).

---

## `GET /healthz`

Liveness probe. Returns `{ "ok": true }` when the surface is reachable. The endpoint **DOES NOT** report ingestion health, collation freshness, or upstream availability.

---

## `GET /sources/status`

Worker only. The last outcome of every polled source, from `source_runs` and `source_run_times`, with its assessed health. For operators and the technical reference; the public page does not read it.

**`200`**

```json
{
  "generated_at": 1795731260000,
  "sources": [
    {
      "source": "METAR", "ran_at": 1795731200000, "status": "ok", "record_count": 9, "error": null,
      "last_ok_at": 1795731200000, "last_error_at": null,
      "last_success_at": 1795731200000, "last_observed_at": 1795729980000,
      "health": {
        "source": "METAR", "outcome": "ok", "availability": "current", "coverage": "observed",
        "last_run_at": 1795731200000, "last_success_at": 1795731200000, "last_nonempty_at": 1795731200000,
        "last_observed_at": 1795729980000, "last_error_at": null,
        "expected_publish_cadence_ms": 3600000, "retrieval_cadence_ms": 300000,
        "qualifications": ["airport_stations_only"]
      }
    },
    {
      "source": "NLDN", "status": "never_run",
      "health": {
        "source": "NLDN", "outcome": "never_run", "availability": "never_run", "coverage": "not_monitored",
        "last_run_at": null, "last_success_at": null, "last_nonempty_at": null, "last_observed_at": null, "last_error_at": null,
        "expected_publish_cadence_ms": null, "retrieval_cadence_ms": 300000,
        "qualifications": ["network_detection_efficiency"]
      }
    }
  ]
}
```

`status` is `ok`, `empty`, `disabled` or `error`; `never_run` means no tick has recorded the source yet.

| Field | Meaning |
|---|---|
| `last_ok_at` | last nonempty retrieval |
| `last_success_at` | last run that was `ok` or `empty` (migration 0006) |
| `last_observed_at` | newest observation time the upstream stated, epoch ms, observation and detection sources only (migration 0006) |
| `health.availability` | `current`, `lagging`, `failing`, `disabled` or `never_run` |
| `health.coverage` | `observed`, `none_found` (a valid zero) or `not_monitored` (missing data) |
| `health.qualifications` | codes, not wording; see `docs/temporal.md` |

Before migration 0006 the two times are `null`. See `docs/temporal.md` for the rules.

**`503`** — `{ "error": "source_runs_unavailable" }` until migration `0005_source_runs.sql` is applied.

---

## `GET /sources`

The public sources page (HTML): the credit for each feed that is running and for the data behind the park board, from `CREDITS` in `src/credits.ts`.

---

## `GET /field/current`

The latest five-minute collection for Forecast's own area, read from storage. Before the first collection it answers 503 with `waiting_for_scheduled_field`. Context sources (`docs/sources.md`) appear in `sources` and `around`, each with the time it last answered in `fetched_at`; their records are at `/snapshots/{SOURCE}`.

`around` holds the "Around the metro" cards, in a fixed order; `buses` is there once `SWIFTLY_API_KEY` is set, with its counts in `summary`, `items` empty and `plain` null. It is empty when `USER_LAT` and `USER_LON` are outside the metro:

```json
{
  "topic": "roads",
  "title": "Road closures",
  "basis": "reported",
  "summary": "Closed or detoured: 1 road in Missouri and 1 in Kansas. 1 other work zone.",
  "plain": "Benton Blvd and US 69.",
  "items": [{ "name": "US 69, KS", "text": "Closed, through Oct 1, 2027." }],
  "checked_at": 1797980400000,
  "sources": ["MODOT_ROADS", "KDOT_ROADS"]
}
```

`topic` is `weather`, `roads`, `buses`, `creeks` or `er_visits`. `basis` is `forecast` for a prediction and `reported` for everything else. A feed that didn't answer reads "No reading since" and when; it is never counted as zero.

---

## `GET /snapshots/{SOURCE}`

Returns the most recent stored snapshot for the named source. `{SOURCE}` **MUST** be a value present in the registry; see `docs/sources.md`. A source marked `restricted` there answers 404, because its terms bar passing its records on.

**`200`**

```json
{
  "id": 123,
  "source": "METAR",
  "fetched_at": 1717689600000,
  "observed_at_min": 1717689000,
  "observed_at_max": 1717689540,
  "data": []
}
```

`data` is the validated observation array, preserved in its upstream shape. See `docs/sources.md` for per-source field definitions.

**`404`**

- `{ "error": "unknown_source" }` if the source identifier is not recognized
- `{ "error": "no_snapshot" }` if no snapshot has yet been stored for that source

---

## `GET /collations/latest`

Returns the most recent collation row. A collation indexes the most recent snapshot per registered source whose `fetched_at` falls within `COLLATION_MAX_AGE_MS` of the collation time. Sources outside that window are omitted, **NOT** interpolated.

**`200`**

```json
{
  "id": 45,
  "collated_at": 1717689600000,
  "observed_at_min": 1717689000,
  "observed_at_max": 1717689540,
  "sources": {
    "METAR":  { "snapshot_id": 123, "fetched_at": 1717689600000, "record_count": 6 },
    "AIRNOW": { "snapshot_id": 124, "fetched_at": 1717689600000, "record_count": 3 }
  }
}
```

> [!NOTE]
> The absence of a source from `sources` is meaningful. It indicates that no fresh snapshot existed at collation time and **MUST NOT** be treated as zero, missing, or interpolatable.

**`404`** — `{ "error": "no_collation" }` if no collation has yet been written.

---

## `GET /latents/latest`

Returns every latent row sharing the most recent `ts`. A latent is a derived signal computed from a single collation; the set returned by this endpoint corresponds to one collation event.

**`200`**

```json
[
  {
    "id": 1,
    "ts": 1717689600000,
    "name": "aqi_max",
    "value": 80,
    "collation_id": 45,
    "inputs": { "source": "AIRNOW", "samples": 3 }
  },
  {
    "id": 2,
    "ts": 1717689600000,
    "name": "smoke_impacted_aq",
    "value": 120,
    "collation_id": 45,
    "inputs": { "pm_aqi_max": 120, "fire_count": 4 },
    "confidence": 0.4
  }
]
```

**`404`** — `{ "error": "no_latents" }` if no latent has yet been written.

> [!NOTE]
> A latent is computed only when every source it depends on is present in the underlying collation. The absence of an expected latent **MUST NOT** be interpreted as a value of zero.

---

## `GET /latents?name={NAME}&limit={N}`

Returns the most recent `N` (default `100`) rows for the named latent, ordered by `ts` descending.

**`200`** — JSON array, same row shape as `/latents/latest`.

**`400`** — `{ "error": "name_required" }` if `name` is not provided.

---

## `POST /ingest/notam`

Receives a batch of canonical NOTAM records from the optional SWIM relay (`relay/notam/`). NOTAM normally arrives through the polled NMS source; this endpoint is a second way in, writing to the same snapshots. It is internal and **MUST** be called only by the relay; it is **NOT** part of the public read surface.

- **Authentication**: `Authorization: Bearer ${INGEST_TOKEN}`. `INGEST_TOKEN` is provisioned as a Worker secret and **MUST** match the value held by the relay.
- **Content-Type**: `application/json`
- **Body**: `{ "records": NotamRecord[] }` — see `src/notam-schema.ts` for the field-level schema.

**`200`** — `{ "accepted": <count> }`. One row is appended to `snapshots` with `source = "NOTAM"` and `data` equal to the submitted batch.

**`400`** — `{ "error": "invalid_json" }` or `{ "error": "invalid_payload", "details": <zod-error> }`.

**`401`** — `{ "error": "unauthorized" }` when the bearer token is missing or wrong.

**`503`** — `{ "error": "ingest_disabled" }` when no `INGEST_TOKEN` is configured on the Worker.

---

## Location privacy

The public `GET /field/current` reads the last published five-minute collection for
the configured field. It makes no upstream requests, including when callers supply
valid legacy coordinates; response `location` and `generated_at` identify the
actual sampled area and tick. Before the first publication it returns 503
(`waiting_for_scheduled_field`).

`GET /nearby.json` accepts caller coordinates to compute distances from stored
park data. It does not persist the coordinates or perform a database write.

---

## `GET /crowdcast`

The public Park Crowd-Cast board, as HTML. Reads `/crowdcast.json` client-side and refreshes
on the cron cadence. Requires no location.

---

## `GET /crowdcast.json`

Ranked park crowding for the most recent tick, enriched from the runtime place registry.

```json
{
  "generated_at": 1785126903558,
  "location": "Kansas City area",
  "calibrated": false,
  "parks": [
    {
      "id": "swope-park",
      "name": "Swope Park",
      "holc_grade": "D",
      "canopy_index": 53,
      "neighborhood_canopy_index": 22.1,
      "water_feature": true,
      "rank": 1,
      "crowding": 79,
      "tier": "packed",
      "pull": 61.2,
      "friction": 0,
      "narrative": "...",
      "confidence": 0.7
    }
  ]
}
```

- `crowding` is **relative** predicted concentration (0–100), **NOT** a headcount.
- `tier` ∈ `packed | busy | moderate | quiet`.
- `calibrated` is `true` only when observed foot traffic was supplied; absent that, values
  are predictions and `confidence` reflects registry provenance (0.7 measured, 0.55 seed).
- `neighborhood_canopy_index` is the canopy of the surrounding HOLC polygon, **NOT** the
  park interior. It is the field carrying the redlining signal; see
  `docs/compendium/parks.md` for the measurement and the retraction it corrected.

**`404`** is never returned; an empty `parks` array means no tick has been persisted yet.

---

## `GET /crowdcast/history?place={ID}&limit={N}`

Hourly rollup for one place, newest first. `limit` defaults to 168 (one week), capped at 720.

```json
{
  "place_id": "swope-park",
  "hours": [
    { "place_id": "swope-park", "hour_ts": 1785124800000, "avg_value": 41.2, "max_value": 44.0, "min_value": 38.6, "samples": 12 }
  ]
}
```

**`400`** — `{ "error": "place_required" }` if `place` is omitted.

---

## `GET /nearby.json?lat={LAT}&lon={LON}&limit={N}`

Ranks the registry against a caller position. `limit` defaults to 8, capped at 25.

```json
{
  "covered": true,
  "coverage": "Kansas City metro",
  "generated_at": 1785126903558,
  "privacy": "Coordinates are used only to build this response. Not stored, not logged, not shared.",
  "origin": { "lat": 39.0997, "lon": -94.5786 },
  "picks": { "closest": {}, "least_crowded": {}, "coolest": {} },
  "parks": []
}
```

- `coolness` (0–100) is derived from measured canopy, the impervious-based heat proxy and a
  water bonus. It is **weather-independent** — a relative property of the place, not a
  forecast.
- Outside the covered metro the response is `{ "covered": false, ... }` with an empty
  `parks` array and `nearest_covered_area_mi`. The service **DOES NOT** guess beyond its
  measured registry.

**`400`** — `{ "error": "lat_lon_required" }` if either is missing or non-numeric;
`{ "error": "lat_lon_out_of_range" }` if outside valid bounds.
