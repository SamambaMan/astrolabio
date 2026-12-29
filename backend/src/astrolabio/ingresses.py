"""Sun ingresses and durations (SPEC §3.4).

For each supported UTC year, the Sun crosses the 13 ecliptic constellation
boundaries once. A coarse 6-hour scan over the year (vectorized) brackets each
classification transition; the crossing instant is then refined to better than
0.5 s TT with bisection on a smooth scalar — the signed angular distance to
the specific rectilinear B1875 boundary edge crossed (identified from the
coarse bracket). If no unique edge can be identified, refinement falls back to
bisection on the classification side, still terminating at the same tolerance.

Durations run to the chronologically next ingress. At the top of the supported
range the next crossing would fall in the following calendar year (beyond the
supported range), so its duration fields are ``None`` — never extrapolated.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from math import cos, radians
from typing import Final

from skyfield.timelib import Time

from astrolabio.boundaries import (
    BoundaryCatalog,
    BoundaryEdge,
    ecliptic_of_date_to_b1875,
    radec_of_date_to_b1875_many,
)
from astrolabio.ephemeris import (
    SUPPORTED_YEAR_MAX,
    Ephemeris,
    ensure_supported_year,
)
from astrolabio.model import BodyName, EclipticConstellation

#: Coarse scan step used to bracket classification transitions.
SCAN_STEP: Final[timedelta] = timedelta(hours=6)

#: Refinement stops when the TT bracket is narrower than this (SPEC §3.4).
BRACKET_TOLERANCE_SECONDS_TT: Final[float] = 0.5

#: Maximum iterations for the bisection refinements (6 h / 2^17 < 0.17 s).
_MAX_REFINE_ITERATIONS: Final[int] = 64


@dataclass(frozen=True)
class IngressEvent:
    """One Sun ingress into an ecliptic constellation."""

    constellation: EclipticConstellation
    utc_datetime: datetime
    jd_tt: float
    delta_t: float
    longitude: float


@dataclass(frozen=True)
class YearIngress:
    """The 13 chronological Sun ingresses of one UTC year and their durations."""

    year: int
    events: tuple[IngressEvent, ...]
    durations_seconds: tuple[float | None, ...]


class IngressCalculator:
    """Computes and caches per-year Sun ingress tables."""

    def __init__(self, ephemeris: Ephemeris, catalog: BoundaryCatalog) -> None:
        self._ephemeris = ephemeris
        self._catalog = catalog
        self._events_cache: dict[int, tuple[IngressEvent, ...]] = {}
        self._year_cache: dict[int, YearIngress] = {}

    # --------------------------------------------------------------- public

    def for_year(self, year: int) -> YearIngress:
        """Return the ingress table and durations for UTC ``year`` (1550..2649)."""
        ensure_supported_year(year)
        cached = self._year_cache.get(year)
        if cached is not None:
            return cached
        events = self._events_for_year(year)
        durations: list[float | None] = []
        for index, event in enumerate(events):
            if index + 1 < len(events):
                next_event = events[index + 1]
                durations.append((next_event.jd_tt - event.jd_tt) * 86400.0)
            elif year < SUPPORTED_YEAR_MAX:
                next_event = self._events_for_year(year + 1)[0]
                durations.append((next_event.jd_tt - event.jd_tt) * 86400.0)
            else:
                durations.append(None)
        result = YearIngress(
            year=year,
            events=events,
            durations_seconds=tuple(durations),
        )
        self._year_cache[year] = result
        return result

    # -------------------------------------------------------------- helpers

    def _as_ecliptic(self, name: object) -> EclipticConstellation:
        value = getattr(name, "value", name)
        try:
            return EclipticConstellation(str(value))
        except ValueError as exc:  # pragma: no cover - ecliptic always in the 13
            raise RuntimeError(
                f"Sun classified outside the 13 ecliptic constellations: {name}"
            ) from exc

    def _b1875_position(self, t: Time) -> tuple[float, float]:
        lon, lat = self._ephemeris.ecliptic_lon_lat(BodyName.SUN, t)
        ra_hours, dec = ecliptic_of_date_to_b1875(lon, lat, t)
        return ra_hours * 15.0, dec

    def _scan_transitions(
        self, year: int
    ) -> list[tuple[Time, Time, EclipticConstellation]]:
        start = datetime(year, 1, 1, tzinfo=UTC)
        if year == SUPPORTED_YEAR_MAX:
            end = datetime(year, 12, 31, 23, 59, 59, tzinfo=UTC)
        else:
            end = datetime(year + 1, 1, 1, tzinfo=UTC)

        moments: list[datetime] = []
        current = start
        while current < end:
            moments.append(current)
            current += SCAN_STEP
        if not moments or moments[-1] != end:
            moments.append(end)

        times = self._ephemeris.timescale.from_datetimes(moments)
        ra_deg, dec_deg = self._ephemeris.sun_apparent_radec_many(times)
        ra_hours, dec_b1875 = radec_of_date_to_b1875_many(ra_deg, dec_deg, times)
        classes = [
            self._as_ecliptic(
                self._catalog.classify_b1875(float(ra_hours[i]), float(dec_b1875[i]))
            )
            for i in range(len(moments))
        ]

        ts = self._ephemeris.timescale
        transitions: list[tuple[Time, Time, EclipticConstellation]] = []
        previous = classes[0]
        for index in range(1, len(moments)):
            current_class = classes[index]
            if current_class != previous:
                t_lo = ts.tt_jd(float(times.tt[index - 1]))
                t_hi = ts.tt_jd(float(times.tt[index]))
                transitions.append((t_lo, t_hi, current_class))
            previous = current_class
        return transitions

    def _signed_distance(self, jd_tt: float, edge: BoundaryEdge) -> float:
        t = self._ephemeris.timescale.tt_jd(jd_tt)
        ra_deg, dec_b = self._b1875_position(t)
        if edge.kind == "dec":
            return dec_b - edge.coordinate_deg
        diff = ((ra_deg - edge.coordinate_deg + 180.0) % 360.0) - 180.0
        return diff * cos(radians(dec_b))

    def _refine_with_scalar(
        self, t_lo: Time, t_hi: Time, edge: BoundaryEdge
    ) -> float | None:
        lo = float(t_lo.tt)
        hi = float(t_hi.tt)
        f_lo = self._signed_distance(lo, edge)
        f_hi = self._signed_distance(hi, edge)
        if f_lo == 0.0:
            return lo
        if f_hi == 0.0:
            return hi
        if (f_lo < 0.0) == (f_hi < 0.0):
            return None  # edge does not separate the bracket; use fallback
        for _ in range(_MAX_REFINE_ITERATIONS):
            if (hi - lo) * 86400.0 <= BRACKET_TOLERANCE_SECONDS_TT:
                break
            mid = 0.5 * (lo + hi)
            f_mid = self._signed_distance(mid, edge)
            if (f_lo < 0.0) == (f_mid < 0.0):
                lo = mid
                f_lo = f_mid
            else:
                hi = mid
        return 0.5 * (lo + hi)

    def _refine_with_classification(self, t_lo: Time, t_hi: Time) -> float:
        lo = float(t_lo.tt)
        hi = float(t_hi.tt)
        before = self._sun_classification_at_jd(lo)
        for _ in range(_MAX_REFINE_ITERATIONS):
            if (hi - lo) * 86400.0 <= BRACKET_TOLERANCE_SECONDS_TT:
                break
            mid = 0.5 * (lo + hi)
            if self._sun_classification_at_jd(mid) == before:
                lo = mid
            else:
                hi = mid
        return 0.5 * (lo + hi)

    def _sun_classification_at_jd(self, jd_tt: float) -> EclipticConstellation:
        t = self._ephemeris.timescale.tt_jd(jd_tt)
        ra_deg, dec_b = self._b1875_position(t)
        return self._as_ecliptic(self._catalog.classify_b1875(ra_deg / 15.0, dec_b))

    def _refine(self, t_lo: Time, t_hi: Time) -> float:
        ra0, dec0 = self._b1875_position(t_lo)
        ra1, dec1 = self._b1875_position(t_hi)
        edge = self._catalog.find_crossed_edge(ra0, dec0, ra1, dec1)
        if edge is not None:
            root = self._refine_with_scalar(t_lo, t_hi, edge)
            if root is not None:
                return root
        return self._refine_with_classification(t_lo, t_hi)

    # --------------------------------------------------------------- compute

    def _events_for_year(self, year: int) -> tuple[IngressEvent, ...]:
        cached = self._events_cache.get(year)
        if cached is not None:
            return cached
        transitions = self._scan_transitions(year)
        events: list[IngressEvent] = []
        for t_lo, t_hi, entered in transitions:
            root_jd_tt = self._refine(t_lo, t_hi)
            t_root = self._ephemeris.timescale.tt_jd(root_jd_tt)
            utc_dt = t_root.utc_datetime()
            if utc_dt.year != year:
                continue
            lon, _lat = self._ephemeris.ecliptic_lon_lat(BodyName.SUN, t_root)
            events.append(
                IngressEvent(
                    constellation=entered,
                    utc_datetime=utc_dt,
                    jd_tt=float(t_root.tt),
                    delta_t=self._ephemeris.delta_t(t_root),
                    longitude=lon,
                )
            )
        events.sort(key=lambda event: event.jd_tt)
        if len(events) != 13:
            raise RuntimeError(
                f"expected 13 Sun ingresses in {year}, found {len(events)}"
            )
        found = {event.constellation for event in events}
        if found != set(EclipticConstellation):
            raise RuntimeError(
                f"Sun ingress constellations in {year} do not cover the 13: {found}"
            )
        result = tuple(events)
        self._events_cache[year] = result
        return result


def format_duration_hms(seconds: float) -> str:
    """Format a duration as '<d>d HH:MM:SS' (contract pattern, HH 00..23)."""
    total = max(0, round(seconds))
    days, remainder = divmod(total, 86400)
    hours, remainder = divmod(remainder, 3600)
    minutes, secs = divmod(remainder, 60)
    return f"{days}d {hours:02d}:{minutes:02d}:{secs:02d}"
