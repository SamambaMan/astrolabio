"""Sky-strip star catalog: data invariants, rotation, API block, compat (§7.14)."""

from __future__ import annotations

import csv
import hashlib
from datetime import UTC, datetime
from itertools import pairwise
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError
from skyfield.api import Star
from skyfield.framelib import ecliptic_frame
from skyfield.jpllib import SpiceKernel

from astrolabio.api.schemas import (
    ChartResponse,
    SkyBlock,
    StarPosition,
)
from astrolabio.birth import resolve_birth
from astrolabio.chart import ChartCalculator
from astrolabio.ephemeris import DEFAULT_DATA_DIR, Ephemeris
from astrolabio.stars import (
    STAR_CATALOG_FRAME,
    STAR_CATALOG_MAGNITUDE_LIMIT,
    CatalogStar,
    StarCatalog,
    load_star_catalog,
    rotate_catalog,
)

BACKEND_ROOT = Path(__file__).resolve().parents[1]
STARS_CSV = DEFAULT_DATA_DIR / "stars_bsc5.csv"
STAR_KEYS = {"catalog_id", "name", "magnitude", "longitude", "latitude"}
SKY_KEYS = {
    "stars",
    "star_catalog_frame",
    "star_catalog_source",
    "star_catalog_magnitude_limit",
}


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _chart_payload(
    datetime_local: str,
    tz: str | None = "America/New_York",
    latitude: float = 40.7128,
    longitude: float = -74.006,
) -> dict[str, Any]:
    birth: dict[str, Any] = {
        "datetime_local": datetime_local,
        "latitude": latitude,
        "longitude": longitude,
    }
    if tz is not None:
        birth["tz"] = tz
    return {"birth": birth, "house_system": "placidus"}


def _sky_by_catalog_id(body: dict[str, Any]) -> dict[int, dict[str, Any]]:
    return {star["catalog_id"]: star for star in body["sky"]["stars"]}


def test_catalog_loads_count_invariants_and_sha256_pin() -> None:
    catalog = load_star_catalog()
    assert len(catalog) == 1630
    assert len(catalog) > 300
    ids = [star.catalog_id for star in catalog]
    assert len(set(ids)) == len(ids)

    for star in catalog:
        assert star.catalog_id >= 1
        assert -2.0 <= star.magnitude <= STAR_CATALOG_MAGNITUDE_LIMIT == 5.0
        assert 0.0 <= star.ra_deg < 360.0
        assert -90.0 <= star.dec_deg <= 90.0
        assert star.name is None or star.name.strip() == star.name != ""

    sirius = catalog.by_catalog_id(2491)
    assert sirius.name == "Sirius"
    assert sirius.magnitude == pytest.approx(-1.46)
    assert sirius.ra_deg == pytest.approx(101.287083)
    assert sirius.dec_deg == pytest.approx(-16.716111)
    # A catalogued star with no unambiguous proper name stays null.
    assert catalog.by_catalog_id(3).name is None
    assert catalog.by_catalog_id(424).name == "Polaris"

    with STARS_CSV.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))
    assert len(rows) == len(catalog)
    assert list(rows[0]) == ["hr", "name", "magnitude", "ra_deg", "dec_deg"]

    manifest: dict[str, str] = {}
    for line in (DEFAULT_DATA_DIR / "SHA256SUMS").read_text().splitlines():
        if line.strip() and not line.startswith("#"):
            digest, name = line.split(None, 1)
            manifest[name.strip()] = digest
    assert manifest["stars_bsc5.csv"] == _sha256(STARS_CSV)


def test_catalog_validation_enforces_magnitude_limit_and_unique_hr() -> None:
    base = CatalogStar(
        catalog_id=1,
        name=None,
        magnitude=4.0,
        ra_deg=10.0,
        dec_deg=20.0,
    )
    StarCatalog((base,))
    with pytest.raises(ValueError):
        StarCatalog((base, base))
    with pytest.raises(ValueError):
        StarCatalog(
            (CatalogStar(2, None, STAR_CATALOG_MAGNITUDE_LIMIT + 0.01, 1.0, 1.0),)
        )
    with pytest.raises(ValueError):
        StarCatalog((CatalogStar(3, None, 1.0, 360.0, 1.0),))
    with pytest.raises(ValueError):
        StarCatalog((CatalogStar(4, None, 1.0, 1.0, -90.1),))


