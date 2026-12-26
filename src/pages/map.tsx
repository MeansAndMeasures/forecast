import { useEffect, useRef, useState } from "preact/hooks";
import type { PublicField } from "../public/contract";
import { LayerId, mapLayers } from "./layers";
import type { PageProps } from "./state";

/**
 * The metro map: buttons pick what it shows, and a list says the same thing in
 * words. The page arrives with every list open; the script brings the map.
 */
export function MapPage({ field, parks, live, Canvas }: PageProps & { field: PublicField }) {
  const layers = mapLayers(field, parks);
  const [picked, setPicked] = useState<{ layer: LayerId | null; spot: string | null }>({ layer: null, spot: null });
  const [flat, setFlat] = useState(false);
  const map = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = layers.find((l) => l.id === picked.layer) ?? layers[0];

  useEffect(() => {
    if (!live) return;
    const follow = () => {
      if (location.hash) window.scrollTo(0, 0);
      // #creeks is the waterways view's earlier address.
      setPicked({ layer: (location.hash.slice(1).replace("creeks", "waterways") || null) as LayerId | null, spot: null });
    };
    follow();
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, [live]);

  // On a wide screen the list scrolls beside the map: keep the picked row in view without moving the page.
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>("[aria-current]");
    if (row && list.current!.scrollHeight > list.current!.clientHeight) list.current!.scrollTo({ top: row.offsetTop - 60, behavior: "smooth" });
  }, [picked.spot]);

  const pick = (spot: string | null) => setPicked((p) => ({ ...p, spot }));
  return (
    <div class={flat ? "atlas flat" : "atlas"}>
      <div class="bar">
        <h1>Map</h1>
        <nav class="tabs ui" aria-label="On the map">
          {layers.map((l) => (
            <a key={l.id} href={`#${l.id}`} aria-current={live && l === shown ? "true" : undefined}
              onClick={(e) => { e.preventDefault(); history.replaceState(null, "", `#${l.id}`); setPicked({ layer: l.id, spot: null }); }}>{l.tab}</a>
          ))}
        </nav>
      </div>
      <div class="canvas" ref={map}>{live && !flat && Canvas && shown && <Canvas layer={shown} spot={picked.spot} onPick={pick} onFail={() => setFlat(true)} />}</div>
      <div class="spots" ref={list}>
        {layers.map((l) => (
          <section key={l.id} id={l.id} hidden={live && l !== shown}>
            <h2>{l.name}</h2>
            {l.alerts?.map((a) => <p key={a.id} class="flag"><a href="/weather#alerts">{a.headline}</a></p>)}
            <ul>
              {l.spots.map((s) => {
                const row = <><span class="name">{s.name}</span>{s.value && <strong>{s.value}</strong>}<span class="text">{s.text}</span></>;
                return (
                  <li key={s.id}>
                    {live && !flat && s.at ? <button type="button" aria-current={picked.spot === s.id ? "true" : undefined} onClick={() => { pick(s.id); map.current!.scrollIntoView({ block: "nearest" }); }}>{row}</button> : <div>{row}</div>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
