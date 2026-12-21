"""전국 보안등·CCTV 표준데이터 CSV를 밤길 좌표 파일로 바꿉니다.

사용법 (pass 폴더에서):
    python maru-ai/scripts/build_night_walk_points.py data-raw

data-raw 폴더 안의 CSV 중 이름에 '보안등'이 들어간 파일을 보안등(L)으로,
'CCTV'가 들어간 파일을 생활방범 CCTV(P)·다목적 CCTV(M)로 나눠 읽어
backend/src/main/resources/night-walk-points.tsv.gz 를 만듭니다.
data-raw/safetydata-security-light 폴더가 있으면 download_security_lights.ps1 로 받은
재난안전데이터 공유플랫폼 공통POI 보안등 페이지도 보안등(L)에 합칩니다.
밤길 확인 화면의 참고 정보이며 동네 순위 점수에는 쓰지 않습니다.
"""
import csv
import gzip
import json
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

CCTV_KINDS = (("P", "생활방범"), ("M", "다목적"))
OUTPUT = Path("backend/src/main/resources/night-walk-points.tsv.gz")


# 공공 데이터에서 자주 사용하는 인코딩을 순서대로 시도한다.
def open_csv(path):
    for encoding in ("utf-8-sig", "cp949"):
        try:
            handle = open(path, encoding=encoding, newline="")
            handle.readline()
            handle.seek(0)
            return handle
        except UnicodeDecodeError:
            handle.close()
    raise SystemExit(f"인코딩을 알 수 없는 파일: {path}")


def column(header, *names):
    for name in names:
        for index, value in enumerate(header):
            if value.strip() == name:
                return index
    return None


def cctv_kind(value):
    for kind, word in CCTV_KINDS:
        if word in value:
            return kind
    return None


# 필요한 CCTV 종류와 유효한 좌표만 모으고 중복 좌표는 제거한다.
def read_points(path, kind, as_of=None):
    points = set()
    skipped = 0
    purposes = {}
    latest = ""
    excluded_dates = 0
    with open_csv(path) as handle:
        rows = csv.reader(handle)
        header = next(rows)
        lat = column(header, "위도", "WGS84위도")
        lon = column(header, "경도", "WGS84경도")
        purpose = column(header, "설치목적구분", "설치목적")
        reference = column(header, "데이터기준일자", "데이터기준일")
        if lat is None or lon is None:
            raise SystemExit(f"위도·경도 열이 없어요: {path.name} → {header}")
        for row in rows:
            if len(row) <= max(lat, lon):
                skipped += 1
                continue
            point_kind = kind
            if kind == "C":
                value = row[purpose].strip() if purpose is not None and purpose < len(row) else ""
                purposes[value] = purposes.get(value, 0) + 1
                point_kind = cctv_kind(value)
                if point_kind is None:
                    continue
            try:
                y = float(row[lat])
                x = float(row[lon])
            except ValueError:
                skipped += 1
                continue
            if not (32 <= y <= 39.5 and 124 <= x <= 132.5):
                skipped += 1
                continue
            points.add((point_kind, round(y, 6), round(x, 6)))
            if reference is not None and reference < len(row):
                value = row[reference].strip()
                if as_of is None:
                    latest = max(latest, value)
                elif value:
                    try:
                        reference_date = date.fromisoformat(value)
                    except ValueError:
                        excluded_dates += 1
                    else:
                        if reference_date <= as_of:
                            latest = max(latest, reference_date.isoformat())
                        else:
                            excluded_dates += 1
    return points, skipped, purposes, latest, excluded_dates


LAT_NAMES = ("lat", "la", "latitude", "위도", "ycrd", "y_crd", "wgs84_lat")
LON_NAMES = ("lot", "lon", "lo", "lng", "longitude", "경도", "xcrd", "x_crd", "wgs84_lot", "wgs84_lon")


def find_items(node):
    """API 응답에서 항목(dict) 배열을 찾는다. 응답 형식이 바뀌어도 동작하도록 이름에 의존하지 않는다."""
    if isinstance(node, list):
        if node and all(isinstance(item, dict) for item in node):
            return node
        for item in node:
            found = find_items(item)
            if found:
                return found
    elif isinstance(node, dict):
        for value in node.values():
            found = find_items(value)
            if found:
                return found
    return []


def to_float(value):
    try:
        return float(str(value).strip())
    except (TypeError, ValueError):
        return None