def test_rotation_matches_known_j2000_ecliptic_coordinates(
    ephemeris: Ephemeris,
) -> None:
    catalog = load_star_catalog()
    t = ephemeris.time_from_tt_jd(2451545.0)
    rotated = {star.catalog_id: star for star in rotate_catalog(catalog, t)}

    # Published J2000 ecliptic coordinates for bright stars (deg).
    sirius = rotated[2491]
    assert sirius.longitude == pytest.approx(104.0777, abs=1e-3)
    assert sirius.latitude == pytest.approx(-39.6052, abs=1e-3)
    vega = rotated[7001]
    assert vega.longitude == pytest.approx(285.3122, abs=1e-3)
    assert vega.latitude == pytest.approx(61.7328, abs=1e-3)
    polaris = rotated[424]
    assert polaris.longitude == pytest.approx(88.5638, abs=1e-3)
    assert polaris.latitude == pytest.approx(66.1015, abs=1e-3)
    # A star essentially on the ecliptic has a small ecliptic latitude.
    regulus = rotated[3982]
    assert regulus.longitude == pytest.approx(149.8252, abs=1e-3)
    assert abs(regulus.latitude) < 1.0


def test_rotation_matches_independent_skyfield_star_pipeline(
    ephemeris: Ephemeris,
) -> None:
    catalog = load_star_catalog()
    t = ephemeris.time_from_datetime(datetime(2026, 6, 15, 12, tzinfo=UTC))
    rotated = {star.catalog_id: star for star in rotate_catalog(catalog, t)}
    kernel = SpiceKernel(str(DEFAULT_DATA_DIR / "de440.bsp"))
    try:
        earth = kernel["earth"]
        for catalog_id in (2491, 7001, 424, 3982, 1457):
            star = catalog.by_catalog_id(catalog_id)
            skyfield_star = Star(ra_hours=star.ra_deg / 15.0, dec_degrees=star.dec_deg)
            lat, lon, _distance = (
                earth.at(t).observe(skyfield_star).frame_latlon(ecliptic_frame)
            )
            expected_lon = float(lon.degrees) % 360.0
            expected_lat = float(lat.degrees)
            ours = rotated[catalog_id]
            assert ours.longitude == pytest.approx(expected_lon, abs=1e-3)
            assert ours.latitude == pytest.approx(expected_lat, abs=1e-3)
    finally:
        kernel.close()


def test_rotation_precesses_monotonically_over_supported_range(
    ephemeris: Ephemeris,
) -> None:
    catalog = load_star_catalog()
    longitudes: list[float] = []
    latitudes: list[float] = []
    for year in (1550, 1800, 2000, 2026, 2100, 2649):
        t = ephemeris.time_from_datetime(datetime(year, 6, 15, 12, tzinfo=UTC))
        rotated = {star.catalog_id: star for star in rotate_catalog(catalog, t)}
        longitudes.append(rotated[2491].longitude)
        latitudes.append(rotated[2491].latitude)
    # Sirius' ecliptic longitude advances steadily via precession.
    assert longitudes == sorted(longitudes)
    assert len(set(longitudes)) == len(longitudes)
    assert longitudes[-1] - longitudes[0] == pytest.approx(15.3, abs=0.5)
    # Latitude is only weakly affected by precession (tilted ecliptic).
    assert max(latitudes) - min(latitudes) < 0.2

    # Polaris stays near the ecliptic-pole latitude (~obliquity + 23.4 deg).
    t = ephemeris.time_from_datetime(datetime(2026, 6, 15, 12, tzinfo=UTC))
    polaris = {star.catalog_id: star for star in rotate_catalog(catalog, t)}[424]
    assert polaris.latitude == pytest.approx(66.105, abs=0.02)


def test_rotation_rounding_sorting_and_normalization_invariants(
    ephemeris: Ephemeris,
) -> None:
    catalog = load_star_catalog()
    for moment in (
        datetime(1550, 1, 1, tzinfo=UTC),
        datetime(2000, 1, 1, 12, tzinfo=UTC),
        datetime(2026, 11, 1, 1, 30, tzinfo=UTC),
        datetime(2649, 12, 31, 23, 59, tzinfo=UTC),
    ):
        t = ephemeris.time_from_datetime(moment)
        rotated = rotate_catalog(catalog, t)
        assert len(rotated) == len(catalog)
        assert len({star.catalog_id for star in rotated}) == len(rotated)
        assert [star.catalog_id for star in rotated] == [
            star.catalog_id
            for star in sorted(
                rotated, key=lambda item: (item.magnitude, item.catalog_id)
            )
        ]
        assert all(
            (left.magnitude, left.catalog_id) <= (right.magnitude, right.catalog_id)
            for left, right in pairwise(rotated)
        )
        for star in rotated:
            assert STAR_CATALOG_MAGNITUDE_LIMIT >= star.magnitude >= -2.0
            assert 0.0 <= star.longitude < 360.0
            assert -90.0 <= star.latitude <= 90.0
            assert star.longitude == round(star.longitude, 4)
            assert star.latitude == round(star.latitude, 4)
            assert star.longitude != 360.0


