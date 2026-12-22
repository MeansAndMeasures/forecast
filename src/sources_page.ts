/** The sources page, served at /sources by both runtimes: who supplies what. */
import { creditsFor } from "./credits";
import { registry } from "./sources/registry";
import { SourceContext } from "./sources/types";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function renderSourcesHtml(ctx: SourceContext, now = Date.now()): string {
  const running = new Set(registry.filter((s) => s.isEnabled(ctx)).map((s) => s.name));
  const rows = creditsFor((name) => running.has(name), now).map(
    (c) => `    <dt>${esc(c.what)}</dt>
    <dd><a href="${esc(c.url)}">${esc(c.credit)}</a>${c.license ? ` · <a href="${esc(c.license.url)}">${esc(c.license.name)}</a>` : ""}</dd>`,
  );
  return `<!doctype html>
<html lang="en" class="mm" data-mm-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="stylesheet" href="https://meansandmeasures.com/means-measures/means-measures.css" />
  <title>Sources — Forecast</title>
  <link rel="canonical" href="https://forecast.meansandmeasures.com/sources" />
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; background: #2b2f33; color: #ffffff; font: 1rem/1.55 var(--mm-font-body, sans-serif); }
    main { max-width: 46rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    h1 { font-family: var(--mm-font-display, sans-serif); margin: 1.5rem 0; }
    dt { font-weight: 600; margin-top: 1.4rem; }
    dd { margin: 0.2rem 0 0; overflow-wrap: anywhere; }
    a { color: inherit; text-underline-offset: 0.2em; }
    a:focus-visible { outline: 2px solid #ffffff; outline-offset: 3px; }
  </style>
</head>
<body>
<main>
  <a href="/">Forecast</a>
  <h1>Sources</h1>
  <dl>
${rows.join("\n")}
  </dl>
</main>
</body>
</html>`;
}
