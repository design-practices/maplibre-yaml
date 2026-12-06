# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "pyproj>=3.6",
# ]
# ///
"""Generate the bundled EPSG table the `proj` chunk reads (reprojection U1, ml-cnv.8).

A file that names only an EPSG code (a GeoParquet `crs` of `{"id": ...}`, a
FlatGeobuf header with a code and no WKT, a GeoTIFF's GeoKeys) is drawn
through this table: the library never looks a code up on the network. Each
entry is a PROJ string as PROJ itself writes it (`CRS.to_proj4()`), with the
datum shift put back where PROJ leaves it out: `to_proj4()` keeps
`+datum=WGS84`/`+datum=NAD83` but drops the Helmert shift of every other
datum (OSGB36, Amersfoort, BD72, CH1903+, S-JTSK, ...), which puts a
drawing 100 to 190 m off. The shift written back is PROJ's best
transformation to WGS 84 over the CRS's area of use (the first of its
ranked candidates that needs no grid file), as `+towgs84` in the
position-vector convention proj4 reads; a datum PROJ ties to WGS 84 with
a null transformation (ETRS89, GDA94, NZGD2000, SWEREF99, ...) gets
`+towgs84=0,0,0`. Grid-based shifts (OSTN15, NTv2) are out of scope.

UTM zones are not stored: the chunk builds them by formula (WGS 84
326xx/327xx, NAD83 269xx, ETRS89 258xx). This script checks the formula
against PROJ and writes reference points for the tests.

Run from the repo root (pyproj's wheels bundle PROJ; no system PROJ needed):

    uv run scripts/generate-epsg-table.py
    # or: uvx --with pyproj python scripts/generate-epsg-table.py

Writes:

    packages/core/src/formats/lib/epsg-table.ts      the table (committed)
    packages/core/tests/fixtures/proj/reference.json reference points for every
                                                     entry and a few UTM zones,
                                                     PROJJSON/WKT samples
"""
import json
import math
import os
import re
import warnings

import pyproj
from pyproj import CRS, Transformer
from pyproj.aoi import AreaOfInterest
from pyproj.database import query_crs_info
from pyproj.enums import PJType
from pyproj.transformer import TransformerGroup

warnings.filterwarnings("ignore")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TABLE = os.path.join(ROOT, "packages", "core", "src", "formats", "lib", "epsg-table.ts")
FIXTURE = os.path.join(ROOT, "packages", "core", "tests", "fixtures", "proj", "reference.json")

WGS84 = CRS.from_epsg(4326)

# The national, regional and polar grids (plan R2), plus a few more in wide
# use. Keep this list generic: no grid is here for one course or publisher.
NATIONAL = [
    ("EPSG", 27700),  # OSGB36 / British National Grid
    ("EPSG", 2154),  # RGF93 v1 / Lambert-93
    ("EPSG", 3035),  # ETRS89-extended / LAEA Europe
    ("EPSG", 3034),  # ETRS89-extended / LCC Europe
    ("EPSG", 5070),  # NAD83 / Conus Albers
    ("EPSG", 3338),  # NAD83 / Alaska Albers
    ("EPSG", 3005),  # NAD83 / BC Albers
    ("EPSG", 28992),  # Amersfoort / RD New
    ("EPSG", 31370),  # BD72 / Belgian Lambert 72
    ("EPSG", 3812),  # ETRS89 / Belgian Lambert 2008
    ("EPSG", 2056),  # CH1903+ / LV95
    ("EPSG", 21781),  # CH1903 / LV03
    ("EPSG", 3067),  # ETRS89 / TM35FIN(E,N)
    ("EPSG", 3006),  # SWEREF99 TM
    ("EPSG", 5514),  # S-JTSK / Krovak East North
    ("EPSG", 2180),  # ETRF2000-PL / CS92
    ("EPSG", 2157),  # IRENET95 / Irish Transverse Mercator
    ("EPSG", 29902),  # TM65 / Irish Grid
    ("EPSG", 2193),  # NZGD2000 / New Zealand Transverse Mercator 2000
    ("EPSG", 3577),  # GDA94 / Australian Albers
    ("EPSG", 3112),  # GDA94 / Geoscience Australia Lambert
    ("EPSG", 3413),  # WGS 84 / NSIDC Sea Ice Polar Stereographic North
    ("EPSG", 3976),  # WGS 84 / NSIDC Sea Ice Polar Stereographic South
    ("EPSG", 3031),  # WGS 84 / Antarctic Polar Stereographic
    ("EPSG", 3995),  # WGS 84 / Arctic Polar Stereographic
    ("EPSG", 5041),  # WGS 84 / UPS North (E,N)
    ("EPSG", 5042),  # WGS 84 / UPS South (E,N)
    ("EPSG", 3857),  # WGS 84 / Pseudo-Mercator
    ("EPSG", 3395),  # WGS 84 / World Mercator
    ("ESRI", 54009),  # World Mollweide
    ("ESRI", 102003),  # USA Contiguous Albers Equal Area Conic
] + [("EPSG", c) for c in range(28348, 28359)] + [  # GDA94 / MGA zones 48-58
    ("EPSG", c) for c in range(7846, 7860)  # GDA2020 / MGA zones 46-59
]

