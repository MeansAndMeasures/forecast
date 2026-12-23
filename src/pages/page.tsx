/**
 * One page of the site, drawn from its data alone. The Worker sends it
 * finished; the browser's script then takes over the same markup.
 */
import { Data } from "./data";
import { Parks } from "./parks";
import { Lead, Links, Shell } from "./shell";
import { Sources } from "./sources";
import type { PageProps } from "./state";
import { Today } from "./today";
import { Air, Roads, Weather } from "./topics";

const VIEWS: Record<string, typeof Today> = { "/": Today, "/weather": Weather, "/air": Air, "/roads": Roads };

function Body(page: PageProps) {
  if (page.path === "/data") return <Data {...page} />;
  if (page.path === "/sources") return <Sources {...page} />;
  if (page.path === "/parks") return <Parks {...page} />;
  const View = VIEWS[page.path] ?? Today;
  if (page.field) return <View {...page} field={page.field} />;
  return (
    <Lead field={page.field} title="No reading">
      <p class="say">Readings update every 5 minutes.</p>
      <Links to={[["Weather", "https://www.weather.gov/eax/"], ["Air quality", "https://www.airnow.gov/"]]} />
    </Lead>
  );
}

export function Page(page: PageProps) {
  return <Shell path={page.path} field={page.field}><Body {...page} /></Shell>;
}
