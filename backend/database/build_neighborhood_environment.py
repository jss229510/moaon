"""Calculate the existing vegetation and major-road metrics by legal neighborhood.

Run download_neighborhood_layers.py first, then place the relevant ESA WorldCover
2021 v200 GeoTIFFs in the same cache. Install numpy, rasterio and shapely (>=2).
Pass the repository's backend/src/main/resources as resources. Write to a staging
directory and review coverage.json before replacing the committed resources.
"""
import argparse
from collections import defaultdict
from contextlib import ExitStack
from datetime import date
import gzip
import json
import math
from pathlib import Path

import numpy as np
import rasterio
from rasterio.warp import transform
from rasterio.windows import Window
from shapely import LineString, STRtree, points

GREEN_CLASSES = (10, 20, 30)
RADIUS_METERS = 300
SAMPLE_COUNT = 10
ROAD_DISTANCE_METERS = 100


def read_json(path):
    if path.suffix == ".gz":
        with gzip.open(path, "rt", encoding="utf8") as handle:
            return json.load(handle)
    return json.loads(path.read_text(encoding="utf8"))


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf8")


def sample_buildings(buildings):
    if len(buildings) < SAMPLE_COUNT:
        return []
    scale = math.cos(math.radians(sum(row[2] for row in buildings) / len(buildings)))

    def split(rows, count):
        if count == 1:
            x = sum(row[1] for row in rows) / len(rows)
            y = sum(row[2] for row in rows) / len(rows)
            representative = min(rows, key=lambda row: (((row[1] - x) * scale) ** 2 + (row[2] - y) ** 2, row[0]))
            yield representative[1], representative[2], len(rows)
            return
        xs, ys = zip(*[(row[1], row[2]) for row in rows])
        use_longitude = (max(xs) - min(xs)) * scale >= max(ys) - min(ys)
        order = (lambda row: (row[1], row[2], row[0])) if use_longitude else (lambda row: (row[2], row[1], row[0]))
        ordered = sorted(rows, key=order)
        left = count // 2
        cut = len(rows) * left // count
        yield from split(ordered[:cut], left)
        yield from split(ordered[cut:], count - left)

    samples = list(split(buildings, SAMPLE_COUNT))
    return samples if len({(x, y) for x, y, _ in samples}) == SAMPLE_COUNT else []


def land_and_green(dataset, x, y, dx, dy, x_scale, y_scale):
    west, south, east, north = dataset.bounds
    if east <= x - dx or west >= x + dx or north <= y - dy or south >= y + dy:
        return 0, 0
    # Include any pixel whose center could fall inside the circle, including neighboring tiles.
    row0, col0 = dataset.index(max(x - dx, west), min(y + dy, north))
    row1, col1 = dataset.index(min(x + dx, east), max(y - dy, south))
    row0, col0 = max(0, row0), max(0, col0)
    row1, col1 = min(dataset.height - 1, row1), min(dataset.width - 1, col1)
    if row1 < row0 or col1 < col0:
        return 0, 0
    values = dataset.read(1, window=Window(col0, row0, col1 - col0 + 1, row1 - row0 + 1))
    affine = dataset.transform
    eastings = (affine.c + (np.arange(col0, col1 + 1) + .5) * affine.a - x) * x_scale
    northings = (affine.f + (np.arange(row0, row1 + 1) + .5) * affine.e - y) * y_scale
    mask = (northings[:, None] ** 2 + eastings[None, :] ** 2) <= RADIUS_METERS ** 2
    land = values[mask & (values != 0) & (values != 80)]
    return land.size, int(np.isin(land, GREEN_CLASSES).sum())


def green_percentage(samples, datasets):
    if not samples:
        return None
    weighted = 0.0
    for x, y, weight in samples:
        x_scale = 111320 * math.cos(math.radians(y))
        y_scale = 110940
        dx, dy = RADIUS_METERS / x_scale, RADIUS_METERS / y_scale
        # Missing imagery is different from valid imagery with no vegetation.
        for corner_x in (x - dx, x + dx):
            for corner_y in (y - dy, y + dy):
                if not any(d.bounds.left <= corner_x <= d.bounds.right
                           and d.bounds.bottom <= corner_y <= d.bounds.top for d in datasets):
                    return None
        counts = [land_and_green(d, x, y, dx, dy, x_scale, y_scale) for d in datasets]
        land = sum(total for total, _ in counts)
        if not land:
            return None
        weighted += weight * sum(green for _, green in counts) / land
    return round(100 * weighted / sum(weight for _, _, weight in samples), 4)


