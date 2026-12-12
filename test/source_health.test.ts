/**
 * Source-health semantics and coverage (reconstruction plan steps 100 to 114).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { HOUR, MINUTE } from "../src/temporal";
import { SOURCE_POLICIES, METRIC_POLICIES } from "../src/source_policy";
import { SourceRunRecord, absenceMeans, assessSourceHealth, occurrenceCount } from "../src/source_health";
import { knownSourceNames } from "../src/sources/registry";
import { renderFrontendHtml } from "../src/frontend";

const NOW = Date.UTC(2026, 11, 11, 21, 9);

function run(source: string, over: Partial<SourceRunRecord> = {}): SourceRunRecord {
  return {
    source,
    ran_at: NOW - MINUTE,
    status: "ok",
    record_count: 1,
    error: null,
    last_ok_at: NOW - MINUTE,
    last_error_at: null,
    last_success_at: NOW - MINUTE,
    last_observed_at: NOW - 20 * MINUTE,
    ...over,
  };
}

test("every source that can hold snapshots has a policy, and metrics point at real sources", () => {
  for (const name of knownSourceNames()) assert.ok(SOURCE_POLICIES[name], name);
  for (const m of Object.values(METRIC_POLICIES)) {
    const src = SOURCE_POLICIES[m.source];
    assert.ok(src, m.metric);
    // A metric may be stricter than its source, never looser.
    if (src.currentMaxAgeMs !== undefined) assert.ok(m.currentMaxAgeMs <= src.currentMaxAgeMs, m.metric);
  }
});

test("never run and disabled are not monitoring", () => {
  const never = assessSourceHealth("NLDN", undefined, NOW);
  assert.equal(never.outcome, "never_run");
  assert.equal(never.availability, "never_run");
  assert.equal(never.coverage, "not_monitored");

  const off = assessSourceHealth("NOTAM", run("NOTAM", { status: "disabled", last_ok_at: null, last_success_at: null }), NOW);
  assert.equal(off.availability, "disabled");
  assert.ok(off.qualifications.includes("credentials_missing"));
  assert.equal(occurrenceCount(off, 0), null);
});

test("the four outcomes from PR #15 pass through unchanged", () => {
  for (const status of ["ok", "empty", "disabled", "error"] as const) {
    assert.equal(assessSourceHealth("METAR", run("METAR", { status }), NOW).outcome, status);
  }
});

test("a fresh observation is current; a fresh retrieval of an old one is not", () => {
  const fresh = assessSourceHealth("METAR", run("METAR"), NOW);
  assert.equal(fresh.availability, "current");
  assert.equal(fresh.coverage, "observed");

  const old = assessSourceHealth("METAR", run("METAR", { last_observed_at: NOW - 5 * HOUR }), NOW);
  assert.equal(old.last_success_at, NOW - MINUTE);
  assert.equal(old.availability, "lagging");
  assert.equal(old.coverage, "not_monitored");
  assert.ok(old.qualifications.includes("observations_outdated"));
});

test("successful retrieval and nonempty retrieval are told apart", () => {
  const h = assessSourceHealth(
    "FIRMS",
    run("FIRMS", { status: "empty", last_ok_at: NOW - 3 * 24 * HOUR, last_success_at: NOW - MINUTE, last_observed_at: NOW - 3 * 24 * HOUR }),
    NOW,
  );
  assert.equal(h.last_success_at, NOW - MINUTE);
  assert.equal(h.last_nonempty_at, NOW - 3 * 24 * HOUR);
});

test("an empty answer is a valid zero only for sources that monitor for occurrences", () => {
  const fires = assessSourceHealth("FIRMS", run("FIRMS", { status: "empty", record_count: 0 }), NOW);
  assert.equal(fires.availability, "current");
  assert.equal(fires.coverage, "none_found");
  assert.equal(occurrenceCount(fires, 0), 0);
  assert.equal(absenceMeans(fires), "no_occurrence");
  assert.ok(fires.qualifications.includes("satellite_overpass_only"));

  const alerts = assessSourceHealth("NWS_ALERTS", run("NWS_ALERTS", { status: "empty", record_count: 0 }), NOW);
  assert.equal(alerts.coverage, "none_found");

  // No METAR station answering says nothing about the weather.
  const wx = assessSourceHealth("METAR", run("METAR", { status: "empty", record_count: 0 }), NOW);
  assert.equal(wx.availability, "lagging");
  assert.equal(wx.coverage, "not_monitored");
  assert.equal(occurrenceCount(wx, 0), null);
  assert.equal(absenceMeans(wx), "unknown");
});

test("a lapsed monitor's silence is missing data, neither good nor bad news", () => {
  const h = assessSourceHealth(
    "FIRMS",
    run("FIRMS", { status: "error", ran_at: NOW - MINUTE, last_success_at: NOW - 2 * HOUR, error: "503" }),
    NOW,
  );
  assert.equal(h.availability, "failing");
  assert.equal(h.coverage, "not_monitored");
  assert.ok(h.qualifications.includes("monitoring_lapsed"));
  assert.equal(absenceMeans(h), "unknown");
  assert.equal(occurrenceCount(h, 0), null);
});

test("a brief error inside the lapse window keeps a recent observation current", () => {
  const h = assessSourceHealth(
    "METAR",
    run("METAR", { status: "error", ran_at: NOW - MINUTE, last_success_at: NOW - 6 * MINUTE, error: "timeout" }),
    NOW,
  );
  assert.equal(h.availability, "current");
  // An alert feed that just errored can't vouch for its last answer.
  const a = assessSourceHealth("NWS_ALERTS", run("NWS_ALERTS", { status: "error", last_success_at: NOW - 6 * MINUTE }), NOW);
  assert.equal(a.availability, "lagging");
});

test("rows from before migration 0006 never read as current from retrieval alone", () => {
  const legacy = run("METAR", { last_success_at: null, last_observed_at: null });
  const h = assessSourceHealth("METAR", legacy, NOW);
  assert.equal(h.last_success_at, legacy.ran_at);
  assert.equal(h.availability, "lagging");

  const erroring = assessSourceHealth(
    "METAR",
    run("METAR", { status: "error", last_success_at: null, last_observed_at: null, last_ok_at: NOW - 10 * MINUTE }),
    NOW,
  );
  assert.equal(erroring.last_success_at, NOW - 10 * MINUTE);
  assert.ok(erroring.qualifications.includes("last_success_inferred"));
});

test("health carries the expected cadences", () => {
  const h = assessSourceHealth("METAR", run("METAR"), NOW);
  assert.equal(h.expected_publish_cadence_ms, HOUR);
  assert.equal(h.retrieval_cadence_ms, 5 * MINUTE);
  assert.equal(assessSourceHealth("NLDN", undefined, NOW).expected_publish_cadence_ms, null);
});

test("source health is not page content: the public page doesn't read /sources/status (step 114)", () => {
  assert.equal(renderFrontendHtml().includes("/sources/status"), false);
  const crowdcast = readFileSync(join(__dirname, "..", "src", "crowdcast_page.ts"), "utf8");
  assert.equal(crowdcast.includes("/sources/status"), false);
});
