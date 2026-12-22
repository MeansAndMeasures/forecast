/**
 * The public pages. Each has its own address and arrives finished: the Worker
 * draws it from the current readings into the HTML file web/ builds.
 */
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import type { FeedReading } from "../around";
import { buildFieldContext, buildTransientField, FieldLocation, StoredReader } from "../field";
import { assemblePublicField, StoredBatch } from "../public/assemble";
import type { PublicField } from "../public/contract";
import { Page } from "../pages/page";
import { PAGES, siteMap } from "../pages/shell";
import type { PageData } from "../pages/state";
import { registry } from "../sources/registry";
import { SourceRunRecord } from "../source_health";
import { latestSnapshot, listSourceRuns } from "./store";

export const isPage = (path: string): boolean => PAGES.some((p) => p.path === path);

/** Core sources come from storage for the metro, and live for a visitor's own spot. */
export async function currentPublicField(
  db: D1Database,
  location: FieldLocation,
  vars: Record<string, string | undefined>,
  stored: StoredReader,
  now: number,
): Promise<PublicField> {
  const core = registry.filter((s) => !s.context);
  const ctx = buildFieldContext(location, vars);
  const context = registry.filter((s) => s.context && s.isEnabled(ctx)).map((s) => s.name);
  const [runRows, answers] = await Promise.all([listSourceRuns(db).catch((): SourceRunRecord[] => []), stored(context)]);
  const runs = new Map<string, SourceRunRecord>(runRows.map((r) => [r.source, r]));
  let batches: Record<string, StoredBatch | null>;

  if (location.source === "default") {
    batches = Object.fromEntries(await Promise.all(core.map(async (s) => [s.name, await latestSnapshot(db, s.name)] as const)));
  } else {
    const live = await buildTransientField(location, vars, core, now);
    batches = live.snapshots;
    for (const s of live.sources) {
      const ok = s.status === "ok" || s.status === "empty";
      runs.set(s.name, {
        source: s.name,
        ran_at: now,
        status: s.status,
        record_count: s.record_count,
        error: s.error ?? null,
        last_ok_at: s.status === "ok" ? now : null,
        last_error_at: s.status === "error" ? now : null,
        last_success_at: ok ? now : null,
        last_observed_at: s.observed_at_max ? s.observed_at_max * 1000 : null,
      });
    }
  }

  const feeds: Record<string, FeedReading> = {};
  for (const name of context) {
    const a = answers[name];
    feeds[name] = { data: a?.status === "ok" && a.snapshot ? a.snapshot.data : a?.status === "empty" ? [] : null, checked_at: a?.checked_at ?? null };
  }
  return assemblePublicField({
    now,
    place: { lat: location.lat, lon: location.lon, radius_miles: location.radiusMiles, source: location.source },
    sources: registry.map((s) => s.name),
    batches,
    feeds,
    runs,
  });
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * The finished page, readable before any script runs. Null when web/ was never
 * built, so the caller can serve the older page.
 */
export async function renderPage(assets: Fetcher, url: URL, data: PageData): Promise<string | null> {
  const res = await assets.fetch(new Request(new URL("/index.html", url)));
  if (!res.ok) return null;
  const { path, title } = siteMap(data.field).find((p) => p.path === url.pathname)!;
  const first = JSON.stringify({ path, ...data }).replace(/</g, "\\u003c");
  // Replacements are functions so a "$" in a reading is never a pattern.
  return (await res.text())
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)} | Forecast</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, (_, open) => open + escapeHtml(data.field?.summary ?? title))
    .replace(/(<link rel="canonical" href="https:\/\/[^/"]+)[^"]*/, (_, open) => open + path)
    .replace("<!--forecast:page-->", () => renderToString(h(Page, { path, ...data })))
    .replace("<!--forecast:first-->", () => `<script id="first" type="application/json">${first}</script>`);
}
