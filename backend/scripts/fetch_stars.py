"""Astrolabio star-catalog bootstrap (SPEC §7.14-4, §5).

Fetches the Yale Bright Star Catalogue 5th Revised Edition subset
(magnitude <= 5.0) from VizieR V/50 and writes the committed vendored file
``data/stars_bsc5.csv``. Run manually or in CI; never at app runtime.

The CSV columns are ``hr,name,magnitude,ra_deg,dec_deg``:
  * hr         Harvard Revised (HR) number from V/50/catalog (unique).
  * name       Proper star name from V/50/notes category ``N`` (Star names),
               or empty when the catalogue carries no unambiguous proper name.
  * magnitude  Visual magnitude (Vmag, magnitude <= 5.0).
  * ra_deg     J2000 right ascension, degrees (FK5; equinox/epoch J2000.0).
  * dec_deg    J2000 declination, degrees (FK5; equinox/epoch J2000.0).

Usage:
    uv run python scripts/fetch_stars.py            # fetch if missing + verify
    uv run python scripts/fetch_stars.py --verify   # verify only, no network
"""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
SUMS = DATA_DIR / "SHA256SUMS"
CSV_NAME = "stars_bsc5.csv"

MAGNITUDE_LIMIT = 5.0

# VizieR mirrors (checked 2026-12-31: CDS Strasbourg had a network incident and
# /viz-bin returned 404; IDIA, China-VO and NAOJ mirrors served V/50).
MIRRORS = (
    "https://vizier.idia.ac.za",
    "https://vizier.china-vo.org",
    "https://vizier.nao.ac.jp",
    "https://vizier.cds.unistra.fr",
)

CATALOG_QUERY = {
    "-source": "V/50",
    "-out": "HR,Vmag,RAJ2000,DEJ2000",
    "Vmag": f"<={MAGNITUDE_LIMIT}",
    "-out.max": "unlimited",
}
NOTES_QUERY = {
    "-source": "V/50/notes",
    "-out": "HR,Count,Category,Remark",
    "Category": "N:",
    "-out.max": "unlimited",
}

_STOPWORDS = frozenset(
    {
        "a",
        "according",
        "allen",
        "also",
        "an",
        "and",
        "becvar",
        "both",
        "bright",
        "by",
        "called",
        "companion",
        "component",
        "designation",
        "double",
        "east",
        "faint",
        "former",
        "formerly",
        "from",
        "head",
        "in",
        "misnumbering",
        "multiple",
        "name",
        "named",
        "names",
        "near",
        "nebula",
        "new",
        "no",
        "north",
        "northern",
        "not",
        "note",
        "notes",
        "obscure",
        "of",
        "old",
        "or",
        "perhaps",
        "possibly",
        "probably",
        "see",
        "shared",
        "south",
        "southern",
        "spelled",
        "star",
        "stars",
        "that",
        "the",
        "this",
        "three",
        "two",
        "variant",
        "variable",
        "west",
        "with",
    }
)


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


def _fetch_tsv(path: str, params: dict[str, str]) -> str:
    query = urllib.parse.urlencode(params)
    last_error: Exception | None = None
    for mirror in MIRRORS:
        url = f"{mirror}{path}?{query}"
        try:
            with urllib.request.urlopen(url, timeout=120) as resp:
                text = resp.read().decode("utf-8", errors="replace")
            if text.lstrip().startswith("<"):
                raise RuntimeError(f"non-TSV response from {mirror}")
            return text
        except Exception as exc:  # try the next mirror
            last_error = exc
    raise SystemExit(f"all VizieR mirrors failed for {path}: {last_error}")


def _parse_asu_table(text: str) -> list[dict[str, str]]:
    """Parse the first VizieR ASU TSV table into a list of column dicts."""
    lines = text.splitlines()
    separator_index = None
    for index, line in enumerate(lines):
        cells = [cell.strip() for cell in line.split("\t")]
        if cells and all(cell and set(cell) == {"-"} for cell in cells):
            separator_index = index
            break
    if separator_index is None or separator_index < 2:
        raise ValueError("no data table found in VizieR ASU response")

    # ASU TSV layout: header row, units row, dashed separator row, data rows.
    header_cells = [cell.strip() for cell in lines[separator_index - 2].split("\t")]
    if not any(cell for cell in header_cells):
        raise ValueError("could not identify ASU header row")
    header = header_cells

    rows: list[dict[str, str]] = []
    for line in lines[separator_index + 1 :]:
        if not line.strip() or line.startswith("#"):
            break
        cells = line.split("\t")
        if len(cells) < len(header):
            cells += [""] * (len(header) - len(cells))
        rows.append({name: cells[index].strip() for index, name in enumerate(header)})
    return rows


def _parse_ra_deg(value: str) -> float:
    match = re.fullmatch(r"(\d{1,2})\s+(\d{2})\s+(\d{1,2}(?:\.\d+)?)", value)
    if not match:
        raise ValueError(f"unparseable RA: {value!r}")
    hours, minutes, seconds = (float(part) for part in match.groups())
    return (hours + minutes / 60.0 + seconds / 3600.0) * 15.0


