/**
 * Temporal contract: how Forecast represents time and decides whether a piece
 * of evidence speaks to "now" (reconstruction plan steps 86 to 98).
 *
 * Every instant here is epoch milliseconds, UTC. Storage keeps its own
 * conventions (snapshots hold `fetched_at` in ms and `observed_at_*` in epoch
 * seconds); convert at the edge with `fromEpochSeconds` and nowhere else.
 *
 * Five instants, kept apart because they answer different questions:
 *
 * - observed_at    when upstream says the thing was measured or detected.
 *                  Taken from the upstream's own field, never from our clock.
 * - retrieved_at   when Forecast fetched it (a snapshot's `fetched_at`).
 * - derived_at     when Forecast computed a value from it (a latent's `ts`).
 * - effective_*    the window a condition applies to: an alert's onset to its
 *                  end, a NOTAM's effective period, a forecast's valid hour.
 * - expires_at     when the record itself stops being valid information, even
 *                  if the condition it describes goes on. NWS `expires` is this;
 *                  NWS `ends` is `effective_until`.
 *
 * The rule the rest of this file enforces (step 98): a successful retrieval
 * never makes an observation current. Retrieval age can only take currency
 * away (an alert nobody has re-confirmed lately), never grant it.
 */

export type Instant = number;

export type TemporalStamps = {
  observed_at?: Instant | null;
  retrieved_at: Instant;
  derived_at?: Instant | null;
  effective_from?: Instant | null;
  effective_until?: Instant | null;
  expires_at?: Instant | null;
};

/**
 * What kind of evidence a record is, which decides which clock governs it.
 *
 * - observation  a measurement at a moment (METAR, AirNow, a radar volume).
 *                Current while its observation age is within policy.
 * - detection    an occurrence found by a monitoring system (a fire pixel, a
 *                lightning stroke). Aged like an observation.
 * - alert        an issued notice with an effective window (NWS, NOTAM).
 * - forecast     a modeled value for a valid time (HRRR-Smoke).
 * - scheduled    a planned happening with a start and end (events).
 */
export type EvidenceKind = "observation" | "detection" | "alert" | "forecast" | "scheduled";

export type TemporalPolicy = {
  kind: EvidenceKind;
  /** Observation or detection kinds: the oldest observation still usable for a current assessment. */
  currentMaxAgeMs?: number;
  /**
   * Windowed kinds: how recently the record must have been re-retrieved for its
   * window to be trusted. An alert last seen two days ago may have been cancelled.
   */
  reconfirmWithinMs?: number;
};

/**
 * Why a record is or is not usable for a current assessment.
 *
 * - current        speaks to now.
 * - historical     a real observation, too old for "now"; fine for history views.
 * - pending        its effective window has not started.
 * - ended          its effective window is over.
 * - expired        the record itself has lapsed.
 * - unconfirmed    its window covers now, but no retrieval has re-confirmed it lately.
 * - unknown_time   upstream gave no usable time, so currency can't be judged.
 * - future_time    an observation stamped ahead of now beyond clock skew: bad data.
 */
export type Availability =
  | "current"
  | "historical"
  | "pending"
  | "ended"
  | "expired"
  | "unconfirmed"
  | "unknown_time"
  | "future_time";

export type TemporalAssessment = {
  availability: Availability;
  /** True only when availability is "current". */
  usable_now: boolean;
  observation_age_ms: number | null;
  retrieval_age_ms: number;
  effective_phase: EffectivePhase | null;
};

/** Upstream clocks drift; an observation up to this far ahead of now is accepted as now. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;

export function fromEpochSeconds(s: number | null | undefined): Instant | null {
  return typeof s === "number" && Number.isFinite(s) && s > 0 ? s * 1000 : null;
}

/** An upstream ISO-8601 string as an instant, or null when absent or unparseable. */
export function parseUpstreamTime(value: string | null | undefined): Instant | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Step 92. Null when there is no observation time; negative ages are clamped to 0 within skew. */
export function observationAgeMs(now: Instant, observedAt: Instant | null | undefined): number | null {
  if (observedAt === null || observedAt === undefined || !Number.isFinite(observedAt)) return null;
  const age = now - observedAt;
  return age < 0 && age >= -CLOCK_SKEW_MS ? 0 : age;
}