# Codes that are other names for a table entry.
ALIASES = {"EPSG:900913": "EPSG:3857", "EPSG:3785": "EPSG:3857", "EPSG:102100": "EPSG:3857",
           "EPSG:102113": "EPSG:3857", "ESRI:102100": "EPSG:3857", "ESRI:102113": "EPSG:3857"}

# State plane: every SPCS83 zone on these datums, in its own unit (metres,
# US survey feet, international feet).
STATE_PLANE_DATUMS = ("NAD83", "NAD83(HARN)", "NAD83(2011)")

HELMERT = re.compile(r"\+proj=helmert ([^+]*(?:\+(?!step)[^+]*)*)")


def state_plane_codes():
    out = []
    for info in query_crs_info(auth_name="EPSG", pj_types=PJType.PROJECTED_CRS, allow_deprecated=False):
        datum = info.name.split(" / ")[0]
        if datum not in STATE_PLANE_DATUMS:
            continue
        crs = CRS.from_epsg(int(info.code))
        op = crs.coordinate_operation
        if op is not None and op.name.startswith("SPCS83"):
            out.append(("EPSG", int(info.code)))
    return sorted(out, key=lambda c: c[1])


def short(description):
    return description.replace(" (with axis order normalized for visualization)", "")


def helmert_to_wgs84(crs):
    """PROJ's best grid-free transformation from `crs`'s datum to WGS 84, as towgs84 (or None: no shift)."""
    a = crs.area_of_use
    aoi = AreaOfInterest(a.west, a.south, a.east, a.north) if a else None
    group = TransformerGroup(crs.geodetic_crs, WGS84, always_xy=True, area_of_interest=aoi)
    for t in group.transformers:
        p4 = t.to_proj4()
        if p4 is None:
            continue
        if p4.strip() == "+proj=noop":
            return [0, 0, 0], short(t.description)
        steps = [s.strip() for s in p4.split("+step") if "+proj=helmert" in s]
        if len(steps) != 1:
            continue
        params = dict(re.findall(r"\+(\w+)=([^\s]+)", steps[0]))
        if any(k in params for k in ("t_epoch", "dx", "drx")):
            continue  # time-dependent: not a towgs84
        vals = [float(params.get(k, 0)) for k in ("x", "y", "z", "rx", "ry", "rz", "s")]
        if params.get("convention") == "coordinate_frame":
            vals[3:6] = [-v for v in vals[3:6]]
        if re.search(r"\+inv\b", steps[0]):
            # The step runs WGS 84 -> datum, inverted: towgs84 is its inverse,
            # every parameter negated (exact to first order, as towgs84 is).
            vals = [-v for v in vals]
        if all(v == 0 for v in vals[3:]):
            vals = vals[:3]
        return [round(v, 10) for v in vals], short(t.description)
    return None, None


def fmt(v):
    s = repr(float(v))
    return s[:-2] if s.endswith(".0") else s


