import { creditsFor } from "../credits";
import { Lead, Part, Table } from "./shell";
import type { PageProps } from "./state";

/** Full credit for every feed that is on and every dataset behind the parks. The other pages carry none. */
export function Sources(page: PageProps) {
  const off = new Set(page.field?.coverage.filter((c) => c.state === "off").map((c) => c.source));
  const credits = creditsFor((source) => !off.has(source), page.field?.generated_at ?? Date.now());
  return (
    <>
      <Lead field={page.field} title="Sources" />
      <Part title="Credits">
        <Table head={["Reading", "Source"]} rows={credits.map((c) => [
        c.what,
        <><a href={c.url}>{c.credit}</a>{c.license && <>, <a href={c.license.url}>{c.license.name}</a></>}</>,
      ])} />
      </Part>
    </>
  );
}
