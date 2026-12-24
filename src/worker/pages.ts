/**
 * The public pages. Each has its own address and arrives finished: the Worker
 * draws it from the current readings into the HTML file web/ builds.
 */
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import type { FeedReading } from "../around";
import { buildFieldContext, FieldLocation, StoredReader } from "../field";
import { assemblePublicField, StoredBatch } from "../public/assemble";
import type { PublicField } from "../public/contract";
import { Page } from "../pages/page";
import { PAGES, siteMap } from "../pages/shell";
import type { PageData } from "../pages/state";
import { registry } from "../sources/registry";
import { SourceRunRecord } from "../source_health";
import { latestSnapshot, listSourceRuns } from "./store";

export const isPage = (path: string): boolean => PAGES.some((p) => p.path === path);

const ORIGIN = "https://forecast.meansandmeasures.com";

/** Every public page, for search engines. A page added to PAGES is listed here by itself. */
export const sitemapXml = (): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGES.map((p) => `  <url><loc>${ORIGIN}${p.path}</loc></url>`).join("\n")}\n</urlset>\n`;

export const robotsTxt = (): string => `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`;

/** The field as last collected for the configured area. Reads storage only; nothing here asks a feed. */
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
  const [runRows, answers, latest] = await Promise.all([
    listSourceRuns(db).catch((): SourceRunRecord[] => []),
    stored(context),
    Promise.all(core.map(async (s) => [s.name, await latestSnapshot(db, s.name)] as const)),
  ]);
  const runs = new Map<string, SourceRunRecord>(runRows.map((r) => [r.source, r]));
  const batches: Record<string, StoredBatch | null> = Object.fromEntries(latest);

  const feeds: Record<string, FeedReading> = {};
  for (const name of context) {
    const a = answers[name];
    feeds[name] = { data: a?.status === "ok" && a.snapshot ? a.snapshot.data : a?.status === "empty" ? [] : null, checked_at: a?.checked_at ?? null };
  }
  return assemblePublicField({
    now,
    place: { lat: location.lat, lon: location.lon, radius_miles: location.radiusMiles },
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
