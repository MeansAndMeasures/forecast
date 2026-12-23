import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { latentsByName, latestCollation, latestLatents, latestSnapshot, snapshotById, Snapshot } from "./store";
import { knownSourceNames, registry } from "./sources/registry";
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
  const snapshotRoutes = knownSourceNames().map((s) => `/snapshots/${s}`);
  return {
    endpoints: ["/healthz", "/field/current", ...snapshotRoutes, "/collations/latest", "/latents/latest", "/latents?name="],
  };
}

function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });

  if (url.pathname === "/healthz") return json(res, 200, { ok: true });

  if (url.pathname === "/field/current") {
    try {
      const defaults = { ...KC_DEFAULTS, ...config.user };
      parseFieldLocation(url.searchParams, defaults);
      const location = parseFieldLocation(new URLSearchParams(), defaults);
      const c = latestCollation();
      if (!c) return json(res, 503, { error: "waiting_for_scheduled_field" });
      const snapshots: Record<string, Snapshot<unknown>> = {};
      const results: FieldSourceResult[] = registry.map((src) => {
        const ref = c.sources[src.name];
        const snap = ref ? snapshotById(ref.snapshot_id) : null;
        if (!snap) return { name: src.name, status: "error", record_count: 0, error: "No scheduled batch" };
        snapshots[src.name] = snap;
        return { name: src.name, status: snap.data.length ? "ok" : "empty", record_count: snap.data.length,
          fetched_at: snap.fetched_at, observed_at_min: snap.observed_at_min, observed_at_max: snap.observed_at_max };
      });
      return json(res, 200, assembleField(location, results, snapshots, c.collated_at));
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
    if (!knownSourceNames().includes(source)) return json(res, 404, { error: "unknown_source" });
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
