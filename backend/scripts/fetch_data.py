"""Astrolabio data bootstrap — the ONLY network-touching data tool (SPEC §5, §10.6).

Fetches and verifies all vendored datasets. Run manually or in CI; never at
app runtime. Files already present with a matching SHA256 are skipped.

Usage:
    uv run python scripts/fetch_data.py            # fetch missing + verify all
    uv run python scripts/fetch_data.py --verify   # verify only, no network
"""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
import urllib.request
from datetime import date
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
SUMS = DATA_DIR / "SHA256SUMS"

# (filename, url) — sha256 pinned in SHA256SUMS after first verified fetch.
STATIC_SOURCES: list[tuple[str, str]] = [
    (
        "constbnd.dat",
        # IAU 1930 constellation boundaries, B1875 rendition (VizieR VI/49
        # transcription by Bill Gray, incl. Serpens/Ophiuchus fix) — SPEC §5.1.
        "https://raw.githubusercontent.com/Bill-Gray/constbnd/master/constbnd.dat",
    ),
    (
        "de440.bsp",
        # JPL DE440 binary ephemeris, measured span 1549-12-30..2650-01-25 (§5.1).
        # ~114 MiB — NOT committed to git (exceeds hosting file limits); fetched
        # here and pinned by checksum. Never fetched at app runtime.
        "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440.bsp",
    ),
]

# Chiron: geocentric apparent ecliptic of date (Horizons quantity 31,
# ObsEcLon/ObsEcLat) — matches SPEC §3.2 position convention exactly.
# Horizons solution JPL#171 data arc: 1599-12-10 .. 2500-12-31 (queried
# 2026-12-29). Outside this span the API must flag Chiron unavailable
# (SPEC §5 / §6.1-11) — never extrapolate.
#
# Monthly grid from 1600-01-01 through 2500-12-01, plus an explicit final
# instant at 2500-12-31 00:00 UTC (the monthly steps land on the 1st, so the
# STOP_TIME='2500-12-31' monthly query would not emit a December-31 point;
# SPEC §6.1-11 closes the Dec-2500 gap with this tail row). Horizons rejects
# START_TIME == STOP_TIME, so the tail is fetched over a 2-day window and the
# 2500-12-31 row is selected.
CHIRON_URL = (
    "https://ssd.jpl.nasa.gov/api/horizons.api?format=text"
    "&COMMAND='Chiron'&EPHEM_TYPE='OBSERVER'&CENTER='500@399'"
    "&START_TIME='1600-01-01'&STOP_TIME='2500-12-01'&STEP_SIZE='1%20mo'"
    "&QUANTITIES='31'&CSV_FORMAT='YES'&OBJ_DATA='NO'&MAKE_EPHEM='YES'"
)
CHIRON_FINAL_URL = (
    "https://ssd.jpl.nasa.gov/api/horizons.api?format=text"
    "&COMMAND='Chiron'&EPHEM_TYPE='OBSERVER'&CENTER='500@399'"
    "&START_TIME='2500-12-30'&STOP_TIME='2500-12-31'&STEP_SIZE='1%20d'"
    "&QUANTITIES='31'&CSV_FORMAT='YES'&OBJ_DATA='NO'&MAKE_EPHEM='YES'"
)
CHIRON_FINAL_DATE = date(2500, 12, 31)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_sums() -> dict[str, str]:
    if not SUMS.exists():
        return {}
    out: dict[str, str] = {}
    for line in SUMS.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            digest, name = line.split(None, 1)
            out[name.strip()] = digest
    return out


def write_sums(sums: dict[str, str]) -> None:
    SUMS.write_text(
        "# sha256 pins for vendored data (SPEC §10.6)\n"
        + "".join(f"{d}  {n}\n" for n, d in sorted(sums.items()))
    )


def download(url: str, dest: Path) -> None:
    print(f"  fetching {url}")
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(url) as resp, tmp.open("wb") as out:
        while chunk := resp.read(1 << 20):
            out.write(chunk)
    tmp.replace(dest)


def month_steps(start: date, end: date) -> list[date]:
    out, y, m = [], start.year, start.month
    while (y, m) <= (end.year, end.month):
        out.append(date(y, m, 1))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def gregorian_jd(d: date) -> float:
    """Julian Day at 0h UT for a Gregorian calendar date (Meeus ch. 7)."""
    a = (14 - d.month) // 12
    y = d.year + 4800 - a
    m = d.month + 12 * a - 3
    return (
        d.day
        + (153 * m + 2) // 5
        + 365 * y
        + y // 4
        - y // 100
        + y // 400
        - 32045
        - 0.5
    )


