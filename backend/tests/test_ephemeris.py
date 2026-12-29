"""Ephemeris wrapper tests (non-oracle): API, time handling, ranges, sanity."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone
from math import isfinite

import pytest

from astrolabio.ephemeris import (
    SUPPORTED_YEAR_MAX,
    SUPPORTED_YEAR_MIN,
    DE440CoverageError,
    Ephemeris,
    YearOutOfRangeError,
    ensure_supported_year,
    julian_date_from_utc,
)
from astrolabio.model import DE440_BODY_NAMES, BodyName, EclipticPosition

MARCH_2026 = datetime(2026, 3, 15, 17, 30, tzinfo=UTC)


def test_position_returns_ecliptic_position_with_apparent_2026_values(
    ephemeris: Ephemeris,
) -> None:
    t = ephemeris.time_from_datetime(MARCH_2026)
    sun = ephemeris.position(BodyName.SUN, t)
    assert isinstance(sun, EclipticPosition)
    assert sun.name is BodyName.SUN
    assert sun.longitude == pytest.approx(355.136660, abs=1e-4)
    assert sun.latitude == pytest.approx(-0.000084, abs=1e-4)
    assert sun.speed == pytest.approx(0.99664, abs=1e-3)
    assert not sun.retrograde


def test_positions_returns_all_eleven_in_canonical_order(
    ephemeris: Ephemeris,
) -> None:
    t = ephemeris.time_from_datetime(MARCH_2026)
    positions = ephemeris.positions(t)
    assert [p.name for p in positions] == list(DE440_BODY_NAMES)
    assert BodyName.CHIRON not in [p.name for p in positions]
    for position in positions:
        assert 0.0 <= position.longitude < 360.0
        assert -90.0 <= position.latitude <= 90.0
        assert isfinite(position.speed)


def test_known_values_at_2026_03_15(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(MARCH_2026)
    moon = ephemeris.position(BodyName.MOON, t)
    assert moon.longitude == pytest.approx(313.838053, abs=1e-4)
    assert moon.latitude == pytest.approx(-2.240180, abs=1e-4)
    assert moon.speed == pytest.approx(12.817385, abs=1e-3)

    mercury = ephemeris.position(BodyName.MERCURY, t)
    assert mercury.speed == pytest.approx(-0.528817, abs=1e-3)
    assert mercury.retrograde

    node = ephemeris.position(BodyName.TRUE_NODE, t)
    assert node.longitude == pytest.approx(338.958405, abs=1e-3)
    assert node.latitude == 0.0
    assert node.speed == pytest.approx(0.020561, abs=1e-3)


def test_speed_matches_central_difference_of_apparent_longitude(
    ephemeris: Ephemeris,
) -> None:
    t = ephemeris.time_from_datetime(MARCH_2026)
    h = 0.1
    t_plus = ephemeris.timescale.tt_jd(ephemeris.jd_tt(t) + h)
    t_minus = ephemeris.timescale.tt_jd(ephemeris.jd_tt(t) - h)
    for body in (BodyName.SUN, BodyName.MOON, BodyName.MERCURY, BodyName.PLUTO):
        speed = ephemeris.position(body, t).speed
        lon_plus = ephemeris.position(body, t_plus).longitude
        lon_minus = ephemeris.position(body, t_minus).longitude
        diff = (lon_plus - lon_minus + 180.0) % 360.0 - 180.0
        expected = diff / (2.0 * h)
        assert speed == pytest.approx(expected, abs=1e-3)


def test_retrograde_flags_and_speed_signs(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(MARCH_2026)
    mercury = ephemeris.position(BodyName.MERCURY, t)
    assert mercury.speed < 0.0 and mercury.retrograde
    for body in (
        BodyName.SUN,
        BodyName.MOON,
        BodyName.VENUS,
        BodyName.MARS,
        BodyName.JUPITER,
        BodyName.SATURN,
    ):
        position = ephemeris.position(body, t)
        assert position.speed > 0.0
        assert not position.retrograde


def test_sun_reaches_zero_longitude_at_published_2026_march_equinox(
    ephemeris: Ephemeris,
) -> None:
    # Published 2026 March equinox: 2026-03-20 14:46 UTC.
    t = ephemeris.time_from_datetime(datetime(2026, 3, 20, 14, 46, tzinfo=UTC))
    sun = ephemeris.position(BodyName.SUN, t)
    offset = (sun.longitude + 180.0) % 360.0 - 180.0
    assert abs(offset) < 0.001  # degrees (few arcseconds)


def test_delta_t_and_tt_julian_day(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(datetime(2000, 1, 1, 12, tzinfo=UTC))
    assert ephemeris.delta_t(t) == pytest.approx(63.83, abs=0.5)
    # 2000-01-01 12:00 UTC -> TT is 64.184 s ahead (32.184 s + 32 leap s).
    tt_offset_seconds = (ephemeris.jd_tt(t) - 2451545.0) * 86400.0
    assert tt_offset_seconds == pytest.approx(64.184, abs=1e-3)
    t2026 = ephemeris.time_from_datetime(MARCH_2026)
    assert ephemeris.delta_t(t2026) == pytest.approx(69.13, abs=0.5)
    assert 65.0 < ephemeris.delta_t(t2026) < 75.0


def test_julian_date_from_utc_standard_convention() -> None:
    assert julian_date_from_utc(datetime(2000, 1, 1, 12, tzinfo=UTC)) == pytest.approx(
        2451545.0, abs=1e-9
    )
    assert julian_date_from_utc(datetime(2000, 1, 1, 0, tzinfo=UTC)) == pytest.approx(
        2451544.5, abs=1e-9
    )
    assert julian_date_from_utc(datetime(1600, 1, 1, 0, tzinfo=UTC)) == pytest.approx(
        2305447.5, abs=1e-9
    )
    assert julian_date_from_utc(datetime(2500, 12, 1, 0, tzinfo=UTC)) == pytest.approx(
        2634500.5, abs=1e-9
    )
    with pytest.raises(ValueError, match="timezone"):
        julian_date_from_utc(datetime(2000, 1, 1))


def test_jd_utc_round_trips_time(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(MARCH_2026)
    assert ephemeris.jd_utc(t) == pytest.approx(
        julian_date_from_utc(MARCH_2026), abs=1e-9
    )
    assert t.utc_datetime() == MARCH_2026


def test_naive_datetime_is_rejected(ephemeris: Ephemeris) -> None:
    with pytest.raises(ValueError, match="timezone-aware"):
        ephemeris.time_from_datetime(datetime(2026, 3, 15, 17, 30))


def test_supported_year_bounds() -> None:
    assert SUPPORTED_YEAR_MIN == 1550
    assert SUPPORTED_YEAR_MAX == 2649
    ensure_supported_year(1550)
    ensure_supported_year(2649)
    for bad in (1549, 2650, 2651):
        with pytest.raises(YearOutOfRangeError) as excinfo:
            ensure_supported_year(bad)
        assert excinfo.value.year == bad
        assert excinfo.value.min_year == 1550
        assert excinfo.value.max_year == 2649


def test_year_out_of_range_errors_from_time_construction(ephemeris: Ephemeris) -> None:
    for bad in (
        datetime(1549, 12, 31, 23, 59, tzinfo=UTC),
        datetime(2650, 1, 1, 0, 0, tzinfo=UTC),
        datetime(2651, 1, 1, 0, 0, tzinfo=UTC),
    ):
        with pytest.raises(YearOutOfRangeError, match="outside the supported range"):
            ephemeris.time_from_datetime(bad)


def test_supported_endpoints_are_accepted(ephemeris: Ephemeris) -> None:
    for good in (
        datetime(1550, 1, 1, 0, 0, tzinfo=UTC),
        datetime(2649, 12, 31, 23, 59, 59, tzinfo=UTC),
    ):
        t = ephemeris.time_from_datetime(good)
        assert ephemeris.position(BodyName.SUN, t).longitude >= 0.0


def test_year_2649_cap_and_de440_kernel_edge_secondary_guard(
    ephemeris: Ephemeris,
) -> None:
    """Supported years end at 2649; the DE440 edge (2650-01-25) is a backstop."""
    min_jd, max_jd = ephemeris.coverage_span_tdb
    assert min_jd < 2287185.0
    assert 2688900.0 < max_jd < 2689000.0
    # Year 2650+ is rejected by the supported-year rule first.
    with pytest.raises(YearOutOfRangeError) as excinfo:
        ephemeris.time_from_datetime(datetime(2650, 1, 1, tzinfo=UTC))
    assert excinfo.value.max_year == 2649
    with pytest.raises(YearOutOfRangeError):
        ephemeris.time_from_tt_jd(2688976.5 + 1.0)
    # Direct evaluation beyond the kernel edge hits the secondary coverage guard.
    beyond_kernel = ephemeris.timescale.tdb_jd(max_jd + 1.0)
    with pytest.raises(DE440CoverageError, match="outside the vendored DE440"):
        ephemeris.ensure_coverage(beyond_kernel)


def test_time_from_tt_jd_checks_year_and_coverage(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_tt_jd(2461115.0)
    assert t.utc.year == 2026
    with pytest.raises(YearOutOfRangeError):
        ephemeris.time_from_tt_jd(2285000.0)  # year 1549
    with pytest.raises(YearOutOfRangeError):
        ephemeris.time_from_tt_jd(2688976.5 + 1.0)  # year 2650
    with pytest.raises(YearOutOfRangeError):
        ephemeris.time_from_tt_jd(2690000.0)  # year 2652


def test_equatorial_direction_sanity_for_bodies_and_node(
    ephemeris: Ephemeris,
) -> None:
    t = ephemeris.time_from_datetime(MARCH_2026)
    for body in (
        BodyName.SUN,
        BodyName.MOON,
        BodyName.MARS,
        BodyName.TRUE_NODE,
    ):
        ra, dec = ephemeris.apparent_radec(body, t)
        assert 0.0 <= ra < 360.0
        assert -90.0 <= dec <= 90.0
    # The node lies on the ecliptic, so its declination cannot exceed obliquity.
    _, node_dec = ephemeris.apparent_radec(BodyName.TRUE_NODE, t)
    assert abs(node_dec) <= 24.0
    sun_ra, sun_dec = ephemeris.apparent_radec(BodyName.SUN, t)
    assert sun_ra == pytest.approx(355.536281, abs=1e-3)
    assert sun_dec == pytest.approx(-1.932577, abs=1e-3)


def test_chiron_must_be_requested_from_its_table(ephemeris: Ephemeris) -> None:
    t = ephemeris.time_from_datetime(MARCH_2026)
    with pytest.raises(ValueError, match="ChironTable"):
        ephemeris.position(BodyName.CHIRON, t)
    with pytest.raises(ValueError, match="ChironTable"):
        ephemeris.apparent_radec(BodyName.CHIRON, t)


def test_time_from_datetime_normalizes_offset_to_utc(ephemeris: Ephemeris) -> None:
    brt = timezone(timedelta(hours=-3))
    local = datetime(2026, 3, 15, 14, 30, tzinfo=brt)
    t = ephemeris.time_from_datetime(local)
    assert t.utc_datetime() == datetime(2026, 3, 15, 17, 30, tzinfo=UTC)
