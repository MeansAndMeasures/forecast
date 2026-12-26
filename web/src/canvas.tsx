/** The drawn map: Kansas City's streets under one layer of readings. */
import { addProtocol, GeoJSONSource, LayerSpecification, Map as Drawn, MapLayerMouseEvent, NavigationControl, Popup, setWorkerUrl, StyleSpecification } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Layer, Spot } from "../../src/pages/layers";
import type { PageProps } from "../../src/pages/state";

setWorkerUrl(workerUrl);

// Tiles are files the build unpacked, already gzipped (web/vite.config.mjs).
addProtocol("tiles", async ({ url }, abort) => {
  const res = await fetch(url.slice("tiles://".length), { signal: abort.signal });
  if (res.status === 404) return { data: new ArrayBuffer(0) };
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return { data: await new Response(res.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() };
});

const UI = ["Metrophobic"], BIG = ["Spectral Semibold"], CAPS = ["Spectral SC"];
const INK = "#1b2733", BLUE = "#1c5a85", GOLD = "#f5b60f", WARN = "#b8005f";

type Zoomed = [zoom: number, value: number][];
const by = (...stops: Zoomed) => ["interpolate", ["exponential", 1.5], ["zoom"], ...stops.flat()] as unknown as number;
const kind = (...k: string[]) => ["in", ["get", "kind"], ["literal", k]] as unknown as boolean;
const road = (id: string, kinds: string[], color: string, width: Zoomed, minzoom = 0): LayerSpecification => ({
  id, type: "line", source: "base", "source-layer": "roads", minzoom, filter: kind(...kinds),
  layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": by(...width) },
}) as unknown as LayerSpecification;
const wider = (width: Zoomed, more: number): Zoomed => width.map(([z, w]) => [z, w + more]);
const words = (id: string, layer: string, more: object, size: unknown, color: string, font = UI): LayerSpecification => ({
  id, type: "symbol", source: "base", "source-layer": layer, ...more,
  layout: { "text-field": ["get", "name"], "text-font": font, "text-size": size, "text-max-width": 7, ...((more as { layout?: object }).layout ?? {}) },
  paint: { "text-color": color, "text-halo-color": "#ffffff", "text-halo-width": 1.4 },
}) as unknown as LayerSpecification;

const STREET: Zoomed = [[12, 0.7], [14, 3], [16, 10]], MINOR: Zoomed = [[10, 0.5], [12, 1.6], [16, 13]], MID: Zoomed = [[9, 0.6], [12, 2.4], [16, 16]], MAIN: Zoomed = [[7, 0.6], [10, 1.4], [12, 3], [16, 18]], MAJOR: Zoomed = [[6, 1], [10, 2.6], [12, 4], [16, 20]], RAMP: Zoomed = [[10, 0.6], [12, 1.4], [16, 9]];

const BASE: LayerSpecification[] = [
  { id: "ground", type: "background", paint: { "background-color": "#f4f7f8" } },
  { id: "green", type: "fill", source: "base", "source-layer": "green", paint: { "fill-color": "#d3e7cd" } },
  { id: "warned", type: "fill", source: "base", "source-layer": "counties", filter: ["in", ["get", "fips"], ["literal", []]], paint: { "fill-color": WARN, "fill-opacity": 0.14 } },
  { id: "creeks", type: "line", source: "base", "source-layer": "rivers", filter: kind("creek"), minzoom: 9, paint: { "line-color": "#a5cde4", "line-width": by([10, 0.6], [13, 1.6], [16, 4]) } },
  { id: "rivers", type: "line", source: "base", "source-layer": "rivers", filter: kind("river"), paint: { "line-color": "#a5cde4", "line-width": by([6, 1], [10, 2.4], [13, 4]) } },
  { id: "water", type: "fill", source: "base", "source-layer": "water", paint: { "fill-color": "#a5cde4" } },
  road("street-edge", ["street"], "#d3dbe1", wider(STREET, 1), 13),
  road("street", ["street"], "#ffffff", STREET, 13),
  road("street-far", ["street"], "#dfe5ea", [[12, 0.7], [13, 1.2]], 12),
  road("minor-edge", ["minor"], "#ccd6dd", wider(MINOR, 1)),
  road("minor", ["minor"], "#ffffff", MINOR),
  road("mid-edge", ["mid"], "#c2cdd5", wider(MID, 1)),
  road("mid", ["mid"], "#ffffff", MID),
  road("ramp-edge", ["ramp"], "#d9b75e", wider(RAMP, 1)),
  road("ramp", ["ramp"], "#fae6b0", RAMP),
  road("main-edge", ["main"], "#b4c1ca", wider(MAIN, 1.2)),
  road("main", ["main"], "#ffffff", MAIN),
  road("major-edge", ["major"], "#cfa53b", wider(MAJOR, 1.4)),
  road("major", ["major"], "#f9d985", MAJOR),
  { id: "county", type: "line", source: "base", "source-layer": "lines", filter: kind("county"), paint: { "line-color": "#93a3b0", "line-width": 1, "line-dasharray": [4, 3] } },
  { id: "state", type: "line", source: "base", "source-layer": "lines", filter: kind("state"), paint: { "line-color": "#51606d", "line-width": 1.6, "line-dasharray": [1, 2.2] } },
  words("street-name", "roads", { minzoom: 13, filter: ["!", kind("major", "ramp")], layout: { "symbol-placement": "line" } }, 12, "#51606d"),
  words("main-name", "roads", { minzoom: 11, maxzoom: 13, filter: kind("main", "mid"), layout: { "symbol-placement": "line", "symbol-spacing": 400 } }, 11.5, "#51606d"),
  words("river-name", "rivers", { minzoom: 9, filter: kind("river"), layout: { "symbol-placement": "line", "symbol-spacing": 420 } }, 13, "#1f6a94"),
  words("creek-name", "rivers", { minzoom: 12, filter: kind("creek"), layout: { "symbol-placement": "line" } }, 11.5, "#1f6a94"),
  words("lake-name", "water", { minzoom: 11 }, 12, "#1f6a94"),
  words("green-name", "green", { minzoom: 12 }, 12, "#37663a"),
  words("road-sign", "roads", { minzoom: 8, filter: ["all", ["has", "ref"], kind("major", "main", "mid")], layout: { "text-field": ["get", "ref"], "symbol-placement": "line", "symbol-spacing": 340, "text-rotation-alignment": "viewport", "text-size": 11.5 } }, 11.5, "#6b4e00"),
  // The last layer is placed first, so big names win the room.
  ...[3, 2, 1, 0].map((rank) => words(`town-${rank}`, "towns", { minzoom: [0, 8.5, 9.8, 11][rank], maxzoom: 14, filter: ["==", ["get", "rank"], rank] }, by([8, [16, 14, 13, 12][rank]], [12, [20, 17, 15, 14][rank]]), INK, CAPS)),
] as unknown as LayerSpecification[];

const beside = { "text-variable-anchor": ["left", "right", "top", "bottom"], "text-justify": "auto", "text-optional": true };
const label = { "text-color": INK, "text-halo-color": "#ffffff", "text-halo-width": 2 };
const dot = (id: string, k: string, radius: number, color: string): LayerSpecification => ({
  id, type: "circle", source: "spots", filter: kind(k), paint: { "circle-radius": radius, "circle-color": color, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
}) as unknown as LayerSpecification;
const named = (id: string, kinds: string[], away: number): LayerSpecification => ({
  id, type: "symbol", source: "spots", filter: kind(...kinds),
  layout: { "text-field": ["get", "name"], "text-font": UI, "text-size": 13.5, "text-radial-offset": away, "text-max-width": 9, "symbol-sort-key": ["get", "order"], ...beside },
  paint: label,
}) as unknown as LayerSpecification;

const SPOTS: LayerSpecification[] = [
  { id: "shut-edge", type: "line", source: "lines", layout: { "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": by([8, 7], [13, 10], [16, 16]) } },
  { id: "shut", type: "line", source: "lines", layout: { "line-cap": "round" }, paint: { "line-color": WARN, "line-width": by([8, 4], [13, 6], [16, 11]) } },
  dot("park", "park", by([9, 4], [11, 7], [14, 9]), "#2f7a3e"),
  dot("creek", "creek", 7, BLUE),
  dot("high", "high", 9, GOLD),
  dot("flood", "flood", 11, WARN),
  dot("fire", "fire", 9, "#d9480f"),
  dot("station", "station", 14, BLUE),
  { id: "arrow", type: "symbol", source: "spots", filter: ["has", "toward"], layout: { "icon-image": "arrow", "icon-rotate": ["get", "toward"], "icon-allow-overlap": true, "icon-ignore-placement": true } },
  { id: "monitor", type: "circle", source: "spots", filter: kind("monitor"), paint: {
    "circle-radius": 16, "circle-stroke-color": INK, "circle-stroke-width": 1.5,
    // The EPA's own colors for each category.
    "circle-color": ["step", ["to-number", ["get", "value"]], "#00e400", 51, "#ffff00", 101, "#ff7e00", 151, "#ff0000", 201, "#8f3f97", 301, "#7e0023"],
  } },
  { id: "aqi", type: "symbol", source: "spots", filter: kind("monitor"), layout: { "text-field": ["get", "value"], "text-font": BIG, "text-size": 17, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": ["step", ["to-number", ["get", "value"]], "#000000", 151, "#ffffff"] } },
  { id: "closure", type: "symbol", source: "spots", filter: kind("closure"), layout: { "icon-image": "closed", "icon-allow-overlap": true, "icon-ignore-placement": true } },
  { id: "station-words", type: "symbol", source: "spots", filter: kind("station"), layout: {
    "text-field": ["format", ["get", "value"], { "text-font": ["literal", BIG], "font-scale": 1.85 }, "\n", {}, ["get", "name"], {}],
    "text-font": UI, "text-size": 13.5, "text-line-height": 1.05, "text-radial-offset": 1.35, "text-max-width": 9, ...beside }, paint: label },
  named("monitor-name", ["monitor"], 1.4),
  { ...named("park-name", ["park"], 0.8), minzoom: 10.5 },
  named("spot-name", ["creek", "high", "flood", "fire"], 0.8),
  named("closure-name", ["closure"], 1.1),
] as unknown as LayerSpecification[];
const PRESSABLE = ["park", "creek", "high", "flood", "fire", "station", "monitor", "closure", "shut", "station-words", "monitor-name", "park-name", "spot-name", "closure-name"];

const font = (file: string) => `${location.origin}/fonts/${file}.woff2`;
const style: StyleSpecification = {
  version: 8,
  "font-faces": { [UI[0]]: font("metrophobic"), [BIG[0]]: font("spectral-semibold"), [CAPS[0]]: font("spectralsc-regular") },
  sources: {
    base: { type: "vector", tiles: [`tiles://${location.origin}/tiles/{z}/{x}/{y}.bin`], minzoom: 6, maxzoom: 12, bounds: [-95.45, 38.25, -93.3, 39.9], attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>' },
    spots: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    lines: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
  },
  layers: [...BASE, ...SPOTS],
};

function icon(draw: (c: CanvasRenderingContext2D) => void, size: number): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * 2;
  const c = canvas.getContext("2d")!;
  c.scale(2, 2);
  draw(c);
  return c.getImageData(0, 0, size * 2, size * 2);
}
const ARROW = () => icon((c) => {
  c.strokeStyle = "#ffffff"; c.lineWidth = 2.2; c.lineCap = c.lineJoin = "round";
  c.stroke(new Path2D("M12 18.5V5.5M7.5 10L12 5.5L16.5 10"));
}, 24);
/** The no-entry sign. */
const CLOSED = () => icon((c) => {
  c.fillStyle = "#ffffff"; c.beginPath(); c.arc(13, 13, 13, 0, 7); c.fill();
  c.fillStyle = WARN; c.beginPath(); c.arc(13, 13, 11, 0, 7); c.fill();
  c.fillStyle = "#ffffff"; c.fillRect(6.5, 10.8, 13, 4.4);
}, 26);

const ORDER: Partial<Record<Spot["kind"], number>> = { flood: 0, high: 1, fire: 1 };
function put(map: Drawn, layer: Layer): void {
  map.getSource<GeoJSONSource>("spots")!.setData({
    type: "FeatureCollection",
    features: layer.spots.filter((s) => s.at).map((s) => ({
      type: "Feature", geometry: { type: "Point", coordinates: s.at! },
      properties: { id: s.id, name: s.name.replace(/, (MO|KS)$/, layer.id === "closures" ? "" : "$&"), kind: s.kind, order: ORDER[s.kind] ?? 2, ...(s.value ? { value: s.value } : {}), ...(s.toward === undefined ? {} : { toward: s.toward }) },
    })),
  });
  map.getSource<GeoJSONSource>("lines")!.setData({
    type: "FeatureCollection",
    features: layer.spots.flatMap((s) => (s.lines ?? []).filter((l) => l.length > 1).map((l) => ({ type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: l }, properties: { id: s.id } }))),
  });
  map.setFilter("warned", ["in", ["get", "fips"], ["literal", [...new Set((layer.alerts ?? []).flatMap((a) => a.counties))]]]);
}

function card(s: Spot): HTMLElement {
  const box = document.createElement("div");
  const line = (tag: string, text: string) => box.appendChild(document.createElement(tag)).append(text);
  line("strong", s.value ? `${s.name}, ${s.value}` : s.name);
  line("p", s.text);
  return box;
}

export const Canvas: NonNullable<PageProps["Canvas"]> = ({ layer, spot, onPick, onFail }) => {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<Drawn | null>(null);
  const press = useRef(onPick);
  press.current = onPick;

  useEffect(() => {
    let drawn: Drawn;
    try {
      drawn = new Drawn({
        container: box.current!, style, bounds: [[-94.98, 38.74], [-94.2, 39.42]], minZoom: 7.5, maxZoom: 17, maxBounds: [[-95.44, 38.26], [-93.31, 39.89]],
        dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: false },
      });
    } catch {
      return onFail(); // No WebGL: the page is its list.
    }
    drawn.touchZoomRotate.disableRotation();
    drawn.addControl(new NavigationControl({ showCompass: false }), "top-right");
    drawn.on("load", () => {
      drawn.addImage("arrow", ARROW(), { pixelRatio: 2 });
      drawn.addImage("closed", CLOSED(), { pixelRatio: 2 });
      setMap(drawn);
    });
    drawn.on("click", (e: MapLayerMouseEvent) => {
      const near: [[number, number], [number, number]] = [[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]];
      press.current((drawn.queryRenderedFeatures(near, { layers: PRESSABLE })[0]?.properties.id as string | undefined) ?? null);
    });
    drawn.on("mousemove", (e: MapLayerMouseEvent) => {
      drawn.getCanvas().style.cursor = drawn.queryRenderedFeatures(e.point, { layers: PRESSABLE }).length ? "pointer" : "";
    });
    return () => drawn.remove();
  }, []);

  useEffect(() => { if (map) put(map, layer); }, [map, layer]);

  const s = layer.spots.find((x) => x.id === spot && x.at);
  useEffect(() => {
    if (!map || !s) return;
    const popup = new Popup({ closeButton: false, closeOnClick: false, maxWidth: "280px", offset: 16 }).setLngLat(s.at!).setDOMContent(card(s)).addTo(map);
    const zoom = Math.max(map.getZoom(), s.kind === "closure" ? 13.5 : 11);
    map.easeTo({ center: s.at!, zoom, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700 });
    return () => { popup.remove(); };
  }, [map, s?.id]);

  return <div ref={box} role="region" aria-label="Map" />;
};
