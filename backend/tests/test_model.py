"""Core model validation and JSON round-trip tests (SPEC §6, §4)."""

from __future__ import annotations

import math

import pytest
from pydantic import ValidationError

from astrolabio.model import (
    ALL_BODY_NAMES,
    DE440_BODY_NAMES,
    ECLIPTIC_CONSTELLATIONS,
    BodyName,
    BodyPosition,
    ConstellationName,
    EclipticConstellation,
    EclipticPosition,
    EphemerisMode,
    Frame,
)


def test_body_name_canonical_order_and_counts() -> None:
    assert len(DE440_BODY_NAMES) == 11
    assert len(ALL_BODY_NAMES) == 12
    assert ALL_BODY_NAMES[-1] is BodyName.CHIRON
    assert [body.value for body in DE440_BODY_NAMES] == [
        "sun",
        "moon",
        "mercury",
        "venus",
        "mars",
        "jupiter",
        "saturn",
        "uranus",
        "neptune",
        "pluto",
        "true_node",
    ]


def test_constellation_enums_match_contract_vocabulary() -> None:
    assert len(ConstellationName) == 88
    assert len({member.value for member in ConstellationName}) == 88
    assert ConstellationName.SERPENS.value == "serpens"
    assert ConstellationName.CANES_VENATICI.value == "canes_venatici"
    assert [member.value for member in EclipticConstellation] == [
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
        "capricornus",
        "aquarius",
        "pisces",
    ]
    assert tuple(EclipticConstellation) == ECLIPTIC_CONSTELLATIONS
    assert {member.value for member in ECLIPTIC_CONSTELLATIONS} <= {
        member.value for member in ConstellationName
    }


def test_frame_and_ephemeris_mode_identifiers() -> None:
    assert Frame.ECLIPTIC_OF_DATE.value == "ecliptic_of_date"
    assert EphemerisMode.DE440_APPARENT.value == "de440_apparent"


def test_ecliptic_position_round_trip_exact_json() -> None:
    position = EclipticPosition(
        name=BodyName.MERCURY,
        longitude=355.1366599175486,
        latitude=-1.234567890123,
        speed=-0.528817123456789,
    )
    dumped = position.model_dump_json()
    restored = EclipticPosition.model_validate_json(dumped)
    assert restored == position
    assert restored.longitude == position.longitude
    assert restored.latitude == position.latitude
    assert restored.speed == position.speed
    assert position.retrograde

    direct = position.model_copy(update={"speed": 0.1})
    assert not direct.retrograde


def test_body_position_round_trip_exact_json() -> None:
    position = BodyPosition(
        name=BodyName.MOON,
        longitude=313.838053312345,
        latitude=-2.240180123456,
        speed=12.817385987654,
        constellation=ConstellationName.AQUARIUS,
    )
    restored = BodyPosition.model_validate_json(position.model_dump_json())
    assert restored == position
    assert restored.constellation is ConstellationName.AQUARIUS


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (0.0, 0.0),
        (-0.0, 0.0),
        (360.0, 0.0),
        (370.5, 10.5),
        (-10.0, 350.0),
        (725.0, 5.0),
    ],
)
def test_longitude_is_normalized_to_half_open_range(
    raw: float, expected: float
) -> None:
    position = EclipticPosition(
        name=BodyName.SUN, longitude=raw, latitude=0.0, speed=1.0
    )
    assert position.longitude == expected
    assert 0.0 <= position.longitude < 360.0
    assert math.copysign(1.0, position.longitude) > 0.0


@pytest.mark.parametrize("latitude", [-90.0001, 90.0001, math.inf, -math.inf, math.nan])
def test_latitude_bounds_and_finiteness(latitude: float) -> None:
    with pytest.raises(ValidationError):
        EclipticPosition(name=BodyName.SUN, longitude=0.0, latitude=latitude, speed=1.0)


def test_longitude_speed_finiteness() -> None:
    with pytest.raises(ValidationError):
        EclipticPosition(name=BodyName.SUN, longitude=math.nan, latitude=0.0, speed=1.0)
    with pytest.raises(ValidationError):
        EclipticPosition(name=BodyName.SUN, longitude=0.0, latitude=0.0, speed=math.inf)


def test_models_reject_unknown_fields() -> None:
    with pytest.raises(ValidationError):
        EclipticPosition.model_validate(
            {
                "name": "sun",
                "longitude": 0.0,
                "latitude": 0.0,
                "speed": 1.0,
                "unexpected": True,
            }
        )
