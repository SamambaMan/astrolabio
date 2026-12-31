"""Vendored bright-star catalog and J2000 -> ecliptic-of-date rotation (SPEC §7.14).

``data/stars_bsc5.csv`` is the vendored Yale Bright Star Catalogue (5th
revised edition) subset with visual magnitude <= 5.0: Harvard Revised (HR)
number, optional proper name, magnitude, and J2000 (FK5) equatorial RA/Dec
in degrees (SPEC §7.14-4, §5).

Chart responses need the stars in the same frame as the bodies: the true
ecliptic of date at the resolved birth instant (``meta.frame``). The
transformation is a pure frame rotation — precession (IAU 2006, via
Skyfield's ``build_ecliptic_matrix`` / ``compute_precession``) plus nutation
and true obliquity — with NO proper motion, parallax, aberration or
light-time term (contract §0.6.0 rules; the vendored subset carries no
proper-motion data). Output longitudes/latitudes are rounded to 4 decimal
places (~0.36 arcsec) per the contract.
"""

from __future__ import annotations

import csv
from collections.abc import Iterator
from dataclasses import dataclass
from functools import lru_cache
from math import isfinite
from pathlib import Path
from typing import Final, Literal

import numpy as np
from skyfield.framelib import ICRS_to_J2000
from skyfield.timelib import Time

from astrolabio.ephemeris import (
    DEFAULT_DATA_DIR,
    equatorial_to_ecliptic_of_date_matrix,
)

#: Epoch/equinox of the vendored catalog positions (contract enum).
STAR_CATALOG_FRAME: Final[Literal["J2000"]] = "J2000"

#: Inclusion magnitude limit of the vendored subset (contract invariant).
STAR_CATALOG_MAGNITUDE_LIMIT: Final[float] = 5.0

#: Decimal places of returned ecliptic longitude/latitude (contract rule).
STAR_COORDINATE_DECIMALS: Final[int] = 4

#: Vendored CSV filename beside the other data files.
STAR_CATALOG_FILENAME: Final[str] = "stars_bsc5.csv"

_CSV_COLUMNS: Final[tuple[str, ...]] = (
    "hr",
    "name",
    "magnitude",
    "ra_deg",
    "dec_deg",
)

# ICRS -> J2000 mean equatorial frame bias (0.02 arcsec class); its transpose
# maps catalog J2000 equatorial vectors into ICRS before the shared
# ICRS -> true-ecliptic-of-date rotation.
_J2000_TO_ICRS: Final[np.ndarray] = np.asarray(ICRS_to_J2000).T


@dataclass(frozen=True)
class CatalogStar:
    """One row of the vendored BSC5 subset (J2000 equatorial coordinates)."""

    catalog_id: int
    name: str | None
    magnitude: float
    ra_deg: float
    dec_deg: float


@dataclass(frozen=True)
class SkyStar:
    """One catalog star rotated to the true ecliptic of date (chart instant)."""

    catalog_id: int
    name: str | None
    magnitude: float
    longitude: float
    latitude: float


class StarCatalog:
    """Validated, immutable in-memory view of the vendored star catalog."""

    def __init__(self, stars: tuple[CatalogStar, ...]) -> None:
        seen: set[int] = set()
        for star in stars:
            if star.catalog_id in seen:
                raise ValueError(f"duplicate catalog_id: {star.catalog_id}")
            seen.add(star.catalog_id)
            if not isfinite(star.magnitude) or not (
                -2.0 <= star.magnitude <= STAR_CATALOG_MAGNITUDE_LIMIT
            ):
                raise ValueError(
                    f"star {star.catalog_id} magnitude out of range: {star.magnitude!r}"
                )
            if not isfinite(star.ra_deg) or not 0.0 <= star.ra_deg < 360.0:
                raise ValueError(
                    f"star {star.catalog_id} RA out of range: {star.ra_deg!r}"
                )
            if not isfinite(star.dec_deg) or not -90.0 <= star.dec_deg <= 90.0:
                raise ValueError(
                    f"star {star.catalog_id} Dec out of range: {star.dec_deg!r}"
                )
        self._stars = stars

    @property
    def stars(self) -> tuple[CatalogStar, ...]:
        return self._stars

    def __len__(self) -> int:
        return len(self._stars)

    def __iter__(self) -> Iterator[CatalogStar]:
        return iter(self._stars)

    def by_catalog_id(self, catalog_id: int) -> CatalogStar:
        for star in self._stars:
            if star.catalog_id == catalog_id:
                return star
        raise KeyError(catalog_id)


