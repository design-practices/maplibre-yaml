# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "geopandas>=1.0",
#   "pyproj>=3.6",
#   "pyarrow>=16",
# ]
# ///
"""Generate the projected GeoParquet fixtures for in-browser reprojection (ml-cnv.8 U2).

The committed districts.parquet (scripts/fixtures/cloud-native.py: 48
polygons, CC0) rewritten in a projected CRS:

    districts-2272.parquet  the districts in EPSG:2272 (a US state plane,
                            feet), with a `geo` key (full PROJJSON), the
                            GeoParquet 1.1 `bbox` covering column and
                            Hilbert-sorted row groups of 8 rows: what
                            `load: viewport` reads a part of
    districts-9999.parquet  the same rows, its `geo` crs naming only
                            EPSG:9999, a code with no definition: refused

Run (from the repo root):

    uv run scripts/fixtures/reprojection.py

Writes to docs/public/gallery-assets/cloud-native/.
"""
import json
import os

import geopandas as gpd
import pyarrow.parquet as pq

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "docs", "public", "gallery-assets", "cloud-native")

districts = gpd.read_parquet(os.path.join(OUT, "districts.parquet")).to_crs("EPSG:2272")
order = districts.geometry.hilbert_distance().sort_values(kind="stable").index
districts = districts.loc[order].reset_index(drop=True)

projected = os.path.join(OUT, "districts-2272.parquet")
districts.to_parquet(projected, index=False, compression="snappy", write_covering_bbox=True,
                     schema_version="1.1.0", row_group_size=8)

# The same file, its CRS reduced to a bare id the bundled table lacks.
table = pq.read_table(projected)
geo = json.loads(table.schema.metadata[b"geo"])
geo["columns"]["geometry"]["crs"] = {"id": {"authority": "EPSG", "code": 9999}}
table = table.replace_schema_metadata({**table.schema.metadata, b"geo": json.dumps(geo).encode()})
pq.write_table(table, os.path.join(OUT, "districts-9999.parquet"), compression="snappy", row_group_size=48)

for name in ["districts-2272.parquet", "districts-9999.parquet"]:
    meta = pq.ParquetFile(os.path.join(OUT, name)).metadata
    print(f"{os.path.getsize(os.path.join(OUT, name)) / 1024:6.1f} KB  {name} ({meta.num_rows} rows, {meta.num_row_groups} row groups)")
