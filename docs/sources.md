> The system maintains parallel interpretation paths derived from shared observations.  
> These paths are updated iteratively and may diverge or converge over time, rather than being reduced to a single resolved state prematurely.  
> 
> Authoritative outputs and directives are produced as a time-bound coalescence of these paths, weighted according to their state at that point, and shall be acted upon within that context.

# Sources

This document specifies the `Source` interface, the procedure for onboarding a new source, and per-source detail for every source currently in the registry. Source fidelity is preserved; source authority is not asserted.

---

## The `Source` Interface

Every source is a value implementing `Source<T>` from `src/sources/types.ts`:

```ts
interface Source<T> {
  name: string;                                 // stable identifier (UPPER_SNAKE)
  cadenceMs: number;                            // minimum interval between fetches (Node)
  schema: z.ZodType<T[]>;                       // validated response shape
  isEnabled(ctx: SourceContext): boolean;       // false when env is missing
  fetch(ctx: SourceContext): Promise<T[]>;      // returns validated observations
  observedAt(data: T[]): { min: number; max: number };  // epoch-seconds bounds
  context?: boolean;                            // slow or heavy metro feed, see below
}
```

Sources are listed in `src/sources/registry.ts`. The runtime iterates the registry and:

- **SHALL** skip a source whose `isEnabled` returns false. Disabled sources are not error states.
- **MAY** skip a source whose `cadenceMs` has not elapsed since its previous fetch.
- **MUST NOT** persist an empty observation array.
- **MUST NOT** transform, normalize, or rename upstream fields.

### Context sources

A source marked `context: true` is a slow or heavy feed about the metro as a whole. The Worker treats it differently in four ways:

- It asks at the source's own `cadenceMs`, not every cron firing. A failed source is asked again on the next firing.
- It stores an answer only when it differs from the last one. `/sources/status` says when the source last answered; the snapshot's `fetched_at` says when the answer last changed.
- Each collection published at `/field/current` points to its last stored answer. An answer older than the source's lapse window (three missed fetches) counts as no answer.
- `collate()` leaves it out, so the collation behind the latents, and their history, mean what they did before.

Context sources cover the metro counties in `src/metro.ts`, whatever `RADIUS_MILES` says, and are enabled in those counties or within 45 miles of downtown Kansas City.

### Metro counties

`METRO_COUNTIES` in `src/metro.ts` is the one list: Jackson, Clay, Platte, Cass, Ray, Clinton and Lafayette in Missouri; Johnson, Wyandotte, Leavenworth and Miami in Kansas. Changing it changes every source below, the alerts and the page. Each entry needs a FIPS code, the NWS forecast zone, a point in the main town, and the bounds from Census TIGERweb.

Coverage has these gaps: RideKC runs in the seven inner counties; no gauge stands in Clinton County; no airport in Ray, Lafayette or Miami reports weather.

### Reach

For Forecast's own area, every source asks for all the metro counties plus the `RADIUS_MILES` home circle, and rows outside both are dropped. `requestBox`, `requestCircle` and `inRequest` in `src/metro.ts` do this from the county list.

Signals split the same batch two ways:

- **Metro-wide**: lowest visibility, peak AQI, fire detections, lightning count. The summary names the station or site, or how far the closest fire is from downtown.
- **Near downtown** (`nearRows`, within `RADIUS_MILES`): everything that averages or combines sources, event presence, airspace notices, and the park board's temperature and heat alert. A station 45 miles out never stands in for downtown.

---

## Onboarding Procedure

1. Add a new module `src/sources/<name>.ts` exporting a `Source` value, and its credit, worded as its terms ask, to `CREDITS` in `src/credits.ts`.
2. Define the Zod schema. Field names **MUST** match the upstream response exactly.
3. Implement `isEnabled` to check for the credentials or configuration the source requires. A source with no preconditions returns `true`.
4. Implement `fetch` to obtain raw data, validate it with the schema, and return the array. Validation failure **MUST** throw.
5. Implement `observedAt` to extract epoch-seconds bounds from the validated payload. If the source carries no per-observation timestamp, return the fetch time for both bounds.
6. Register the source in `src/sources/registry.ts`.
7. Add its entry to `SOURCE_POLICIES` and `stampsFor` in `src/source_policy.ts`. A test fails without it.

> [!CAUTION]
> A source whose response shape is unstable **MUST NOT** be added without explicit handling of the variation in its Zod schema. Silent coercion is a structural failure.

