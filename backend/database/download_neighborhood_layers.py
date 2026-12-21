"""Download the nationwide source layers used by the neighborhood metric batch.

Install requests and pass backend/src/main/resources/regional-candidates.json.
Reuse the cache to resume an interrupted run. Use a fresh cache directory to
refresh the building, road, or vegetation source snapshots.
"""
from concurrent.futures import ThreadPoolExecutor, as_completed
import gzip
import json
from pathlib import Path
import math
from threading import local
from time import sleep
from uuid import uuid4
import requests

BUILDINGS = "https://portal.esrikr.com/arcgis/rest/services/MOIS_KR_Buildings_v2/FeatureServer/0/query"
ROADS = "https://portal.esrikr.com/arcgis/rest/services/Hosted/ITS_LINK_Data/FeatureServer/0/query"
USES = ("01000", "01001", "01002", "01003", "02000", "02001", "02002", "02003")
ROAD_FILTER = ("road_use='0' AND road_type IN ('000','001','003') AND connect IN ('0','000') "
               "AND (road_rank IN ('101','102','103') OR (road_rank IN ('104','105','106') AND lanes>=2))")
RASTER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{}_Map.tif"
tls = local()


def get(url, params=None, **kwargs):
    if not hasattr(tls, "session"):
        tls.session = requests.Session()
    for attempt in range(4):
        try:
            response = tls.session.get(url, params=params, timeout=(10, 75), **kwargs)
            response.raise_for_status()
            return response
        except requests.RequestException:
            if attempt == 3:
                raise
            sleep(2 ** attempt)


def query(url, **params):
    payload = get(url, {"f": "json", **params}).json()
    if "error" in payload:
        raise RuntimeError(f"ArcGIS query error {payload['error'].get('code')}")
    return payload


def write_json(path, payload):
    temp = path.with_suffix(f".{uuid4().hex}.part")
    with gzip.open(temp, "wt", encoding="utf8", compresslevel=2) as handle:
        json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
    temp.replace(path)


def fetch_buildings(cache, district):
    target = cache / f"buildings-{district}.json.gz"
    if target.exists():
        return
    where = f"sig_cd='{district}' AND buld_se_cd='0' AND bdtyp_cd IN ({','.join(map(repr, USES))})"
    last_id = -1
    items = {}
    while True:
        payload = query(BUILDINGS, where=f"({where}) AND objectid>{last_id}",
                        outFields="objectid,emd_cd,li_cd,bul_man_no", orderByFields="objectid ASC",
                        returnGeometry="false", returnCentroid="true", outSR=4326, resultRecordCount=2000)
        rows = payload["features"]
        previous = last_id
        for row in rows:
            attrs, point = row["attributes"], row["centroid"]
            object_id = int(attrs["objectid"])
            if object_id <= last_id or not (124 < point["x"] < 133 and 32 < point["y"] < 40):
                raise ValueError("Invalid building pagination or centroid")
            last_id = object_id
            code = str(attrs["emd_cd"]).zfill(3)
            serial = attrs.get("bul_man_no")
            dedup_key = (code, attrs.get("li_cd"), serial) if serial else (code, object_id)
            items.setdefault(dedup_key, (code, object_id, point["x"], point["y"]))
        if not payload.get("exceededTransferLimit"):
            break
        if previous == last_id:
            raise ValueError("Building export did not advance")
    write_json(target, list(items.values()))


def fetch_roads(cache):
    ids = sorted(query(ROADS, where=ROAD_FILTER, returnIdsOnly="true")["objectIds"])
    print(f"Eligible road links: {len(ids)}", flush=True)
    def page(offset):
        target = cache / f"roads-{offset:07d}.json.gz"
        if target.exists():
            return
        chunk = ids[offset:offset + 1500]
        result = query(ROADS, where=f"({ROAD_FILTER}) AND objectid BETWEEN {chunk[0]} AND {chunk[-1]}",
                       outFields="objectid", orderByFields="objectid ASC", outSR=5179,
                       returnGeometry="true", resultRecordCount=len(chunk))
        if result.get("spatialReference", {}).get("latestWkid") != 5179:
            raise ValueError("Expected EPSG:5179 for road links")
        features = result["features"]
        if {f["attributes"]["objectid"] for f in features} != set(chunk):
            raise ValueError("Road page count mismatch")
        write_json(target, [f["geometry"]["paths"] for f in features])
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(page, range(0, len(ids), 1500)))
    (cache / "roads.complete").write_text(str(len(ids)), encoding="ascii")


def fetch_vegetation(cache, tile):
    target = cache / f"{tile}.tif"
    if target.exists():
        return
    temp = target.with_suffix(".part")
    with get(RASTER.format(tile), stream=True) as response, temp.open("wb") as handle:
        for chunk in response.iter_content(1024 * 1024):
            handle.write(chunk)
        expected = response.headers.get("Content-Length")
        if expected and handle.tell() != int(expected):
            raise ValueError("Incomplete WorldCover download")
    temp.replace(target)


def vegetation_tiles(candidates):
    # Margin accommodates buildings within towns near a tile boundary.
    return sorted({
        f"N{math.floor((row['latitude'] + dy) / 3) * 3:02d}E{math.floor((row['longitude'] + dx) / 3) * 3:03d}"
        for row in candidates for dy in (-.2, .2) for dx in (-.2, .2)
    })


def run(cache, districts, workers, tiles):
    cache.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=workers + 1) as pool:
        road_job = pool.submit(fetch_roads, cache)
        tile_jobs = [pool.submit(fetch_vegetation, cache, tile) for tile in tiles]
        pending = {pool.submit(fetch_buildings, cache, code): code for code in districts}
        failures = {}
        for progress, future in enumerate(as_completed(pending), 1):
            code = pending[future]
            try:
                future.result()
            except Exception as exc:
                failures[code] = f"{type(exc).__name__}: {exc}"
            if progress % 5 == 0 or progress == len(districts):
                print(f"Districts {progress}/{len(districts)}, failures: {len(failures)}", flush=True)
        road_job.result()
        for job in tile_jobs:
            job.result()
    (cache / "source-failures.json").write_text(json.dumps(failures, ensure_ascii=False), encoding="utf8")
    if failures:
        raise RuntimeError(f"{len(failures)} districts failed; rerun to resume")


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--district", action="append", default=[])
    parser.add_argument("--workers", type=int, choices=range(1, 9), default=6)
    args = parser.parse_args()
    candidates = json.loads(args.catalog.read_text("utf8"))["candidates"]
    districts = sorted({item["regionCode"][:5] for item in candidates})
    if not set(args.district).issubset(districts):
        parser.error("Unknown district code")
    selected = args.district or districts
    tiles = vegetation_tiles(row for row in candidates if row["regionCode"][:5] in selected)
    run(args.cache, selected, args.workers, tiles)

