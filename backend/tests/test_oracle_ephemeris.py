"""Oracle cross-checks against pyswisseph (dev/CI-only, AGPL-contained).

Run with the oracle dependency group installed:
    uv sync --group dev --group oracle
    uv run --group oracle pytest -m oracle

Swiss Ephemeris is an independent implementation and data lineage (DE431 /
Moshier) used only as a test oracle (SPEC §3.2, §4). When no ``.se1`` files
are present pyswisseph falls back to its analytical Moshier ephemeris, which
is accurate to well under an arcsecond for planets near 1900-2100 but whose
lunar velocity is noisier, so the osculating true node tolerance is relaxed
only in that documented fallback case. With the real Swiss Ephemeris files
(``ASTROLABIO_SE_EPHE_PATH`` or pyswisseph's default path) the strict 1″ node
tolerance applies.
"""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from astrolabio.ephemeris import Ephemeris
from astrolabio.model import DE440_BODY_NAMES, BodyName

swe = pytest.importorskip("swisseph")

pytestmark = pytest.mark.oracle

SWE_IDS = {
    BodyName.SUN: swe.SUN,
    BodyName.MOON: swe.MOON,
    BodyName.MERCURY: swe.MERCURY,
    BodyName.VENUS: swe.VENUS,
    BodyName.MARS: swe.MARS,
    BodyName.JUPITER: swe.JUPITER,
    BodyName.SATURN: swe.SATURN,
    BodyName.URANUS: swe.URANUS,
    BodyName.NEPTUNE: swe.NEPTUNE,
    BodyName.PLUTO: swe.PLUTO,
    BodyName.TRUE_NODE: swe.TRUE_NODE,
}

ORACLE_INSTANTS = [
    datetime(1995, 10, 10, 0, 0, tzinfo=UTC),
    datetime(2000, 1, 1, 12, 0, tzinfo=UTC),
    datetime(2010, 6, 21, 12, 0, tzinfo=UTC),
    datetime(2026, 3, 15, 17, 30, tzinfo=UTC),
]

POSITION_TOLERANCE_ARCSEC = 1.0
SPEED_TOLERANCE_DEG_PER_DAY = 0.01
MOSHIER_NODE_TOLERANCE_ARCSEC = 20.0


def _jd_utc(when: datetime) -> float:
    hours = when.hour + when.minute / 60.0 + when.second / 3600.0
    return float(swe.julday(when.year, when.month, when.day, hours))


def _angular_difference_arcsec(a_lon: float, b_lon: float) -> float:
    return ((a_lon - b_lon + 180.0) % 360.0 - 180.0) * 3600.0


@pytest.mark.parametrize("when", ORACLE_INSTANTS)
def test_all_de440_bodies_match_swisseph_ecliptic_of_date(
    ephemeris: Ephemeris, when: datetime
) -> None:
    t = ephemeris.time_from_datetime(when)
    jd = _jd_utc(when)
    for body in DE440_BODY_NAMES:
        position = ephemeris.position(body, t)
        values, flag = swe.calc_ut(jd, SWE_IDS[body], swe.FLG_SWIEPH | swe.FLG_SPEED)
        lon_swe, lat_swe, _dist, speed_swe = values[:4]
        if body is BodyName.TRUE_NODE:
            # Moshier's analytical lunar velocity limits the osculating node;
            # real Swiss Ephemeris files satisfy the strict 1" budget.
            using_swieph = bool(flag & swe.FLG_SWIEPH)
            tolerance = (
                POSITION_TOLERANCE_ARCSEC
                if using_swieph
                else MOSHIER_NODE_TOLERANCE_ARCSEC
            )
            assert (
                abs(_angular_difference_arcsec(position.longitude, lon_swe))
                <= tolerance
            )
            assert abs(position.latitude) < 1e-6
        else:
            assert (
                abs(_angular_difference_arcsec(position.longitude, lon_swe))
                <= POSITION_TOLERANCE_ARCSEC
            ), f"{body.value} longitude at {when}"
            assert (
                abs(position.latitude - lat_swe) * 3600.0 <= POSITION_TOLERANCE_ARCSEC
            ), f"{body.value} latitude at {when}"
            assert abs(position.speed - speed_swe) <= SPEED_TOLERANCE_DEG_PER_DAY, (
                f"{body.value} speed at {when}"
            )


@pytest.mark.parametrize("when", ORACLE_INSTANTS)
def test_planets_and_moon_match_swisseph_equatorial_of_date(
    ephemeris: Ephemeris, when: datetime
) -> None:
    t = ephemeris.time_from_datetime(when)
    jd = _jd_utc(when)
    for body in DE440_BODY_NAMES:
        if body is BodyName.TRUE_NODE:
            continue
        ra, dec = ephemeris.apparent_radec(body, t)
        values, _flag = swe.calc_ut(
            jd, SWE_IDS[body], swe.FLG_SWIEPH | swe.FLG_EQUATORIAL
        )
        ra_swe, dec_swe = values[0], values[1]
        assert (
            abs(_angular_difference_arcsec(ra, ra_swe)) <= POSITION_TOLERANCE_ARCSEC
        ), f"{body.value} RA at {when}"
        assert abs(dec - dec_swe) * 3600.0 <= POSITION_TOLERANCE_ARCSEC, (
            f"{body.value} Dec at {when}"
        )


def test_march_2026_equinox_agrees_with_swisseph(ephemeris: Ephemeris) -> None:
    when = datetime(2026, 3, 20, 14, 46, tzinfo=UTC)
    t = ephemeris.time_from_datetime(when)
    jd = _jd_utc(when)
    sun = ephemeris.position(BodyName.SUN, t)
    values, _flag = swe.calc_ut(jd, swe.SUN, swe.FLG_SWIEPH)
    assert abs(_angular_difference_arcsec(sun.longitude, values[0])) <= 1.0
    # Sun is at the vernal equinox point to within a few arcseconds.
    assert abs(_angular_difference_arcsec(sun.longitude, 0.0)) < 5.0


def test_delta_t_agrees_with_swisseph_within_a_second(ephemeris: Ephemeris) -> None:
    for when in ORACLE_INSTANTS:
        t = ephemeris.time_from_datetime(when)
        jd = _jd_utc(when)
        delta_t_swe = float(swe.deltat(jd)) * 86400.0
        assert abs(ephemeris.delta_t(t) - delta_t_swe) < 1.0