No further edits to `store`, `collate`, `server`, or the Worker entry are required. The registry is the single point of truth.

---

## Active Sources

### METAR — `src/sources/metar.ts`

Surface aviation weather observations.

- **Endpoint**: `https://aviationweather.gov/api/data/metar?bbox={S,W,N,E}&format=json`
- **Authentication**: none; requests carry a `User-Agent`, as AWC asks of API clients
- **Geographic resolution**: the metro box (see Reach), rounded to four decimals (AWC answers 400 to long float tails); stations nearest downtown come first
- **Variation**: a station may omit or null any sensor field and sends `"VRB"` for variable wind; the schema allows both rather than dropping the batch
- **Cadence**: 5 minutes
- **Always enabled**

### AIRNOW — `src/sources/airnow.ts`

Surface air quality observations (O3, PM2.5, PM10).

- **Endpoint**: `https://www.airnowapi.org/aq/observation/current/ziplatlong/?latitude=&longitude=&API_KEY=&format=application/json`
- **Authentication**: `AIRNOW_API_KEY` (free)
- **History**: AirNow retired `/aq/observation/latLong/current/` on 2026-10-01; it answers 410. The current service picks the nearest reporting area itself and ignores `distance`.
- **Reach**: the service answers a point with the closest monitor within 50 miles for each pollutant, so the metro is asked once per county (11 requests a run, 132 an hour, against a limit of 500 per key). Each monitor and pollutant is kept once, and only when its `siteID` starts with a metro county's FIPS code.
- **Variation**: the current service names fields in camelCase (`reportingAreaName`, `parameterName`, `nowcastAQI`, `aqiCategoryName`, `hourObserved` as `"HH:MM"`). Rows are stored as sent; older snapshots hold the retired service's PascalCase rows. Downstream code reads both through `readAirNow` in `src/sources/airnow.ts`.
- **Display**: AirNow's [data use guidelines](https://docs.airnowapi.org/docs/DataUseGuidelines.pdf) require displays to mark its data preliminary, so the Data page says "Preliminary" once, on its air monitors
- **Empty result**: HTTP 200 with a `{"WebServiceError":[…]}` envelope. That is treated as empty, except a retirement or key error, which fails the run.
- **Cadence**: 5 minutes
- **Enabled when**: `AIRNOW_API_KEY` is set

### FIRMS — `src/sources/firms.ts`

Active fire detections from VIIRS (NASA FIRMS).

- **Endpoint**: `https://firms.modaps.eosdis.nasa.gov/api/area/csv/{KEY}/VIIRS_SNPP_NRT/{bbox}/1`
- **Authentication**: `FIRMS_MAP_KEY`
- **Geographic resolution**: the metro box (see Reach)
- **Format**: CSV; parsed in-source
- **Cadence**: 60 minutes
- **Enabled when**: `FIRMS_MAP_KEY` is set

### HRRR_SMOKE — `src/sources/hrrr_smoke.ts`

Surface and column smoke from HRRR-Smoke, expected via a JSON proxy (the upstream native format is GRIB2 and is **NOT** decoded in-process).

- **Endpoint**: configured via `HRRR_SMOKE_ENDPOINT`
- **Authentication**: none beyond the endpoint URL
- **Cadence**: 60 minutes
- **Enabled when**: `HRRR_SMOKE_ENDPOINT` is set

### NEXRAD — `src/sources/nexrad.ts`

Latest Level-2 radar scan metadata from `s3://unidata-nexrad-level2`. This source records *the existence and key of* the most recent scan per station. It **DOES NOT** decode the radar volume.

- **Endpoint**: `https://unidata-nexrad-level2.s3.amazonaws.com/?list-type=2&prefix={YYYY}/{MM}/{DD}/{STATION}/&max-keys=1000`
- **Authentication**: none
- **Cadence**: 10 minutes
- **Enabled when**: `NEXRAD_STATIONS` is set (comma-separated station IDs). Production sets `KEAX` (Kansas City / Pleasant Hill) in `wrangler.toml`.
- **Reach**: every corner of the 11 counties is within 143 miles of KEAX, its short-range limit
- **Selection**: S3 lists keys in ascending order, so the newest volume is the last non-`_MDM` key of the UTC day, falling back to the previous day just after midnight. A run where every station's listing fails is an error, not an empty result.

