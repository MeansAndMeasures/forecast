import { hydrate } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { PublicField } from "../../src/public/contract";
import { Page } from "../../src/pages/page";
import type { Board, Latent, PageData, PageProps } from "../../src/pages/state";

const REFRESH_MS = 5 * 60 * 1000;

async function getJson<T>(path: string): Promise<T | null> {
  const res = await fetch(path, { headers: { Accept: "application/json" } });
  // 404 is these routes' answer for "nothing stored yet".
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return (await res.json()) as T;
}

async function load(path: string): Promise<PageData> {
  const [field, board, latents] = await Promise.all([
    getJson<PublicField>("/public/current"),
    path === "/parks" || path === "/" ? getJson<Board>("/crowdcast.json") : null,
    path === "/data" ? getJson<Latent[]>("/latents/latest") : null,
  ]);
  return { field, parks: board, latents };
}

function Live({ path, first }: { path: string; first: PageData }) {
  const [data, setData] = useState(first);
  // The first draw matches what the server sent; the park search comes after it.
  const [live, setLive] = useState(false);

  useEffect(() => {
    setLive(true);
    // A failed read leaves the last one up.
    const refresh = () => load(path).then(setData, () => {});
    const timer = setInterval(() => document.visibilityState === "visible" && refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  return <Page path={path} {...data} live={live} />;
}

const app = document.getElementById("app")!;
const first = JSON.parse(document.getElementById("first")?.textContent ?? "null") as (PageData & { path: string }) | null;
if (first) {
  const { path, ...data } = first;
  hydrate(<Live path={path} first={data} />, app);
}