def table_string(auth, code):
    crs = CRS.from_user_input(f"{auth}:{code}")
    p4 = crs.to_proj4()
    p4 = re.sub(r"\s*\+(no_defs|type=crs|wktext)\b", "", p4).strip()
    if "+axis=" in p4:
        raise SystemExit(f"{auth}:{code}: PROJ string sets an axis order: {p4}")
    note = None
    if "+towgs84=" not in p4 and not re.search(r"\+datum=(WGS84|NAD83)\b", p4) and "+nadgrids=@null" not in p4:
        if "+datum=" in p4:
            raise SystemExit(f"{auth}:{code}: datum this script doesn't translate: {p4}")
        shift, note = helmert_to_wgs84(crs)
        if shift is None:
            raise SystemExit(f"{auth}:{code}: no grid-free transformation to WGS 84")
        p4 += " +towgs84=" + ",".join(fmt(v) for v in shift)
    # proj4 reads the projection name without the prefix: the chunk adds it back.
    assert p4.startswith("+proj=")
    return p4[len("+proj="):], note


def utm_formula(code):
    """The chunk's UTM rule, mirrored here to check it against PROJ."""
    if 32601 <= code <= 32660:
        return f"utm +zone={code - 32600} +datum=WGS84 +units=m"
    if 32701 <= code <= 32760:
        return f"utm +zone={code - 32700} +south +datum=WGS84 +units=m"
    if 26901 <= code <= 26923:
        return f"utm +zone={code - 26900} +datum=NAD83 +units=m"
    if 25828 <= code <= 25838:
        return f"utm +zone={code - 25800} +ellps=GRS80 +towgs84=0,0,0 +units=m"
    return None


def centre(crs):
    a = crs.area_of_use
    lon = (a.west + a.east) / 2 if a.west <= a.east else ((a.west + a.east + 360) / 2 + 180) % 360 - 180
    return lon, (a.south + a.north) / 2


def reference_point(auth, code, ours):
    """A point at the centre of the CRS's area of use: PROJ's own answer, and the answer through our string."""
    crs = CRS.from_user_input(f"{auth}:{code}")
    lon, lat = centre(crs)
    if code in (3413, 3995, 5041):
        lon, lat = -45.0, 75.0
    if code in (3031, 3976, 5042):
        lon, lat = 60.0, -75.0
    x, y = Transformer.from_crs(WGS84, crs, always_xy=True).transform(lon, lat)
    # PROJ reads `+datum=NAD83` as the NAD83 datum and may pick a regional
    # shift for it (Hawaii, the Aleutians: under a metre); proj4 reads it as
    # GRS80 with no shift. Spelled out, PROJ does what proj4 does.
    same = ours.replace("+datum=NAD83", "+ellps=GRS80 +towgs84=0,0,0")
    hx, hy = Transformer.from_crs(WGS84, CRS.from_proj4("+proj=" + same), always_xy=True).transform(lon, lat)
    return {"lon": lon, "lat": lat, "x": x, "y": y, "tx": hx, "ty": hy}