/** Step 93. How long ago Forecast fetched the record, independent of when it was observed. */
export function retrievalAgeMs(now: Instant, retrievedAt: Instant): number {
  return Math.max(0, now - retrievedAt);
}

export type EffectivePhase = "pending" | "in_effect" | "ended";

/** Step 94. A missing bound is open: no start means "already started", no end means "not yet ended". */
export function effectivePhase(
  now: Instant,
  window: { effective_from?: Instant | null; effective_until?: Instant | null },
): EffectivePhase {
  if (window.effective_from !== null && window.effective_from !== undefined && window.effective_from > now) return "pending";
  if (window.effective_until !== null && window.effective_until !== undefined && window.effective_until <= now) return "ended";
  return "in_effect";
}

/** Step 95. */
export function isExpired(now: Instant, expiresAt: Instant | null | undefined): boolean {
  return expiresAt !== null && expiresAt !== undefined && expiresAt <= now;
}

/**
 * Steps 96 to 98: whether a record can back a statement about now.
 *
 * Observations and detections are judged by observation age alone. Windowed
 * kinds are judged by their window, then downgraded to "unconfirmed" when the
 * last retrieval is too old to trust that the window still stands.
 */
export function assessTemporal(
  stamps: TemporalStamps,
  policy: TemporalPolicy,
  now: Instant,
  /** Interpretation-specific requirement (step 85): a stricter age limit than the policy's. */
  requirement?: { maxAgeMs?: number },
): TemporalAssessment {
  const obsAge = observationAgeMs(now, stamps.observed_at);
  const retAge = retrievalAgeMs(now, stamps.retrieved_at);
  const out = (availability: Availability, phase: EffectivePhase | null = null): TemporalAssessment => ({
    availability,
    usable_now: availability === "current",
    observation_age_ms: obsAge,
    retrieval_age_ms: retAge,
    effective_phase: phase,
  });

  if (isExpired(now, stamps.expires_at)) return out("expired");

  if (policy.kind === "observation" || policy.kind === "detection") {
    if (obsAge === null) return out("unknown_time");
    if (obsAge < 0) return out("future_time");
    const limits = [policy.currentMaxAgeMs, requirement?.maxAgeMs].filter((x): x is number => typeof x === "number");
    if (limits.length === 0) return out("unknown_time");
    return out(obsAge <= Math.min(...limits) ? "current" : "historical");
  }

  // Windowed kinds: alert, forecast, scheduled.
  const hasWindow =
    (stamps.effective_from ?? null) !== null || (stamps.effective_until ?? null) !== null;
  if (!hasWindow) return out("unknown_time");
  const phase = effectivePhase(now, stamps);
  if (phase === "pending") return out("pending", phase);
  if (phase === "ended") return out("ended", phase);
  if (policy.reconfirmWithinMs !== undefined && retAge > policy.reconfirmWithinMs) return out("unconfirmed", phase);
  return out("current", phase);
}

/** Epoch ms of a zone-less Kansas City wall-clock time, daylight saving included. */
export function centralTimeMs(local: string | null | undefined): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)/.exec(local ?? "");
  if (!m) return null;
  const asUtc = Date.parse(`${m[1]}T${m[2]}Z`);
  if (!Number.isFinite(asUtc)) return null;
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Chicago",
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
      })
        .formatToParts(t)
        .map((x) => [x.type, Number(x.value)]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / 60_000) * 60_000;
  };
  // Two passes settle the hour either side of a clock change.
  const first = asUtc - offsetAt(asUtc);
  return asUtc - offsetAt(first);
}