def _parse_dec_deg(value: str) -> float:
    match = re.fullmatch(r"([+-])(\d{1,2})\s+(\d{2})\s+(\d{1,2})", value)
    if not match:
        raise ValueError(f"unparseable Dec: {value!r}")
    sign, degrees, minutes, seconds = match.groups()
    magnitude = float(degrees) + float(minutes) / 60.0 + float(seconds) / 3600.0
    return -magnitude if sign == "-" else magnitude


def _extract_proper_name(remarks: list[str]) -> str:
    """Extract the primary catalogued proper name from a note-N remark.

    V/50/notes category N ("Star names") is free-form remarks; many begin
    with the primary name followed by aliases. Only accept a conservative,
    unambiguous first name; leave the catalog name empty otherwise rather
    than synthesize a Bayer/Flamsteed designation (contract rule).
    """
    text = " ".join(part for part in remarks if part).strip()
    if not text:
        return ""
    first = re.split(r"[;,]", text)[0]
    first = re.split(r"\.(\s|$)", first)[0].strip()
    first = re.sub(r"^(Called|Also called|Also|Name|Named)\s+", "", first, flags=re.I)
    first = re.sub(r"\s+", " ", first).strip()
    if not first:
        return ""
    if any(ch.isdigit() for ch in first):
        return ""
    if not re.fullmatch(r"[A-Za-z][A-Za-z' \-]*", first):
        return ""
    tokens = first.lower().split()
    if any(token in _STOPWORDS for token in tokens):
        return ""
    if any(len(token) == 1 for token in tokens):
        return ""
    if len(first) > 32 or len(tokens) > 4:
        return ""
    if first.isupper():
        first = first.title()
    return first


def build_csv(catalog_text: str, notes_text: str) -> str:
    catalog_rows = _parse_asu_table(catalog_text)
    note_rows = _parse_asu_table(notes_text)

    notes: dict[int, list[tuple[int, str]]] = {}
    for row in note_rows:
        try:
            hr = int(row["HR"])
        except (KeyError, ValueError):
            continue
        try:
            count = int(row.get("Count", "0") or 0)
        except ValueError:
            count = 0
        notes.setdefault(hr, []).append((count, row.get("Remark", "")))

    records: list[tuple[int, str, float, float, float]] = []
    for row in catalog_rows:
        hr = int(row["HR"])
        magnitude = float(row["Vmag"])
        if magnitude > MAGNITUDE_LIMIT:
            continue
        ra_deg = _parse_ra_deg(row["RAJ2000"])
        dec_deg = _parse_dec_deg(row["DEJ2000"])
        remarks = [text for _, text in sorted(notes.get(hr, []))]
        name = _extract_proper_name(remarks)
        records.append((hr, name, magnitude, ra_deg, dec_deg))

    records.sort(key=lambda record: record[0])
    if len({record[0] for record in records}) != len(records):
        raise ValueError("duplicate HR numbers in V/50 catalog response")
    if len(records) < 300:
        raise ValueError(f"unexpectedly small star subset: {len(records)} rows")

    lines = ["hr,name,magnitude,ra_deg,dec_deg"]
    for hr, name, magnitude, ra_deg, dec_deg in records:
        lines.append(f"{hr},{name},{magnitude:.2f},{ra_deg:.6f},{dec_deg:.6f}")
    return "\n".join(lines) + "\n"


def fetch_stars() -> Path:
    dest = DATA_DIR / CSV_NAME
    catalog_text = _fetch_tsv("/viz-bin/asu-tsv", CATALOG_QUERY)
    notes_text = _fetch_tsv("/viz-bin/asu-tsv", NOTES_QUERY)
    csv_text = build_csv(catalog_text, notes_text)
    dest.write_text(csv_text, encoding="utf-8", newline="\n")
    print(f"  wrote {csv_text.count(chr(10)) - 1} stars -> {dest.name}")
    return dest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="no network")
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    sums = read_sums()
    dest = DATA_DIR / CSV_NAME
    pinned = sums.get(CSV_NAME)

    if dest.exists() and pinned and sha256(dest) == pinned:
        print(f"ok (pinned): {CSV_NAME}")
    elif args.verify:
        print(f"FAIL missing/unverified: {CSV_NAME}")
        return 1
    else:
        fetch_stars()
        digest = sha256(dest)
        if pinned and digest != pinned:
            print(f"FAIL checksum {CSV_NAME}: {digest} != pinned {pinned}")
            return 1
        sums[CSV_NAME] = digest

    if dest.exists() and sums.get(CSV_NAME) != sha256(dest):
        print(f"FAIL checksum {CSV_NAME}: does not match SHA256SUMS")
        return 1

    write_sums(sums)
    print(f"{CSV_NAME} verified; SHA256SUMS updated")
    return 0


if __name__ == "__main__":
    sys.exit(main())
