import { useState } from "preact/hooks";
import { Lead, Links, Part, Table } from "./shell";
import { PageProps, Park, Tier, time } from "./state";

const CROWD: Record<Tier, string> = { packed: "Packed", busy: "Busy", moderate: "Moderate", quiet: "Quiet" };
const pct = (n: number | null | undefined) => (typeof n === "number" ? `${Math.round(n)}%` : "–");

function ParkTable({ parks, near, search }: { parks: Park[]; near: boolean; search: boolean }) {
  const [find, setFind] = useState("");
  const shown = parks.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      {search && <p><label class="ui find">Find a park <input type="search" value={find} onInput={(e) => setFind((e.target as unknown as { value: string }).value)} /></label></p>}
      <Table
        head={["Park", ...(near ? ["Distance"] : []), "Crowd forecast", "Tree shade", "Shade nearby", "Water", "1939 grade"]}
        rows={shown.map((p) => [
          p.name, ...(near ? [`${p.distance_mi} mi`] : []), p.tier ? CROWD[p.tier] : "–", pct(p.canopy_index), pct(p.neighborhood_canopy_index),
          p.water_feature ? "Yes" : "–", p.holc_grade ?? "–",
        ])}
      />
    </>
  );
}

export function Parks(page: PageProps) {
  const { parks: board, live } = page;
  const list = board?.parks ?? [];
  const picks = board?.picks;
  const top = (dir: 1 | -1) =>
    list.filter((p) => p.crowding !== null).sort((a, b) => dir * (a.crowding! - b.crowding!)).slice(0, 3).map((p) => p.name).join(", ");
  const mine = (p: Park | null | undefined) => p && `${p.name}, ${p.distance_mi} mi`;
  const facts: Array<[string, string | null | undefined]> = picks
    ? [["Closest", mine(picks.closest)], ["Quietest", mine(picks.least_crowded)], ["Coolest", mine(picks.coolest)]]
    : [["Busiest", top(-1)], ["Quietest", top(1)]];
  return (
    <>
      <Lead field={page.field} title="Parks">
        {list.length > 0
          ? <dl class="facts tall">{facts.map(([k, v]) => v && <div key={k}><dt class="ui">{k}</dt><dd>{v}</dd></div>)}</dl>
          : <p class="say">No reading</p>}
        {live && (
          <p class="ui near">
            {picks
              ? <button type="button" class="action" onClick={live.reset}>All parks</button>
              : <button type="button" class="action" onClick={live.locate} disabled={live.locating === "asking"}>Near me</button>}
            <span role="status">{live.locating === "asking" ? "Finding you" : live.locating === "refused" ? "Turn on location in your browser" : ""}</span>
          </p>
        )}
      </Lead>
      {list.length > 0 && (
        <Part title={picks ? "Parks near you" : "All parks"} at={time(board!.generated_at, page.field?.generated_at ?? board!.generated_at)} id="all">
          <ParkTable parks={picks ? list : [...list].sort((a, b) => a.name.localeCompare(b.name))} near={Boolean(picks)} search={Boolean(live)} />
        </Part>
      )}
      <Part title="Shade by neighborhood" id="shade">
        <Table head={["1939 redlining grade", "Tree shade", "Pavement"]} rows={[["A", "37.6%", "28%"], ["C and D", "21.7%", "47%"]]} />
        <Links to={[["1939 redlining map", "https://dsl.richmond.edu/panorama/redlining/"]]} />
      </Part>
    </>
  );
}
