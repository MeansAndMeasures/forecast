import { airnowReadings } from "./sources/airnow";
import { gustKt, visibilitySm } from "./sources/metar";
import { milesBetween, nearRows } from "./metro";
import type { Collation } from "./store";
import { activeHeatAlert, alertWhat, NwsAlertSchema } from "./sources/nws_alerts";

export type DerivedLatent = {
  name: string;
  label: string;
  value: number;
  unit?: string;
  summary: string;
  severity: "ok" | "watch" | "alert";
  order: 1 | 2 | 3 | 4;
  family: "air" | "visibility" | "fire" | "smoke" | "storm" | "weather" | "operations" | "mobility" | "civic" | "field";
  inputs: Record<string, unknown>;
  confidence?: number;
};

export type SnapshotLookup = (source: string) => { data: unknown[] } | null;

export type LocalEventContext = {
  name: string;
  starts_at: number;
  ends_at: number;
  expected_presence?: number;
  tags?: string[];
};

export type LatentContext = {
  now?: number;
  timezone?: string;
  locationLabel?: string;
  events?: LocalEventContext[];
  /**
   * Set when the snapshots cover the whole metro: the circle that counts as
   * near downtown. Signals read from one source (lowest visibility, peak AQI,
   * fires) then cover the metro and say where; signals that average, or combine
   * sources that should share a place, read only what is near downtown.
   */
  near?: { lat: number; lon: number; radiusMiles: number };
};

/**
 * Derive cross-source latent signals from a collation.
 *
 * A latent is computed only when every source it depends on is present in the
 * collation. Absence MUST NOT be interpolated.
 */
