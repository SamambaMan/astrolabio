"""Offline timezone resolver unit tests (SPEC §7.11 / Q12)."""

from __future__ import annotations

import builtins
from collections.abc import Callable

import pytest
import tzfpy

from astrolabio.api import timezone as tz_module
from astrolabio.api.timezone import coords_to_tz


@pytest.mark.parametrize(
    ("latitude", "longitude", "expected"),
    [
        # Known land coordinates, including both hemispheres and longitude signs.
        (38.7223, -9.1393, "Europe/Lisbon"),
        (-23.5614, -46.6559, "America/Sao_Paulo"),
        (40.7128, -74.0060, "America/New_York"),
        # UTC+0 land resolves to a real civil zone, never a synthetic Etc/ one.
        (51.5072, -0.1276, "Europe/London"),
        (5.6037, -0.1869, "Africa/Accra"),
        # US/Canada border pair ~2 km apart across the Detroit River:
        # Detroit, MI (US Eastern) vs Windsor, ON (Canada Eastern).
        (42.3314, -83.0458, "America/Detroit"),
        (42.3149, -83.0364, "America/Toronto"),
        # Open ocean: tzf-dist has synthetic maritime tiles (Etc/GMT+9 here);
        # SPEC §7.11 treats open ocean as a miss -> None.
        (0.0, -140.0, None),
    ],
)
def test_coords_to_tz_table(
    latitude: float, longitude: float, expected: str | None
) -> None:
    assert coords_to_tz(latitude, longitude) == expected


def test_coords_to_tz_passes_longitude_first_to_tzfpy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[float, float]] = []

    def _fake_get_tz(longitude: float, latitude: float) -> str:
        calls.append((longitude, latitude))
        return "Europe/Lisbon"

    monkeypatch.setattr(tzfpy, "get_tz", _fake_get_tz)
    assert coords_to_tz(38.7223, -9.1393) == "Europe/Lisbon"
    # tzfpy's first argument is longitude, second is latitude (not lat/lng).
    assert calls == [(-9.1393, 38.7223)]


def test_coords_to_tz_swapped_coordinates_produce_different_results() -> None:
    # A lat/lng swap bug would resolve Lisbon's coordinates to a different
    # zone (or a miss), so this asymmetric pair catches argument-order errors.
    assert coords_to_tz(38.7223, -9.1393) == "Europe/Lisbon"
    swapped = coords_to_tz(-9.1393, 38.7223)
    assert swapped != "Europe/Lisbon"


@pytest.mark.parametrize("zone", ["Etc/GMT", "Etc/GMT+9", "Etc/GMT-2", "Etc/UTC"])
def test_coords_to_tz_etc_synthetic_zones_map_to_none(
    monkeypatch: pytest.MonkeyPatch, zone: str
) -> None:
    monkeypatch.setattr(tz_module, "_tzfpy_lookup", lambda lng, lat: zone)
    assert coords_to_tz(0.0, 0.0) is None


def test_coords_to_tz_non_string_result_maps_to_none(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(tz_module, "_tzfpy_lookup", lambda lng, lat: None)
    assert coords_to_tz(40.7128, -74.0060) is None


def test_coords_to_tz_empty_result_maps_to_none(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(tz_module, "_tzfpy_lookup", lambda lng, lat: "")
    assert coords_to_tz(40.7128, -74.0060) is None


def test_coords_to_tz_resolver_exception_maps_to_none(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _boom(longitude: float, latitude: float) -> str:
        raise RuntimeError("resolver exploded")

    monkeypatch.setattr(tz_module, "_tzfpy_lookup", _boom)
    assert coords_to_tz(40.7128, -74.0060) is None


def test_coords_to_tz_import_failure_maps_to_none(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    real_import: Callable[..., object] = builtins.__import__

    def _fake_import(name: str, *args: object, **kwargs: object) -> object:
        if name == "tzfpy":
            raise ImportError("tzfpy unavailable")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _fake_import)
    assert coords_to_tz(40.7128, -74.0060) is None
