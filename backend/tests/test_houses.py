"""Self-implemented houses: geometry properties and polar fallback."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from astrolabio.ephemeris import Ephemeris
from astrolabio.houses import compute_houses, house_of_longitude
from astrolabio.model import HouseSystem

WHEN = datetime(2026, 11, 1, 1, 30, tzinfo=UTC)
LAT = 40.7128
LON = -74.006


def _circular_diff(a: float, b: float) -> float:
    return abs(((a - b + 180.0) % 360.0) - 180.0)


def test_asc_mc_and_opposite_cusp_pairs(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(WHEN)
    for system in HouseSystem:
        result = compute_houses(t, LAT, LON, system)
        assert len(result.cusps) == 12
        assert 0.0 <= result.asc < 360.0
        assert 0.0 <= result.mc < 360.0
        assert all(0.0 <= cusp < 360.0 for cusp in result.cusps)
        assert _circular_diff(result.cusps[0], result.asc) < 1e-9
        assert _circular_diff(result.cusps[6], result.asc + 180.0) < 1e-9
        if system is not HouseSystem.EQUAL:
            assert _circular_diff(result.cusps[9], result.mc) < 1e-9
            assert _circular_diff(result.cusps[3], result.mc + 180.0) < 1e-9
        else:
            # Equal: cusps are Asc + n*30 by definition.
            for index, cusp in enumerate(result.cusps):
                assert _circular_diff(cusp, result.asc + index * 30.0) < 1e-9
            assert _circular_diff(result.cusps[9], result.mc) > 1.0
        for index in range(6):
            assert (
                _circular_diff(result.cusps[index], result.cusps[index + 6] + 180.0)
                < 1e-9
            )
        assert result.system is system
        assert not result.used_polar_fallback


def test_house_of_longitude_boundaries_and_wrap(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(WHEN)
    result = compute_houses(t, LAT, LON, HouseSystem.PLACIDUS)
    cusps = result.cusps
    assert house_of_longitude(cusps, cusps[0]) == 1
    assert house_of_longitude(cusps, (cusps[0] - 1e-6) % 360.0) == 12
    assert house_of_longitude(cusps, (cusps[1] - 1e-6) % 360.0) == 1
    assert house_of_longitude(cusps, cusps[1]) == 2
    for index in range(12):
        midpoint = (
            cusps[index] + (cusps[(index + 1) % 12] - cusps[index]) % 360.0 / 2.0
        ) % 360.0
        assert house_of_longitude(cusps, midpoint) == index + 1


def test_equal_house_system_is_convention(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(WHEN)
    equal = compute_houses(t, LAT, LON, HouseSystem.EQUAL)
    placidus = compute_houses(t, LAT, LON, HouseSystem.PLACIDUS)
    assert _circular_diff(equal.asc, placidus.asc) < 1e-9
    assert _circular_diff(equal.mc, placidus.mc) < 1e-9
    assert _circular_diff(equal.cusps[1], placidus.cusps[1]) > 1.0  # cusp 2 differs


def test_placidus_and_koch_polar_fallback(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(WHEN)
    for system in (HouseSystem.PLACIDUS, HouseSystem.KOCH):
        result = compute_houses(t, 78.2232, 15.6267, system)
        assert result.used_polar_fallback
        assert len(result.cusps) == 12
        assert all(0.0 <= cusp < 360.0 for cusp in result.cusps)
    # Other systems remain defined near/inside the polar circle.
    for system in (
        HouseSystem.CAMPANUS,
        HouseSystem.REGIOMONTANUS,
        HouseSystem.EQUAL,
    ):
        result = compute_houses(t, 78.2232, 15.6267, system)
        assert len(result.cusps) == 12
        assert all(0.0 <= cusp < 360.0 for cusp in result.cusps)


@pytest.mark.parametrize(
    ("latitude", "longitude"),
    [
        (-23.5505, -46.6333),
        (51.5074, -0.1278),
        (-33.8688, 151.2093),
        (0.0, 0.0),
        (64.1466, -21.9426),
        (-54.8, -68.3),
    ],
)
def test_all_systems_return_valid_cusps_globally(
    ephemeris: Ephemeris, latitude: float, longitude: float
) -> None:
    t = ephemeris.time_from_datetime(WHEN)
    for system in HouseSystem:
        result = compute_houses(t, latitude, longitude, system)
        assert len(result.cusps) == 12
        assert all(0.0 <= cusp < 360.0 for cusp in result.cusps)
        assert 0.0 <= result.asc < 360.0
        assert 0.0 <= result.mc < 360.0


def test_invalid_house_system_rejected(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(WHEN)
    with pytest.raises(ValueError):
        compute_houses(t, LAT, LON, "whole_sign")
