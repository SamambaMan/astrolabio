"""Vendored Chiron position table and interpolation (SPEC §5, §6.1-11).

Chiron is not present in DE440. The vendored ``chiron.csv`` holds JPL Horizons
geocentric apparent ecliptic-of-date longitude and latitude (quantity 31,
solution JPL#171) at monthly intervals from 1600-01-01 to 2500-12-01 UTC plus
an explicit final instant at 2500-12-31 00:00 UTC (closing the December-2500
gap; SPEC §6.1-11). Row labels are true Julian Dates at 0h UTC.

A not-a-knot cubic spline is fitted to the table on its non-uniform monthly
grid (with longitude unwrapped across the 0/360 seam) and evaluated together
with its analytic derivative (signed °/day speed). Against an independent
Swiss Ephemeris Chiron ephemeris the spline reproduces positions to a few
arcseconds at arbitrary instants between rows.

The table's coverage is enforced strictly: requests outside the first/last
row raise :class:`ChironCoverageError` — positions are never extrapolated.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from functools import lru_cache
from math import isfinite
from pathlib import Path
from typing import Final

import numpy as np

from astrolabio.ephemeris import DEFAULT_DATA_DIR
from astrolabio.model import BodyName, EclipticPosition

#: UTC calendar-year bounds advertised by the contract for Chiron (SPEC §6.1-11).
CHIRON_COVERAGE_MIN_YEAR: Final[int] = 1600
CHIRON_COVERAGE_MAX_YEAR: Final[int] = 2500


class ChironCoverageError(ValueError):
    """Instant lies outside the vendored Chiron table's coverage window."""

    def __init__(self, jd_utc: float, first_jd: float, last_jd: float) -> None:
        self.jd_utc = jd_utc
        self.first_jd = first_jd
        self.last_jd = last_jd
        if isfinite(jd_utc):
            location = f"JD {jd_utc:.5f} (UTC, {jd_to_iso(jd_utc)})"
        else:
            location = f"JD {jd_utc!r} (non-finite)"
        super().__init__(
            f"{location} lies outside the vendored Chiron table coverage "
            f"{jd_to_iso(first_jd)} to {jd_to_iso(last_jd)} UTC; refusing "
            f"to extrapolate"
        )


def jd_to_utc_datetime(jd: float) -> datetime:
    """Convert a UTC Julian Date to a timezone-aware UTC datetime."""
    shifted = jd + 0.5
    z = int(shifted)  # floor for positive JDs in our range
    fraction = shifted - z
    alpha = int((z - 1867216.25) / 36524.25)
    a = z + 1 + alpha - alpha // 4
    b = a + 1524
    c = int((b - 122.1) / 365.25)
    d = int(365.25 * c)
    e = int((b - d) / 30.6001)
    day = b - d - int(30.6001 * e)
    month = e - 1 if e < 14 else e - 13
    year = c - 4716 if month > 2 else c - 4715
    microseconds = round(fraction * 86400.0 * 1_000_000.0)
    return datetime(year, month, day, tzinfo=UTC) + timedelta(microseconds=microseconds)


def jd_to_iso(jd: float) -> str:
    """Format a UTC Julian Date as an ISO-like UTC calendar string (diagnostics)."""
    return jd_to_utc_datetime(jd).strftime("%Y-%m-%d %H:%M:%S")