def main():
    entries = {}
    notes = {}
    fixture_points = {}
    worst = (0.0, None)
    for auth, code in NATIONAL + state_plane_codes():
        s, note = table_string(auth, code)
        key = f"{auth}:{code}"
        entries[key] = s
        if note:
            notes[key] = note
        p = reference_point(auth, code, s)
        fixture_points[key] = p
        unit = CRS.from_user_input(key).axis_info[0].unit_conversion_factor
        d = math.hypot(p["x"] - p["tx"], p["y"] - p["ty"]) * unit
        if d > worst[0]:
            worst = (d, key)
        if d > 10:
            raise SystemExit(f"{key} through its towgs84 is {d:.1f} m from PROJ's default at the area's centre")

    # UTM by formula: checked against PROJ for every zone, a few kept as fixtures.
    utm_points = {}
    for code in list(range(32601, 32661)) + list(range(32701, 32761)) + list(range(26901, 26924)) + list(range(25828, 25839)):
        ours = utm_formula(code)
        p = reference_point("EPSG", code, ours)
        d = math.hypot(p["x"] - p["tx"], p["y"] - p["ty"])
        if d > 2:
            raise SystemExit(f"UTM formula for EPSG:{code} is {d} m from PROJ")
        if d > 0.01:
            print(f"note: UTM EPSG:{code} is {d:.2f} m from PROJ's default (its datum choice at the zone's centre)")
        if code in (32601, 32618, 32633, 32660, 32701, 32718, 32756, 26910, 26918, 25832, 25835):
            utm_points[f"EPSG:{code}"] = p

    # The table, ordered by projection parameters with the datum left out,
    # so a state plane zone's NAD83, NAD83(HARN) and NAD83(2011) entries sit
    # side by side: gzip then stores each zone once (about 6.8 KB, not 8).
    national = {f"{a}:{c}" for a, c in NATIONAL}

    def order(key):
        bare = re.sub(r" \+(datum=\S+|ellps=\S+|towgs84=\S+)", "", entries[key])
        return (key not in national, bare, entries[key])

    lines = []
    for key in sorted(entries, key=order):
        auth, code = key.split(":")
        k = code if auth == "EPSG" else f'"{key}"'
        comment = f"  // {notes[key]}" if key in notes and key in national else ""
        lines.append(f'  {k}: "{entries[key]}",{comment}')
    alias_lines = [f'  "{a}": "{t}",' for a, t in sorted(ALIASES.items())]

    ts = f"""/**
 * @file The bundled CRS definitions (reprojection U1, ml-cnv.8) — GENERATED, do not edit
 * @module @maplibre-yaml/core/formats/lib/epsg-table
 *
 * @description
 * Generated by `scripts/generate-epsg-table.py` from PROJ {pyproj.proj_version_str}
 * (pyproj {pyproj.__version__}). Each value is a PROJ string without its
 * leading `+proj=`; the datum shift PROJ's `to_proj4()` drops is written
 * back as `+towgs84` (PROJ's best grid-free transformation over the CRS's
 * area of use, named in the comment; the state plane zones on NAD83(HARN)
 * and NAD83(2011) carry that datum's). Entries are ordered by projection
 * parameters so gzip stores each state plane zone once. UTM zones are built by formula in
 * ./proj.ts, not stored. Only the `proj` chunk imports this module.
 */

/** `AUTHORITY:CODE` (EPSG codes as bare numbers) → PROJ string without `+proj=`. */
export const EPSG_TABLE: Record<string, string> = {{
{chr(10).join(lines)}
}};

/** Other names for a table entry. */
export const EPSG_ALIASES: Record<string, string> = {{
{chr(10).join(alias_lines)}
}};
"""
    with open(TABLE, "w") as f:
        f.write(ts)

    samples = {}
    for key in ("EPSG:2272", "EPSG:27700", "EPSG:28992", "EPSG:32618", "ESRI:54009", "EPSG:3035", "EPSG:31370", "EPSG:3006", "EPSG:5514", "EPSG:2056", "EPSG:3413", "EPSG:4326"):
        crs = CRS.from_user_input(key)
        samples[key] = {"projjson": crs.to_json_dict(), "wkt2": crs.to_wkt("WKT2_2019"), "wkt1": crs.to_wkt("WKT1_GDAL")}

    def row(p):
        return [round(p["lon"], 9), round(p["lat"], 9)] + [round(p[k], 4) for k in ("x", "y", "tx", "ty")]

    def block(points):
        return "{\n" + ",\n".join(f'  "{k}": {json.dumps(row(points[k]))}' for k in sorted(points)) + "\n }"

    os.makedirs(os.path.dirname(FIXTURE), exist_ok=True)
    with open(FIXTURE, "w") as f:
        f.write("{\n")
        f.write(f' "proj": {json.dumps(pyproj.proj_version_str)},\n')
        f.write(' "note": "Generated by scripts/generate-epsg-table.py. Points are [lon, lat, x, y, tx, ty]: x/y by PROJ\'s default transformation, tx/ty by PROJ through the table\'s own string (UTM: the chunk\'s formula).",\n')
        f.write(f' "table": {block(fixture_points)},\n')
        f.write(f' "utm": {block(utm_points)},\n')
        f.write(f' "definitions": {json.dumps(samples, sort_keys=True)}\n')
        f.write("}\n")
    print(f"{len(entries)} table entries, {len(ALIASES)} aliases; worst table-vs-PROJ default {worst[0]:.3f} m ({worst[1]})")
    for key, note in sorted(notes.items()):
        print(f"  {key}: {note}")


if __name__ == "__main__":
    main()
