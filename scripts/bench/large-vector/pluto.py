"""MapPLUTO 26v2 -> the PLUTO bench's slim citywide files (ml-37r.18 U0).

The recipe of docs/plans/2026-10-23-pluto-lonboard-benchmark.md, "Appendix:
reproducing", for the files this bench reads: slim columns, EPSG:4326,
Hilbert-sorted, 6-decimal RFC 7946 GeoJSON (plus .gz, served precompressed)
and an indexed FlatGeobuf, plus the <name>.json view file bench.mjs reads.

    uv venv venv && uv pip install --python venv/bin/python geopandas pyogrio pyarrow
    curl -O https://s-media.nyc.gov/agencies/dcp/assets/files/zip/data-tools/bytes/mappluto/nyc_mappluto_26v2_fgdb.zip
    unzip nyc_mappluto_26v2_fgdb.zip
    venv/bin/python scripts/bench/large-vector/pluto.py MapPLUTO26v2.gdb <data dir>

Only the six slim columns are read (pyogrio `columns=`), so the frame stays
small; the full 101-column frame is not needed for these variants.
"""

import gzip
import json
import shutil
import sys
from pathlib import Path

import pyogrio

SLIM = ["LandUse", "NumFloors", "YearBuilt", "AssessTot", "BBL", "Address"]


def main(gdb: str, out: str) -> None:
    out_dir = Path(out)
    out_dir.mkdir(parents=True, exist_ok=True)
    gdf = pyogrio.read_dataframe(gdb, layer="MapPLUTO_26v2_clipped", columns=SLIM, use_arrow=True).to_crs(4326)
    gdf["BBL"] = gdf["BBL"].astype("int64")
    gdf = gdf.iloc[gdf.geometry.hilbert_distance().argsort()]
    geojson = out_dir / "pluto_slim.geojson"
    fgb = out_dir / "pluto_slim.idx.fgb"
    pyogrio.write_dataframe(gdf, geojson, driver="GeoJSON", layer_options={"COORDINATE_PRECISION": "6", "RFC7946": "YES"})
    with open(geojson, "rb") as src, gzip.open(f"{geojson}.gz", "wb", compresslevel=6) as dst:
        shutil.copyfileobj(src, dst, 1 << 20)
    pyogrio.write_dataframe(gdf, fgb, driver="FlatGeobuf", layer_options={"SPATIAL_INDEX": "YES"})
    minx, miny, maxx, maxy = (float(v) for v in gdf.total_bounds)
    meta = {
        "n": len(gdf),
        "bbox": [minx, miny, maxx, maxy],
        "bytes": geojson.stat().st_size,
        "gzBytes": Path(f"{geojson}.gz").stat().st_size,
        "fgbBytes": fgb.stat().st_size,
    }
    (out_dir / "pluto_slim.json").write_text(json.dumps(meta))
    (out_dir / "pluto_slim.idx.json").write_text(json.dumps(meta))
    print(json.dumps(meta))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
