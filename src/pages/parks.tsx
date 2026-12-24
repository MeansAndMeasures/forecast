import { useState } from "preact/hooks";
import { Lead, Links, Part, Table } from "./shell";
import { PageProps, Park, Tier } from "./state";

const CROWD: Record<Tier, string> = { packed: "Packed", busy: "Busy", moderate: "Moderate", quiet: "Quiet" };
const pct = (n: number | null | undefined) => (typeof n === "number" ? `${Math.round(n)}%` : "–");

function ParkTable({ parks, search }: { parks: Park[]; search: boolean }) {
  const [find, setFind] = useState("");
  const shown = parks.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      {search && <p><label class="ui find">Find a park <input type="search" value={find} onInput={(e) => setFind((e.target as unknown as { value: string }).value)} /></label></p>}
      <Table
        head={["Park", "Crowd forecast", "Tree shade", "Shade nearby", "Water", "1939 grade"]}
        rows={shown.map((p) => [
          p.name, p.tier ? CROWD[p.tier] : "–", pct(p.canopy_index), pct(p.neighborhood_canopy_index),
          p.water_feature ? "Yes" : "–", p.holc_grade ?? "–",
        ])}
      />
    </>
  );
}

/** No park above quiet: a ranking would say more than the forecast does. */
export const allQuiet = (parks: Park[]) => parks.length > 0 && parks.every((p) => p.tier === "quiet");

export function Parks(page: PageProps) {
  const { parks: board, live } = page;
  const list = board?.parks ?? [];
  const top = (dir: 1 | -1) =>
    list.filter((p) => p.crowding !== null).sort((a, b) => dir * (a.crowding! - b.crowding!)).slice(0, 3).map((p) => p.name).join(", ");
  const facts = [["Busiest", top(-1)], ["Quietest", top(1)]];
  return (
    <>
      <Lead field={page.field} title="Parks">
        {allQuiet(list) ? <p class="say">Every park is quiet.</p> : list.length > 0 && <dl class="facts">{facts.map(([k, v]) => v && <div key={k}><dt class="ui">{k}</dt><dd>{v}</dd></div>)}</dl>}
      </Lead>
      {list.length > 0 && (
        <Part title="All parks" id="all">
          <ParkTable parks={[...list].sort((a, b) => a.name.localeCompare(b.name))} search={Boolean(live)} />
        </Part>
      )}
      <Part title="Shade by neighborhood" id="shade">
        <Table head={["1939 redlining grade", "Tree shade", "Pavement"]} rows={[["A", "37.6%", "28%"], ["C and D", "21.7%", "47%"]]} />
        <Links to={[["1939 redlining map", "https://dsl.richmond.edu/panorama/redlining/"]]} />
      </Part>
    </>
  );
}