### NLDN — `src/sources/nldn.ts`

Lightning detections from the National Lightning Detection Network. Subscription-gated.

- **Endpoint**: configured via `NLDN_ENDPOINT`
- **Authentication**: `Bearer NLDN_TOKEN`
- **Cadence**: 5 minutes
- **Enabled when**: both `NLDN_TOKEN` and `NLDN_ENDPOINT` are set

### EVENTS — `src/sources/events.ts`

Local event context. This is a canonical event-context adapter rather than a single upstream-native shape, so each record carries `provider` and `provider_id`. PredictHQ is the first provider; Ticketmaster, KCMO/Socrata, Eventbrite, and other adapters can be added later without changing downstream latent inputs.

- **Endpoint**: `https://api.predicthq.com/v1/events/`
- **Authentication**: `Bearer PREDICTHQ_API_KEY`
- **Geographic resolution**: `within={miles}mi@{lat},{lon}`, the metro circle (see Reach)
- **Window**: `EVENTS_LOOKAHEAD_HOURS` from fetch time, default 24
- **Timezone**: `EVENTS_TIMEZONE`, default `America/Chicago`
- **Cadence**: 30 minutes
- **Enabled when**: `PREDICTHQ_API_KEY` is set
- **Notes**: Event completeness is subscription and provider dependent. Absence of event rows is not proof that no events exist.

### NOTAM — `src/sources/notam.ts` (polled)

Airspace notices from the FAA NOTAM Management Service (NMS) API, polled by the same tick as every other source. No always-on process is needed.

- **Token**: `POST {FAA_NMS_AUTH_URL}` with HTTP Basic `client_id:client_secret` and `grant_type=client_credentials`; the bearer token is cached per isolate and renewed a minute before it expires
- **Endpoint**: `GET {FAA_NMS_BASE_URL}/v1/notams?latitude=&longitude=&radius=` with header `nmsResponseFormat: GEOJSON`; the metro circle (see Reach), in nautical miles, capped at 100
- **Defaults**: production, `https://api-nms.aim.faa.gov/nmsapi` and `https://api-nms.aim.faa.gov/v1/auth/token`. Staging is `https://api-staging.cgifederal-aim.com/nmsapi` and `/v1/auth/token` on the same host.
- **Authentication**: `FAA_NMS_CLIENT_ID` and `FAA_NMS_CLIENT_SECRET`, issued by the FAA on request (not self-serve)
- **Schema**: each GeoJSON feature's `properties.coreNOTAMData.notam` is mapped to the canonical `NotamRecord` in `src/notam-schema.ts`. Features without a number, location, text or issue time are dropped; `PERM` and other non-dates leave `effective_end` unset.
- **Cadence**: 15 minutes (Node); every cron firing on the Worker
- **Enabled when**: both NMS credentials are set
- **Caveat**: the FAA hands out the endpoint documentation with the credentials. The paths, header and field names here follow the published NMS clients and **SHOULD** be checked against that documentation on first use.

### NWS_ALERTS — `src/sources/nws_alerts.ts`

Active National Weather Service watches, warnings and advisories.

- **Endpoint**: `https://api.weather.gov/alerts/active?zone=` with the forecast zone and county code of every metro county, for Forecast's own area; `?point={lat},{lon}` when the location is outside the metro
- **Order**: for the area, warnings first, then watches, then by how many metro counties an alert covers, because readers that show one alert take the first
- **Wording**: `alertWhat` names the counties when an alert covers only some of the metro
- **Authentication**: none
- **Cadence**: 5 minutes
- **Always enabled**

### NWS_FORECAST — `src/sources/nws_forecast.ts` (context)

The Weather Service's forecast grid, at one point in each metro county. A forecast, never an observation.

- **Endpoints**: `https://api.weather.gov/points/{lat},{lon}` once per isolate to find the grid cell, then `/gridpoints/{office}/{x},{y}`
- **Kept**: temperature, apparent temperature, wind gust, chance of precipitation, liquid, snow and ice, each with its upstream `uom` and `validTime`/`value` pairs, for 60 hours after `updateTime`
- **Variation**: one county failing leaves the other ten; all failing fails the run
- **Authentication**: none
- **Cadence**: 60 minutes

### NWPS — `src/sources/nwps.ts` (context)

Creek and river levels from NOAA's National Water Prediction Service.

