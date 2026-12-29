"""Offline coordinates -> IANA timezone resolver (SPEC §7.11 / Q12).

Thin backend-only adapter over :mod:`tzfpy` (MIT code, ODbL boundary data
bundled in the package; no network or city database). Derivation is advisory:
any failure, a missing/broken dependency, or a resolver miss yields ``None``
so geocoding itself never fails because of timezone lookup.
"""

from __future__ import annotations

# tzf-dist's bundled dataset includes synthetic maritime zones (``Etc/GMT+N``
# and ``Etc/UTC``) covering the open oceans, so an ocean point resolves to one
# of those instead of an empty string. They are not a real civil location
# zone; SPEC §7.11 wants an open-ocean miss to be ``None`` (field untouched).
_SYNTHETIC_OCEAN_PREFIX = "Etc/"


def _tzfpy_lookup(longitude: float, latitude: float) -> str:
    """Call tzfpy lazily so an import/binary failure stays contained."""
    import tzfpy

    # tzfpy argument order is (longitude, latitude), NOT (latitude, longitude).
    return tzfpy.get_tz(longitude, latitude)


def coords_to_tz(latitude: float, longitude: float) -> str | None:
    """Resolve coordinates to an IANA zone name, or ``None`` on any miss/error."""
    try:
        zone = _tzfpy_lookup(longitude, latitude)
    except Exception:
        return None
    if not isinstance(zone, str):
        return None
    if not zone or zone.startswith(_SYNTHETIC_OCEAN_PREFIX):
        return None
    return zone
