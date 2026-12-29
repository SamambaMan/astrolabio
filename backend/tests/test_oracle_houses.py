"""Oracle house cusps/Asc/MC vs pyswisseph swe_houses (≤0.5 arcmin, SPEC §4)."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from astrolabio.ephemeris import Ephemeris
from astrolabio.houses import compute_houses
from astrolabio.model import HouseSystem

swe = pytest.importorskip("swisseph")

pytestmark = pytest.mark.oracle

TOLERANCE_ARCSEC = 30.0  # 0.5 arcminute

SYSTEM_CODES = {
    HouseSystem.PLACIDUS: b"P",
    HouseSystem.KOCH: b"K",
    HouseSystem.REGIOMONTANUS: b"R",
    HouseSystem.CAMPANUS: b"C",
    HouseSystem.EQUAL: b"E",
}

CASES = [
    (datetime(2026, 11, 1, 1, 30, tzinfo=UTC), 40.7128, -74.006),
    (datetime(2026, 3, 15, 17, 30, tzinfo=UTC), -23.5505, -46.6333),
    (datetime(2000, 1, 1, 12, 0, tzinfo=UTC), 51.5074, -0.1278),
    (datetime(1990, 5, 20, 0, 0, tzinfo=UTC), -33.8688, 151.2093),
    (datetime(1980, 2, 14, 6, 0, tzinfo=UTC), 64.1466, -21.9426),
    (datetime(2026, 6, 21, 12, 0, tzinfo=UTC), 1.3521, 103.8198),
    (datetime(2026, 6, 21, 12, 0, tzinfo=UTC), 66.0, 25.0),
    (datetime(1900, 1, 1, 0, 0, tzinfo=UTC), 0.0, 0.0),
    (datetime(2100, 9, 23, 6, 0, tzinfo=UTC), -54.8, -68.3),
]


def _diff_arcsec(a: float, b: float) -> float:
    return abs(((a - b + 180.0) % 360.0) - 180.0) * 3600.0


@pytest.mark.parametrize(("when", "latitude", "longitude"), CASES)
def test_houses_match_swisseph_for_all_systems(
    ephemeris: Ephemeris, when: datetime, latitude: float, longitude: float
) -> None:
    t = ephemeris.time_from_datetime(when)
    jd_ut1 = float(t.ut1)
    for system, code in SYSTEM_CODES.items():
        ours = compute_houses(t, latitude, longitude, system)
        try:
            swe_cusps, swe_ascmc = swe.houses(jd_ut1, latitude, longitude, code)
        except Exception as exc:  # pragma: no cover - swisseph polar error
            pytest.skip(f"swisseph houses error for {system.value}: {exc}")
        assert _diff_arcsec(ours.asc, swe_ascmc[0]) <= TOLERANCE_ARCSEC, (
            f"{when} {latitude},{longitude} {system.value} asc"
        )
        assert _diff_arcsec(ours.mc, swe_ascmc[1]) <= TOLERANCE_ARCSEC, (
            f"{when} {latitude},{longitude} {system.value} mc"
        )
        for index in range(12):
            diff = _diff_arcsec(ours.cusps[index], swe_cusps[index])
            assert diff <= TOLERANCE_ARCSEC, (
                f"{when} {latitude},{longitude} {system.value} cusp {index + 1}: "
                f"{diff:.2f} arcsec"
            )
