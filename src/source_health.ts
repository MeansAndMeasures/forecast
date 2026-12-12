/**
 * Source-health semantics and coverage assessment (reconstruction plan steps
 * 100 to 114).
 *
 * The four run outcomes from PR #15 stay exactly as they are (step 100):
 * ok (data), empty (asked, nothing came back), disabled (no credentials),
 * error (the query failed). This module reads them together with the times
 * kept in source_runs and says, per source, whether monitoring is live and
 * whether the latest observation speaks to now.
 *
 * Everything here is reference metadata. It is served at /sources/status and
 * used to qualify findings; it is not page content by itself (step 114).
 */
import { SourcePolicy, CoverageQualification, sourcePolicy, stampsFor, metricPolicy } from "./source_policy";
import { Availability, Instant, TemporalAssessment, assessTemporal } from "./temporal";

export type SourceOutcome = "ok" | "empty" | "disabled" | "error";

/** One source_runs row. The two newest columns are null before migration 0006. */
export type SourceRunRecord = {
  source: string;
  ran_at: number;
  status: SourceOutcome;
  record_count: number;
  error: string | null;
  /** Last run with status ok: the last nonempty retrieval (step 103). */
  last_ok_at: number | null;
  last_error_at: number | null;
  /** Last run with status ok or empty: the last successful query (step 102). Migration 0006. */
  last_success_at: number | null;
  /** Newest observation time upstream stated, epoch ms (step 104). Migration 0006. */
  last_observed_at: number | null;
};

/**
 * Step 106: whether a source can back a current assessment right now.
 *
 * - current      queries succeed and the newest observation is within policy, or
 *                the source answered a valid zero (no fires, no alerts).
 * - lagging      queries succeed but the newest observation is too old, or the
 *                source keeps answering with nothing that says anything.
 * - failing      no successful query within the lapse window.
 * - disabled     switched off for want of credentials or configuration.
 * - never_run    no tick has recorded the source.
 */
export type SourceAvailability = "current" | "lagging" | "failing" | "disabled" | "never_run";

/**
 * Steps 108 to 110: what the source's latest answer lets anyone say.
 *
 * - observed           records that speak to now.
 * - none_found         monitored and found nothing: a valid zero.
 * - not_monitored      no usable monitoring: missing data, which is neither
 *                      good news nor bad news.
 */
export type CoverageState = "observed" | "none_found" | "not_monitored";

export type SourceHealth = {
  source: string;
  outcome: SourceOutcome | "never_run";
  last_run_at: number | null;
  last_success_at: number | null;
  last_nonempty_at: number | null;
  last_observed_at: number | null;
  last_error_at: number | null;
  expected_publish_cadence_ms: number | null;
  retrieval_cadence_ms: number | null;
  availability: SourceAvailability;
  coverage: CoverageState;
  /** Standing limits of the source plus any that apply right now (step 113). */
  qualifications: Qualification[];
};

export type Qualification =
  | CoverageQualification
  | "credentials_missing"
  | "monitoring_lapsed"
  | "observations_outdated"
  | "no_policy"
  | "last_success_inferred";

/**
 * Step 102 before migration 0006: a source whose last run was ok or empty
 * succeeded then; otherwise the last nonempty run is the latest success we can
 * prove. Marked with `last_success_inferred` when it comes from here.
 */
function lastSuccess(run: SourceRunRecord): { at: number | null; inferred: boolean } {
  if (run.last_success_at !== null && run.last_success_at !== undefined) return { at: run.last_success_at, inferred: false };
  if (run.status === "ok" || run.status === "empty") return { at: run.ran_at, inferred: false };
  return { at: run.last_ok_at ?? null, inferred: true };
}

/** Steps 101 to 106 and 112: one source's health from its source_runs row. */
export function assessSourceHealth(source: string, run: SourceRunRecord | undefined, now: Instant): SourceHealth {
  const policy = sourcePolicy(source);
  const standing: Qualification[] = policy ? [...policy.qualifications] : ["no_policy"];
  const base = {
    source,
    expected_publish_cadence_ms: policy?.publishCadenceMs ?? null,
    retrieval_cadence_ms: policy?.retrievalCadenceMs ?? null,
  };

  if (!run) {
    return {
      ...base,
      outcome: "never_run",
      last_run_at: null,
      last_success_at: null,
      last_nonempty_at: null,
      last_observed_at: null,
      last_error_at: null,
      availability: "never_run",
      coverage: "not_monitored",
      qualifications: standing,
    };
  }

  const success = lastSuccess(run);
  const times = {
    last_run_at: run.ran_at,
    last_success_at: success.at,
    last_nonempty_at: run.last_ok_at ?? null,
    last_observed_at: run.last_observed_at ?? null,
    last_error_at: run.last_error_at ?? null,
  };
  const quals = [...standing, ...(success.inferred ? (["last_success_inferred"] as const) : [])];

  if (run.status === "disabled") {
    return { ...base, ...times, outcome: run.status, availability: "disabled", coverage: "not_monitored", qualifications: [...quals, "credentials_missing"] };
  }

  const lapse = policy?.monitoringLapseMs ?? 0;
  const monitoring = success.at !== null && now - success.at <= lapse;
  if (!monitoring) {
    return { ...base, ...times, outcome: run.status, availability: "failing", coverage: "not_monitored", qualifications: [...quals, "monitoring_lapsed"] };
  }

  const verdict = liveVerdict(policy, run, now);
  return {
    ...base,
    ...times,
    outcome: run.status,
    availability: verdict.availability,
    coverage: verdict.coverage,
    qualifications: verdict.outdated ? [...quals, "observations_outdated"] : quals,
  };
}