_MONTHS = {
    "Jan": 1,
    "Feb": 2,
    "Mar": 3,
    "Apr": 4,
    "May": 5,
    "Jun": 6,
    "Jul": 7,
    "Aug": 8,
    "Sep": 9,
    "Oct": 10,
    "Nov": 11,
    "Dec": 12,
}


def _parse_horizons_rows(text: str) -> dict[date, tuple[str, str]]:
    """Parse Horizons CSV observer ephemeris into {date: (lon_str, lat_str)}."""
    if "No ephemeris" in text:
        raise SystemExit(f"Horizons rejected the Chiron query:\n{text[:500]}")
    match = re.search(r"\$\$SOE\n(.*?)\$\$EOE", text, re.S)
    if not match:
        raise SystemExit(f"no data block in Horizons response:\n{text[:500]}")
    rows: dict[date, tuple[str, str]] = {}
    for line in match.group(1).strip().splitlines():
        parts = [p.strip() for p in line.split(",")]
        # "1600-Jan-01 00:00", unused, unused, ObsEcLon, ObsEcLat
        y, mon, rest = parts[0].split("-")
        d = date(int(y), _MONTHS[mon[:3]], int(rest[:2]))
        rows[d] = (parts[3], parts[4])
    return rows


def fetch_chiron() -> Path:
    dest = DATA_DIR / "chiron.csv"
    with urllib.request.urlopen(CHIRON_URL) as resp:
        rows = _parse_horizons_rows(resp.read().decode())
    with urllib.request.urlopen(CHIRON_FINAL_URL) as resp:
        tail_rows = _parse_horizons_rows(resp.read().decode())
    if CHIRON_FINAL_DATE not in tail_rows:
        raise SystemExit(
            f"Horizons tail response missing {CHIRON_FINAL_DATE.isoformat()}"
        )
    rows[CHIRON_FINAL_DATE] = tail_rows[CHIRON_FINAL_DATE]
    lines = [
        f"{gregorian_jd(d):.1f},{lon},{lat}" for d, (lon, lat) in sorted(rows.items())
    ]
    dest.write_text(
        "# Chiron geocentric apparent ecliptic of date (JPL Horizons, "
        "quantity 31, COMMAND='Chiron', CENTER='500@399', monthly 1600-01-01 "
        "to 2500-12-01 plus final instant 2500-12-31 00:00 UTC, fetched "
        "2026-12-29; solution JPL#171, DE441 + SB441-N16)\n"
        "# columns: jd_utc (true JD at 0h UTC), lambda_deg, beta_deg\n"
        + "\n".join(lines)
        + "\n"
    )
    print(f"  wrote {len(lines)} rows -> {dest.name}")
    return dest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="no network")
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    sums = read_sums()
    targets: list[Path] = []

    for name, url in STATIC_SOURCES:
        dest = DATA_DIR / name
        pinned = sums.get(name)
        if dest.exists() and pinned and sha256(dest) == pinned:
            print(f"ok (pinned): {name}")
        elif dest.exists() and not pinned:
            # First run on a pre-fetched file: pin what we already have.
            sums[name] = sha256(dest)
            print(f"pinned existing: {name}")
        elif args.verify:
            print(f"FAIL missing/unverified: {name}")
            return 1
        else:
            download(url, dest)
            digest = sha256(dest)
            if pinned and digest != pinned:
                print(f"FAIL checksum {name}: {digest} != pinned {pinned}")
                return 1
            sums[name] = digest
            print(f"fetched+hashed: {name}")
        targets.append(dest)

    chiron = DATA_DIR / "chiron.csv"
    if chiron.exists() and sums.get("chiron.csv") == sha256(chiron):
        print("ok (pinned): chiron.csv")
    elif args.verify:
        print("FAIL missing/unverified: chiron.csv")
        return 1
    else:
        fetch_chiron()
        sums["chiron.csv"] = sha256(chiron)
    targets.append(chiron)

    write_sums(sums)
    print(f"all {len(targets)} datasets verified; SHA256SUMS updated")
    return 0


if __name__ == "__main__":
    sys.exit(main())