# 제공 데이터의 열 이름이나 값 범위로 위도·경도 필드를 찾는다.
def coordinate_fields(samples):
    """위도·경도 필드를 이름으로 먼저 찾고, 없으면 값 범위(한국 위경도)로 찾는다."""
    keys = list(samples[0].keys())
    lower = {key.lower(): key for key in keys}

    def by_name(names, low, high):
        for name in names:
            key = lower.get(name)
            if key and all(low <= (to_float(item.get(key)) or -1) <= high for item in samples[:20]):
                return key
        return None

    def by_range(low, high, exclude=None):
        for key in keys:
            if key == exclude:
                continue
            values = [to_float(item.get(key)) for item in samples[:50]]
            values = [value for value in values if value is not None]
            if values and all(low <= value <= high for value in values):
                return key
        return None

    lat = by_name(LAT_NAMES, 32, 39.5) or by_range(32, 39.5)
    lon = by_name(LON_NAMES, 124, 132.5) or by_range(124, 132.5, exclude=lat)
    return lat, lon


def read_safetydata_lights(folder):
    """download_security_lights.ps1 로 받은 재난안전데이터 공통POI 보안등 페이지를 읽는다."""
    points = set()
    pages = sorted(folder.glob("p*.json"))
    lat = lon = None
    skipped = 0
    for page in pages:
        items = find_items(json.loads(page.read_text(encoding="utf-8-sig")))
        if not items:
            continue
        if lat is None:
            lat, lon = coordinate_fields(items)
            if not lat or not lon:
                raise SystemExit(f"보안등 API 응답에서 위도·경도 필드를 찾지 못했어요: {list(items[0].keys())}")
            print(f"재난안전데이터 보안등: 위도 필드 {lat}, 경도 필드 {lon}")
        for item in items:
            y, x = to_float(item.get(lat)), to_float(item.get(lon))
            if y is None or x is None or not (32 <= y <= 39.5 and 124 <= x <= 132.5):
                skipped += 1
                continue
            points.add(("L", round(y, 6), round(x, 6)))
    print(f"재난안전데이터 보안등: {len(pages)}쪽, 좌표 {len(points):,}곳, 건너뜀 {skipped:,}건")
    return points


def main():
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "data-raw")
    files = sorted(folder.glob("*.csv"))
    lights = [path for path in files if "보안등" in path.name]
    cctvs = [path for path in files if "CCTV" in path.name.upper()]
    safety_lights = folder / "safetydata-security-light"
    if not cctvs or not (lights or safety_lights.exists()):
        raise SystemExit(f"{folder}에서 보안등·CCTV CSV를 찾지 못했어요: {[path.name for path in files]}")

    as_of = datetime.now(timezone(timedelta(hours=9))).date()
    lines = []
    for kind, paths, label in (("L", lights, "전국보안등정보표준데이터"), ("C", cctvs, "전국CCTV표준데이터")):
        merged = set()
        latest = ""
        for path in paths:
            reference_cutoff = as_of if kind == "C" else None
            points, skipped, purposes, reference, excluded_dates = read_points(path, kind, reference_cutoff)
            merged |= points
            latest = max(latest, reference)
            print(f"{path.name}: 좌표 {len(points):,}곳, 건너뜀 {skipped:,}줄")
            if excluded_dates:
                print(f"  Invalid or future reference dates omitted from metadata: {excluded_dates:,}")
            if purposes:
                top = sorted(purposes.items(), key=lambda item: -item[1])[:12]
                print("  설치목적:", ", ".join(f"{name or '(빈칸)'} {count:,}" for name, count in top))
        date_label = "전국 자료의 최신 유효 기준일" if kind == "C" else "데이터기준일 최댓값"
        note = f"{label} (공공데이터포털) · {date_label} {latest or '미기재'}"
        if kind == "L" and safety_lights.exists():
            before = len(merged)
            merged |= read_safetydata_lights(safety_lights)
            print(f"보안등 두 자료를 합쳐 {len(merged) - before:,}곳이 새로 늘었어요")
            note += " + 재난안전데이터 공유플랫폼 행정안전부_공통POI_보안등"
        lines.append(f"#source\t{kind}\t{note}")
        lines.extend(f"{point_kind}\t{y:.6f}\t{x:.6f}" for point_kind, y, x in sorted(merged))
        for point_kind in sorted({item[0] for item in merged}):
            print(f"{label} [{point_kind}]: 중복 좌표를 합쳐 {sum(1 for item in merged if item[0] == point_kind):,}곳")

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(OUTPUT, "wt", encoding="utf-8", compresslevel=9) as handle:
        handle.write("# night-walk-points v1 | kind latitude longitude (WGS84)\n")
        handle.write("\n".join(lines) + "\n")
    print(f"저장: {OUTPUT} ({OUTPUT.stat().st_size / 1_048_576:.1f} MB)")


if __name__ == "__main__":
    main()
