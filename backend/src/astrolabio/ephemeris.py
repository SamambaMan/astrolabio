"""Skyfield + JPL DE440 apparent geocentric positions (SPEC §3.2, §1.3).

Positions are apparent geocentric ecliptic longitude/latitude referred to the
true ecliptic and equinox of date: light-time, aberration, gravitational
deflection and nutation included (Skyfield's standard ``.apparent()`` path).
Time conversions go through Skyfield's ΔT model; all internal ephemeris
evaluations are in Terrestrial Time.

The bare true lunar node is derived from the DE440 lunar state vector as the
osculating ascending node: the intersection of the Moon's instantaneous
orbital plane (defined by its geocentric position and velocity) with the true
ecliptic of date. This matches Swiss Ephemeris' true-node definition (checked
against the swisseph oracle in the test suite).

No network access happens here: the DE440 kernel is vendored in ``data/``.
"""

from __future__ import annotations

from datetime import UTC, datetime
from functools import lru_cache
from math import asin, atan2, degrees
from pathlib import Path
from typing import Final

import numpy as np
from skyfield.api import load
from skyfield.errors import EphemerisRangeError as _SkyfieldRangeError
from skyfield.framelib import build_ecliptic_matrix
from skyfield.jpllib import SpiceKernel
from skyfield.timelib import Time, Timescale

from astrolabio.model import (
    DE440_BODY_NAMES,
    BodyName,
    EclipticPosition,
)

#: Supported proleptic UTC years of all ephemeris computations (SPEC §3.4, §6.1-1).
#: 2649 is the last full calendar year before the vendored DE440 kernel ends
#: (2650-01-25); supported chart instants are <= 2649-12-31 23:59:59 UTC.
SUPPORTED_YEAR_MIN: Final[int] = 1550
SUPPORTED_YEAR_MAX: Final[int] = 2649

#: Half-width of the central finite-difference stencil used for speeds, days.
SPEED_STEP_DAYS: Final[float] = 0.25

#: Location of the vendored data directory (``backend/data``).
DEFAULT_DATA_DIR: Final[Path] = Path(__file__).resolve().parents[2] / "data"


class YearOutOfRangeError(ValueError):
    """A resolved instant's UTC year lies outside 1550..2649 (SPEC §6.1-1)."""

    def __init__(self, year: int) -> None:
        self.year = year
        self.min_year = SUPPORTED_YEAR_MIN
        self.max_year = SUPPORTED_YEAR_MAX
        super().__init__(
            f"year {year} is outside the supported range "
            f"{SUPPORTED_YEAR_MIN}-{SUPPORTED_YEAR_MAX}"
        )


class DE440CoverageError(ValueError):
    """Instant lies outside the vendored DE440 binary's actual time span.

    Supported instants are capped at UTC year 2649 (SPEC §6.1-1), well inside
    the kernel's measured end of 2650-01-25; this coverage guard stays as a
    secondary defence against stencil edges or direct low-level evaluation
    rather than silently extrapolating (accuracy doctrine §1.3).
    """

    def __init__(self, jd_tdb: float, min_jd: float, max_jd: float, span: str) -> None:
        self.jd_tdb = jd_tdb
        self.min_jd = min_jd
        self.max_jd = max_jd
        self.span = span
        super().__init__(
            f"instant JD {jd_tdb:.5f} (TDB) lies outside the vendored DE440 "
            f"coverage ({span}); no extrapolation is performed"
        )


def ensure_supported_year(year: int) -> None:
    """Raise :class:`YearOutOfRangeError` unless 1550 <= year <= 2649."""
    if not SUPPORTED_YEAR_MIN <= year <= SUPPORTED_YEAR_MAX:
        raise YearOutOfRangeError(year)


def delta_t_at(dt: datetime) -> float:
    """Skyfield ΔT (TT - UT1, seconds) at a timezone-aware datetime.

    Uses only Skyfield's built-in timescale/ΔT model; no DE440 kernel load.
    """
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError("datetime must be timezone-aware")
    t = _default_timescale().from_datetime(dt.astimezone(UTC))
    return float(t.delta_t)


def julian_date_from_utc(dt: datetime) -> float:
    """Julian Day in UTC for a timezone-aware datetime (Meeus ch. 7).

    Proleptic Gregorian calendar. The result is the standard JD (0h UTC is
    ``N + 0.5``), matching the convention used for the vendored Chiron table
    after its documented 0.5-day label correction.
    """
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError("datetime must be timezone-aware")
    dt = dt.astimezone(UTC)
    year, month = dt.year, dt.month
    day_fraction = (
        dt.hour + (dt.minute + (dt.second + dt.microsecond / 1_000_000.0) / 60.0) / 60.0
    ) / 24.0
    day = dt.day + day_fraction
    if month <= 2:
        year -= 1
        month += 12
    a = year // 100
    b = 2 - a + a // 4
    return int(365.25 * (year + 4716)) + int(30.6001 * (month + 1)) + day + b - 1524.5


