import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { latentsByName, latestCollation, latestLatents, latestSnapshot, snapshotById, Snapshot } from "./store";
import { publicSourceNames, registry } from "./sources/registry";
import { renderSourcesHtml } from "./sources_page";
import { SOURCE_POLICIES } from "./source_policy";
import { FeedReading } from "./around";
import { renderFrontendHtml } from "./frontend";
import { assembleField, FieldSourceResult, KC_DEFAULTS, parseFieldLocation } from "./field";
import { config } from "./config";

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function html(res: ServerResponse, body: string) {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(body);
}

function wantsHtml(req: IncomingMessage): boolean {
  const accept = String(req.headers.accept ?? "");
  return !accept.includes("application/json");
}

function endpointIndex() {
  const snapshotRoutes = publicSourceNames().map((s) => `/snapshots/${s}`);
  return {
    endpoints: ["/healthz", "/sources", "/field/current", ...snapshotRoutes, "/collations/latest", "/latents/latest", "/latents?name="],
  };
}

function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });

  if (url.pathname === "/healthz") return json(res, 200, { ok: true });

  if (url.pathname === "/sources") {
    const { lat, lon, radiusMiles } = config.user;
    return html(res, renderSourcesHtml({ lat, lon, radiusMiles, env: process.env, scope: "area" }));
  }

  if (url.pathname === "/field/current") {
    try {
      const defaults = { ...KC_DEFAULTS, ...config.user };
      parseFieldLocation(url.searchParams, defaults);
      const location = parseFieldLocation(new URLSearchParams(), defaults);
      const c = latestCollation();
      if (!c) return json(res, 503, { error: "waiting_for_scheduled_field" });
      const snapshots: Record<string, Snapshot<unknown>> = {};
      const feeds: Record<string, FeedReading> = {};
      const ctx = { ...config.user, env: process.env, scope: "area" as const };
      const results: FieldSourceResult[] = registry.map((src) => {
        if (src.context) {
          if (!src.isEnabled(ctx)) return { name: src.name, status: "disabled", record_count: 0 };
          const last = latestSnapshot(src.name);
          const current = last && c.collated_at - last.fetched_at <= SOURCE_POLICIES[src.name].monitoringLapseMs ? last : null;
          feeds[src.name] = { data: current?.data ?? null, checked_at: last?.fetched_at ?? null };
          return current
            ? { name: src.name, status: "ok", record_count: current.data.length, fetched_at: current.fetched_at,
                observed_at_min: current.observed_at_min, observed_at_max: current.observed_at_max }
            : { name: src.name, status: "error", record_count: 0, error: last ? "no recent answer" : "not read yet" };
        }
        const ref = c.sources[src.name];
        const snap = ref ? snapshotById(ref.snapshot_id) : null;
        if (!snap) return { name: src.name, status: "error", record_count: 0, error: "No scheduled batch" };
        snapshots[src.name] = snap;
        return { name: src.name, status: snap.data.length ? "ok" : "empty", record_count: snap.data.length,
          fetched_at: snap.fetched_at, observed_at_min: snap.observed_at_min, observed_at_max: snap.observed_at_max };
      });
      return json(res, 200, assembleField(location, results, snapshots, c.collated_at, feeds));
    } catch (err) {
      return json(res, 400, { error: err instanceof Error ? err.message : "invalid_location" });
    }
  }

  if (url.pathname === "/collations/latest") {
    const c = latestCollation();
    return c ? json(res, 200, c) : json(res, 404, { error: "no_collation" });
  }

  if (url.pathname === "/latents/latest") {
    const rows = latestLatents();
    return rows.length > 0 ? json(res, 200, rows) : json(res, 404, { error: "no_latents" });
  }

  if (url.pathname === "/latents") {
    const name = url.searchParams.get("name");
    if (!name) return json(res, 400, { error: "name_required" });
    const limit = Number(url.searchParams.get("limit") ?? 100);
    return json(res, 200, latentsByName(name, limit));
  }

  const snapMatch = url.pathname.match(/^\/snapshots\/([A-Z0-9_]+)$/);
  if (snapMatch) {
    const source = snapMatch[1];
    if (!publicSourceNames().includes(source)) return json(res, 404, { error: "unknown_source" });
    const snap = latestSnapshot(source);
    return snap ? json(res, 200, snap) : json(res, 404, { error: "no_snapshot" });
  }

  if (url.pathname === "/") {
    return wantsHtml(req) ? html(res, renderFrontendHtml()) : json(res, 200, endpointIndex());
  }

  json(res, 404, { error: "not_found" });
}

export function startServer(port: number) {
  const server = createServer(handle);
  server.listen(port, () => console.log(`HTTP listening on :${port}`));
  return server;
}
