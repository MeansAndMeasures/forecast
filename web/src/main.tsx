import { hydrate } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { PublicField } from "../../src/public/contract";
import { Page } from "../../src/pages/page";
import type { Board, Latent, PageData, PageProps } from "../../src/pages/state";

type Spot = { lat: number; lon: number };
const REFRESH_MS = 5 * 60 * 1000;

async function getJson<T>(path: string): Promise<T | null> {
  const res = await fetch(path, { headers: { Accept: "application/json" } });
  // 404 is these routes' answer for "nothing stored yet".
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return (await res.json()) as T;
}

async function load(path: string, spot: Spot | null): Promise<PageData> {
  const [field, board, latents] = await Promise.all([
    getJson<PublicField>("/public/current"),
    path === "/parks" || path === "/" ? getJson<Board>(spot ? `/nearby.json?lat=${spot.lat}&lon=${spot.lon}&limit=25` : "/crowdcast.json") : null,
    path === "/data" ? getJson<Latent[]>("/latents/latest") : null,
  ]);
  return { field, parks: board, latents };
}

function Live({ path, first }: { path: string; first: PageData }) {
  const [data, setData] = useState(first);
  /** Where a visitor asked for parks near them. Kept for this visit only. */
  const [spot, setSpot] = useState<Spot | null>(null);
  const [ready, setReady] = useState(false);
  const [locating, setLocating] = useState<NonNullable<PageProps["live"]>["locating"]>("idle");

  // The first draw matches what the server sent; the buttons come after it.
  useEffect(() => setReady(true), []);

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const refresh = () => load(path, spot).then((d) => current && setData(d), () => {});
    if (spot || data !== first || !data.field) refresh();
    const timer = setInterval(() => document.visibilityState === "visible" && refresh(), REFRESH_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [ready, spot]);

  const choose = (next: Spot | null) => {
    setLocating("idle");
    setSpot(next);
  };
  const locate = () => {
    if (!navigator.geolocation) return setLocating("refused");
    setLocating("asking");
    navigator.geolocation.getCurrentPosition(
      (p) => choose({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => setLocating("refused"),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
    );
  };
  return <Page path={path} {...data} live={ready ? { locating, locate, reset: () => choose(null) } : undefined} />;
}

const app = document.getElementById("app")!;
const first = JSON.parse(document.getElementById("first")?.textContent ?? "null") as (PageData & { path: string }) | null;
if (first) {
  const { path, ...data } = first;
  hydrate(<Live path={path} first={data} />, app);
}