@lru_cache(maxsize=1)
def _default_timescale() -> Timescale:
    # Skyfield ships its built-in ΔT tables; no files are downloaded.
    return load.timescale()


def equatorial_to_ecliptic_of_date_matrix(t: Time) -> np.ndarray:
    """Rotation matrix from ICRS equatorial vectors to the true ecliptic of date.

    Skyfield's ``build_ecliptic_matrix`` composes the IAU 2006 precession
    matrix, nutation, the ICRS→J2000 frame bias and the true obliquity of
    date — the same frame used by the apparent body positions and
    ``meta.frame = ecliptic_of_date`` (SPEC §3.1, §3.2).
    """
    return np.asarray(build_ecliptic_matrix(t))


@lru_cache(maxsize=4)
def _load_kernel(path: str) -> SpiceKernel:
    return SpiceKernel(path)


class Ephemeris:
    """DE440 ephemeris wrapper exposing apparent of-date positions and ΔT."""

    def __init__(self, data_dir: Path | str | None = None) -> None:
        self._data_dir = Path(data_dir) if data_dir is not None else DEFAULT_DATA_DIR
        self._kernel = _load_kernel(str(self._data_dir / "de440.bsp"))
        self._ts = _default_timescale()
        self._earth = self._kernel["earth"]
        self._moon = self._kernel["moon"]
        # DE440 provides exact planet centers for Mercury and Venus; the
        # remaining planets only have barycenters in the kernel. The
        # barycenter/planet-center offset is far below our arcsecond budget.
        self._targets = {
            BodyName.SUN: self._kernel["sun"],
            BodyName.MOON: self._kernel["moon"],
            BodyName.MERCURY: self._kernel["mercury"],
            BodyName.VENUS: self._kernel["venus"],
            BodyName.MARS: self._kernel["mars barycenter"],
            BodyName.JUPITER: self._kernel["jupiter barycenter"],
            BodyName.SATURN: self._kernel["saturn barycenter"],
            BodyName.URANUS: self._kernel["uranus barycenter"],
            BodyName.NEPTUNE: self._kernel["neptune barycenter"],
            BodyName.PLUTO: self._kernel["pluto barycenter"],
        }
        segments = self._kernel.spk.segments
        self._min_jd_tdb = float(min(segment.start_jd for segment in segments))
        self._max_jd_tdb = float(max(segment.end_jd for segment in segments))

    def close(self) -> None:
        """Close the underlying DE440 file handle (tests / shutdown hygiene)."""
        self._kernel.close()

    # ------------------------------------------------------------------ time

    @property
    def timescale(self) -> Timescale:
        """Skyfield :class:`Timescale` used for all time conversions."""
        return self._ts

    @property
    def coverage_span_tdb(self) -> tuple[float, float]:
        """Inclusive (min, max) TDB Julian dates covered by ``de440.bsp``."""
        return self._min_jd_tdb, self._max_jd_tdb

    def time_from_datetime(self, dt: datetime) -> Time:
        """Convert a timezone-aware datetime to a validated Skyfield ``Time``.

        The supported range is defined by the proleptic UTC year of the
        resolved instant (SPEC §6.1-1: 1550..2649, i.e. chart instants up to
        2649-12-31 23:59:59 UTC); the DE440 kernel's actual edge is enforced
        separately so nothing is ever extrapolated.
        """
        if dt.tzinfo is None or dt.utcoffset() is None:
            raise ValueError(
                "datetime must be timezone-aware; resolve local wall-clock "
                "time to UTC before converting"
            )
        t = self._ts.from_datetime(dt.astimezone(UTC))
        ensure_supported_year(int(t.utc.year))
        self.ensure_coverage(t)
        return t

    def time_from_tt_jd(self, jd_tt: float) -> Time:
        """Build a validated Skyfield ``Time`` from a Julian Day in TT."""
        t = self._ts.tt_jd(jd_tt)
        ensure_supported_year(int(t.utc.year))
        self.ensure_coverage(t)
        return t

    def ensure_coverage(self, t: Time) -> None:
        """Raise :class:`DE440CoverageError` if ``t`` is outside DE440's span."""
        jd_tdb = float(t.tdb)
        if not self._min_jd_tdb <= jd_tdb <= self._max_jd_tdb:
            start = self._ts.tdb_jd(self._min_jd_tdb).utc_strftime("%Y-%m-%d %H:%M")
            end = self._ts.tdb_jd(self._max_jd_tdb).utc_strftime("%Y-%m-%d %H:%M")
            raise DE440CoverageError(
                jd_tdb, self._min_jd_tdb, self._max_jd_tdb, f"{start} to {end} UTC"
            )

    def delta_t(self, t: Time) -> float:
        """Skyfield's ΔT (TT - UT1) in seconds at ``t`` (SPEC §3.2, §5)."""
        return float(t.delta_t)

    @staticmethod
    def jd_tt(t: Time) -> float:
        """Julian Day in Terrestrial Time for ``t``."""
        return float(t.tt)

    @staticmethod
    def jd_utc(t: Time) -> float:
        """Julian Day in UTC for ``t``.

        Skyfield resolves ``t`` through its ΔT/leap-second model; the UTC
        calendar datetime is converted directly so no UT1 approximation leaks
        into table lookups.
        """
        return julian_date_from_utc(t.utc_datetime())

    # ------------------------------------------------------------- positions

    def _check_body(self, name: BodyName) -> None:
        if name is BodyName.CHIRON:
            raise ValueError(
                "chiron is not part of DE440; use astrolabio.chiron.ChironTable"
            )
        if name not in self._targets and name is not BodyName.TRUE_NODE:
            raise ValueError(f"unsupported DE440 body: {name!r}")

    def _node_vector_ecliptic(self, t: Time) -> np.ndarray:
        """Osculating ascending-node direction in the true ecliptic of date.

        The node line is the intersection of the Moon's instantaneous orbital
        plane (normal = r x v, geocentric state from DE440) with the ecliptic
        of date. ``n = k x (r x v)`` points toward the ascending node.
        """
        earth_state = self._earth.at(t)
        moon_state = self._moon.at(t)
        r = moon_state.position.km - earth_state.position.km
        v = moon_state.velocity.km_per_s - earth_state.velocity.km_per_s
        # Equatorial (ICRS) -> true ecliptic of date.
        rotation = equatorial_to_ecliptic_of_date_matrix(t)
        r_ecl = rotation @ r
        v_ecl = rotation @ v
        h = np.cross(r_ecl, v_ecl)
        node = np.array([-h[1], h[0], 0.0])
        norm = float(np.linalg.norm(node))
        if norm == 0.0:  # pragma: no cover - unphysical lunar state
            raise ValueError("degenerate lunar orbital plane; node undefined")
        return node / norm

    def ecliptic_lon_lat(self, name: BodyName, t: Time) -> tuple[float, float]:
        """Apparent geocentric true-ecliptic-of-date (longitude, latitude) deg.

        Cheaper than :meth:`position`: no speed stencil, no EclipticPosition.
        """
        self._check_body(name)
        ensure_supported_year(int(t.utc.year))
        self.ensure_coverage(t)
        return self._ecliptic_lon_lat(name, t)

    def _ecliptic_lon_lat(self, name: BodyName, t: Time) -> tuple[float, float]:
        """Apparent geocentric ecliptic of date (longitude, latitude) degrees."""
        if name is BodyName.TRUE_NODE:
            node = self._node_vector_ecliptic(t)
            longitude = degrees(atan2(float(node[1]), float(node[0]))) % 360.0
            return longitude, 0.0
        target = self._targets[name]
        apparent = self._earth.at(t).observe(target).apparent()
        try:
            lat, lon, _ = apparent.ecliptic_latlon(epoch="date")
            return float(lon.degrees) % 360.0, float(lat.degrees)
        except _SkyfieldRangeError as exc:  # pragma: no cover - guarded above
            self.ensure_coverage(t)
            raise DE440CoverageError(
                float(t.tdb),
                self._min_jd_tdb,
                self._max_jd_tdb,
                "see DE440 binary",
            ) from exc

    @staticmethod
    def _angular_difference(lon_a: float, lon_b: float) -> float:
        """Signed (a - b) wrapped into (-180, 180] degrees."""
        return (lon_a - lon_b + 180.0) % 360.0 - 180.0

    def _assembly(
        self, t: Time, names: tuple[BodyName, ...]
    ) -> tuple[dict[BodyName, float], dict[BodyName, float], dict[BodyName, float]]:
        """Evaluate lon/lat at t and the finite-difference speed stencil."""
        tdb = float(t.tdb)
        base_jd = float(t.tt)
        # Tiny margin so the stencil never lands beyond the kernel's edge.
        plus_step = min(SPEED_STEP_DAYS, max(0.0, self._max_jd_tdb - tdb - 1e-6))
        minus_step = min(SPEED_STEP_DAYS, max(0.0, tdb - self._min_jd_tdb - 1e-6))
        t_plus = self._ts.tt_jd(base_jd + plus_step) if plus_step > 0.0 else None
        t_minus = self._ts.tt_jd(base_jd - minus_step) if minus_step > 0.0 else None
        lons: dict[BodyName, float] = {}
        lats: dict[BodyName, float] = {}
        lons_plus: dict[BodyName, float] = {}
        lons_minus: dict[BodyName, float] = {}
        for name in names:
            lon, lat = self._ecliptic_lon_lat(name, t)
            lons[name] = lon
            lats[name] = lat
        if t_plus is not None:
            for name in names:
                lons_plus[name], _ = self._ecliptic_lon_lat(name, t_plus)
        if t_minus is not None:
            for name in names:
                lons_minus[name], _ = self._ecliptic_lon_lat(name, t_minus)
        speeds: dict[BodyName, float] = {}
        for name in names:
            lon_plus = lons_plus.get(name)
            lon_minus = lons_minus.get(name)
            if lon_plus is not None and lon_minus is not None:
                speeds[name] = self._angular_difference(lon_plus, lon_minus) / (
                    plus_step + minus_step
                )
            elif lon_plus is not None:
                speeds[name] = (
                    self._angular_difference(lon_plus, lons[name]) / plus_step
                )
            elif lon_minus is not None:
                speeds[name] = (
                    self._angular_difference(lons[name], lon_minus) / minus_step
                )
            else:  # pragma: no cover - impossible for a multi-year kernel
                raise DE440CoverageError(
                    tdb,
                    self._min_jd_tdb,
                    self._max_jd_tdb,
                    "no room for a speed stencil",
                )
        return lons, lats, speeds

    def position(self, name: BodyName, t: Time) -> EclipticPosition:
        """Apparent geocentric ecliptic-of-date position and speed of one body."""
        self._check_body(name)
        ensure_supported_year(int(t.utc.year))
        self.ensure_coverage(t)
        lons, lats, speeds = self._assembly(t, (name,))
        return EclipticPosition(
            name=name,
            longitude=lons[name],
            latitude=lats[name],
            speed=speeds[name],
        )

    def positions(self, t: Time) -> list[EclipticPosition]:
        """All 11 DE440 bodies in canonical order (Chiron is table-backed)."""
        ensure_supported_year(int(t.utc.year))
        self.ensure_coverage(t)
        lons, lats, speeds = self._assembly(t, DE440_BODY_NAMES)
        return [
            EclipticPosition(
                name=name,
                longitude=lons[name],
                latitude=lats[name],
                speed=speeds[name],
            )
            for name in DE440_BODY_NAMES
        ]

    def sun_apparent_radec_many(self, times: Time) -> tuple[np.ndarray, np.ndarray]:
        """Vectorized apparent Sun RA/Dec (true equator of date) for many times.

        Returns ``(ra_deg_array, dec_deg_array)``. Used by the ingress coarse
        scan; validates every instant's supported year and DE440 coverage.
        """
        tdb = np.asarray(times.tdb, dtype=float)
        if tdb.ndim == 0:
            raise ValueError("times must be a Time array")
        if np.any(tdb < self._min_jd_tdb) or np.any(tdb > self._max_jd_tdb):
            idx = int(
                np.flatnonzero((tdb < self._min_jd_tdb) | (tdb > self._max_jd_tdb))[0]
            )
            self.ensure_coverage(self._ts.tt_jd(float(times.tt[idx])))
        years = np.asarray(times.utc.year)
        bad = (years < SUPPORTED_YEAR_MIN) | (years > SUPPORTED_YEAR_MAX)
        if np.any(bad):
            raise YearOutOfRangeError(int(years[int(np.flatnonzero(bad)[0])]))
        apparent = self._earth.at(times).observe(self._targets[BodyName.SUN]).apparent()
        ra_obj, dec_obj, _ = apparent.radec(epoch="date")
        ra_deg = np.asarray(ra_obj.hours, dtype=float) * 15.0 % 360.0
        dec_deg = np.asarray(dec_obj.degrees, dtype=float)
        return ra_deg, dec_deg

    def apparent_radec(self, name: BodyName, t: Time) -> tuple[float, float]:
        """Apparent equatorial RA (degrees) and Dec (degrees) in true equator of date.

        Used by constellation classification, which precesses this of-date
        direction into the B1875 frame (SPEC §3.1 rule).
        """
        self._check_body(name)
        ensure_supported_year(int(t.utc.year))
        self.ensure_coverage(t)
        if name is BodyName.TRUE_NODE:
            node_ecl = self._node_vector_ecliptic(t)
            # True ecliptic of date -> true equator of date.
            node_eq = build_ecliptic_matrix(t).T @ node_ecl
            ra = degrees(atan2(float(node_eq[1]), float(node_eq[0]))) % 360.0
            dec = degrees(asin(max(-1.0, min(1.0, float(node_eq[2])))))
            return ra, dec
        target = self._targets[name]
        apparent = self._earth.at(t).observe(target).apparent()
        ra_obj, dec_obj, _ = apparent.radec(epoch="date")
        return float(ra_obj.hours) * 15.0 % 360.0, float(dec_obj.degrees)