export function deriveLatents(c: Collation, lookup: SnapshotLookup, context: LatentContext = {}): DerivedLatent[] {
  const out: DerivedLatent[] = [];
  const has = (name: string) => Boolean(c.sources[name]);
  const nearby: SnapshotLookup = (source) => {
    const snap = lookup(source);
    return snap && { data: nearRows(snap.data, context.near) };
  };
  const events = [...eventsFromSnapshot(has("EVENTS") ? nearby("EVENTS")?.data ?? [] : []), ...(context.events ?? [])];
  const placeContext = buildPlaceContext(c, { ...context, events });

  out.push({
    name: "civic_temporal_rhythm",
    label: "Civic Temporal Rhythm",
    value: placeContext.presenceWeight,
    unit: "index",
    summary: temporalRhythmSummary(placeContext),
    severity: placeContext.presenceWeight >= 80 ? "watch" : "ok",
    order: 3,
    family: "civic",
    inputs: {
      location: placeContext.locationLabel,
      local_hour: placeContext.localHour,
      local_weekday: placeContext.localWeekday,
      day_type: placeContext.dayType,
      active_events: placeContext.activeEvents.map((e) => e.name),
    },
    confidence: placeContext.activeEvents.length > 0 ? 0.85 : 0.65,
  });

  if (has("NWS_ALERTS")) {
    const snap = lookup("NWS_ALERTS");
    const parsed = (snap?.data ?? [])
      .map((row) => NwsAlertSchema.safeParse(row))
      .filter((result) => result.success)
      .map((result) => result.data);
    const heat = activeHeatAlert(parsed, placeContext.now);
    const alert = heat ?? parsed[0];
    if (alert) {
      const warning = /warning/i.test(alert.event);
      const watch = /watch/i.test(alert.event);
      out.push({
        name: "declared_weather_hazard",
        label: alert.event,
        value: warning ? 100 : watch ? 80 : 65,
        unit: "hazard index",
        summary: alertWhat(alert),
        severity: warning ? "alert" : "watch",
        order: 4,
        family: "weather",
        inputs: {
          source: "NWS_ALERTS",
          alert_id: alert.id,
          event: alert.event,
          area: alert.areaDesc,
          severity: alert.severity,
          urgency: alert.urgency,
          certainty: alert.certainty,
          onset: alert.onset,
          ends: alert.ends ?? alert.expires,
        },
        confidence: /observed/i.test(alert.certainty ?? "") ? 1 : /likely/i.test(alert.certainty ?? "") ? 0.95 : 0.85,
      });
    }
  }

  if (has("AIRNOW")) {
    const snap = lookup("AIRNOW");
    if (snap) {
      const readings = airnowReadings(snap.data);
      if (readings.length > 0) {
        const worst = readings.reduce((a, b) => (b.aqi > a.aqi ? b : a));
        const max = worst.aqi;
        out.push({
          name: "aqi_max",
          label: "Peak AQI",
          value: max,
          summary: airQualitySummary(max, worst.site),
          severity: severityFromAqi(max),
          order: 1,
          family: "air",
          inputs: { source: "AIRNOW", samples: readings.length, ...(worst.site ? { at: worst.site } : {}) },
        });
      }
    }
  }

  if (has("METAR")) {
    const snap = lookup("METAR");
    if (snap) {
      const visib = snap.data.flatMap((row) => {
        const miles = visibilitySm(row);
        return miles === undefined ? [] : [{ miles, at: stationName(row) }];
      });
      if (visib.length > 0) {
        const lowest = visib.reduce((a, b) => (b.miles < a.miles ? b : a));
        const min = lowest.miles;
        out.push({
          name: "visibility_min_sm",
          label: "Lowest Visibility",
          value: min,
          unit: "statute miles",
          summary:
            min >= 6
              ? "Visibility is broadly clear."
              : lowest.at
                ? `Visibility is down to ${min} mi at ${lowest.at}.`
                : min < 3
                  ? "Low surface visibility is present."
                  : "Visibility is reduced but usable.",
          severity: min < 3 ? "alert" : min < 6 ? "watch" : "ok",
          order: 1,
          family: "visibility",
          inputs: { source: "METAR", samples: visib.length, ...(lowest.at ? { at: lowest.at } : {}) },
        });
      }
    }
  }

  if (has("FIRMS")) {
    const snap = lookup("FIRMS");
    if (snap) {
      const frps = numbers(snap.data, "frp");
      const maxFrp = frps.length ? Math.max(...frps) : 0;
      out.push({
        name: "fire_detection_count",
        label: "Fire Detections",
        value: snap.data.length,
        unit: "detections",
        summary: fireSummary(snap.data, context.near),
        severity: snap.data.length > 5 || maxFrp >= 75 ? "alert" : snap.data.length > 0 ? "watch" : "ok",
        order: 1,
        family: "fire",
        inputs: { source: "FIRMS", max_frp: maxFrp },
      });
    }
  }

  if (has("HRRR_SMOKE")) {
    const snap = lookup("HRRR_SMOKE");
    if (snap) {
      const smoke = numbers(snap.data, "near_surface_smoke");
      if (smoke.length > 0) {
        const max = Math.max(...smoke);
        out.push({
          name: "hrrr_smoke_max",
          label: "Modeled Smoke",
          value: max,
          summary: max > 0 ? "Near-surface smoke is present in the model field." : "The smoke model is quiet near the surface.",
          severity: max >= 25 ? "alert" : max > 0 ? "watch" : "ok",
          order: 1,
          family: "smoke",
          inputs: { source: "HRRR_SMOKE", samples: smoke.length },
        });
      }
    }
  }

  if (has("NLDN")) {
    const snap = lookup("NLDN");
    if (snap) {
      const peaks = numbers(snap.data, "peak_kA").map(Math.abs);
      const maxPeak = peaks.length ? Math.max(...peaks) : 0;
      out.push({
        name: "lightning_strike_count",
        label: "Lightning Activity",
        value: snap.data.length,
        unit: "strikes",
        summary: snap.data.length > 0 ? "Lightning has been detected near the field." : "No lightning strikes detected.",
        severity: snap.data.length > 0 ? "alert" : "ok",
        order: 1,
        family: "storm",
        inputs: { source: "NLDN", max_peak_ka: maxPeak },
      });
    }
  }

  if (has("NOTAM")) {
    const snap = nearby("NOTAM");
    if (snap) {
      const active = activeNotams(snap.data, placeContext.now);
      const constraintScore = clamp(active.length * 35 + notamTextWeight(active) * 25, 0, 100);
      out.push({
        name: "declared_operational_constraint",
        label: "Declared Operational Constraint",
        value: Math.round(constraintScore),
        unit: "index",
        summary: active.length > 0 ? "Current NOTAMs declare operational constraints in the selected field." : "No currently effective NOTAM constraints were found in the latest batch.",
        severity: constraintScore >= 70 ? "alert" : constraintScore > 0 ? "watch" : "ok",
        order: 2,
        family: "operations",
        inputs: {
          source: "NOTAM",
          active_notam_count: active.length,
          classifications: summarizeNotamClasses(active),
          local_hour: placeContext.localHour,
        },
        confidence: active.length > 0 ? 0.8 : 0.4,
      });
    }
  }

  if (has("AIRNOW") && has("FIRMS")) {
    const aq = nearby("AIRNOW");
    const fire = nearby("FIRMS");
    if (aq && fire) {
      const pm = airnowReadings(aq.data)
        .filter((r) => /PM2\.5|PM10/.test(r.parameter))
        .map((r) => r.aqi);
      const pmMax = pm.length > 0 ? Math.max(...pm) : 0;
      const fires = fire.data.length;
      out.push({
        name: "smoke_impacted_aq",
        label: "Smoke-Impacted Air",
        value: fires > 0 ? pmMax : 0,
        summary: fires > 0 && pmMax > 50 ? "Particle AQI and fire detections point to smoke-impacted air." : fires > 0 ? "Fire detections are present, but particle AQI is not elevated." : "Particle AQI is not fire-reinforced in this field.",
        severity: fires > 0 && pmMax > 100 ? "alert" : fires > 0 && pmMax > 50 ? "watch" : "ok",
        order: 2,
        family: "smoke",
        inputs: { pm_aqi_max: pmMax, fire_count: fires },
        confidence: fires > 0 ? Math.min(1, fires / 10) : 0,
      });
    }
  }

  if (has("AIRNOW") && has("FIRMS") && has("HRRR_SMOKE")) {
    const aq = nearby("AIRNOW");
    const fire = nearby("FIRMS");
    const hrrr = nearby("HRRR_SMOKE");
    if (aq && fire && hrrr) {
      const pmMax = maxAirnow(aq.data, /PM2\.5|PM10/);
      const smokeMax = maxOf(numbers(hrrr.data, "near_surface_smoke"));
      const fireCount = fire.data.length;
      const value = clamp(scoreAqi(pmMax) * 0.45 + scoreCount(fireCount, 10) * 0.3 + scoreSmoke(smokeMax) * 0.25, 0, 100);
      out.push({
        name: "smoke_transport_pressure",
        label: "Smoke Transport Pressure",
        value: Math.round(value),
        unit: "index",
        summary: value >= 70 ? "Observed particles, detections, and modeled smoke align into a strong smoke signal." : value >= 35 ? "Smoke ingredients are partially aligned across observations and model guidance." : "The smoke ingredients are weakly aligned.",
        severity: value >= 70 ? "alert" : value >= 35 ? "watch" : "ok",
        order: 3,
        family: "smoke",
        inputs: { pm_aqi_max: pmMax, fire_count: fireCount, hrrr_smoke_max: smokeMax },
        confidence: confidenceFromPresence([pmMax > 0, fireCount > 0, smokeMax > 0]),
      });
    }
  }

  // Advective smoke provenance — the "where is this smoke actually coming from"
  // signal. Unlike smoke_transport_pressure (which only asks whether smoke
  // ingredients are jointly elevated), this establishes DIRECTIONALITY: a fire
  // is only implicated when it sits in the upwind sector (its bearing from the
  // field aligns with the direction the wind is blowing FROM) and the wind is
  // strong enough to actually transport. Corroborated, never interpolated, by
  // AirNow particles and modeled smoke when those sources are present.
  //
  // NOTE: like every combined signal, this reads fires within RADIUS_MILES of
  // downtown, so the literal Flint Hills airshed (~90 mi SW of KC) is resolved
  // only when that radius is widened. The geometry + seasonal labeling below is
  // forward-compatible: widen it and the flagship case lights up.
  if (has("FIRMS") && has("METAR")) {
    const fire = nearby("FIRMS");
    const metar = nearby("METAR");
    if (fire && metar && fire.data.length > 0) {
      const origin = centroid(metar.data, "lat", "lon") ?? centroid(fire.data, "latitude", "longitude");
      const wind = meanWindVector(metar.data);
      if (origin) {
        const calm = !wind || wind.speedKt < 2;
        const aligned = calm
          ? []
          : fire.data
              .map((d) => {
                const f = d as { latitude?: unknown; longitude?: unknown; frp?: unknown };
                const flat = Number(f.latitude);
                const flon = Number(f.longitude);
                if (!Number.isFinite(flat) || !Number.isFinite(flon)) return null;
                const brg = bearingDeg(origin.lat, origin.lon, flat, flon);
                return {
                  brg,
                  offAxis: angularDiff(brg, wind!.fromDeg),
                  dist: haversineMiles(origin.lat, origin.lon, flat, flon),
                  frp: Number.isFinite(Number(f.frp)) ? Number(f.frp) : 0,
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null && x.offAxis <= UPWIND_TOLERANCE_DEG);

        const alignedFrpMax = aligned.length ? Math.max(...aligned.map((a) => a.frp)) : 0;
        const nearestUpwind = aligned.length ? aligned.reduce((a, b) => (b.dist < a.dist ? b : a)) : null;
        const pmMax = has("AIRNOW") ? maxAirnow(nearby("AIRNOW")?.data ?? [], /PM2\.5|PM10/) : undefined;
        const smokeMax = has("HRRR_SMOKE") ? maxOf(numbers(nearby("HRRR_SMOKE")?.data ?? [], "near_surface_smoke")) : undefined;

        const alignScore = aligned.length
          ? clamp((1 - meanOffAxis(aligned) / UPWIND_TOLERANCE_DEG) * scoreFrp(alignedFrpMax), 0, 100)
          : 0;
        const terms: Array<[number, number]> = [
          [alignScore, 0.5],
          [wind ? scoreWind(wind.speedKt) : 0, 0.15],
        ];
        if (pmMax !== undefined) terms.push([scoreAqi(pmMax), 0.25]);
        if (smokeMax !== undefined) terms.push([scoreSmoke(smokeMax), 0.2]);
        const value = aligned.length ? weightedBlend(terms) : 0;

        const season = isFlintHillsBurnSeason(placeContext.now, placeContext.timezone);
        const region = provenanceRegion(wind?.fromDeg, season);

        out.push({
          name: "advective_smoke_provenance",
          label: "Advective Smoke Provenance",
          value: Math.round(value),
          unit: "index",
          summary: advectiveSummary(value, aligned.length, calm, region.label),
          severity: value >= 65 ? "alert" : value >= 30 ? "watch" : "ok",
          order: 3,
          family: "smoke",
          inputs: {
            wind_from_deg: wind ? Math.round(wind.fromDeg) : null,
            wind_speed_kt: wind ? Math.round(wind.speedKt * 10) / 10 : 0,
            calm,
            upwind_fire_count: aligned.length,
            aligned_fire_frp_max: alignedFrpMax,
            nearest_upwind_fire_miles: nearestUpwind ? Math.round(nearestUpwind.dist) : null,
            nearest_upwind_fire_bearing: nearestUpwind ? Math.round(nearestUpwind.brg) : null,
            pm_aqi_max: pmMax ?? null,
            hrrr_smoke_max: smokeMax ?? null,
            source_region: region.label,
            flint_hills_season: season,
          },
          confidence: confidenceFromPresence([
            aligned.length > 0,
            Boolean(wind && wind.speedKt >= 5),
            pmMax !== undefined && pmMax > 0,
            smokeMax !== undefined && smokeMax > 0,
          ]),
        });
      }
    }
  }

  if (has("AIRNOW") && has("METAR") && has("HRRR_SMOKE")) {
    const aq = nearby("AIRNOW");
    const metar = nearby("METAR");
    const hrrr = nearby("HRRR_SMOKE");
    if (aq && metar && hrrr) {
      const pmOrOzone = maxAirnow(aq.data, /PM2\.5|PM10|O3/);
      const minVisibility = minVisibilitySm(metar.data);
      const smokeMax = maxOf(numbers(hrrr.data, "near_surface_smoke"));
      if (minVisibility !== undefined) {
        const value = clamp(scoreAqi(pmOrOzone) * 0.45 + scoreVisibility(minVisibility) * 0.35 + scoreSmoke(smokeMax) * 0.2, 0, 100);
        out.push({
          name: "respiratory_visibility_stress",
          label: "Respiratory Visibility Stress",
          value: Math.round(value),
          unit: "index",
          summary: value >= 70 ? "Air quality and visibility are jointly stressed." : value >= 35 ? "Air quality or visibility is somewhat degraded." : "Breathing and visibility conditions are not jointly stressed.",
          severity: value >= 70 ? "alert" : value >= 35 ? "watch" : "ok",
          order: 3,
          family: "visibility",
          inputs: { airnow_aqi_max: pmOrOzone, visibility_min_sm: minVisibility, hrrr_smoke_max: smokeMax },
          confidence: confidenceFromPresence([pmOrOzone > 0, minVisibility < 10, smokeMax > 0]),
        });
      }
    }
  }

  if (has("NEXRAD") && has("NLDN") && has("METAR")) {
    const radar = nearby("NEXRAD");
    const lightning = nearby("NLDN");
    const metar = nearby("METAR");
    if (radar && lightning && metar) {
      const strikes = lightning.data.length;
      const nonVfr = metar.data.filter((d) => (d as { fltCat?: string }).fltCat && (d as { fltCat?: string }).fltCat !== "VFR").length;
      const gusts = metar.data.map(gustKt).filter((n): n is number => n !== undefined);
      const maxGust = gusts.length ? Math.max(...gusts) : 0;
      const value = clamp(scoreCount(strikes, 5) * 0.45 + scoreCount(nonVfr, 3) * 0.25 + scoreWind(maxGust) * 0.2 + scoreCount(radar.data.length, 2) * 0.1, 0, 100);
      out.push({
        name: "convective_disruption_signal",
        label: "Convective Disruption",
        value: Math.round(value),
        unit: "index",
        summary: value >= 70 ? "Lightning, radar, and station weather indicate active disruption." : value >= 35 ? "Storm ingredients are present but not fully aligned." : "Storm disruption signals are limited.",
        severity: value >= 70 ? "alert" : value >= 35 ? "watch" : "ok",
        order: 3,
        family: "storm",
        inputs: { lightning_count: strikes, non_vfr_station_count: nonVfr, max_gust_kt: maxGust, radar_station_count: radar.data.length },
        confidence: confidenceFromPresence([strikes > 0, nonVfr > 0, maxGust > 0, radar.data.length > 0]),
      });
    }
  }

  const operational = out.find((l) => l.name === "declared_operational_constraint");
  const convective = out.find((l) => l.name === "convective_disruption_signal");
  const smokeTransport = out.find((l) => l.name === "smoke_transport_pressure");
  const fire = out.find((l) => l.name === "fire_detection_count");
  const physicalStress = Math.max(convective?.value ?? 0, smokeTransport?.value ?? 0, fire?.value ?? 0);

  if (operational && operational.value > 0) {
    const value = clamp(operational.value * 0.45 + physicalStress * 0.3 + placeContext.presenceWeight * 0.25, 0, 100);
    out.push({
      name: "constraint_collision",
      label: "Constraint Collision",
      value: Math.round(value),
      unit: "index",
      summary: value >= 70 ? "Declared constraints, physical signals, and local timing are colliding into an operationally consequential situation." : value >= 35 ? "Declared constraints overlap with enough field context to watch." : "Declared constraints are present, but the wider field is not strongly compressed.",
      severity: value >= 70 ? "alert" : value >= 35 ? "watch" : "ok",
      order: 4,
      family: "operations",
      inputs: {
        declared_constraint: operational.value,
        physical_stress: physicalStress,
        civic_temporal_rhythm: placeContext.presenceWeight,
        active_events: placeContext.activeEvents.map((e) => e.name),
      },
      confidence: confidenceFromPresence([operational.value > 0, physicalStress > 0, placeContext.presenceWeight >= 55]),
    });
  }

  if (!operational && physicalStress >= 35 && placeContext.presenceWeight >= 55) {
    const value = clamp(physicalStress * 0.65 + placeContext.presenceWeight * 0.35, 0, 100);
    out.push({
      name: "unannounced_disruption_potential",
      label: "Unannounced Disruption Potential",
      value: Math.round(value),
      unit: "index",
      summary: "Physical signals and local timing imply possible disruption without a fresh declared operational constraint in the collation.",
      severity: value >= 70 ? "alert" : "watch",
      order: 4,
      family: "operations",
      inputs: {
        physical_stress: physicalStress,
        civic_temporal_rhythm: placeContext.presenceWeight,
        notam_source_present: has("NOTAM"),
      },
      confidence: has("NOTAM") ? 0.65 : 0.45,
    });
  }

  const stressLatents = out.filter((l) => l.unit === "index" || l.severity !== "ok");
  if (stressLatents.length >= 2) {
    const weighted = stressLatents.reduce((sum, l) => sum + l.value * (l.order >= 3 ? 1.2 : 1), 0);
    const weights = stressLatents.reduce((sum, l) => sum + (l.order >= 3 ? 1.2 : 1), 0);
    const value = clamp(weighted / weights, 0, 100);
    const families = [...new Set(stressLatents.map((l) => l.family))];
    out.push({
      name: "compound_field_stress",
      label: "Compound Field Stress",
      value: Math.round(value),
      unit: "index",
      summary: value >= 70 ? "Multiple independent signals are reinforcing a stressed field." : value >= 35 ? "Several field signals are elevated enough to watch together." : "The field has only light compound stress.",
      severity: value >= 70 ? "alert" : value >= 35 ? "watch" : "ok",
      order: 4,
      family: "field",
      inputs: {
        latent_names: stressLatents.map((l) => l.name),
        families,
      },
      confidence: Math.min(1, families.length / 4),
    });
  }

  return out;
}

function numbers(rows: unknown[], key: string): number[] {
  return rows
    .map((d) => (d as Record<string, unknown>)[key])
    .map((v) => (typeof v === "number" ? v : Number(v)))
    .filter((n): n is number => Number.isFinite(n));
}

function maxOf(values: number[]): number {
  return values.length ? Math.max(...values) : 0;
}

function maxAirnow(rows: unknown[], parameterPattern: RegExp): number {
  return maxOf(
    airnowReadings(rows)
      .filter((r) => parameterPattern.test(r.parameter))
      .map((r) => r.aqi),
  );
}

function minVisibilitySm(rows: unknown[]): number | undefined {
  const values = rows.map(visibilitySm).filter((n): n is number => n !== undefined);
  return values.length ? Math.min(...values) : undefined;
}

function airQualitySummary(aqi: number, site?: string): string {
  const at = site ? ` at ${site}` : "";
  if (aqi > 150) return `Air quality is unhealthy${at}.`;
  if (aqi > 100) return `Air quality is unhealthy for sensitive groups${at}.`;
  if (aqi > 50) return `Air quality is moderate${at}.`;
  return "Air quality is good.";
}

/** "Cameron Arpt, MO" from a METAR row's own station name. */
function stationName(row: unknown): string | undefined {
  const name = (row as { name?: unknown }).name;
  return typeof name === "string" && name ? name.replace(/, US$/, "") : undefined;
}

function fireSummary(rows: unknown[], near: LatentContext["near"]): string {
  if (rows.length === 0) return "No thermal fire detections are present.";
  const miles = rows.flatMap((row) => {
    const { latitude, longitude } = row as { latitude?: unknown; longitude?: unknown };
    return near && typeof latitude === "number" && typeof longitude === "number"
      ? [milesBetween(near.lat, near.lon, latitude, longitude)]
      : [];
  });
  if (miles.length === 0) return "Thermal fire detections are present in the radius.";
  return `${rows.length} thermal fire detection${rows.length === 1 ? "" : "s"}, the closest ${Math.round(Math.min(...miles))} miles from downtown Kansas City.`;
}

function severityFromAqi(aqi: number): DerivedLatent["severity"] {
  return aqi > 100 ? "alert" : aqi > 50 ? "watch" : "ok";
}

function scoreAqi(aqi: number): number {
  return clamp((aqi / 150) * 100, 0, 100);
}

function scoreVisibility(sm: number): number {
  return clamp(((10 - sm) / 8) * 100, 0, 100);
}

function scoreSmoke(value: number): number {
  return clamp((value / 50) * 100, 0, 100);
}

function scoreCount(count: number, high: number): number {
  return clamp((count / high) * 100, 0, 100);
}

function scoreWind(kt: number): number {
  return clamp((kt / 35) * 100, 0, 100);
}

function confidenceFromPresence(parts: boolean[]): number {
  return Math.round((parts.filter(Boolean).length / parts.length) * 100) / 100;
}

// --- Advection geometry (used by advective_smoke_provenance) ---

/** How far off the direct upwind axis a fire may sit and still be implicated. */
const UPWIND_TOLERANCE_DEG = 35;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Initial great-circle bearing from point 1 to point 2, degrees 0..360 (0 = N). */
function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δλ = toRad(lon2 - lon1);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) * (180 / Math.PI) + 360) % 360;
}

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const dφ = toRad(lat2 - lat1);
  const dλ = toRad(lon2 - lon1);
  const a = Math.sin(dφ / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dλ / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Smallest absolute angular separation between two bearings, 0..180. */
function angularDiff(a: number, b: number): number {
  const d = Math.abs(((a - b + 180 + 360) % 360) - 180);
  return d;
}

/** Speed-weighted resultant wind, meteorological FROM convention. Null if calm/empty. */
function meanWindVector(rows: unknown[]): { fromDeg: number; speedKt: number } | null {
  let sx = 0;
  let sy = 0;
  let ss = 0;
  let n = 0;
  for (const row of rows) {
    const r = row as { wdir?: unknown; wspd?: unknown };
    // Variable ("VRB") or unreported direction carries no vector; skip it
    // rather than let Number(null) read as due north.
    if (typeof r.wdir !== "number" || typeof r.wspd !== "number") continue;
    const dir = r.wdir;
    const spd = r.wspd;
    if (!Number.isFinite(dir) || !Number.isFinite(spd) || spd <= 0) continue;
    const rad = toRad(dir);
    sx += spd * Math.sin(rad);
    sy += spd * Math.cos(rad);
    ss += spd;
    n += 1;
  }
  if (n === 0 || ss === 0) return null;
  return { fromDeg: (Math.atan2(sx, sy) * (180 / Math.PI) + 360) % 360, speedKt: ss / n };
}

function centroid(rows: unknown[], latKey: string, lonKey: string): { lat: number; lon: number } | null {
  let slat = 0;
  let slon = 0;
  let n = 0;
  for (const row of rows) {
    const r = row as Record<string, unknown>;
    const lat = Number(r[latKey]);
    const lon = Number(r[lonKey]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    slat += lat;
    slon += lon;
    n += 1;
  }
  return n === 0 ? null : { lat: slat / n, lon: slon / n };
}

function scoreFrp(frp: number): number {
  return clamp((frp / 75) * 100, 0, 100);
}

function meanOffAxis(aligned: Array<{ offAxis: number }>): number {
  return aligned.length ? aligned.reduce((s, a) => s + a.offAxis, 0) / aligned.length : UPWIND_TOLERANCE_DEG;
}

function weightedBlend(terms: Array<[number, number]>): number {
  const w = terms.reduce((s, [, weight]) => s + weight, 0);
  if (w === 0) return 0;
  return clamp(terms.reduce((s, [value, weight]) => s + value * weight, 0) / w, 0, 100);
}

/** Core Flint Hills prescribed-burn window (March–April). */
function isFlintHillsBurnSeason(now: number, timezone: string): boolean {
  const month = localDateParts(now, timezone).month;
  return month === 3 || month === 4;
}

const COMPASS_8 = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

function compass8(deg: number): string {
  return COMPASS_8[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function provenanceRegion(fromDeg: number | undefined, season: boolean): { label: string } {
  if (fromDeg === undefined) return { label: "unresolved (calm)" };
  if (season && fromDeg >= 195 && fromDeg <= 255) {
    return { label: "Flint Hills prescribed-burn airshed (SW)" };
  }
  return { label: `upwind sector ${compass8(fromDeg)}` };
}

function advectiveSummary(value: number, count: number, calm: boolean, regionLabel: string): string {
  if (calm) return "Winds are calm; smoke advection into the field cannot be resolved.";
  if (count === 0) return "No fire detections sit in the upwind sector; smoke provenance toward the field is not indicated.";
  if (value >= 65) return `Upwind fire detections and the wind vector align: smoke is being advected into the field from the ${regionLabel}.`;
  if (value >= 30) return `Some upwind fire and wind alignment suggests possible smoke advection from the ${regionLabel}.`;
  return `Weak upwind fire/wind alignment from the ${regionLabel}.`;
}

type PlaceContext = {
  now: number;
  timezone: string;
  locationLabel: string;
  localHour: number;
  localWeekday: string;
  dayType: "weekday" | "weekend" | "holiday";
  holidayName?: string;
  presenceWeight: number;
  activeEvents: LocalEventContext[];
};

function buildPlaceContext(c: Collation, context: LatentContext): PlaceContext {
  const now = context.now ?? c.collated_at;
  const timezone = context.timezone ?? "America/Chicago";
  const locationLabel = context.locationLabel ?? "Kansas City area";
  const local = localDateParts(now, timezone);
  const holidayName = usHolidayName(local.year, local.month, local.day);
  const weekend = local.weekday === "Sat" || local.weekday === "Sun";
  const activeEvents = (context.events ?? []).filter((e) => now >= e.starts_at && now <= e.ends_at);
  const base = weekend ? 38 : 48;
  const commute = !weekend && (inHourRange(local.hour, 7, 9) || inHourRange(local.hour, 16, 18)) ? 22 : 0;
  const midday = inHourRange(local.hour, 11, 14) ? 10 : 0;
  const evening = inHourRange(local.hour, 18, 22) ? 14 : 0;
  const night = local.hour < 5 ? -18 : 0;
  const holiday = holidayName ? -12 : 0;
  const eventWeight = activeEvents.reduce((sum, e) => sum + (e.expected_presence ?? 18), 0);

  return {
    now,
    timezone,
    locationLabel,
    localHour: local.hour,
    localWeekday: local.weekday,
    dayType: holidayName ? "holiday" : weekend ? "weekend" : "weekday",
    holidayName,
    presenceWeight: Math.round(clamp(base + commute + midday + evening + night + holiday + eventWeight, 0, 100)),
    activeEvents,
  };
}

function eventsFromSnapshot(rows: unknown[]): LocalEventContext[] {
  const out: LocalEventContext[] = [];
  for (const row of rows) {
      const e = row as {
        name?: string;
        starts_at?: string;
        ends_at?: string;
        expected_presence?: number;
        category?: string;
        labels?: string[];
      };
      const starts = e.starts_at ? Date.parse(e.starts_at) : Number.NaN;
      const ends = e.ends_at ? Date.parse(e.ends_at) : Number.NaN;
      if (!e.name || !Number.isFinite(starts)) continue;
      out.push({
        name: e.name,
        starts_at: starts,
        ends_at: Number.isFinite(ends) ? ends : starts,
        expected_presence: e.expected_presence,
        tags: [e.category, ...(e.labels ?? [])].filter((v): v is string => Boolean(v)),
      });
  }
  return out;
}

function localDateParts(ts: number, timezone: string): { year: number; month: number; day: number; hour: number; weekday: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
    weekday: "short",
  }).formatToParts(new Date(ts));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = Number(get("hour"));
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: hour === 24 ? 0 : hour,
    weekday: get("weekday"),
  };
}

function inHourRange(hour: number, startInclusive: number, endInclusive: number): boolean {
  return hour >= startInclusive && hour <= endInclusive;
}

function temporalRhythmSummary(ctx: PlaceContext): string {
  if (ctx.activeEvents.length > 0) {
    return `${ctx.locationLabel} is in an event-modified local rhythm.`;
  }
  if (ctx.holidayName) {
    return `${ctx.locationLabel} is in a holiday rhythm for ${ctx.holidayName}.`;
  }
  if (ctx.localHour < 5) return `${ctx.locationLabel} is in a low-presence overnight rhythm.`;
  if (ctx.dayType === "weekend") return `${ctx.locationLabel} is in a weekend public-life rhythm.`;
  if (inHourRange(ctx.localHour, 7, 9) || inHourRange(ctx.localHour, 16, 18)) {
    return `${ctx.locationLabel} is in a weekday movement peak.`;
  }
  return `${ctx.locationLabel} is in an ordinary ${ctx.dayType} rhythm.`;
}

function usHolidayName(year: number, month: number, day: number): string | undefined {
  if (month === 1 && day === 1) return "New Year's Day";
  if (month === 6 && day === 19) return "Juneteenth";
  if (month === 7 && day === 4) return "Independence Day";
  if (month === 11 && day === 11) return "Veterans Day";
  if (month === 12 && day === 25) return "Christmas Day";
  if (month === 1 && day === nthWeekdayOfMonth(year, 1, 1, 3)) return "Martin Luther King Jr. Day";
  if (month === 2 && day === nthWeekdayOfMonth(year, 2, 1, 3)) return "Presidents Day";
  if (month === 5 && day === lastWeekdayOfMonth(year, 5, 1)) return "Memorial Day";
  if (month === 9 && day === nthWeekdayOfMonth(year, 9, 1, 1)) return "Labor Day";
  if (month === 10 && day === nthWeekdayOfMonth(year, 10, 1, 2)) return "Columbus Day";
  if (month === 11 && day === nthWeekdayOfMonth(year, 11, 4, 4)) return "Thanksgiving Day";
  return undefined;
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): number {
  let seen = 0;
  for (let day = 1; day <= 31; day++) {
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCMonth() !== month - 1) break;
    if (d.getUTCDay() === weekday) {
      seen++;
      if (seen === nth) return day;
    }
  }
  return -1;
}

function lastWeekdayOfMonth(year: number, month: number, weekday: number): number {
  for (let day = 31; day >= 1; day--) {
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCMonth() !== month - 1) continue;
    if (d.getUTCDay() === weekday) return day;
  }
  return -1;
}

function activeNotams(rows: unknown[], nowMs: number): unknown[] {
  return rows.filter((row) => {
    const n = row as { effective_start?: string; effective_end?: string };
    const start = n.effective_start ? Date.parse(n.effective_start) : Number.NaN;
    const end = n.effective_end ? Date.parse(n.effective_end) : Number.POSITIVE_INFINITY;
    return (!Number.isFinite(start) || nowMs >= start) && nowMs <= end;
  });
}

function notamTextWeight(rows: unknown[]): number {
  const terms = /closed|closure|restricted|hazard|tfr|runway|taxiway|airspace|obstruction|crane|fire|rescue/i;
  return rows.filter((row) => terms.test(`${(row as { classification?: string }).classification ?? ""} ${(row as { text?: string }).text ?? ""}`)).length;
}

function summarizeNotamClasses(rows: unknown[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const key = (row as { classification?: string; type?: string }).classification ?? (row as { type?: string }).type ?? "unknown";
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}
