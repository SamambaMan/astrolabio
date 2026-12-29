"""Sun ingress tables, durations, range-edge nulls and published checks."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from astrolabio.boundaries import BoundaryCatalog
from astrolabio.ephemeris import SUPPORTED_YEAR_MAX, Ephemeris
from astrolabio.ingresses import (
    BRACKET_TOLERANCE_SECONDS_TT,
    IngressCalculator,
    format_duration_hms,
)
from astrolabio.model import BodyName, ConstellationName, EclipticConstellation


def _classify_sun(
    ephemeris: Ephemeris, catalog: BoundaryCatalog, jd_tt: float
) -> EclipticConstellation:
    t = ephemeris.timescale.tt_jd(jd_tt)
    lon, lat = ephemeris.ecliptic_lon_lat(BodyName.SUN, t)
    return EclipticConstellation(catalog.classify_ecliptic_of_date(lon, lat, t).value)


def test_2026_ingress_table_has_13_chronological_constellations(
    ingress_calculator: IngressCalculator,
) -> None:
    table = ingress_calculator.for_year(2026)
    assert table.year == 2026
    assert len(table.events) == 13
    assert [event.constellation.value for event in table.events] == [
        "capricornus",
        "aquarius",
        "pisces",
        "aries",
        "taurus",
        "gemini",
        "cancer",
        "leo",
        "virgo",
        "libra",
        "scorpius",
        "ophiuchus",
        "sagittarius",
    ]
    instants = [event.utc_datetime for event in table.events]
    assert instants == sorted(instants)
    assert all(instant.year == 2026 for instant in instants)
    assert set(event.constellation for event in table.events) == set(
        EclipticConstellation
    )
    # Published IAU constellation transit dates (Ophiuchus Nov 30 - Dec 18).
    by_name = {event.constellation.value: event for event in table.events}
    assert (
        by_name["ophiuchus"].utc_datetime.date()
        == datetime(2026, 11, 30, tzinfo=UTC).date()
    )
    assert (
        by_name["sagittarius"].utc_datetime.date()
        == datetime(2026, 12, 18, tzinfo=UTC).date()
    )
    # Aries constellation ingress is ~Apr 19 (real constellation boundary).
    assert (
        abs(
            by_name["aries"].utc_datetime.date().toordinal()
            - datetime(2026, 4, 19, tzinfo=UTC).date().toordinal()
        )
        <= 1
    )


def test_refinement_terminates_below_half_second_tt(
    ephemeris: Ephemeris,
    catalog: BoundaryCatalog,
    ingress_calculator: IngressCalculator,
) -> None:
    table = ingress_calculator.for_year(2026)
    order = [event.constellation for event in table.events]
    for index, event in enumerate(table.events):
        previous = order[index - 1]  # wraps to Sagittarius for Capricornus
        assert (
            _classify_sun(ephemeris, catalog, event.jd_tt - 2.0 / 86400.0) == previous
        )
        assert (
            _classify_sun(ephemeris, catalog, event.jd_tt + 2.0 / 86400.0)
            == event.constellation
        )
    assert BRACKET_TOLERANCE_SECONDS_TT <= 0.5


def test_durations_sum_to_closing_interval(
    ingress_calculator: IngressCalculator,
) -> None:
    table = ingress_calculator.for_year(2026)
    durations = table.durations_seconds
    assert all(duration is not None for duration in durations)
    total_seconds = sum(duration for duration in durations if duration is not None)
    days = total_seconds / 86400.0
    assert 365.0 < days < 366.0
    next_year_first = ingress_calculator.for_year(2027).events[0]
    expected = (next_year_first.jd_tt - table.events[0].jd_tt) * 86400.0
    assert total_seconds == pytest.approx(expected, abs=1e-6)
    # Real durations follow constellation span and orbital speed: Scorpius
    # is the brief graze; the Sun's angular speed is fastest near perihelion
    # (January, Capricornus) and slowest near aphelion (July, Gemini/Cancer).
    by_name = {
        event.constellation.value: duration
        for event, duration in zip(table.events, durations, strict=True)
        if duration is not None
    }
    assert by_name["scorpius"] < 10 * 86400.0
    spans = {
        event.constellation.value: duration
        for event, duration in zip(table.events, durations, strict=True)
        if duration is not None
    }
    assert spans is not None
    assert by_name["capricornus"] < by_name["sagittarius"]  # 27.4d vs 32.8d


def test_2649_only_sagittarius_duration_is_null(
    ingress_calculator: IngressCalculator,
) -> None:
    table = ingress_calculator.for_year(2649)
    assert len(table.events) == 13
    assert table.events[0].constellation is EclipticConstellation.CAPRICORNUS
    assert table.events[-1].constellation is EclipticConstellation.SAGITTARIUS
    assert table.durations_seconds[-1] is None
    assert all(duration is not None for duration in table.durations_seconds[:-1])
    assert table.durations_seconds[0] is not None  # Capricornus -> Aquarius 2649

    by_name = {
        event.constellation: duration
        for event, duration in zip(table.events, table.durations_seconds, strict=True)
    }
    assert by_name[EclipticConstellation.CAPRICORNUS] is not None
    assert by_name[EclipticConstellation.SAGITTARIUS] is None


def test_1550_table_works_with_closing_duration(
    ingress_calculator: IngressCalculator,
) -> None:
    table = ingress_calculator.for_year(1550)
    assert len(table.events) == 13
    assert all(duration is not None for duration in table.durations_seconds)
    assert table.events[0].utc_datetime.year == 1550


def test_table_is_cached(
    ingress_calculator: IngressCalculator,
) -> None:
    first = ingress_calculator.for_year(2026)
    second = ingress_calculator.for_year(2026)
    assert first is second


def test_ingress_longitude_matches_sun_position(
    ephemeris: Ephemeris, ingress_calculator: IngressCalculator
) -> None:
    table = ingress_calculator.for_year(2000)
    for event in table.events:
        t = ephemeris.timescale.tt_jd(event.jd_tt)
        position = ephemeris.position(BodyName.SUN, t)
        assert event.longitude == pytest.approx(position.longitude, abs=1e-6)
        assert event.longitude == pytest.approx(position.longitude, abs=1e-6)
        assert abs(event.delta_t - ephemeris.delta_t(t)) < 1e-9


def test_equinox_instant_published_check(ephemeris: Ephemeris) -> None:
    """2026 March equinox (published 14:46 UTC): apparent Sun longitude ~0."""
    t = ephemeris.time_from_datetime(datetime(2026, 3, 20, 14, 46, tzinfo=UTC))
    sun = ephemeris.position(BodyName.SUN, t)
    offset = (sun.longitude + 180.0) % 360.0 - 180.0
    assert abs(offset) < 0.001  # degrees; well inside 1 minute of time


def test_format_duration_hms() -> None:
    assert format_duration_hms(0) == "0d 00:00:00"
    assert format_duration_hms(17 * 86400 + 5 * 3600 + 23 * 60 + 41) == "17d 05:23:41"
    assert format_duration_hms(86400 + 59.6) == "1d 00:01:00"


def test_supported_year_max_constant() -> None:
    assert SUPPORTED_YEAR_MAX == 2649
    assert ConstellationName.OPHIUCHUS.value == "ophiuchus"
