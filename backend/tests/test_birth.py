"""Birth resolution: IANA zones, DST fold/gap flags, fixed offsets (§3.6)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

import pytest

from astrolabio.birth import (
    InvalidTimezoneError,
    parse_local_datetime,
    resolve_birth,
)
from astrolabio.model import OffsetPreference

LAT, LON = 40.7128, -74.006


def test_parse_local_datetime_contract_patterns() -> None:
    assert parse_local_datetime("2026-03-15T14:30") == datetime(2026, 3, 15, 14, 30)
    assert parse_local_datetime("2026-03-15T14:30:05") == datetime(
        2026, 3, 15, 14, 30, 5
    )
    assert parse_local_datetime("2026-03-15T14:30:05.123456") == datetime(
        2026, 3, 15, 14, 30, 5, 123456
    )
    # Proleptic Gregorian calendar for pre-1582 dates.
    assert parse_local_datetime("1582-10-10T12:00:00") == datetime(1582, 10, 10, 12, 0)
    for bad in (
        "2026-03-15T14:30:00Z",
        "2026-03-15 14:30:00",
        "2026-02-30T00:00:00",
        "2026-13-01T00:00:00",
        "not-a-date",
    ):
        with pytest.raises(ValueError):
            parse_local_datetime(bad)


def test_normal_iana_zone_resolution_and_echo() -> None:
    resolved = resolve_birth(
        datetime_local="2026-03-15T14:30:00",
        tz="America/Sao_Paulo",
        latitude=-23.5505,
        longitude=-46.6333,
        altitude_m=760,
    )
    assert resolved.utc_offset_seconds == -10800
    assert resolved.utc_datetime == datetime(2026, 3, 15, 17, 30, tzinfo=UTC)
    assert resolved.datetime_local == "2026-03-15T14:30:00"
    assert resolved.tz == "America/Sao_Paulo"
    assert resolved.latitude == -23.5505
    assert resolved.longitude == -46.6333
    assert resolved.altitude_m == 760
    assert not resolved.ambiguous
    assert not resolved.nonexistent


def test_fall_back_fold_ambiguous_earlier_and_later() -> None:
    earlier = resolve_birth(
        datetime_local="2026-11-01T01:30:00",
        tz="America/New_York",
        latitude=LAT,
        longitude=LON,
    )
    assert earlier.ambiguous
    assert not earlier.nonexistent
    assert earlier.utc_offset_seconds == -14400  # EDT (earlier occurrence)
    assert earlier.utc_datetime == datetime(2026, 11, 1, 5, 30, tzinfo=UTC)

    later = resolve_birth(
        datetime_local="2026-11-01T01:30:00",
        tz="America/New_York",
        latitude=LAT,
        longitude=LON,
        offset_preference=OffsetPreference.LATER,
    )
    assert later.ambiguous
    assert not later.nonexistent
    assert later.utc_offset_seconds == -18000  # EST (later occurrence)
    assert later.utc_datetime == datetime(2026, 11, 1, 6, 30, tzinfo=UTC)


def test_spring_forward_gap_nonexistent_earlier_and_later() -> None:
    earlier = resolve_birth(
        datetime_local="2026-03-08T02:30:00",
        tz="America/New_York",
        latitude=LAT,
        longitude=LON,
    )
    assert earlier.nonexistent
    assert not earlier.ambiguous
    assert earlier.utc_offset_seconds == -18000  # pre-gap EST (earlier offset)
    assert earlier.utc_datetime == datetime(2026, 3, 8, 7, 30, tzinfo=UTC)

    later = resolve_birth(
        datetime_local="2026-03-08T02:30:00",
        tz="America/New_York",
        latitude=LAT,
        longitude=LON,
        offset_preference="later",
    )
    assert later.nonexistent
    assert not later.ambiguous
    assert later.utc_offset_seconds == -14400  # post-gap EDT
    assert later.utc_datetime == datetime(2026, 3, 8, 6, 30, tzinfo=UTC)


def test_sao_paulo_historical_dst_gap_and_fold() -> None:
    # 2018-11-04 00:00 -> 01:00 (gap): 00:30 does not exist.
    gap = resolve_birth(
        datetime_local="2018-11-04T00:30:00",
        tz="America/Sao_Paulo",
        latitude=-23.5,
        longitude=-46.6,
    )
    assert gap.nonexistent and not gap.ambiguous
    assert gap.utc_offset_seconds == -10800
    gap_later = resolve_birth(
        datetime_local="2018-11-04T00:30:00",
        tz="America/Sao_Paulo",
        latitude=-23.5,
        longitude=-46.6,
        offset_preference="later",
    )
    assert gap_later.utc_offset_seconds == -7200

    # 2019-02-16 23:00 fold: 23:30 occurs twice.
    fold = resolve_birth(
        datetime_local="2019-02-16T23:30:00",
        tz="America/Sao_Paulo",
        latitude=-23.5,
        longitude=-46.6,
    )
    assert fold.ambiguous and not fold.nonexistent
    assert fold.utc_offset_seconds == -7200  # DST offset (earlier occurrence)
    fold_later = resolve_birth(
        datetime_local="2019-02-16T23:30:00",
        tz="America/Sao_Paulo",
        latitude=-23.5,
        longitude=-46.6,
        offset_preference="later",
    )
    assert fold_later.utc_offset_seconds == -10800


def test_historical_lmt_subminute_offset_and_fixed_offset() -> None:
    lmt = resolve_birth(
        datetime_local="1600-01-01T00:00:00",
        tz="America/Sao_Paulo",
        latitude=-23.5,
        longitude=-46.6,
    )
    assert lmt.utc_offset_seconds == -11188  # LMT -03:06:28 exact seconds
    assert lmt.utc_datetime == datetime(1600, 1, 1, 3, 6, 28, tzinfo=UTC)

    fixed = resolve_birth(
        datetime_local="2026-03-15T14:30:00",
        utc_offset_seconds=-11188,
        latitude=-23.5,
        longitude=-46.6,
        offset_preference="later",  # ignored for fixed offsets
    )
    assert fixed.tz is None
    assert fixed.utc_offset_seconds == -11188
    assert fixed.utc_datetime == datetime(2026, 3, 15, 17, 36, 28, tzinfo=UTC)
    assert not fixed.ambiguous and not fixed.nonexistent


def test_xor_and_bounds_validation() -> None:
    with pytest.raises(ValueError, match="exactly one"):
        resolve_birth(
            datetime_local="2026-01-01T00:00:00",
            latitude=0,
            longitude=0,
        )
    with pytest.raises(ValueError, match="exactly one"):
        resolve_birth(
            datetime_local="2026-01-01T00:00:00",
            tz="UTC",
            utc_offset_seconds=0,
            latitude=0,
            longitude=0,
        )
    with pytest.raises(ValueError, match="out of bounds"):
        resolve_birth(
            datetime_local="2026-01-01T00:00:00",
            utc_offset_seconds=50401,
            latitude=0,
            longitude=0,
        )


def test_unknown_timezone_raises_invalid_timezone() -> None:
    with pytest.raises(InvalidTimezoneError) as excinfo:
        resolve_birth(
            datetime_local="2026-01-01T00:00:00",
            tz="Mars/Olympus_Mons",
            latitude=0,
            longitude=0,
        )
    assert excinfo.value.tz == "Mars/Olympus_Mons"


def test_fixed_offset_timezone_object_handles_extreme_offsets() -> None:
    resolved = resolve_birth(
        datetime_local="2026-01-01T00:00:00",
        utc_offset_seconds=50400,
        latitude=0,
        longitude=0,
    )
    assert resolved.utc_datetime == datetime(2025, 12, 31, 10, 0, tzinfo=UTC)
    assert resolved.utc_offset_seconds == 50400
    assert timezone(timedelta(seconds=50400)).utcoffset(None) == timedelta(hours=14)
