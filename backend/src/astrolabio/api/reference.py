"""Static reference/presentation metadata for the API (SPEC §7.6)."""

from __future__ import annotations

from typing import Final

BOUNDARY_DATASET_FRAME: Final[str] = "B1875"
BOUNDARY_DATASET_SOURCE: Final[str] = (
    "IAU 1930 Delporte boundaries via VizieR VI/49 "
    "(Bill Gray constbnd.dat, B1875 rendition)"
)
STAR_CATALOG_SOURCE: Final[str] = (
    "Yale Bright Star Catalog subset (magnitude <= 5.0) via VizieR V/50 "
    "(Hoffleit & Warren 1991), vendored CSV, J2000 positions precessed to "
    "the birth epoch"
)

CONSTELLATION_GLYPHS: Final[dict[str, str]] = {
    "aries": "♈",
    "taurus": "♉",
    "gemini": "♊",
    "cancer": "♋",
    "leo": "♌",
    "virgo": "♍",
    "libra": "♎",
    "scorpius": "♏",
    "ophiuchus": "⛎",
    "sagittarius": "♐",
    "capricornus": "♑",
    "aquarius": "♒",
    "pisces": "♓",
}

CONSTELLATION_ABBREVIATIONS: Final[dict[str, str]] = {
    "aries": "Ari",
    "taurus": "Tau",
    "gemini": "Gem",
    "cancer": "Cnc",
    "leo": "Leo",
    "virgo": "Vir",
    "libra": "Lib",
    "scorpius": "Sco",
    "ophiuchus": "Oph",
    "sagittarius": "Sgr",
    "capricornus": "Cap",
    "aquarius": "Aqr",
    "pisces": "Psc",
}
