"""Shared pytest fixtures for the Astrolabio test suite."""

from __future__ import annotations

import warnings
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest

from astrolabio.boundaries import BoundaryCatalog, load_catalog
from astrolabio.chart import ChartCalculator
from astrolabio.chiron import ChironTable, load_chiron_table
from astrolabio.ephemeris import Ephemeris
from astrolabio.ingresses import IngressCalculator

with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    from fastapi.testclient import TestClient


@pytest.fixture(scope="session")
def catalog() -> BoundaryCatalog:
    """The vendored B1875 constellation boundary catalog (loaded once)."""
    return load_catalog()


@pytest.fixture(scope="session")
def ephemeris() -> Iterator[Ephemeris]:
    """DE440 ephemeris wrapper over the vendored binary kernel."""
    eph = Ephemeris()
    yield eph
    eph.close()


@pytest.fixture(scope="session")
def chiron_table() -> ChironTable:
    """Vendored Horizons-derived Chiron table with spline interpolation."""
    return load_chiron_table()


@pytest.fixture(scope="session")
def ingress_calculator(
    ephemeris: Ephemeris, catalog: BoundaryCatalog
) -> IngressCalculator:
    return IngressCalculator(ephemeris, catalog)


@pytest.fixture(scope="session")
def chart_calculator(
    ephemeris: Ephemeris,
    catalog: BoundaryCatalog,
    chiron_table: ChironTable,
    ingress_calculator: IngressCalculator,
) -> ChartCalculator:
    return ChartCalculator(ephemeris, catalog, chiron_table, ingress_calculator)


@pytest.fixture(scope="session")
def client() -> Iterator[Any]:
    """Test client over a default app with the geocoder key disabled."""
    from astrolabio.api.app import create_app
    from astrolabio.api.settings import Settings

    settings = Settings(_env_file=None, google_geocoder_api_key=None)  # type: ignore[call-arg]
    app = create_app(settings)
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def make_client() -> Callable[..., Any]:
    """Factory creating isolated TestClient apps (optionally custom)."""
    from astrolabio.api.app import create_app
    from astrolabio.api.settings import Settings

    def _make(
        *,
        settings: Settings | None = None,
        raise_server_exceptions: bool = True,
        **kwargs: Any,
    ) -> Any:
        if settings is None:
            settings = Settings(_env_file=None, google_geocoder_api_key=None)  # type: ignore[call-arg]
        app = create_app(settings, **kwargs)
        return TestClient(app, raise_server_exceptions=raise_server_exceptions)

    return _make


_SWE_FILES = (
    "sepl_12.se1",
    "sepl_18.se1",
    "sepl_24.se1",
    "semo_12.se1",
    "semo_18.se1",
    "semo_24.se1",
)
_SWE_BASE_URL = "https://raw.githubusercontent.com/aloistr/swisseph/master/ephe/"


def _download_swisseph_files(dest_dir: Path) -> None:
    import ssl
    import urllib.request

    try:
        import certifi

        context = ssl.create_default_context(cafile=certifi.where())
    except Exception:  # pragma: no cover - certifi optional
        context = ssl.create_default_context()
    for name in _SWE_FILES:
        dest = dest_dir / name
        if dest.exists() and dest.stat().st_size > 0:
            continue
        with urllib.request.urlopen(
            _SWE_BASE_URL + name, context=context, timeout=90
        ) as response:
            dest.write_bytes(response.read())
        assert dest.stat().st_size > 0


@pytest.fixture(scope="session")
def swe_ephe_path() -> Iterator[str]:
    """Provide swisseph planetary .se1 files (downloaded at test time only)."""
    swe = pytest.importorskip("swisseph")
    import os
    import tempfile

    cached = os.environ.get("ASTROLABIO_SE_EPHE_PATH")
    dest = (
        Path(cached)
        if cached
        else Path(tempfile.gettempdir()) / "astrolabio_swisseph_ephe"
    )
    dest.mkdir(parents=True, exist_ok=True)
    try:
        _download_swisseph_files(dest)
    except Exception as exc:  # pragma: no cover - offline oracle job
        pytest.skip(f"cannot obtain swisseph .se1 files: {exc}")
    swe.set_ephe_path(str(dest))
    # Confirm Swiss Ephemeris (not the Moshier fallback) is active.
    jd = swe.julday(2026, 1, 1, 0.0)
    _values, flag = swe.calc_ut(jd, swe.SUN, swe.FLG_SWIEPH)
    if not (flag & swe.FLG_SWIEPH):  # pragma: no cover
        pytest.skip("swisseph Swiss Ephemeris files not active")
    yield str(dest)