def _not_a_knot_second_derivatives(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Second derivatives of the not-a-knot cubic spline on nodes ``x``.

    Solves the standard tridiagonal system for the spline moments ``M_i`` on a
    possibly non-uniform grid via the Thomas algorithm. ``x`` must be
    strictly increasing with at least 4 nodes.
    """
    n = len(x)
    if n < 4:
        raise ValueError("cubic spline needs at least 4 nodes")
    xs = [float(value) for value in x]
    ys = [float(value) for value in y]
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]

    # Unknowns are M_1 .. M_{n-2}; M_0 and M_{n-1} are eliminated with the
    # not-a-knot conditions (continuous third derivative at x_1 and x_{n-2}).
    m = n - 2
    sub = [0.0] * m
    diag = [0.0] * m
    sup = [0.0] * m
    rhs = [0.0] * m
    for k in range(m):
        i = k + 1
        lo = h[i - 1]
        di = 2.0 * (h[i - 1] + h[i])
        hi = h[i]
        value = 6.0 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1])
        if i == 1:
            # M_0 = ((h_0 + h_1) M_1 - h_0 M_2) / h_1
            c1 = (h[0] + h[1]) / h[1]
            c2 = -h[0] / h[1]
            di += lo * c1
            hi += lo * c2
        if i == n - 2:
            # M_{n-1} = ((h_{n-2} + h_{n-1}) M_{n-2} - h_{n-1} M_{n-3}) / h_{n-2}
            c_prev = (h[-2] + h[-1]) / h[-2]
            c_prev2 = -h[-1] / h[-2]
            di += hi * c_prev
            lo += hi * c_prev2
        if k > 0:
            sub[k] = lo
        diag[k] = di
        if k < m - 1:
            sup[k] = hi
        rhs[k] = value

    # Thomas algorithm: forward sweep, then back substitution.
    c_prime = [0.0] * m
    d_prime = [0.0] * m
    c_prime[0] = sup[0] / diag[0]
    d_prime[0] = rhs[0] / diag[0]
    for k in range(1, m):
        denominator = diag[k] - sub[k] * c_prime[k - 1]
        c_prime[k] = sup[k] / denominator if k < m - 1 else 0.0
        d_prime[k] = (rhs[k] - sub[k] * d_prime[k - 1]) / denominator

    moments = [0.0] * n
    moments[1 : m + 1] = d_prime
    for k in range(m - 2, -1, -1):
        moments[k + 1] = d_prime[k] - c_prime[k] * moments[k + 2]
    moments[0] = ((h[0] + h[1]) * moments[1] - h[0] * moments[2]) / h[1]
    moments[-1] = ((h[-2] + h[-1]) * moments[-2] - h[-1] * moments[-3]) / h[-2]
    return np.asarray(moments, dtype=np.float64)


def _spline_eval(
    x: np.ndarray,
    y: np.ndarray,
    moments: np.ndarray,
    index: int,
    jd: float,
) -> tuple[float, float]:
    """Evaluate the cubic spline and its derivative (dy/dx) on one interval."""
    x0 = float(x[index])
    x1 = float(x[index + 1])
    y0 = float(y[index])
    y1 = float(y[index + 1])
    m0 = float(moments[index])
    m1 = float(moments[index + 1])
    width = x1 - x0
    a = (x1 - jd) / width
    b = (jd - x0) / width
    a3 = a * a * a
    b3 = b * b * b
    value = a * y0 + b * y1 + ((a3 - a) * m0 + (b3 - b) * m1) * width * width / 6.0
    derivative = (y1 - y0) / width + width / 6.0 * (
        (1.0 - 3.0 * a * a) * m0 + (3.0 * b * b - 1.0) * m1
    )
    return value, derivative


class ChironTable:
    """Monthly geocentric apparent Chiron positions with cubic spline interpolation."""

    def __init__(self, jds: np.ndarray, lon_deg: np.ndarray, beta_deg: np.ndarray):
        if len(jds) < 4:
            raise ValueError(
                "Chiron table needs at least 4 rows for cubic interpolation"
            )
        if not (len(jds) == len(lon_deg) == len(beta_deg)):
            raise ValueError("Chiron table columns must have equal length")
        if not np.all(np.diff(jds) > 0.0):
            raise ValueError("Chiron table JD column must be strictly increasing")
        self._jd = np.ascontiguousarray(jds, dtype=np.float64)
        # Unwrap longitude so interpolation is continuous across the 0/360 seam.
        unwrapped = np.degrees(np.unwrap(np.radians(lon_deg)))
        self._lon_unwrapped = np.ascontiguousarray(unwrapped, dtype=np.float64)
        self._beta = np.ascontiguousarray(beta_deg, dtype=np.float64)
        self._lon_moments = _not_a_knot_second_derivatives(
            self._jd, self._lon_unwrapped
        )
        self._beta_moments = _not_a_knot_second_derivatives(self._jd, self._beta)

    @classmethod
    def from_file(cls, path: Path | str) -> ChironTable:
        """Load ``chiron.csv`` (comment lines start with ``#``)."""
        jds: list[float] = []
        lons: list[float] = []
        betas: list[float] = []
        for raw_line in Path(path).read_text(encoding="ascii").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            fields = line.split(",")
            if len(fields) != 3:
                raise ValueError(f"malformed Chiron row: {raw_line!r}")
            jds.append(float(fields[0]))
            lons.append(float(fields[1]) % 360.0)
            betas.append(float(fields[2]))
        return cls(
            np.asarray(jds, dtype=np.float64),
            np.asarray(lons, dtype=np.float64),
            np.asarray(betas, dtype=np.float64),
        )

    # ------------------------------------------------------------ coverage

    @property
    def first_jd_utc(self) -> float:
        """True UTC JD of the first table row (1600-01-01 00:00 UTC)."""
        return float(self._jd[0])

    @property
    def last_jd_utc(self) -> float:
        """True UTC JD of the last table row (2500-12-31 00:00 UTC)."""
        return float(self._jd[-1])

    @property
    def row_count(self) -> int:
        return len(self._jd)

    @property
    def first_instant_utc(self) -> datetime:
        """Coverage start as an exact UTC datetime (1600-01-01 00:00 UTC)."""
        return jd_to_utc_datetime(self.first_jd_utc)

    @property
    def last_instant_utc(self) -> datetime:
        """Coverage end as an exact UTC datetime (2500-12-31 00:00 UTC)."""
        return jd_to_utc_datetime(self.last_jd_utc)

    def is_in_coverage(self, jd_utc: float) -> bool:
        """True iff ``jd_utc`` lies within the table's closed JD interval."""
        return self.first_jd_utc <= jd_utc <= self.last_jd_utc

    def ensure_in_coverage(self, jd_utc: float) -> None:
        """Raise :class:`ChironCoverageError` outside the table's JD interval."""
        if not isfinite(jd_utc) or not self.is_in_coverage(jd_utc):
            raise ChironCoverageError(jd_utc, self.first_jd_utc, self.last_jd_utc)

    def is_in_coverage_datetime(self, dt: datetime) -> bool:
        """Exact instant coverage check for a timezone-aware datetime.

        Avoids float-JD rounding (a 1 microsecond instant past the bound can
        round to the boundary JD at year 2500's magnitude).
        """
        if dt.tzinfo is None or dt.utcoffset() is None:
            raise ValueError("datetime must be timezone-aware")
        instant = dt.astimezone(UTC)
        return self.first_instant_utc <= instant <= self.last_instant_utc

    # --------------------------------------------------------- interpolation

    def position(self, jd_utc: float) -> EclipticPosition:
        """Interpolated apparent position and speed of Chiron at ``jd_utc``.

        Raises :class:`ChironCoverageError` outside table coverage. Never
        extrapolates.
        """
        self.ensure_in_coverage(jd_utc)
        # Clamp index for the right endpoint so the final interval is used
        # (the spline reproduces the tabulated node values exactly).
        index = int(np.searchsorted(self._jd, jd_utc, side="right")) - 1
        index = max(0, min(index, len(self._jd) - 2))
        lon_unwrapped, speed = _spline_eval(
            self._jd, self._lon_unwrapped, self._lon_moments, index, jd_utc
        )
        beta, _ = _spline_eval(self._jd, self._beta, self._beta_moments, index, jd_utc)
        return EclipticPosition(
            name=BodyName.CHIRON,
            longitude=lon_unwrapped % 360.0,
            latitude=beta,
            speed=speed,
        )


@lru_cache(maxsize=4)
def _table_for_path(path: str) -> ChironTable:
    return ChironTable.from_file(path)


def load_chiron_table(data_dir: Path | str | None = None) -> ChironTable:
    """Load (and cache) the vendored Chiron table."""
    base = Path(data_dir) if data_dir is not None else DEFAULT_DATA_DIR
    return _table_for_path(str(base / "chiron.csv"))