def road_index(cache):
    expected = int((cache / "roads.complete").read_text("ascii"))
    lines = []
    count = 0
    for path in sorted(cache.glob("roads-*.json.gz")):
        records = read_json(path)
        count += len(records)
        for paths in records:
            for coords in paths:
                if len(coords) < 2 or not all(600000 < c[0] < 1600000 and 1300000 < c[1] < 2300000 for c in coords):
                    raise ValueError("Unexpected road geometry or CRS; expected EPSG:5179")
                lines.append(LineString(coords))
    if count != expected or not lines:
        raise ValueError(f"Road sources incomplete ({count}/{expected})")
    return STRtree(lines), count


def road_metric(index, buildings):
    _, longitudes, latitudes = zip(*buildings)
    x, y = transform("EPSG:4326", "EPSG:5179", list(longitudes), list(latitudes))
    matched = index.query(points(x, y), predicate="dwithin", distance=ROAD_DISTANCE_METERS)
    return {
        "residentialBuildingsWithin100Meters": int(np.unique(matched[0]).size),
        "totalResidentialBuildings": len(buildings),
    }


def collect(resources, cache, out, selected):
    out.mkdir(parents=True, exist_ok=True)
    rows = read_json(resources / "regional-candidates.json")["candidates"]
    known_districts = {row["regionCode"][:5] for row in rows}
    if not set(selected).issubset(known_districts):
        raise ValueError("Unknown district code")
    ids = {row["regionCode"] for row in rows if not selected or row["regionCode"][:5] in selected}
    grouped_ids = defaultdict(list)
    for code in sorted(ids):
        grouped_ids[code[:5]].append(code)
    comfort = read_json(resources / "neighborhood-comfort.json")
    roads = read_json(resources / "major-road-proximity.json")
    comfort_by_region = {
        code: {key: value for key, value in metrics.items() if key != "greenPercent" or code not in ids}
        for code, metrics in comfort["candidates"].items()
    }
    road_by_region = {
        code: metrics for code, metrics in roads["candidates"].items() if code not in ids
    }
    saved_samples = read_json(resources / "residential-sampling-points.json")["candidates"]
    index, links = road_index(cache)
    computed_green, computed_road, missing = set(), set(), {}
    with rasterio.Env(GDAL_CACHEMAX=128 * 1024 * 1024), ExitStack() as stack:
        tiles = sorted(cache.glob("N??E???.tif"))
        datasets = [stack.enter_context(rasterio.open(path)) for path in tiles]
        if not datasets or any(d.crs.to_epsg() != 4326 or d.transform.b or d.transform.d for d in datasets):
            raise ValueError("Expected north-up EPSG:4326 WorldCover tiles")
        comfort["vegetation"]["tiles"] = [path.stem for path in tiles]
        for i, (district, codes) in enumerate(grouped_ids.items(), 1):
            building_file = cache / f"buildings-{district}.json.gz"
            if not building_file.exists():
                missing.update({code: ["building_source_unavailable"] for code in codes})
                continue
            district_buildings = defaultdict(list)
            for town, object_id, x, y in read_json(building_file):
                district_buildings[district + town + "00"].append((object_id, x, y))
            for code in codes:
                buildings = district_buildings[code]
                if not buildings:
                    missing[code] = ["no_residential_building"]
                    continue
                road_by_region[code] = road_metric(index, buildings)
                computed_road.add(code)
                baseline = saved_samples.get(code, {}).get("baselinePoints", [])
                samples = [(point["longitude"], point["latitude"], point["representedBuildings"])
                           for point in baseline]
                if len(samples) != SAMPLE_COUNT or sum(weight for _, _, weight in samples) != len(buildings):
                    samples = sample_buildings(buildings)
                green = green_percentage(samples, datasets)
                if green is None:
                    missing[code] = ["no_valid_vegetation_pixels" if samples else "insufficient_residential_samples"]
                    continue
                comfort_by_region.setdefault(code, {})["greenPercent"] = green
                computed_green.add(code)
            if i % 10 == 0 or i == len(grouped_ids):
                print(f"Calculated {i}/{len(grouped_ids)} districts, {len(computed_road)} road / {len(computed_green)} vegetation", flush=True)
    roads["analyzedOn"] = str(date.today())
    roads["sources"]["roadLinks"]["linkCount"] = links
    comfort["candidates"] = {code: metrics for code, metrics in sorted(comfort_by_region.items()) if metrics}
    roads["candidates"] = dict(sorted(road_by_region.items()))
    report = {
        "requested": len(ids),
        "road": len(computed_road),
        "vegetation": len(computed_green),
        "both": len(computed_green & computed_road),
        "missing": dict(sorted(missing.items())),
    }
    write_json(out / "neighborhood-comfort.json", comfort)
    write_json(out / "major-road-proximity.json", roads)
    write_json(out / "coverage.json", report)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("resources", type=Path)
    cli.add_argument("cache", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--district", action="append", default=[])
    args = cli.parse_args()
    collect(args.resources, args.cache, args.output, args.district)

