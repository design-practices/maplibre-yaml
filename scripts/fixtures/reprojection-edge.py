# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "geopandas>=1.0",
#   "pyogrio>=0.9",
#   "pyproj>=3.6",
#   "shapely>=2.0",
# ]
# ///
"""Generate the edge-case reprojection fixtures (ml-cnv.8 review fixes).

Unit-test fixtures, to packages/core/tests/fixtures/reprojection/:

    mislabelled-4326.fgb    three points whose coordinates are UTM metres, but
                            whose header says EPSG:4326: a mislabelled file
    tmerc-wkt-noindex.fgb   three points in a custom transverse Mercator given
                            only as WKT (no authority code), written without
                            a spatial index, so the header has no envelope to
                            judge the CRS by
    cassini-30200.fgb       three points in EPSG:30200 (Trinidad Grid,
                            Cassini-Soldner): a definition in a projection
                            method the browser build doesn't include
    offworld-32618.fgb      three points in UTM 18N, one of them at
                            (5e7, 5e7), which has no place in longitude/latitude

Browser fixtures (the demo page and e2e/reprojection.spec.ts), to
docs/public/gallery-assets/cloud-native/:

    aleutians-3338.fgb      three islands' boxes either side of 180° (one
                            across it) in EPSG:3338 (Alaska Albers)
    aleutians.geojson       its twin in longitude/latitude, longitudes kept
                            past -180° (as the reader unwraps them)

Run (from the repo root):

    uv run scripts/fixtures/reprojection-edge.py
"""
import json
import os

import geopandas as gpd
from pyproj import Transformer
from shapely.geometry import Point, Polygon

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TESTS = os.path.join(ROOT, "packages", "core", "tests", "fixtures", "reprojection")
GALLERY = os.path.join(ROOT, "docs", "public", "gallery-assets", "cloud-native")
os.makedirs(TESTS, exist_ok=True)

CUSTOM_TMERC = (
    'PROJCS["Island grid",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],'
    'PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],'
    'PARAMETER["latitude_of_origin",42.15],PARAMETER["central_meridian",10.2],PARAMETER["scale_factor",0.9996],'
    'PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]'
)


def write(gdf, path, index=True):
    if os.path.exists(path):
        os.remove(path)
    gdf.to_file(path, driver="FlatGeobuf", engine="pyogrio", layer_options={"SPATIAL_INDEX": "YES" if index else "NO"})
    print(f"{os.path.getsize(path):7d} B  {os.path.relpath(path, ROOT)}")


lonlat = [(10.1, 42.1), (10.2, 42.15), (10.3, 42.2)]
ids = {"id": [1, 2, 3]}

# Metres, labelled degrees.
to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32632", always_xy=True)
metres = [Point(*to_utm.transform(x, y)) for x, y in lonlat]
write(gpd.GeoDataFrame(ids, geometry=metres, crs="EPSG:4326"), os.path.join(TESTS, "mislabelled-4326.fgb"))

# A projected WKT without a code, and no envelope.
to_tmerc = Transformer.from_crs("EPSG:4326", CUSTOM_TMERC, always_xy=True)
write(
    gpd.GeoDataFrame(ids, geometry=[Point(*to_tmerc.transform(x, y)) for x, y in lonlat], crs=CUSTOM_TMERC),
    os.path.join(TESTS, "tmerc-wkt-noindex.fgb"),
    index=False,
)

# Cassini-Soldner (Trinidad).
to_cass = Transformer.from_crs("EPSG:4326", "EPSG:30200", always_xy=True)
trinidad = [(-61.5, 10.5), (-61.3, 10.6), (-61.1, 10.4)]
write(
    gpd.GeoDataFrame(ids, geometry=[Point(*to_cass.transform(x, y)) for x, y in trinidad], crs="EPSG:30200"),
    os.path.join(TESTS, "cassini-30200.fgb"),
)

# UTM 18N, one point with no place in lon/lat.
write(
    gpd.GeoDataFrame(ids, geometry=[Point(500000, 4400000), Point(5e7, 5e7), Point(510000, 4410000)], crs="EPSG:32618"),
    os.path.join(TESTS, "offworld-32618.fgb"),
)


# The Aleutians, either side of 180° (lon/lat kept past -180°), densified so
# the two files hold the same vertices.
def box(w, s, e, n, steps=24):
    ring = []
    for i in range(steps):
        ring.append((w + (e - w) * i / steps, s))
    for i in range(steps):
        ring.append((e, s + (n - s) * i / steps))
    for i in range(steps):
        ring.append((e - (e - w) * i / steps, n))
    for i in range(steps):
        ring.append((w, n - (n - s) * i / steps))
    ring.append(ring[0])
    return [(round(x, 6), round(y, 6)) for x, y in ring]


islands = {
    "west of 180°": box(-184.0, 51.4, -182.0, 52.4),
    "across 180°": box(-181.0, 52.0, -178.0, 53.4),
    "east of 180°": box(-172.0, 52.6, -168.0, 54.0),
}
to_albers = Transformer.from_crs("EPSG:4326", "EPSG:3338", always_xy=True)
projected = gpd.GeoDataFrame(
    {"name": list(islands)},
    geometry=[Polygon([to_albers.transform(x, y) for x, y in ring]) for ring in islands.values()],
    crs="EPSG:3338",
)
write(projected, os.path.join(GALLERY, "aleutians-3338.fgb"))
twin = {
    "type": "FeatureCollection",
    "features": [
        {"type": "Feature", "properties": {"name": name}, "geometry": {"type": "Polygon", "coordinates": [ring]}}
        for name, ring in islands.items()
    ],
}
path = os.path.join(GALLERY, "aleutians.geojson")
with open(path, "w") as f:
    json.dump(twin, f, separators=(",", ":"))
    f.write("\n")
print(f"{os.path.getsize(path):7d} B  {os.path.relpath(path, ROOT)}")
