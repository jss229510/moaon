"""Generate the residential sampling catalog for the Maru Centum pilot."""

import argparse
import json
import math
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

SOURCE = "https://www.arcgis.com/home/item.html?id=b2c7a37bac8d4e40a85435b3f3d96d05"
QUERY_URL = "https://portal.esrikr.com/arcgis/rest/services/MOIS_KR_Buildings_v2/FeatureServer/0/query"
USE_CODES = ("01000", "01001", "01002", "01003", "02000", "02001", "02002", "02003")
REGIONS = {"2635010500": "우동", "2635010400": "재송동", "2650010400": "광안동"}
PROJECTED_CRS = 5179
PAGE_SIZE = 1000
BASELINE_SIZE = 10
OUTPUT = Path(__file__).resolve().parents[1] / "src/main/resources/residential-sampling-points.json"


@dataclass(frozen=True)
class Building:
    object_id: int
    x: float
    y: float
    use_code: str


def query(**params):
    with urlopen(QUERY_URL + "?" + urlencode({"f": "json", **params}), timeout=35) as response:
        data = json.load(response)
    if "error" in data:
        raise RuntimeError(f"Building source returned an error: {data['error']}")
    return data


def load_buildings(region_code):
    uses = ", ".join(f"'{code}'" for code in USE_CODES)
    where = (f"sig_cd='{region_code[:5]}' AND emd_cd='{region_code[5:8]}' "
             f"AND li_cd='{region_code[8:]}' AND buld_se_cd='0' AND bdtyp_cd IN ({uses})")
    expected = query(where=where, returnCountOnly="true")["count"]
    buildings = {}
    object_ids = set()
    for offset in range(0, expected, PAGE_SIZE):
        response = query(where=where, returnGeometry="false", returnCentroid="true",
                         outSR=PROJECTED_CRS, outFields="objectid,bul_man_no,bdtyp_cd",
                         resultOffset=offset, resultRecordCount=PAGE_SIZE, orderByFields="objectid ASC")
        sr = response.get("spatialReference", {})
        if sr.get("latestWkid", sr.get("wkid")) != PROJECTED_CRS:
            raise ValueError(f"Unexpected coordinate system for {region_code}")
        for feature in response["features"]:
            attrs = feature["attributes"]
            point = feature["centroid"]
            oid = attrs["objectid"]
            if oid in object_ids or not all(math.isfinite(point[axis]) for axis in ("x", "y")):
                raise ValueError(f"Invalid or repeated feature {oid} for {region_code}")
            object_ids.add(oid)
            serial = attrs.get("bul_man_no")
            key = ("serial", serial) if serial else ("object", oid)
            buildings.setdefault(key, Building(oid, point["x"], point["y"], attrs["bdtyp_cd"]))
    if len(object_ids) != expected or len(buildings) < BASELINE_SIZE * 2:
        raise ValueError(f"Incomplete source for {region_code}: {len(object_ids)} of {expected}")
    return list(buildings.values()), expected


def split_into_groups(buildings, count):
    if count == 1:
        return [buildings]
    x_extent = max(b.x for b in buildings) - min(b.x for b in buildings)
    y_extent = max(b.y for b in buildings) - min(b.y for b in buildings)
    ordered = sorted(buildings, key=lambda b: (b.x, b.y, b.object_id) if x_extent >= y_extent
                     else (b.y, b.x, b.object_id))
    left_count = count // 2
    cut = len(ordered) * left_count // count
    return (split_into_groups(ordered[:cut], left_count)
            + split_into_groups(ordered[cut:], count - left_count))


def representative(buildings):
    x = sum(b.x for b in buildings) / len(buildings)
    y = sum(b.y for b in buildings) / len(buildings)
    return min(buildings, key=lambda b: ((b.x - x)**2 + (b.y - y)**2, b.object_id))


def build_sample(region_code, name):
    buildings, source_count = load_buildings(region_code)
    baseline = split_into_groups(buildings, BASELINE_SIZE)
    expanded = [(f"{i:02d}-{part}", group) for i, parent in enumerate(baseline, 1)
                for part, group in enumerate(split_into_groups(parent, 2), 1)]
    groups = [(f"{i:02d}", group) for i, group in enumerate(baseline, 1)] + expanded
    representatives = [(suffix, group, representative(group)) for suffix, group in groups]
    ids = sorted({b.object_id for _, _, b in representatives})
    result = query(objectIds=",".join(map(str, ids)), returnGeometry="false", returnCentroid="true",
                   outSR=4326, outFields="objectid")
    sr = result.get("spatialReference", {})
    if sr.get("latestWkid", sr.get("wkid")) != 4326:
        raise ValueError(f"Unexpected output coordinate system for {region_code}")
    coords = {f["attributes"]["objectid"]: f["centroid"] for f in result["features"]}
    if set(coords) != set(ids):
        raise ValueError(f"Missing projected sample points for {region_code}")

    points = []
    for suffix, group, building in representatives:
        point = coords[building.object_id]
        if not (35.0 < point["y"] < 35.4 and 128.9 < point["x"] < 129.3):
            raise ValueError(f"Point outside expected Busan extent: {region_code}-{suffix}")
        distances = sorted(math.hypot(b.x - building.x, b.y - building.y) for b in group)
        points.append({
            "id": f"{region_code}-{suffix}",
            "latitude": round(point["y"], 7),
            "longitude": round(point["x"], 7),
            "buildingUseCode": building.use_code,
            "representedBuildings": len(group),
            "p90DistanceMeters": round(distances[math.ceil(0.9 * len(distances)) - 1]),
            "maxDistanceMeters": round(distances[-1]),
        })
    for dataset in (points[:BASELINE_SIZE], points[BASELINE_SIZE:]):
        if sum(p["representedBuildings"] for p in dataset) != len(buildings):
            raise ValueError(f"Incorrect sample weights for {region_code}")
        if len({(p["latitude"], p["longitude"]) for p in dataset}) != len(dataset):
            raise ValueError(f"Duplicate sample coordinates in {region_code}")
    return {
        "name": name,
        "sourceFeatureCount": source_count,
        "residentialBuildingCount": len(buildings),
        "baselinePoints": points[:BASELINE_SIZE],
        "points": points[BASELINE_SIZE:],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {code: pool.submit(build_sample, code, name) for code, name in REGIONS.items()}
        candidates = {code: future.result() for code, future in futures.items()}
    data = {
        "schemaVersion": 1,
        "generatedOn": datetime.now(timezone(timedelta(hours=9))).date().isoformat(),
        "source": {"url": SOURCE, "layer": QUERY_URL.rsplit("/", 1)[0], "provider": "MOIS / Esri Korea"},
        "residentialBuildingUseCodes": list(USE_CODES),
        "buildingSectionCode": "0",
        "analysisCrs": "EPSG:5179",
        "outputCrs": "EPSG:4326",
        "method": ("Recursively split residential centroids along the wider projected axis into "
                   "10 nearly equal groups, then split each group in two for the 20-point sample. "
                   "Use the actual building centroid closest to each group's mean position."),
        "weightBasis": "Represented residential buildings. Household counts are not available in this layer.",
        "candidates": candidates,
    }
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for code, group in candidates.items():
        for field in ("baselinePoints", "points"):
            points = group[field]
            sizes = [p["representedBuildings"] for p in points]
            max_p90 = max(p["p90DistanceMeters"] for p in points)
            print(f"{code} {group['name']} | buildings={group['residentialBuildingCount']} "
                  f"| points={len(points)} | sizes={min(sizes)}-{max(sizes)} | worst group p90={max_p90}m")


if __name__ == "__main__":
    main()

