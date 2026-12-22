import { hydrate } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { PublicField } from "../../src/public/contract";
import { Page } from "../../src/pages/page";
import type { Board, Latent, PageData, PageProps } from "../../src/pages/state";

type Spot = { lat: number; lon: number; radiusMiles: number };
const REFRESH_MS = 5 * 60 * 1000;
/** Same key the previous page used, so a visitor's choice carries over. */
const SPOT_KEY = "forecast.browserLocation";

// Private windows can refuse storage; the choice then lasts for this visit.
function savedSpot(): Spot | null {
  try {
    const s = JSON.parse(localStorage.getItem(SPOT_KEY) ?? "null");
    return s && Number.isFinite(s.lat) && Number.isFinite(s.lon) ? { lat: s.lat, lon: s.lon, radiusMiles: s.radiusMiles || 30 } : null;
  } catch {
    return null;
  }
}
function keepSpot(spot: Spot | null) {
  try {
    if (spot) localStorage.setItem(SPOT_KEY, JSON.stringify(spot));
    else localStorage.removeItem(SPOT_KEY);
  } catch {}
}

async function getJson<T>(path: string): Promise<T | null> {
  const res = await fetch(path, { headers: { Accept: "application/json" } });
  // 404 is these routes' answer for "nothing stored yet".
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return (await res.json()) as T;
}

async function load(path: string, spot: Spot | null): Promise<PageData> {
  const at = spot ? `lat=${spot.lat}&lon=${spot.lon}` : "";
  const parks = path === "/parks" && spot ? `/nearby.json?${at}&limit=25` : "/crowdcast.json";
  const [field, board, latents] = await Promise.all([
    getJson<PublicField>(`/public/current${spot ? `?${at}&radius=${spot.radiusMiles}&location_source=browser` : ""}`),
    path === "/parks" || path === "/" ? getJson<Board>(parks) : null,
    path === "/data" ? getJson<Latent[]>("/latents/latest") : null,
  ]);
  return { field, parks: board, latents };
}

function Live({ path, first }: { path: string; first: PageData }) {
  const [data, setData] = useState(first);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState<NonNullable<PageProps["live"]>["locating"]>("idle");

  // The first draw matches what the server sent; the visitor's own spot comes after it.
  useEffect(() => {
    setSpot(savedSpot());
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const refresh = () => {
      setLoading(true);
      load(path, spot)
        .then((d) => current && setData(d), () => {})
        .finally(() => current && setLoading(false));
    };
    if (spot || data !== first || !data.field) refresh();
    const timer = setInterval(() => document.visibilityState === "visible" && refresh(), REFRESH_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [ready, spot]);

  const choose = (next: Spot | null) => {
    keepSpot(next);
    setLocating("idle");
    setSpot(next);
  };
  const locate = () => {
    if (!navigator.geolocation) return setLocating("refused");
    setLocating("asking");
    navigator.geolocation.getCurrentPosition(
      (p) => choose({ lat: p.coords.latitude, lon: p.coords.longitude, radiusMiles: 30 }),
      () => setLocating("refused"),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
    );
  };
  const live = ready ? { locating, locate, reset: () => choose(null), loading: loading && Boolean(spot) } : undefined;
  return <Page path={path} {...data} near={Boolean(spot)} live={live} />;
}

const app = document.getElementById("app")!;
const first = JSON.parse(document.getElementById("first")?.textContent ?? "null") as (PageData & { path: string }) | null;
if (first) {
  const { path, ...data } = first;
  hydrate(<Live path={path} first={data} />, app);
}