def load_star_catalog(data_dir: Path | str | None = None) -> StarCatalog:
    """Load and validate ``stars_bsc5.csv`` from the vendored data directory."""
    directory = Path(data_dir) if data_dir is not None else DEFAULT_DATA_DIR
    return _catalog_for_path(str(directory / STAR_CATALOG_FILENAME))


@lru_cache(maxsize=4)
def _catalog_for_path(path: str) -> StarCatalog:
    stars: list[CatalogStar] = []
    with Path(path).open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None or tuple(reader.fieldnames) != _CSV_COLUMNS:
            raise ValueError(
                f"unexpected star catalog header in {path}: {reader.fieldnames!r}"
            )
        for row in reader:
            if row is None or all(
                (value or "").strip() == "" for value in row.values()
            ):
                continue
            raw_name = (row["name"] or "").strip()
            stars.append(
                CatalogStar(
                    catalog_id=int(row["hr"]),
                    name=raw_name or None,
                    magnitude=float(row["magnitude"]),
                    ra_deg=float(row["ra_deg"]),
                    dec_deg=float(row["dec_deg"]),
                )
            )
    if not stars:
        raise ValueError(f"empty star catalog: {path}")
    return StarCatalog(tuple(stars))


def _j2000_to_ecliptic_of_date_matrix(t: Time) -> np.ndarray:
    """Rotation taking J2000 equatorial vectors to the true ecliptic of date.

    ``equatorial_to_ecliptic_of_date_matrix`` is the same ICRS ->
    true-ecliptic-of-date matrix the ephemeris uses (Skyfield's IAU 2006
    precession, nutation and true obliquity). Pre-multiplying by the inverse
    ICRS→J2000 frame bias takes catalog FK5 J2000 vectors into ICRS first;
    no proper-motion/aberration/light-time terms are applied (contract rule).
    """
    return np.asarray(equatorial_to_ecliptic_of_date_matrix(t)) @ _J2000_TO_ICRS


def _round_coordinate(value: float, *, wrap_longitude: bool) -> float:
    rounded = round(value, STAR_COORDINATE_DECIMALS)
    if wrap_longitude and rounded >= 360.0:
        rounded = 0.0
    return 0.0 if rounded == 0.0 else rounded


def rotate_catalog(catalog: StarCatalog, t: Time) -> tuple[SkyStar, ...]:
    """Rotate the whole catalog to ecliptic of date at ``t``.

    Returns stars ordered by magnitude ascending (brightest first), ties by
    catalog_id ascending; longitude normalized to [0, 360) and all angles
    rounded to 4 decimal places (contract 0.6.0 rules).
    """
    stars = catalog.stars
    if not stars:
        return ()
    ra = np.radians(np.asarray([star.ra_deg for star in stars], dtype=float))
    dec = np.radians(np.asarray([star.dec_deg for star in stars], dtype=float))
    cos_dec = np.cos(dec)
    vectors = np.stack(
        [cos_dec * np.cos(ra), cos_dec * np.sin(ra), np.sin(dec)], axis=-1
    )
    ecliptic = vectors @ _j2000_to_ecliptic_of_date_matrix(t).T
    longitudes = np.degrees(np.arctan2(ecliptic[:, 1], ecliptic[:, 0])) % 360.0
    latitudes = np.degrees(np.arcsin(np.clip(ecliptic[:, 2], -1.0, 1.0)))

    rotated = [
        SkyStar(
            catalog_id=star.catalog_id,
            name=star.name,
            magnitude=star.magnitude,
            longitude=_round_coordinate(float(longitude), wrap_longitude=True),
            latitude=_round_coordinate(float(latitude), wrap_longitude=False),
        )
        for star, longitude, latitude in zip(stars, longitudes, latitudes, strict=True)
    ]
    rotated.sort(key=lambda star: (star.magnitude, star.catalog_id))
    return tuple(rotated)
