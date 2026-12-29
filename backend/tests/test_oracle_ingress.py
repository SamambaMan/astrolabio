"""Oracle ingress accuracy vs Swiss Ephemeris (SWIEPH .se1 files).

All 13 constellations across years {1600, 1900, 2000, 2026, 2050, 2100, 2600}
(SPEC §4 test matrix). The oracle downloads the swisseph planetary .se1 files
at test time (never shipped); if they cannot be obtained the test skips.
"""

from __future__ import annotations

import pytest

from astrolabio.boundaries import BoundaryCatalog
from astrolabio.ephemeris import Ephemeris
from astrolabio.ingresses import IngressCalculator
from astrolabio.model import EclipticConstellation

swe = pytest.importorskip("swisseph")

pytestmark = pytest.mark.oracle

ORACLE_YEARS = [1600, 1900, 2000, 2026, 2050, 2100, 2600]
INGRESS_TOLERANCE_SECONDS = 60.0
LONGITUDE_TOLERANCE_ARCSEC = 1.0


def _swe_sun_classification(
    jd_ut: float, catalog: BoundaryCatalog, ephemeris: Ephemeris
) -> EclipticConstellation:
    values, _flag = swe.calc_ut(jd_ut, swe.SUN, swe.FLG_SWIEPH | swe.FLG_EQUATORIAL)
    ra_deg = values[0] % 360.0
    dec_deg = values[1]
    # Swiss Ephemeris treats its input as UT; convert to the same TT instant.
    t = ephemeris.timescale.tt_jd(jd_ut + float(swe.deltat(jd_ut)))
    name = catalog.classify_of_date(ra_deg, dec_deg, t)
    return EclipticConstellation(name.value)


def _swe_ingresses_for_year(
    year: int, catalog: BoundaryCatalog, ephemeris: Ephemeris
) -> dict[EclipticConstellation, float]:
    start = float(swe.julday(year, 1, 1, 0.0))
    end = (
        float(swe.julday(year + 1, 1, 1, 0.0))
        if year < 2649
        else float(swe.julday(year, 12, 31, 23.999))
    )
    step = 0.25  # 6 hours in days
    count = int((end - start) / step)
    times = [start + index * step for index in range(count + 1)]
    if times[-1] < end:
        times.append(end)
    previous = _swe_sun_classification(times[0], catalog, ephemeris)
    transitions: list[tuple[float, float, EclipticConstellation]] = []
    for index in range(1, len(times)):
        current = _swe_sun_classification(times[index], catalog, ephemeris)
        if current != previous:
            transitions.append((times[index - 1], times[index], current))
        previous = current
    roots: dict[EclipticConstellation, float] = {}
    for lo, hi, entered in transitions:
        before = _swe_sun_classification(lo, catalog, ephemeris)
        for _ in range(40):
            if (hi - lo) * 86400.0 <= 0.5:
                break
            mid = 0.5 * (lo + hi)
            if _swe_sun_classification(mid, catalog, ephemeris) == before:
                lo = mid
            else:
                hi = mid
        root_jd = 0.5 * (lo + hi)
        roots[entered] = root_jd
    return roots


@pytest.mark.parametrize("year", ORACLE_YEARS)
def test_sun_ingresses_match_swisseph(
    swe_ephe_path: str,
    ingress_calculator: IngressCalculator,
    catalog: BoundaryCatalog,
    ephemeris: Ephemeris,
    year: int,
) -> None:
    del swe_ephe_path
    ours = ingress_calculator.for_year(year)
    oracle = _swe_ingresses_for_year(year, catalog, ephemeris)
    assert len(ours.events) == 13
    assert set(oracle) == set(EclipticConstellation)
    worst_seconds = 0.0
    worst_longitude_arcsec = 0.0
    for event in ours.events:
        oracle_jd_ut = oracle[event.constellation]
        # Compare physical instants on the TT scale: the two implementations
        # use different Delta-T models, which only shifts UTC labels (SPEC §3.2
        # mandates Skyfield's Delta-T model for UTC conversions).
        oracle_jd_tt = oracle_jd_ut + float(swe.deltat(oracle_jd_ut))
        delta_seconds = abs(event.jd_tt - oracle_jd_tt) * 86400.0
        worst_seconds = max(worst_seconds, delta_seconds)
        assert delta_seconds <= INGRESS_TOLERANCE_SECONDS, (
            f"{event.constellation.value} {year}: {delta_seconds:.1f}s"
        )
        # Longitude at our ingress instant (same TT) vs swisseph of date.
        swe_jd_ut = event.jd_tt - float(swe.deltat(event.jd_tt))
        values, _flag = swe.calc_ut(swe_jd_ut, swe.SUN, swe.FLG_SWIEPH)
        diff_arcsec = (
            abs(((event.longitude - values[0] + 180.0) % 360.0) - 180.0) * 3600.0
        )
        worst_longitude_arcsec = max(worst_longitude_arcsec, diff_arcsec)
        assert diff_arcsec <= LONGITUDE_TOLERANCE_ARCSEC, (
            f"{event.constellation.value} {year}: {diff_arcsec:.2f} arcsec"
        )
    assert worst_seconds <= INGRESS_TOLERANCE_SECONDS
    assert worst_longitude_arcsec <= LONGITUDE_TOLERANCE_ARCSEC


def test_oracle_swe_file_active_for_1600_and_2600(swe_ephe_path: str) -> None:
    del swe_ephe_path
    for year in (1600, 2600):
        jd = float(swe.julday(year, 6, 1, 0.0))
        _values, flag = swe.calc_ut(jd, swe.SUN, swe.FLG_SWIEPH)
        assert flag & swe.FLG_SWIEPH
