"""Reads Overture Maps for the metro and writes one GeoJSON file per map layer, for tiles.mjs.

    pip install pyarrow requests shapely
    python scripts/basemap/overture.py 2026-12-16.0 /tmp/basemap
    node scripts/basemap/tiles.mjs /tmp/basemap web/metro.pmtiles

Overture's files sit in a public bucket, sorted by place, so only the parts
that touch the box are read.
"""
import collections, concurrent.futures as cf, io, json, os, re, sys, time

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import requests
import shapely
from shapely import wkb
from shapely.geometry import box
from shapely.ops import linemerge

RELEASE, OUT = sys.argv[1], sys.argv[2]
BUCKET = "https://overturemaps-us-west-2.s3.amazonaws.com"
W, S, E, N = BOX = (-95.45, 38.25, -93.3, 39.9)
KM2 = 111 * 86  # one square degree here
METRO = {"US-MO": {"Jackson": "29095", "Clay": "29047", "Platte": "29165", "Cass": "29037", "Ray": "29177", "Clinton": "29049", "Lafayette": "29107"},
         "US-KS": {"Johnson": "20091", "Wyandotte": "20209", "Leavenworth": "20103", "Miami": "20121"}}


class Remote(io.RawIOBase):
    """A file in the bucket, read by byte range."""

    def __init__(self, key, size):
        self.key, self.size, self.at, self.http = key, size, 0, requests.Session()

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.at

    def seek(self, offset, whence=0):
        self.at = offset + (0, self.at, self.size)[whence]
        return self.at

    def read(self, n=-1):
        n = self.size - self.at if n < 0 else n
        for wait in (1, 2, 4, 8):
            if n == 0:
                return b""
            try:
                r = self.http.get(f"{BUCKET}/{self.key}", headers={"Range": f"bytes={self.at}-{self.at + n - 1}"}, timeout=60)
                if r.status_code == 206:
                    self.at += len(r.content)
                    return r.content
            except requests.RequestException:
                pass
            time.sleep(wait)
        raise IOError(self.key)

    def readinto(self, into):
        data = self.read(len(into))
        into[: len(data)] = data
        return len(data)


def read_part(part, columns):
    f = pq.ParquetFile(Remote(*part))
    index = {f.metadata.schema.column(i).path: i for i in range(f.metadata.num_columns)}

    def touches(i):
        stat = lambda c: f.metadata.row_group(i).column(index[c]).statistics
        return stat("bbox.xmin").min <= E and stat("bbox.xmax").max >= W and stat("bbox.ymin").min <= N and stat("bbox.ymax").max >= S

    groups = [i for i in range(f.metadata.num_row_groups) if touches(i)]
    if not groups:
        return None
    t = f.read_row_groups(groups, columns=[*columns, "bbox"])
    side = lambda n: pc.struct_field(t["bbox"].combine_chunks(), n)
    inside = pc.and_(pc.and_(pc.less_equal(side("xmin"), E), pc.greater_equal(side("xmax"), W)),
                     pc.and_(pc.less_equal(side("ymin"), N), pc.greater_equal(side("ymax"), S)))
    return t.filter(inside).drop_columns(["bbox"])


def read(theme, *columns):
    listing = requests.get(f"{BUCKET}/?list-type=2&prefix=release/{RELEASE}/theme={theme}/&max-keys=1000", timeout=60).text
    parts = [(k, int(n)) for k, n in re.findall(r"<Key>([^<]*parquet)</Key>.*?<Size>(\d+)", listing)]
    with cf.ThreadPoolExecutor(16) as pool:
        tables = [t for t in pool.map(lambda p: read_part(p, columns), parts) if t is not None and t.num_rows]
    clip = box(*BOX)
    for row in pa.concat_tables(tables, promote_options="default").to_pylist():
        g = wkb.loads(row["geometry"])
        g = shapely.intersection(shapely.make_valid(g) if g.geom_type.endswith("Polygon") else g, clip)
        if not g.is_empty:
            yield row, g


layers = collections.defaultdict(list)
name = lambda row: (row.get("names") or {}).get("primary")


def add(layer, g, from_zoom, **properties):
    layers[layer].append({"type": "Feature", "geometry": json.loads(shapely.to_geojson(g)),
                          "properties": {"_z": from_zoom, **{k: v for k, v in properties.items() if v is not None}}})