- **Endpoint**: `https://api.water.noaa.gov/nwps/v1/gauges` with the box around the metro counties; gauges outside them are dropped
- **Variation**: no reading is sent as `-999`, a year-1 `validTime`, or the categories `obs_not_current`, `out_of_service` and `not_defined`. They are stored as sent. Read levels through `currentGaugeReading`, which returns null for them and for readings over 6 hours old; a silent gauge is **NOT** evidence of no flooding.
- **Authentication**: none
- **Cadence**: 15 minutes

### RIDEKC_ALERTS and RIDEKC_VEHICLES — `src/sources/ridekc.ts` (context)

RideKC detours and service alerts, and live bus positions, on both sides of the state line.

- **Endpoints**: `https://api.goswift.ly/real-time/kcata/gtfs-rt-alerts/v2` and `/gtfs-rt-vehicle-positions`, both `?format=json`. Swiftly runs RideKC's real-time feed; its [API reference](https://docs.goswift.ly/docs/realtime-standalone/d08fc97489edb-swiftly-api-reference) describes them.
- **Shape**: GTFS-realtime entities, flattened to the fields Forecast uses. Keys are read as `active_period` or `activePeriod`, and times as numbers or strings, because JSON writers for GTFS-realtime differ on both.
- **Times**: epoch seconds. An alert with no period applies for as long as the feed carries it.
- **Filtering**: vehicles with no route, position or time are dropped; license plates are not kept
- **Authentication**: `SWIFTLY_API_KEY`, sent as the `Authorization` header
- **Enabled when**: `SWIFTLY_API_KEY` is set. The bus card appears with it.
- **Records**: `restricted`. Swiftly's [license](https://www.goswift.ly/api-license) bars passing its data on, so `/snapshots/RIDEKC_ALERTS` and `/snapshots/RIDEKC_VEHICLES` answer 404; the pages show the alerts, and the `buses` card in `/field/current` gives counts only.
- **Cadence**: 10 minutes

### MODOT_ROADS and KDOT_ROADS — `src/sources/road_events.ts` (context)

Work zones, closures and detours reported to the two state road departments, both in the national WZDx format.

- **Endpoints**: `https://traveler.modot.org/timconfig/feed/desktop/mo_wzdx.json` (WZDx 4.1) and `https://ks.carsprogram.org/carsapi_v1/api/wzdx` (WZDx 4.0, redirects to `kscars.kandrive.gov`)
- **Two sources, not one**: a state whose feed is down reads as missing, not as a state with no closures
- **Filtering**: events touching a metro county that are in effect or start within 7 days. A statewide file with no events at all fails the run.
- **Shape**: `core_details` and the event's dates and impact, with upstream names, in one flat record; the road's full path is reduced to its two ends
- **Authentication**: none; both feeds are CC0
- **Cadence**: 60 minutes

### CDC_ED_VISITS — `src/sources/cdc_ed.ts` (context)

Share of emergency-room visits for flu, COVID and RSV, by county and week, from CDC's National Syndromic Surveillance Program.

- **Endpoint**: `https://data.cdc.gov/resource/rdmq-nq56.json`, filtered to the metro counties' FIPS codes; the newest week per county is kept
- **Resolution**: CDC measures hospital service areas and repeats an area's figure for each county in it. Group by `hsa_nci_id` before comparing counties.
- **Authentication**: none
- **Cadence**: 12 hours; CDC updates weekly

### NOTAM — `relay/notam/` (optional push)

The SWIM JMS relay still works and writes into the same `NOTAM` snapshots, but nothing requires it. It needs a host with persistent outbound TLS to `tcps://ems1.swim.faa.gov:55443`, which the Worker cannot open.

- **Upstream**: FAA SWIM, message VPN `AIM_FNS`, AIXM 5.1 Basic Messages with FNS Event extensions
- **Authentication (upstream)**: Solace username + password + queue, provisioned through the SWIM portal
- **Authentication (downstream)**: relay POSTs to the Worker at `/ingest/notam` with bearer `INGEST_TOKEN`
- **Schema**: canonical `NotamRecord` declared in `src/notam-schema.ts`; the AIXM XML is **NOT** preserved
- **Filtering**: relay drops records outside `USER_LAT/LON + RADIUS_MILES` before forwarding (set `GEO_FILTER=0` to forward the national firehose)
- **Cadence**: continuous — no polling; messages arrive as the FAA publishes them
