/**
 * The temporal contract (reconstruction plan steps 86 to 99).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  HOUR,
  MINUTE,
  assessTemporal,
  effectivePhase,
  fromEpochSeconds,
  isExpired,
  observationAgeMs,
  parseUpstreamTime,
  retrievalAgeMs,
} from "../src/temporal";
import { latestStatedObservation, stampsFor } from "../src/source_policy";
import { assessFreshness, assessRecord } from "../src/source_health";

const NOW = Date.UTC(2026, 11, 11, 21, 9); // 15:09 CST, Dec 11 2026

test("timestamps are epoch ms; storage seconds convert at the edge", () => {
  assert.equal(fromEpochSeconds(1795737600), 1795737600000);
  assert.equal(fromEpochSeconds(0), null);
  assert.equal(fromEpochSeconds(undefined), null);
  assert.equal(parseUpstreamTime("2026-12-11T15:00:00-06:00"), Date.UTC(2026, 11, 11, 21));
  assert.equal(parseUpstreamTime("not a time"), null);
  assert.equal(parseUpstreamTime(null), null);
});

test("observation age and retrieval age are separate measurements", () => {
  const observed = NOW - 7 * HOUR;
  assert.equal(observationAgeMs(NOW, observed), 7 * HOUR);
  assert.equal(retrievalAgeMs(NOW, NOW), 0);
  assert.equal(observationAgeMs(NOW, null), null);
  // Up to five minutes ahead is clock skew, read as now; more is negative.
  assert.equal(observationAgeMs(NOW, NOW + 2 * MINUTE), 0);
  assert.equal(observationAgeMs(NOW, NOW + 20 * MINUTE), -20 * MINUTE);
});

test("effective periods: pending, in effect, ended; open bounds", () => {
  assert.equal(effectivePhase(NOW, { effective_from: NOW + HOUR }), "pending");
  assert.equal(effectivePhase(NOW, { effective_from: NOW - HOUR, effective_until: NOW + HOUR }), "in_effect");
  assert.equal(effectivePhase(NOW, { effective_until: NOW }), "ended");
  assert.equal(effectivePhase(NOW, {}), "in_effect");
});

test("expiration", () => {
  assert.equal(isExpired(NOW, NOW), true);
  assert.equal(isExpired(NOW, NOW + 1), false);
  assert.equal(isExpired(NOW, null), false);
});

test("observations: current within policy, historical beyond, never current without a time", () => {
  const policy = { kind: "observation" as const, currentMaxAgeMs: 90 * MINUTE };
  assert.equal(assessTemporal({ observed_at: NOW - HOUR, retrieved_at: NOW }, policy, NOW).availability, "current");
  assert.equal(assessTemporal({ observed_at: NOW - 2 * HOUR, retrieved_at: NOW }, policy, NOW).availability, "historical");
  assert.equal(assessTemporal({ observed_at: null, retrieved_at: NOW }, policy, NOW).availability, "unknown_time");
  assert.equal(assessTemporal({ observed_at: NOW + HOUR, retrieved_at: NOW }, policy, NOW).availability, "future_time");
});

test("a fresh retrieval never makes an old observation current (step 98)", () => {
  const policy = { kind: "observation" as const, currentMaxAgeMs: 90 * MINUTE };
  const a = assessTemporal({ observed_at: NOW - 6 * HOUR, retrieved_at: NOW }, policy, NOW);
  assert.equal(a.retrieval_age_ms, 0);
  assert.equal(a.usable_now, false);
  assert.equal(a.availability, "historical");
});

test("an interpretation can be stricter than its metric, never looser (step 85)", () => {
  const policy = { kind: "observation" as const, currentMaxAgeMs: 90 * MINUTE };
  const stamps = { observed_at: NOW - HOUR, retrieved_at: NOW };
  assert.equal(assessTemporal(stamps, policy, NOW, { maxAgeMs: 30 * MINUTE }).availability, "historical");
  assert.equal(assessTemporal({ ...stamps, observed_at: NOW - 2 * HOUR }, policy, NOW, { maxAgeMs: 4 * HOUR }).availability, "historical");
});

test("windowed records: pending, ended, expired, unconfirmed, current", () => {
  const alert = { kind: "alert" as const, reconfirmWithinMs: 30 * MINUTE };
  const inWindow = { retrieved_at: NOW, effective_from: NOW - HOUR, effective_until: NOW + HOUR };
  assert.equal(assessTemporal(inWindow, alert, NOW).availability, "current");
  assert.equal(assessTemporal({ ...inWindow, effective_from: NOW + HOUR }, alert, NOW).availability, "pending");
  assert.equal(assessTemporal({ ...inWindow, effective_until: NOW - 1 }, alert, NOW).availability, "ended");
  assert.equal(assessTemporal({ ...inWindow, expires_at: NOW - 1 }, alert, NOW).availability, "expired");
  // In its window, but nobody has re-read it for two hours: it may have been cancelled.
  assert.equal(assessTemporal({ ...inWindow, retrieved_at: NOW - 2 * HOUR }, alert, NOW).availability, "unconfirmed");
  assert.equal(assessTemporal({ retrieved_at: NOW }, alert, NOW).availability, "unknown_time");
});

test("step 99: AirNow retrieved at 15:09, observed at 08:00, is not current", () => {
  const reading = {
    dateObserved: "2026-12-11",
    hourObserved: 8,
    localTimeZone: "CST",
    reportingAreaName: "Kansas City",
    parameterName: "PM2.5",
    nowcastAQI: 42,
  };
  const stamps = stampsFor("AIRNOW", reading, NOW);
  assert.equal(stamps.observed_at, Date.UTC(2026, 11, 11, 14)); // 08:00 CST
  const a = assessRecord("AIRNOW", reading, NOW, NOW);
  assert.equal(a.retrieval_age_ms, 0);
  assert.equal(a.observation_age_ms, 7 * HOUR + 9 * MINUTE);
  assert.equal(a.availability, "historical");
  assert.equal(a.usable_now, false);

  // The same retrieval with the 14:00 reading is current.
  const fresh = { ...reading, hourObserved: 14 };
  assert.equal(assessRecord("AIRNOW", fresh, NOW, NOW).availability, "current");

  // A batch retrieved a minute ago holding only the 08:00 reading backs nothing current.
  const summary = assessFreshness({ source: "AIRNOW", fetched_at: NOW - MINUTE, data: [reading] }, NOW);
  assert.equal(summary.usable_now, 0);
  assert.equal(summary.by_availability.historical, 1);
});

test("an AirNow zone we don't know gives no observation time, not the fetch time", () => {
  const reading = { dateObserved: "2026-12-11", hourObserved: 14, localTimeZone: "XST", parameterName: "OZONE", nowcastAQI: 20 };
  assert.equal(stampsFor("AIRNOW", reading, NOW).observed_at, null);
  assert.equal(assessRecord("AIRNOW", reading, NOW, NOW).availability, "unknown_time");
  assert.equal(latestStatedObservation("AIRNOW", [reading], NOW), null);
});

test("upstream timestamps are read from each source's own fields (step 91)", () => {
  assert.equal(stampsFor("METAR", { obsTime: 1795737600 }, NOW).observed_at, 1795737600000);
  assert.equal(
    stampsFor("FIRMS", { acq_date: "2026-12-11", acq_time: "0812" }, NOW).observed_at,
    Date.UTC(2026, 11, 11, 8, 12),
  );
  assert.equal(stampsFor("FIRMS", { acq_date: "2026-12-11", acq_time: 812 }, NOW).observed_at, Date.UTC(2026, 11, 11, 8, 12));
  assert.equal(stampsFor("NEXRAD", { station: "KEAX", ts: 1795737600 }, NOW).observed_at, 1795737600000);

  const alert = stampsFor(
    "NWS_ALERTS",
    {
      sent: "2026-12-11T12:00:00-06:00",
      effective: "2026-12-11T12:00:00-06:00",
      onset: "2026-12-11T18:00:00-06:00",
      expires: "2026-12-11T20:00:00-06:00",
      ends: "2026-12-12T06:00:00-06:00",
    },
    NOW,
  );
  assert.equal(alert.effective_from, Date.UTC(2026, 11, 12, 0)); // onset, not effective
  assert.equal(alert.effective_until, Date.UTC(2026, 11, 12, 12)); // ends
  assert.equal(alert.expires_at, Date.UTC(2026, 11, 12, 2)); // expires
  assert.equal(assessRecord("NWS_ALERTS", { onset: "2026-12-11T18:00:00-06:00" }, NOW, NOW).availability, "pending");

  const notam = stampsFor("NOTAM", { issued: "2026-12-10T00:00:00Z", effective_start: "2026-12-11T00:00:00Z" }, NOW);
  assert.equal(notam.effective_from, Date.UTC(2026, 11, 11));
  assert.equal(notam.effective_until, null);

  const ev = stampsFor("EVENTS", { starts_at: "2026-12-11T19:00:00Z", ends_at: "2026-12-11T23:00:00Z" }, NOW);
  assert.equal(assessTemporal(ev, { kind: "scheduled", reconfirmWithinMs: 2 * HOUR }, NOW).availability, "current");

  const smoke = stampsFor("HRRR_SMOKE", { runTs: 1, validTs: Math.floor(NOW / 1000) - 600 }, NOW);
  assert.equal(smoke.effective_until! - smoke.effective_from!, HOUR);
});

test("the last stated observation skips future stamps and windowed sources", () => {
  const rows = [{ obsTime: (NOW - HOUR) / 1000 }, { obsTime: (NOW + HOUR) / 1000 }, { obsTime: (NOW - 2 * HOUR) / 1000 }];
  assert.equal(latestStatedObservation("METAR", rows, NOW), NOW - HOUR);
  assert.equal(latestStatedObservation("NWS_ALERTS", [{ sent: "2026-12-11T12:00:00Z" }], NOW), null);
  assert.equal(latestStatedObservation("UNKNOWN", rows, NOW), null);
});