def by_area(km2, *steps):
    return next((zoom for least, zoom in steps if km2 > least), None)


def shield(row):
    found = []
    for r in row.get("routes") or []:
        network, ref = r.get("network") or "", r.get("ref")
        if ref and network in ("US:I", "US:US", "US:MO", "US:KS"):
            found.append({"US:I": (0, f"I-{ref}"), "US:US": (1, f"US {ref}")}.get(network, (2, f"{network[3:]} {ref}")))
    return min(found)[1] if found else None


def roads():
    kinds = {"motorway": ("major", 0), "trunk": ("major", 0), "primary": ("main", 0), "secondary": ("mid", 9), "tertiary": ("minor", 10),
             "unclassified": ("street", 11), "residential": ("street", 12), "living_street": ("street", 12)}
    # The same road comes in short pieces; one line each keeps its name whole.
    pieces = collections.defaultdict(list)
    for row, g in read("transportation/type=segment", "geometry", "subtype", "class", "subclass", "names", "routes"):
        if row["subtype"] == "road" and row["class"] in kinds and "Line" in g.geom_type:
            pieces[(row["class"], row["subclass"] == "link", name(row), shield(row))].extend(getattr(g, "geoms", [g]))
    for (kind, link, called, ref), lines in pieces.items():
        whole = linemerge(lines) if len(lines) > 1 else lines[0]
        label, zoom = kinds[kind]
        for g in getattr(whole, "geoms", [whole]):
            add("roads", g, max(zoom, 10 if link else 0), kind="ramp" if link else label, name=None if link else called, ref=None if link else ref)


def water():
    for row, g in read("base/type=water", "geometry", "subtype", "class", "names"):
        if "Line" in g.geom_type:
            if row["class"] == "river" or row["class"] == "stream":
                river = row["class"] == "river"
                add("rivers", g, 0 if river else 10 if name(row) else 12, kind="river" if river else "creek", name=name(row))
        elif g.geom_type != "Point" and row["class"] not in ("swimming_pool", "wastewater", "reflecting_pool", "fishpond"):
            zoom = by_area(g.area * KM2, (1, 0), (0.15, 9), (0.02, 11), (0.004, 12))
            if zoom is not None:
                add("water", g, zoom, name=name(row) if g.area * KM2 > 0.05 else None)


def green():
    for row, g in read("base/type=land_use", "geometry", "subtype", "class", "names"):
        if g.geom_type.endswith("Polygon") and (row["subtype"] in ("park", "protected") or row["class"] in ("golf_course", "recreation_ground", "nature_reserve", "cemetery")):
            zoom = by_area(g.area * KM2, (4, 0), (0.6, 9), (0.06, 11), (0.008, 12))
            if zoom is not None:
                add("green", g, zoom, name=name(row) if g.area * KM2 > 0.08 else None)


def places():
    for row, g in read("divisions/type=division_boundary", "geometry", "subtype", "class"):
        if "Line" in g.geom_type:
            add("lines", g, 0, kind="state" if row["subtype"] == "region" else "county")
    for row, g in read("divisions/type=division_area", "geometry", "subtype", "class", "names", "region"):
        fips = METRO.get(row["region"], {}).get((name(row) or "").removesuffix(" County")) if row["subtype"] == "county" else None
        if fips and row["class"] == "land":
            add("counties", g, 0, fips=fips)
    seen = set()
    for row, g in read("divisions/type=division", "geometry", "subtype", "class", "names", "population"):
        spot = (name(row), round(g.x, 1))
        people = row["population"] or 0
        # Overture gives the hamlet of Dresden a city's population.
        if row["subtype"] == "locality" and row["class"] in ("city", "town", "village") and spot not in seen and name(row) != "Dresden":
            seen.add(spot)
            add("towns", g, 0, name=name(row).replace("Saint ", "St. "), rank=0 if people > 90000 else 1 if people > 25000 else 2 if people > 8000 else 3)


os.makedirs(OUT, exist_ok=True)
for part in (roads, water, green, places):
    part()
for layer, features in layers.items():
    with open(os.path.join(OUT, f"{layer}.json"), "w") as f:
        json.dump({"type": "FeatureCollection", "features": features}, f)
    print(layer, len(features))
