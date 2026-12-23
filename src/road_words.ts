/**
 * Road names and work descriptions the way a sign or a neighbor would put
 * them. MoDOT sends "IS 49", "CST BENTON BLVD" and "RP IS70E TO RTHH", each
 * beside the bare form ("49", "BENTON BLVD"); KDOT sends "US 69" and "KS 7".
 */
const SIGNS: Array<[RegExp, (n: string) => string]> = [
  [/^(?:IS|I)[ -]?(\d+)$/i, (n) => `I-${n}`],
  [/^US[ -]?(\d+)$/i, (n) => `US ${n}`],
  [/^(?:KS|K)[ -]?(\d+)$/i, (n) => `K-${n}`],
  [/^MO[ -]?(\d+)$/i, (n) => `MO ${n}`],
  [/^LP[ -]?(\d+)$/i, (n) => `Loop ${n}`],
  [/^RT ?([A-Z]{1,2})$/i, (n) => `Route ${n.toUpperCase()}`],
];
const HEADING: Record<string, string> = { N: "north", S: "south", E: "east", W: "west" };
const STREET = /\b(ST|STREET|AVE|AVENUE|BLVD|RD|ROAD|DR|DRIVE|LN|PKWY|PARKWAY|HWY|TRFY|TER|TERR|CT|PL|WAY|CIR|EXPY)\b/i;

function sign(raw: string): string | null {
  for (const [at, say] of SIGNS) {
    const m = raw.match(at);
    if (m) return say(m[1]);
  }
  return null;
}

/** Marks a real street inside KDOT's stock phrases, where a bare "Road" is only a road. */
const NAMED = /\b(ST|STREET|AVE|AVENUE|BLVD|BOULEVARD|RD|DR|LN|PKWY|PARKWAY|HWY|TRFY)\b/i;

/** "NE 10TH ST" as "NE 10th St". A name that already has small letters is left alone. */
function streetName(raw: string): string {
  if (/[a-z]/.test(raw)) return raw;
  return raw.split(" ").map((w) => (/^([NS][EW]?|[EW])$/.test(w) ? w : w[0] + w.slice(1).toLowerCase()))
    .join(" ").replace(/\b(Mc|O')([a-z])/g, (_, a, b) => a + b.toUpperCase());
}

/** One end of a ramp: "IS70E", "RTHH", "FRONT ST". */
function rampEnd(raw: string): string | null {
  const m = raw.match(/^((?:IS|US|MO) ?\d+)([NSEW])$/);
  if (m) return `${sign(m[1])} ${HEADING[m[2]]}`;
  return sign(raw) ?? (STREET.test(raw) ? streetName(raw) : null);
}

/** The road's name, or null when the feed gave none a driver would know. */
export function roadName(names: string[]): string | null {
  const all = names.map((n) => n.replace(/\s+/g, " ").trim()).filter(Boolean);
  const signs = all.map(sign).filter((n): n is string => n !== null);
  // The most travelled sign first: interstate, US, state, then lettered routes.
  const order = ["I-", "US ", "K-", "MO ", "Loop ", "Route "];
  const rank = (n: string) => order.findIndex((p) => n.startsWith(p));
  const road = [...new Set(signs)].sort((a, b) => rank(a) - rank(b))[0];
  const tagged = all.filter((n) => /^(CST|CRD) /.test(n)).map((n) => n.slice(4));
  // MoDOT repeats a ramp without its "RP", so "IS70E TO MYRTLE AVE" is no street.
  const plain = all.filter((n) => STREET.test(n) && !/^(CST|CRD|BK|RP) | TO /.test(n));
  const street = [...tagged, ...plain][0];
  if (road) return street ? `${road} (${streetName(street)})` : road;
  if (street) return streetName(street);
  const ramp = all.map((n) => n.match(/^RP (.+) TO (.+)$/)).find(Boolean);
  if (!ramp) return null;
  const [from, to] = [rampEnd(ramp[1]), rampEnd(ramp[2])];
  return from && to ? `Ramp from ${from} to ${to}` : null;
}

/**
 * The work being done, in sentence case, without the road's own name or a
 * bare "Closed" or "Road closed", which the row already says.
 */
export function workWords(description: string | null | undefined, names: string[]): string {
  let s = (description ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  for (const n of names.map((x) => x.trim()).filter(Boolean)) {
    if (s.toLowerCase().startsWith(`${n.toLowerCase()}:`)) s = s.slice(n.length + 1).trim();
  }
  s = s.split(/,\s*/).filter((p) => !/^(road )?closed\.?$/i.test(p)).join(", ");
  const shouted = !/[a-z]/.test(s);
  // KDOT's stock phrases capitalize every word; a street or a number means a real name is in there.
  const titled = !/\d/.test(s) && !NAMED.test(s) && s.split(/[\s/]+/).every((w) => !/^[a-z]/.test(w));
  if (shouted || titled) s = s.toLowerCase().replace(/\bada\b/g, "ADA");
  return s ? `${s[0].toUpperCase()}${s.slice(1)}${/[.!…]$/.test(s) ? "" : "."}` : "";
}