function liveVerdict(
  policy: SourcePolicy | undefined,
  run: SourceRunRecord,
  now: Instant,
): { availability: SourceAvailability; coverage: CoverageState; outdated: boolean } {
  if (!policy) return { availability: "lagging", coverage: "not_monitored", outdated: false };

  // The latest query came back empty. Whether that is a finding depends on the
  // source: no fire detections is a valid zero, no METAR stations is not.
  if (run.status === "empty") {
    return policy.emptyMeans === "none_found"
      ? { availability: "current", coverage: "none_found", outdated: false }
      : { availability: "lagging", coverage: "not_monitored", outdated: false };
  }

  // Monitoring is live but the latest query errored: the last answer stands
  // only if it is still recent enough on its own terms, judged below.
  if (policy.kind === "observation" || policy.kind === "detection") {
    if (run.last_observed_at === null || run.last_observed_at === undefined) {
      // Before 0006 there is no observation time to judge by. Say so rather
      // than calling a successful retrieval current (step 98).
      return { availability: "lagging", coverage: "not_monitored", outdated: false };
    }
    const t = assessTemporal({ observed_at: run.last_observed_at, retrieved_at: run.ran_at }, policy, now);
    return t.usable_now
      ? { availability: "current", coverage: "observed", outdated: false }
      : { availability: "lagging", coverage: "not_monitored", outdated: true };
  }

  // Windowed kinds: whether any record is in effect is a per-record question
  // (assessRecords). At source level, a live query with data is current; an
  // errored one can't say whether the last alert still stands.
  return run.status === "ok"
    ? { availability: "current", coverage: "observed", outdated: false }
    : { availability: "lagging", coverage: "not_monitored", outdated: false };
}

/**
 * Step 108: a count of occurrences only when monitoring could have seen them.
 * Zero from a live monitor is a finding; anything else is null, never 0.
 */
export function occurrenceCount(health: SourceHealth, count: number): number | null {
  if (health.coverage === "not_monitored") return null;
  return count;
}

/**
 * Steps 109 and 110: what missing data may be read as. Only a live monitor's
 * empty answer is evidence of absence; everything else is "unknown", which a
 * caller must not turn into either favorable or unfavorable conditions.
 */
export function absenceMeans(health: SourceHealth): "no_occurrence" | "unknown" {
  return health.coverage === "none_found" ? "no_occurrence" : "unknown";
}

/**
 * Step 107: one stored record's own availability. `metric` applies that
 * metric's policy instead of the source's; `requirement` applies a stricter
 * interpretation-specific age limit (step 85).
 */
export function assessRecord(
  source: string,
  record: unknown,
  retrievedAt: Instant,
  now: Instant,
  opts: { metric?: string; requirement?: { maxAgeMs?: number } } = {},
): TemporalAssessment {
  const policy = (opts.metric && metricPolicy(opts.metric)) || sourcePolicy(source);
  const stamps = stampsFor(source, record, retrievedAt);
  if (!policy) {
    return {
      availability: "unknown_time",
      usable_now: false,
      observation_age_ms: null,
      retrieval_age_ms: Math.max(0, now - retrievedAt),
      effective_phase: null,
    };
  }
  return assessTemporal(stamps, policy, now, opts.requirement);
}

export type FreshnessSummary = {
  source: string;
  retrieved_at: Instant;
  total: number;
  /** Records per availability; every availability is present, 0 when none. */
  by_availability: Record<Availability, number>;
  /** Records that can back a statement about now. */
  usable_now: number;
  newest_observed_at: Instant | null;
};

const AVAILABILITIES: Availability[] = [
  "current",
  "historical",
  "pending",
  "ended",
  "expired",
  "unconfirmed",
  "unknown_time",
  "future_time",
];

/**
 * Step 112: a stored batch's freshness, record by record. A snapshot fetched a
 * minute ago whose records were observed yesterday comes out with
 * usable_now = 0 (step 98).
 */
export function assessFreshness(
  snapshot: { source: string; fetched_at: Instant; data: unknown[] },
  now: Instant,
  opts: { metric?: string; requirement?: { maxAgeMs?: number } } = {},
): FreshnessSummary {
  const by = Object.fromEntries(AVAILABILITIES.map((a) => [a, 0])) as Record<Availability, number>;
  let newest: Instant | null = null;
  for (const rec of snapshot.data) {
    const a = assessRecord(snapshot.source, rec, snapshot.fetched_at, now, opts);
    by[a.availability] += 1;
    const t = stampsFor(snapshot.source, rec, snapshot.fetched_at).observed_at ?? null;
    if (t !== null && (newest === null || t > newest)) newest = t;
  }
  return {
    source: snapshot.source,
    retrieved_at: snapshot.fetched_at,
    total: snapshot.data.length,
    by_availability: by,
    usable_now: by.current,
    newest_observed_at: newest,
  };
}
