"""Birth input resolution: time zones, DST folds/gaps, fixed offsets (§3.6).

Contract rules (SPEC §3.6 / §6.1-2, §6.1-3 / Q7):
* exactly one of ``tz`` (IANA name) or ``utc_offset_seconds`` (fixed offset)
  is supplied; UTM offsets are in seconds (preserving sub-minute historical
  LMT offsets);
* ambiguous (fall-back fold) and nonexistent (spring-forward gap) wall-clock
  times are distinct flags;
* both resolve to the earlier offset by default; ``offset_preference=later``
  selects the other offset;
* proleptic Gregorian calendar for pre-1582 dates (Python ``datetime``).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, timezone
from typing import Final
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from astrolabio.model import OffsetPreference

LOCAL_DATETIME_PATTERN: Final[str] = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$"
_LOCAL_DATETIME_RE: Final[re.Pattern[str]] = re.compile(LOCAL_DATETIME_PATTERN)
OFFSET_MIN_SECONDS: Final[int] = -43200
OFFSET_MAX_SECONDS: Final[int] = 50400


class InvalidTimezoneError(ValueError):
    """Unknown or malformed IANA time zone name (HTTP 400 invalid_timezone)."""

    def __init__(self, tz: str) -> None:
        self.tz = tz
        super().__init__(f"unknown IANA time zone: {tz!r}")


@dataclass(frozen=True)
class ResolvedBirthData:
    """Resolved birth instant and the fields echoed from the request."""

    datetime_local: str
    tz: str | None
    utc_offset_seconds: int
    utc_datetime: datetime
    latitude: float
    longitude: float
    altitude_m: float
    ambiguous: bool
    nonexistent: bool


def parse_local_datetime(value: str) -> datetime:
    """Parse a naive local ISO datetime string with the contract pattern."""
    if not isinstance(value, str) or not _LOCAL_DATETIME_RE.match(value):
        raise ValueError(
            "datetime_local must be a naive ISO 8601 datetime like "
            "YYYY-MM-DDTHH:MM[:SS[.fff]]"
        )
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"invalid calendar datetime: {value!r}") from exc
    if parsed.tzinfo is not None:  # pragma: no cover - regex forbids suffix
        raise ValueError("datetime_local must not include a timezone offset")
    return parsed


def _offset_seconds(offset: timedelta | None) -> int:
    if offset is None:  # pragma: no cover - fixed-offset/zoneinfo always set it
        raise ValueError("unable to determine UTC offset")
    total = offset.total_seconds()
    return round(total)


def resolve_birth(
    *,
    datetime_local: str,
    tz: str | None = None,
    utc_offset_seconds: int | None = None,
    latitude: float,
    longitude: float,
    altitude_m: float = 0.0,
    offset_preference: OffsetPreference | str = OffsetPreference.EARLIER,
) -> ResolvedBirthData:
    """Resolve wall-clock birth input to a UTC instant with DST flags."""
    if (tz is None) == (utc_offset_seconds is None):
        raise ValueError("exactly one of tz or utc_offset_seconds must be provided")
    naive = parse_local_datetime(datetime_local)
    preference = OffsetPreference(offset_preference)

    if utc_offset_seconds is not None:
        if not (OFFSET_MIN_SECONDS <= utc_offset_seconds <= OFFSET_MAX_SECONDS):
            raise ValueError("utc_offset_seconds out of bounds")
        offset = int(utc_offset_seconds)
        fixed_zone = timezone(timedelta(seconds=offset))
        utc_dt = naive.replace(tzinfo=fixed_zone).astimezone(UTC)
        return ResolvedBirthData(
            datetime_local=datetime_local,
            tz=None,
            utc_offset_seconds=offset,
            utc_datetime=utc_dt,
            latitude=float(latitude),
            longitude=float(longitude),
            altitude_m=float(altitude_m),
            ambiguous=False,
            nonexistent=False,
        )

    assert tz is not None
    try:
        zone = ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError, OSError) as exc:
        raise InvalidTimezoneError(tz) from exc

    local_fold0 = naive.replace(tzinfo=zone, fold=0)
    local_fold1 = naive.replace(tzinfo=zone, fold=1)
    offset0 = local_fold0.utcoffset()
    offset1 = local_fold1.utcoffset()
    ambiguous = False
    nonexistent = False
    if offset0 != offset1:
        round_trip0 = local_fold0.astimezone(UTC).astimezone(zone)
        round_trip1 = local_fold1.astimezone(UTC).astimezone(zone)
        valid0 = round_trip0.replace(tzinfo=None) == naive
        valid1 = round_trip1.replace(tzinfo=None) == naive
        if valid0 or valid1:
            ambiguous = True
        else:
            nonexistent = True
        chosen = local_fold0 if preference is OffsetPreference.EARLIER else local_fold1
    else:
        chosen = local_fold0
    utc_dt = chosen.astimezone(UTC)
    return ResolvedBirthData(
        datetime_local=datetime_local,
        tz=tz,
        utc_offset_seconds=_offset_seconds(chosen.utcoffset()),
        utc_datetime=utc_dt,
        latitude=float(latitude),
        longitude=float(longitude),
        altitude_m=float(altitude_m),
        ambiguous=ambiguous,
        nonexistent=nonexistent,
    )
