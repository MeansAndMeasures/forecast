# Temporal and source-health contracts

How Forecast decides whether a piece of evidence speaks to now, and what each source's health means. This is F4 of the build-out, steps 79 to 114 of the reconstruction plan. Step numbers are in brackets.

Code: `src/temporal.ts` (representation and evaluation), `src/source_policy.ts` (per-source and per-metric numbers, upstream timestamp extraction), `src/source_health.ts` (health, coverage, freshness). Nothing here changes what the public page shows; F5 and F7 build on it.

## Cadences [79, 80, 81]

| Source | Upstream publishes | Adapter `cadenceMs` | Production asks | Evidence kind |
|---|---|---|---|---|
| METAR | routine reports hourly, specials in between | 5 min | every 5 min | observation |
| AIRNOW | hourly NowCast AQI, posted after the hour closes | 5 min | every 5 min | observation |
| FIRMS | VIIRS S-NPP overpasses, about twice a day | 60 min | every 5 min | detection |
| HRRR_SMOKE | hourly model runs, hourly valid times | 60 min | every 5 min | forecast |
| NEXRAD | a volume every 4 to 10 minutes, by scan strategy | 10 min | every 5 min | observation |
| NLDN | strokes as they are detected | 5 min | every 5 min | detection |
| EVENTS | whenever listings change | 30 min | every 5 min | scheduled |
| NWS_ALERTS | as forecasters issue, update and cancel | 5 min | every 5 min | alert |
| NOTAM | as notices are issued | 15 min | every 5 min | alert |
| NWS_FORECAST | as forecasters revise the grid, through the day | 60 min | every 60 min | forecast |
| NWPS | every 15 to 60 minutes per gauge | 15 min | every 15 min | observation |
| RIDEKC_ALERTS | as RideKC posts them | 10 min | every 10 min | alert |
| RIDEKC_VEHICLES | about every minute | 10 min | every 10 min | observation |
| MODOT_ROADS, KDOT_ROADS | as the states post them | 60 min | every 60 min | alert |
| CDC_ED_VISITS | weekly | 12 h | every 12 h | observation |

The last seven rows are context sources: the Worker asks them at their own cadence (`docs/sources.md`). For the rest, the Worker's cron fires every 5 minutes and runs every enabled source each time, ignoring `cadenceMs`; only the Node loop honours it [81]. FIRMS is therefore asked twelve times an hour for data that changes twice a day, and EVENTS six times for listings that change rarely. That costs upstream calls and storage (a nonempty answer is stored every time), not correctness. Honouring `cadenceMs` in the Worker for those sources is left for the history-storage work (R3a), where storage volume is the subject.

## The one-hour collation window [82]

`collate()` keeps a source's newest snapshot when it was **fetched** within `COLLATION_MAX_AGE_MS` (one hour). That is a retrieval window, not an observation window. A METAR snapshot fetched two minutes ago whose stations last reported three hours ago passes it, and so does an AirNow snapshot holding a reading from early morning.

F4 leaves collation as it is, so the latents stored every tick keep their meaning and their history stays comparable. Whether something is current is decided by the contract below, per record, and the public API (F7) asks the contract, not the collation.

## Representation [86 to 90]

Every instant in the contract is epoch milliseconds, UTC. Storage keeps its own units (`fetched_at` in ms, `observed_at_min`/`observed_at_max` in epoch seconds); `fromEpochSeconds` converts at the edge.

| Instant | Meaning | Comes from |
|---|---|---|
| `observed_at` | when upstream says the thing was measured or detected | the upstream's own field, never Forecast's clock |
| `retrieved_at` | when Forecast fetched it | snapshot `fetched_at` |
| `derived_at` | when Forecast computed a value from it | latent `ts` |
| `effective_from` / `effective_until` | the window a condition applies to | NWS onset (else effective, else sent) and ends; NOTAM effective start and end; event start and end; HRRR valid hour |
| `expires_at` | when the record itself stops being valid information | NWS `expires` |

NWS keeps two ends apart: `expires` is when the message lapses (a newer one usually replaces it), `ends` is when the hazard ends. They map to `expires_at` and `effective_until`.

## Upstream timestamps [91]

Snapshots keep each upstream row as sent, so the original timestamps are already preserved. `stampsFor(source, record, retrievedAt)` reads them per record. Where an upstream time can't be read, `observed_at` is null and the record assesses as `unknown_time`.

Two adapters substitute the fetch time in a snapshot's stored bounds when a row has no usable time: AirNow (a time zone the adapter doesn't know) and NOTAM (no `issued`). `stampsFor` does not repeat that substitution, so those rows can never pass as current.

NEXRAD's `ts` is the S3 upload time of the newest volume, which trails the scan by a few minutes. It carries the `upload_time_not_scan_time` qualification.

## Evaluation [92 to 98]

`assessTemporal(stamps, policy, now, requirement?)` returns one availability:

| Availability | Meaning |
|---|---|
| `current` | can back a statement about now |
| `historical` | a real observation, too old for now; fine for history views [97] |
| `pending` | its effective window hasn't started |
| `ended` | its effective window is over |
| `expired` | the record itself has lapsed |
| `unconfirmed` | its window covers now, but no retrieval has re-read it lately |
| `unknown_time` | no usable time, so currency can't be judged |
| `future_time` | an observation stamped more than 5 minutes ahead: bad data |

Observations and detections are judged by observation age alone. Retrieval age never makes anything current [98]; for windowed kinds it can only take currency away (`unconfirmed`), because an alert nobody has re-read in a while may have been cancelled.

### Age limits [83, 84, 85]

| Source or metric | Current while | Why |
|---|---|---|
| METAR: temperature, dewpoint, wind, gusts, visibility | 90 min | one missed hourly report |
| AIRNOW: ozone, PM2.5, PM10 AQI | 3 h | hourly values post an hour or two late, plus one missed hour |
| FIRMS fire detections | 24 h | the adapter asks for one day of detections |
| NEXRAD volume | 20 min | two to five volumes |
| NLDN strokes | 30 min | |
| NWS_ALERTS, NOTAM | in their window, re-read within 30 min (NWS) or 1 h (NOTAM) | |
| EVENTS, HRRR_SMOKE | in their window, re-read within 2 h | |
| NWPS gauge levels | 6 h | slow gauges report a few times a day |
| RIDEKC_VEHICLES | 15 min | a bus moves |
| CDC_ED_VISITS | 21 days | the newest week is up to 13 days old when read, plus a missed release |
| RIDEKC_ALERTS | in their window, re-read within 30 min | |
| NWS_FORECAST, MODOT_ROADS, KDOT_ROADS | in their window, re-read within 3 h | |

A metric may be stricter than its source, never looser (a test holds this). An interpretation that needs fresher data passes `{ maxAgeMs }`; the stricter of the two limits applies [85]. No interpretation sets one yet; the guidance registry (F6) is where they'll be defined.

### Step 99

The AirNow example from the plan, a retrieval at 15:09 holding an 08:00 reading, is a test in `test/temporal.test.ts`: observation age 7 h 9 min, retrieval age 0, availability `historical`, `usable_now` false. The 14:00 reading from the same retrieval is `current`.

## Source health [100 to 107]

The four run outcomes from PR #15 are unchanged: `ok` (data), `empty` (answered, nothing in it), `disabled` (no credentials) and `error` [100]. Migration 0006 adds two times per source in a new table, `source_run_times`, keyed like `source_runs`. It is a table of its own because every migration here must be safe to run twice, and SQLite can't add a column only if it's missing. `/sources/status` joins the two.

| Column | Meaning | Step |
|---|---|---|
| `last_ok_at` (from 0005) | last nonempty retrieval | 103 |
| `last_success_at` (0006) | last run that was `ok` or `empty`: the last time the query worked | 101, 102 |
| `last_observed_at` (0006) | newest observation time upstream stated, epoch ms, observation and detection sources only; never moves backwards | 104 |

The migration seeds `last_success_at` from what each `source_runs` row proves and leaves `last_observed_at` null until the next successful tick, because stored bounds can't tell a stated time from a fetch-time fallback. A rerun leaves rows the Worker has written since. Until 0006 is applied the Worker skips the new table, so deploy and migration can go in either order.

`assessSourceHealth` adds the expected cadence [105] and a source-level availability [106]:

| Availability | Meaning |
|---|---|
| `current` | queries work and the newest observation is within policy, or the source answered a valid zero |
| `lagging` | queries work, but the observations are old or the answer says nothing |
| `failing` | no successful query in three fetches: 15 minutes, or three times a context source's cadence |
| `disabled` | switched off for want of credentials |
| `never_run` | no tick has recorded it |

Rows from before 0006 have no observation time, so an observation source reads `lagging` until its first tick after the migration rather than `current` on retrieval alone. Record-level availability is `assessRecord` [107].

## Coverage [108 to 113]

| Coverage | Meaning | `absenceMeans` | `occurrenceCount(…, 0)` |
|---|---|---|---|
| `observed` | records that speak to now | | the count |
| `none_found` | monitored and found nothing: a valid zero | `no_occurrence` | 0 |
| `not_monitored` | missing data | `unknown` | null |

Only FIRMS, NLDN, NWS_ALERTS, NOTAM, EVENTS, RIDEKC_ALERTS, MODOT_ROADS and KDOT_ROADS can answer a valid zero. An empty answer from any other source is missing data. Missing data is neither good news nor bad news [109, 110]: callers get `unknown` or `null`, never a zero or a "clear".

`assessFreshness(snapshot, now)` counts a stored batch's records by availability [112]. Each health result carries qualifications [113]: the source's standing limits (`satellite_overpass_only`, `one_point_per_county`, …) plus any that apply now (`monitoring_lapsed`, `observations_outdated`, `credentials_missing`, `last_success_inferred`). They are codes, not wording; the content registry (F6) writes the text.

## Where health shows [114]

Source health is served at `/sources/status`, for operators and the technical reference. The public page and Crowd-Cast don't read it, and a test holds that. Health reaches the public only as a qualification on a finding, through the evidence contract (F5).