def test_chart_carries_stars_for_same_instant(
    chart_calculator: ChartCalculator, ephemeris: Ephemeris
) -> None:
    birth = resolve_birth(
        datetime_local="2026-11-01T01:30:00",
        tz="America/New_York",
        latitude=40.7128,
        longitude=-74.006,
        altitude_m=10,
    )
    chart = chart_calculator.compute(
        birth, computed_at=datetime(2026, 1, 1, tzinfo=UTC)
    )
    t = ephemeris.time_from_datetime(birth.utc_datetime)
    assert chart.stars == rotate_catalog(load_star_catalog(), t)
    assert len(chart.stars) == 1630


@pytest.mark.parametrize(
    ("payload", "expect_edge_shift"),
    [
        (_chart_payload("2026-11-01T01:30:00"), False),
        (
            _chart_payload(
                "2026-06-15T12:00:00", tz=None, latitude=38.7223, longitude=-9.1393
            ),
            False,
        ),
        (
            _chart_payload(
                "1550-06-15T12:00:00", tz="UTC", latitude=0.0, longitude=0.0
            ),
            True,
        ),
        (
            _chart_payload(
                "2649-06-15T12:00:00", tz="UTC", latitude=0.0, longitude=0.0
            ),
            True,
        ),
    ],
)
def test_api_chart_always_emits_sky_block(
    client: Any, payload: dict[str, Any], expect_edge_shift: bool
) -> None:
    response = client.post("/api/chart", json=payload)
    assert response.status_code == 200
    body = response.json()
    sky = body["sky"]
    assert set(sky) == SKY_KEYS
    assert sky["star_catalog_frame"] == "J2000"
    assert STAR_CATALOG_FRAME == "J2000"
    assert sky["star_catalog_magnitude_limit"] == 5.0
    assert STAR_CATALOG_MAGNITUDE_LIMIT == 5.0
    assert isinstance(sky["star_catalog_source"], str)
    assert "Yale Bright Star Catalog" in sky["star_catalog_source"]
    assert "<= 5.0" in sky["star_catalog_source"]
    stars = sky["stars"]
    assert len(stars) == 1630
    for star in stars:
        assert set(star) == STAR_KEYS
        assert isinstance(star["catalog_id"], int) and star["catalog_id"] >= 1
        assert star["name"] is None or isinstance(star["name"], str)
        assert -2.0 <= star["magnitude"] <= 5.0
        assert 0.0 <= star["longitude"] < 360.0
        assert -90.0 <= star["latitude"] <= 90.0
        assert star["longitude"] == round(star["longitude"], 4)
        assert star["latitude"] == round(star["latitude"], 4)
    assert stars == sorted(stars, key=lambda s: (s["magnitude"], s["catalog_id"]))
    by_id = _sky_by_catalog_id(body)
    assert by_id[2491]["name"] == "Sirius"
    assert by_id[3]["name"] is None
    assert "name" in by_id[3]

    if expect_edge_shift:
        # 1550 and 2649 are ~1100 years apart: precession moves Sirius ~15 deg.
        if payload["birth"]["datetime_local"].startswith("1550"):
            assert by_id[2491]["longitude"] == pytest.approx(97.8233, abs=1e-2)
        else:
            assert by_id[2491]["longitude"] == pytest.approx(113.1403, abs=1e-2)


def test_sky_models_strict_and_backward_compatible_with_050_fixture(
    client: Any,
) -> None:
    response = client.post("/api/chart", json=_chart_payload("2026-11-01T01:30:00"))
    assert response.status_code == 200
    body = response.json()

    parsed = ChartResponse.model_validate(body)
    assert parsed.sky is not None
    assert len(parsed.sky.stars) == 1630
    assert parsed.sky.star_catalog_frame == "J2000"

    # An old 0.5.0-shaped response (no sky key) still parses; sky is optional.
    legacy = {key: value for key, value in body.items() if key != "sky"}
    legacy_parsed = ChartResponse.model_validate(legacy)
    assert legacy_parsed.sky is None
    assert "sky" not in legacy_parsed.model_dump(exclude_none=True)

    # additionalProperties: false on both SkyBlock and StarPosition.
    sky_payload = dict(body["sky"])
    with pytest.raises(ValidationError):
        SkyBlock.model_validate({**sky_payload, "extra_field": True})
    sky_payload["stars"] = [body["sky"]["stars"][0]]
    star_payload = dict(body["sky"]["stars"][0])
    with pytest.raises(ValidationError):
        StarPosition.model_validate({**star_payload, "extra_field": True})
    with pytest.raises(ValidationError):
        StarPosition.model_validate({**star_payload, "magnitude": 5.01})
    with pytest.raises(ValidationError):
        StarPosition.model_validate({**star_payload, "longitude": 360.0})
    with pytest.raises(ValidationError):
        SkyBlock.model_validate({**sky_payload, "stars": []})
