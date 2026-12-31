"""FastAPI adapter contract-shape tests (all six endpoints)."""

from __future__ import annotations

import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest

from astrolabio.api.app import create_app
from astrolabio.api.geocode import GeocodeUpstreamError, GoogleGeocoder
from astrolabio.api.settings import Settings
from astrolabio.ephemeris import delta_t_at

META_KEYS = {"frame", "delta_t", "ephemeris_mode", "computed_at"}
BIRTH_KEYS = {
    "datetime_local",
    "tz",
    "utc_offset_seconds",
    "utc_datetime",
    "latitude",
    "longitude",
    "altitude_m",
    "ambiguous",
    "nonexistent",
}
BODY_KEYS = {
    "name",
    "longitude",
    "latitude",
    "speed",
    "constellation",
    "degree_in_constellation",
    "retrograde",
    "house",
}
ASPECT_KEYS = {"body_a", "body_b", "type", "angle", "separation", "orb", "applying"}
DIGNITY_KEYS = {
    "body",
    "constellation",
    "domicile_ruler",
    "exaltation_ruler",
    "in_domicile",
    "in_exaltation",
}
SECTOR_KEYS = {"constellation", "start_longitude", "span_degrees"}
STAR_KEYS = {"catalog_id", "name", "magnitude", "longitude", "latitude"}
SKY_KEYS = {
    "stars",
    "star_catalog_frame",
    "star_catalog_source",
    "star_catalog_magnitude_limit",
}
BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _openapi_geocode_result_schema() -> dict[str, Any]:
    """Hand-rolled read of the GeocodeResult slice of backend/openapi.yaml.

    PyYAML is not a project dependency, so this extracts only the fields this
    contract test needs (required/properties/additionalProperties/time_zone
    type) from the indentation-structured schema block.
    """
    lines = (BACKEND_ROOT / "openapi.yaml").read_text(encoding="utf-8").splitlines()
    try:
        start = lines.index("    GeocodeResult:")
    except ValueError as exc:  # pragma: no cover - contract block must exist
        raise AssertionError("GeocodeResult schema missing from openapi.yaml") from exc
    block: list[str] = []
    for line in lines[start + 1 :]:
        if line and not line.startswith("      "):
            break
        block.append(line)
    properties: set[str] = set()
    required: set[str] = set()
    additional_properties: bool | None = None
    time_zone_type: str | None = None
    in_time_zone = False
    for line in block:
        stripped = line.strip()
        indent = len(line) - len(line.lstrip(" "))
        if indent == 6 and stripped.startswith("required:"):
            raw = stripped.split(":", 1)[1].strip().strip("[]")
            required = {item.strip() for item in raw.split(",") if item.strip()}
        elif stripped == "additionalProperties: false":
            additional_properties = False
        elif indent == 8 and stripped.endswith(":"):
            name = stripped[:-1].strip()
            if name == "properties":
                continue
            properties.add(name)
            in_time_zone = name == "time_zone"
        elif in_time_zone and indent == 10 and stripped.startswith("type:"):
            time_zone_type = stripped.split(":", 1)[1].strip()
    return {
        "properties": properties,
        "required": required,
        "additional_properties": additional_properties,
        "time_zone_type": time_zone_type,
    }


def _openapi_schema_block(name: str) -> list[str]:
    """Return the indentation-structured lines of one schema in openapi.yaml."""
    lines = (BACKEND_ROOT / "openapi.yaml").read_text(encoding="utf-8").splitlines()
    marker = f"    {name}:"
    try:
        start = lines.index(marker)
    except ValueError as exc:  # pragma: no cover - contract block must exist
        raise AssertionError(f"{name} schema missing from openapi.yaml") from exc
    block: list[str] = []
    for line in lines[start + 1 :]:
        if line and not line.startswith("      "):
            break
        block.append(line)
    return block


def _openapi_object_schema(name: str) -> dict[str, Any]:
    """Hand-rolled extraction of properties/required/additionalProperties."""
    block = _openapi_schema_block(name)
    properties: set[str] = set()
    required: set[str] = set()
    additional_properties: bool | None = None
    required_buffer: str | None = None
    in_properties = False
    for line in block:
        stripped = line.strip()
        indent = len(line) - len(line.lstrip(" "))
        if required_buffer is not None:
            required_buffer += " " + stripped
            if "]" in stripped:
                raw = required_buffer.split("[", 1)[1].split("]", 1)[0]
                required = {item.strip() for item in raw.split(",") if item.strip()}
                required_buffer = None
            continue
        if indent == 6:
            in_properties = stripped == "properties:"
        if indent == 6 and stripped.startswith("required:"):
            raw = stripped.split(":", 1)[1].strip()
            if not raw or ("[" in raw and "]" not in raw):
                required_buffer = raw
            else:
                inner = raw.strip("[]")
                required = {item.strip() for item in inner.split(",") if item.strip()}
        elif indent == 6 and stripped == "additionalProperties: false":
            additional_properties = False
        elif in_properties and indent == 8 and stripped.endswith(":"):
            properties.add(stripped[:-1].strip())
    return {
        "properties": properties,
        "required": required,
        "additional_properties": additional_properties,
    }


def _chart_payload(
    datetime_local: str = "2026-11-01T01:30:00",
    tz: str | None = "America/New_York",
    utc_offset_seconds: int | None = None,
    house_system: str | None = None,
    **extra: Any,
) -> dict[str, Any]:
    birth: dict[str, Any] = {
        "datetime_local": datetime_local,
        "latitude": 40.7128,
        "longitude": -74.006,
        "altitude_m": 10,
    }
    if tz is not None:
        birth["tz"] = tz
    if utc_offset_seconds is not None:
        birth["utc_offset_seconds"] = utc_offset_seconds
    birth.update(extra)
    payload: dict[str, Any] = {"birth": birth}
    if house_system is not None:
        payload["house_system"] = house_system
    return payload


def _assert_meta(meta: dict[str, Any], *, chart: bool = False) -> None:
    assert set(meta) >= META_KEYS
    assert meta["frame"] == "ecliptic_of_date"
    assert meta["ephemeris_mode"] == "de440_apparent"
    assert isinstance(meta["delta_t"], (int, float))
    datetime.fromisoformat(meta["computed_at"].replace("Z", "+00:00"))
    if chart:
        assert set(meta) == META_KEYS | {"aspect_orbs"}
        assert meta["aspect_orbs"] == {
            "conjunction": 8.0,
            "sextile": 4.0,
            "square": 6.0,
            "trine": 6.0,
            "opposition": 8.0,
        }
    else:
        assert set(meta) == META_KEYS


def _assert_error(body: dict[str, Any], code: str) -> None:
    assert body["code"] == code
    assert isinstance(body["detail"], str)
    assert "meta" not in body


def test_healthz_is_dependency_free_and_carries_no_meta(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import warnings

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        from fastapi.testclient import TestClient

    def _explode(*args: Any, **kwargs: Any) -> None:
        raise AssertionError("healthz touched ephemeris/data services")

    monkeypatch.setattr(
        "astrolabio.ephemeris.Ephemeris.__init__", _explode, raising=True
    )
    app = create_app(
        Settings(_env_file=None, google_geocoder_api_key=None),  # type: ignore[call-arg]
        data_dir=tmp_path / "missing-data",
    )
    with TestClient(app) as fresh:
        response = fresh.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_capabilities_contract_shape(client: Any) -> None:
    response = client.get("/api/capabilities")
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {
        "supported_year_min",
        "supported_year_max",
        "chiron_coverage_min_year",
        "chiron_coverage_max_year",
        "house_systems",
        "bodies",
        "ecliptic_constellations",
        "aspect_orbs",
        "meta",
    }
    assert body["supported_year_min"] == 1550
    assert body["supported_year_max"] == 2649
    assert body["chiron_coverage_min_year"] == 1600
    assert body["chiron_coverage_max_year"] == 2500
    assert body["house_systems"] == [
        "placidus",
        "koch",
        "regiomontanus",
        "campanus",
        "equal",
    ]
    assert body["bodies"] == [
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
        "chiron",
    ]
    assert len(body["ecliptic_constellations"]) == 13
    _assert_meta(body["meta"])


def test_constellations_contract_shape(client: Any) -> None:
    response = client.get("/api/constellations")
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {
        "constellations",
        "boundary_dataset_frame",
        "boundary_dataset_source",
        "meta",
    }
    assert body["boundary_dataset_frame"] == "B1875"
    assert "constbnd" in body["boundary_dataset_source"]
    assert len(body["constellations"]) == 13
    for order, info in enumerate(body["constellations"]):
        assert set(info) == {
            "name",
            "order",
            "glyph",
            "abbreviation",
            "domicile_ruler",
            "exaltation_ruler",
        }
        assert info["order"] == order
        assert info["glyph"]
        assert info["abbreviation"]
    by_name = {info["name"]: info for info in body["constellations"]}
    assert by_name["ophiuchus"]["domicile_ruler"] is None
    assert by_name["ophiuchus"]["exaltation_ruler"] is None
    assert by_name["aries"]["domicile_ruler"] == "mars"
    assert by_name["aries"]["exaltation_ruler"] == "sun"
    assert by_name["pisces"]["exaltation_ruler"] == "venus"
    _assert_meta(body["meta"])


def test_ingress_2026_shape_and_tz_rendering(client: Any) -> None:
    response = client.get("/api/ingress", params={"year": 2026})
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"year", "ingresses", "meta"}
    _assert_meta(body["meta"])
    ingresses = body["ingresses"]
    assert len(ingresses) == 13
    instants = [entry["ingress_utc"] for entry in ingresses]
    assert instants == sorted(instants)
    for entry in ingresses:
        assert set(entry) == {
            "constellation",
            "ingress_utc",
            "ingress_local",
            "delta_t",
            "duration_seconds",
            "duration_days",
            "duration_hms",
        }
        assert entry["ingress_local"] is None
        assert entry["duration_seconds"] > 0
        assert entry["duration_days"] == pytest.approx(
            entry["duration_seconds"] / 86400.0
        )
        assert entry["duration_hms"] is not None
        assert re.match(r"^\d+d \d{2}:\d{2}:\d{2}$", entry["duration_hms"])

    with_tz = client.get(
        "/api/ingress", params={"year": 2026, "tz": "America/Sao_Paulo"}
    )
    assert with_tz.status_code == 200
    first = with_tz.json()["ingresses"][0]
    assert first["ingress_local"] is not None
    assert first["ingress_local"].endswith("-03:00")


def test_ingress_2649_sagittarius_only_null(client: Any) -> None:
    response = client.get("/api/ingress", params={"year": 2649})
    assert response.status_code == 200
    ingresses = response.json()["ingresses"]
    assert len(ingresses) == 13
    assert ingresses[0]["constellation"] == "capricornus"
    assert ingresses[-1]["constellation"] == "sagittarius"
    nulls = [entry for entry in ingresses if entry["duration_seconds"] is None]
    assert len(nulls) == 1
    assert nulls[0]["constellation"] == "sagittarius"
    assert nulls[0]["duration_days"] is None
    assert nulls[0]["duration_hms"] is None
    for entry in ingresses[:-1]:
        assert entry["duration_seconds"] is not None
        assert entry["duration_days"] is not None
        assert entry["duration_hms"] is not None
    assert ingresses[0]["duration_seconds"] is not None  # Capricornus NOT null


def test_ingress_validation_and_timezone_errors(client: Any) -> None:
    unknown_tz = client.get("/api/ingress", params={"year": 2026, "tz": "Nope/Zone"})
    assert unknown_tz.status_code == 400
    _assert_error(unknown_tz.json(), "invalid_timezone")

    for params in ({}, {"year": 1549}, {"year": 2650}, {"year": "abc"}):
        bad = client.get("/api/ingress", params=params)  # type: ignore[arg-type]
        assert bad.status_code == 422
        body = bad.json()
        assert isinstance(body["detail"], list) and body["detail"]
        issue = body["detail"][0]
        assert {"loc", "msg", "type"} <= set(issue)
        assert issue["loc"][0] == "query"

    empty_tz = client.get("/api/ingress", params={"year": 2026, "tz": ""})
    assert empty_tz.status_code == 422


def test_chart_response_contract_shape(client: Any) -> None:
    response = client.post("/api/chart", json=_chart_payload())
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {
        "birth",
        "house_system",
        "bodies",
        "chiron_unavailable_reason",
        "angles",
        "houses",
        "aspects",
        "dignities",
        "constellation_sectors",
        "meta",
        "sky",
    }
    assert body["house_system"] == "placidus"
    assert body["chiron_unavailable_reason"] is None
    assert set(body["birth"]) == BIRTH_KEYS
    assert body["birth"]["ambiguous"] is True
    assert body["birth"]["nonexistent"] is False
    assert body["birth"]["utc_offset_seconds"] == -14400
    assert body["birth"]["utc_datetime"] == "2026-11-01T05:30:00Z"
    assert len(body["bodies"]) == 12
    assert [b["name"] for b in body["bodies"]] == [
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
        "chiron",
    ]
    for position in body["bodies"]:
        assert set(position) == BODY_KEYS
        assert 0.0 <= position["longitude"] < 360.0
        assert -90.0 <= position["latitude"] <= 90.0
        assert 1 <= position["house"] <= 12
        assert position["retrograde"] == (position["speed"] < 0.0)
    assert set(body["angles"]) == {"asc", "mc"}
    assert len(body["houses"]) == 12
    for index, house in enumerate(body["houses"], start=1):
        assert set(house) == {
            "house",
            "cusp_longitude",
            "constellation",
            "ruler",
        }
        assert house["house"] == index
    for aspect in body["aspects"]:
        assert set(aspect) == ASPECT_KEYS
        assert aspect["angle"] in (0, 60, 90, 120, 180)
        assert 0.0 <= aspect["separation"] <= 180.0
    assert len(body["dignities"]) == 12
    for dignity in body["dignities"]:
        assert set(dignity) == DIGNITY_KEYS
    assert len(body["constellation_sectors"]) == 13
    for sector in body["constellation_sectors"]:
        assert set(sector) == SECTOR_KEYS
        assert 0.0 <= sector["start_longitude"] < 360.0
        if sector["span_degrees"] is not None:
            assert 0.0 <= sector["span_degrees"] <= 360.0
    _assert_meta(body["meta"], chart=True)
    # Contract 0.6.0 sky block (always emitted by a 0.6.0 backend).
    sky = body["sky"]
    assert set(sky) == SKY_KEYS
    assert sky["star_catalog_frame"] == "J2000"
    assert sky["star_catalog_magnitude_limit"] == 5.0
    assert "Yale Bright Star Catalog" in sky["star_catalog_source"]
    assert len(sky["stars"]) > 300
    for star in sky["stars"]:
        assert set(star) == STAR_KEYS
        assert star["catalog_id"] >= 1
        assert -2.0 <= star["magnitude"] <= 5.0
        assert 0.0 <= star["longitude"] < 360.0
        assert -90.0 <= star["latitude"] <= 90.0
        assert round(star["longitude"], 4) == star["longitude"]
        assert round(star["latitude"], 4) == star["latitude"]
    assert sky["stars"] == sorted(
        sky["stars"], key=lambda star: (star["magnitude"], star["catalog_id"])
    )
    # Chart meta.delta_t is evaluated at the resolved birth instant.
    birth_instant = datetime.fromisoformat(
        body["birth"]["utc_datetime"].replace("Z", "+00:00")
    )
    assert body["meta"]["delta_t"] == pytest.approx(delta_t_at(birth_instant), abs=1e-9)


def test_chart_dst_flags_and_offsets(client: Any) -> None:
    later = client.post(
        "/api/chart",
        json=_chart_payload(offset_preference="later"),
    )
    assert later.status_code == 200
    birth = later.json()["birth"]
    assert birth["ambiguous"] is True
    assert birth["utc_offset_seconds"] == -18000
    assert birth["utc_datetime"] == "2026-11-01T06:30:00Z"

    gap = client.post(
        "/api/chart",
        json=_chart_payload(datetime_local="2026-03-08T02:30:00"),
    )
    assert gap.status_code == 200
    birth = gap.json()["birth"]
    assert birth["nonexistent"] is True
    assert birth["ambiguous"] is False
    assert birth["utc_offset_seconds"] == -18000
    assert birth["utc_datetime"] == "2026-03-08T07:30:00Z"

    gap_later = client.post(
        "/api/chart",
        json=_chart_payload(
            datetime_local="2026-03-08T02:30:00", offset_preference="later"
        ),
    )
    assert gap_later.status_code == 200
    assert gap_later.json()["birth"]["utc_offset_seconds"] == -14400

    fixed = client.post(
        "/api/chart",
        json=_chart_payload(tz=None, utc_offset_seconds=-11188),
    )
    assert fixed.status_code == 200
    birth = fixed.json()["birth"]
    assert birth["tz"] is None
    assert birth["utc_offset_seconds"] == -11188
    assert birth["ambiguous"] is False
    assert birth["nonexistent"] is False


def test_chart_house_system_selection_and_default(client: Any) -> None:
    default = client.post("/api/chart", json=_chart_payload())
    assert default.json()["house_system"] == "placidus"
    for system in ("placidus", "koch", "regiomontanus", "campanus", "equal"):
        response = client.post("/api/chart", json=_chart_payload(house_system=system))
        assert response.status_code == 200
        assert response.json()["house_system"] == system
        assert len(response.json()["houses"]) == 12
    equal = client.post("/api/chart", json=_chart_payload(house_system="equal")).json()
    assert equal["houses"][9]["cusp_longitude"] != pytest.approx(equal["angles"]["mc"])
    plain = client.post("/api/chart", json=_chart_payload()).json()
    assert plain["houses"][9]["cusp_longitude"] == pytest.approx(plain["angles"]["mc"])


def test_chart_validation_errors(client: Any) -> None:
    cases = [
        _chart_payload(datetime_local="2026-02-30T00:00:00"),
        _chart_payload(latitude=91),
        _chart_payload(longitude=181),
        _chart_payload(house_system="whole_sign"),
        _chart_payload(tz="UTC", utc_offset_seconds=0),
        _chart_payload(utc_offset_seconds=50401, tz=None),
    ]
    for payload in cases:
        response = client.post("/api/chart", json=payload)
        assert response.status_code == 422, payload
        body = response.json()
        assert isinstance(body["detail"], list) and body["detail"]
        assert "meta" not in body


def test_chart_semantic_errors(client: Any) -> None:
    bad_tz = client.post("/api/chart", json=_chart_payload(tz="Not/AZone"))
    assert bad_tz.status_code == 400
    _assert_error(bad_tz.json(), "invalid_timezone")

    for payload in (
        _chart_payload(datetime_local="2650-01-01T00:00:00", tz="UTC"),
        _chart_payload(datetime_local="1549-12-31T23:59:59", tz="UTC"),
        # Local 2649-12-31 23:59:59 in UTC-11 resolves to 2650 UTC.
        _chart_payload(datetime_local="2649-12-31T23:59:59", tz="Pacific/Midway"),
    ):
        response = client.post("/api/chart", json=payload)
        assert response.status_code == 400
        body = response.json()
        _assert_error(body, "year_out_of_range")
        assert body["supported_year_min"] == 1550
        assert body["supported_year_max"] == 2649


def test_chart_derives_timezone_from_coordinates(client: Any) -> None:
    response = client.post(
        "/api/chart",
        json=_chart_payload(
            tz=None,
            datetime_local="2026-06-15T12:00:00",
            latitude=38.7223,
            longitude=-9.1393,
        ),
    )
    assert response.status_code == 200
    birth = response.json()["birth"]
    assert birth["tz"] == "Europe/Lisbon"
    assert birth["utc_offset_seconds"] == 3600
    assert birth["utc_datetime"] == "2026-06-15T11:00:00Z"
    assert birth["ambiguous"] is False
    assert birth["nonexistent"] is False


def test_chart_explicit_timezone_honored_verbatim(client: Any) -> None:
    response = client.post(
        "/api/chart",
        json=_chart_payload(
            tz="UTC",
            datetime_local="2026-06-15T12:00:00",
            latitude=38.7223,
            longitude=-9.1393,
        ),
    )
    assert response.status_code == 200
    birth = response.json()["birth"]
    assert birth["tz"] == "UTC"
    assert birth["utc_offset_seconds"] == 0
    assert birth["utc_datetime"] == "2026-06-15T12:00:00Z"


def test_chart_derived_timezone_preserves_dst_ambiguity(client: Any) -> None:
    earlier = client.post(
        "/api/chart",
        json=_chart_payload(
            tz=None,
            datetime_local="2026-11-01T01:30:00",
            latitude=40.7128,
            longitude=-74.006,
        ),
    )
    assert earlier.status_code == 200
    birth = earlier.json()["birth"]
    assert birth["tz"] == "America/New_York"
    assert birth["ambiguous"] is True
    assert birth["nonexistent"] is False
    assert birth["utc_offset_seconds"] == -14400
    assert birth["utc_datetime"] == "2026-11-01T05:30:00Z"

    later = client.post(
        "/api/chart",
        json=_chart_payload(
            tz=None,
            offset_preference="later",
            datetime_local="2026-11-01T01:30:00",
            latitude=40.7128,
            longitude=-74.006,
        ),
    )
    assert later.status_code == 200
    later_birth = later.json()["birth"]
    assert later_birth["tz"] == "America/New_York"
    assert later_birth["ambiguous"] is True
    assert later_birth["utc_offset_seconds"] == -18000
    assert later_birth["utc_datetime"] == "2026-11-01T06:30:00Z"


def test_chart_timezone_unresolved_for_ocean_coordinates(client: Any) -> None:
    response = client.post(
        "/api/chart",
        json=_chart_payload(tz=None, latitude=0.0, longitude=-140.0),
    )
    assert response.status_code == 400
    _assert_error(response.json(), "timezone_unresolved")


def test_chart_timezone_unresolved_on_resolver_exception(
    client: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    app_module = sys.modules["astrolabio.api.app"]

    def _boom(latitude: float, longitude: float) -> str | None:
        raise RuntimeError("resolver exploded")

    monkeypatch.setattr(app_module, "coords_to_tz", _boom)
    response = client.post("/api/chart", json=_chart_payload(tz=None))
    assert response.status_code == 400
    _assert_error(response.json(), "timezone_unresolved")


def test_chart_explicit_offset_honored_verbatim_with_land_coords(client: Any) -> None:
    response = client.post(
        "/api/chart",
        json=_chart_payload(
            tz=None,
            utc_offset_seconds=-11188,
            datetime_local="2026-06-15T12:00:00",
            latitude=38.7223,
            longitude=-9.1393,
        ),
    )
    assert response.status_code == 200
    birth = response.json()["birth"]
    # Explicit offset wins; coordinates (Lisbon) are NOT used for derivation.
    assert birth["tz"] is None
    assert birth["utc_offset_seconds"] == -11188


def test_chart_both_tz_and_offset_present_is_still_422(client: Any) -> None:
    response = client.post(
        "/api/chart",
        json=_chart_payload(
            tz="UTC",
            utc_offset_seconds=0,
            latitude=38.7223,
            longitude=-9.1393,
        ),
    )
    assert response.status_code == 422
    body = response.json()
    assert isinstance(body["detail"], list) and body["detail"]
    assert "meta" not in body
    assert set(body) == {"detail"}


def test_core_does_not_pull_in_tzfpy_or_api() -> None:
    # SPEC §6 / §7.11: tzfpy stays an adapter-only dependency. Importing the
    # pure core in a fresh interpreter must not load tzfpy or astrolabio.api.
    script = (
        "import sys\n"
        "import astrolabio.aspects, astrolabio.birth, astrolabio.boundaries\n"
        "import astrolabio.chart, astrolabio.chiron, astrolabio.dignities\n"
        "import astrolabio.ephemeris, astrolabio.houses, astrolabio.ingresses\n"
        "import astrolabio.model, astrolabio.birth\n"
        "assert 'tzfpy' not in sys.modules, 'core import pulled in tzfpy'\n"
        "leaked = [m for m in sys.modules if m.startswith('astrolabio.api')]\n"
        "assert not leaked, f'core import pulled in api modules: {leaked}'\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=BACKEND_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    # Static boundary: only the api adapter package may reference tzfpy.
    src_root = BACKEND_ROOT / "src" / "astrolabio"
    offenders = [
        str(path.relative_to(src_root))
        for path in src_root.rglob("*.py")
        if "tzfpy" in path.read_text(encoding="utf-8")
        and path.relative_to(src_root).parts[0] != "api"
    ]
    assert offenders == []


def test_api_error_code_enum_matches_openapi_contract() -> None:
    from astrolabio.api.schemas import ApiErrorCode

    block = _openapi_schema_block("ApiErrorCode")
    contract_values: set[str] = set()
    for line in block:
        stripped = line.strip()
        if stripped.startswith("enum:"):
            raw = stripped.split(":", 1)[1].strip()
            assert raw.startswith("[") and raw.endswith("]")
            contract_values = {
                item.strip() for item in raw[1:-1].split(",") if item.strip()
            }
    assert contract_values, "ApiErrorCode enum missing from openapi.yaml"
    assert contract_values == {code.value for code in ApiErrorCode}
    assert "timezone_unresolved" in contract_values


def test_chart_conforms_to_openapi_v060_schema(client: Any) -> None:
    birth_schema = _openapi_object_schema("BirthInput")
    assert birth_schema["additional_properties"] is False
    assert birth_schema["required"] == {"datetime_local", "latitude", "longitude"}
    assert birth_schema["properties"] == birth_schema["required"] | {
        "tz",
        "utc_offset_seconds",
        "altitude_m",
        "offset_preference",
    }
    resolved_schema = _openapi_object_schema("ResolvedBirth")
    assert resolved_schema["additional_properties"] is False
    assert resolved_schema["required"] == BIRTH_KEYS
    assert resolved_schema["properties"] == BIRTH_KEYS
    chart_schema = _openapi_object_schema("ChartResponse")
    assert chart_schema["additional_properties"] is False
    assert chart_schema["required"] == {
        "birth",
        "house_system",
        "bodies",
        "chiron_unavailable_reason",
        "angles",
        "houses",
        "aspects",
        "dignities",
        "constellation_sectors",
        "meta",
    }
    # Contract 0.6.0 adds sky as an optional property (not in required).
    assert chart_schema["properties"] == chart_schema["required"] | {"sky"}

    sky_schema = _openapi_object_schema("SkyBlock")
    assert sky_schema["additional_properties"] is False
    assert sky_schema["required"] == SKY_KEYS
    assert sky_schema["properties"] == SKY_KEYS
    star_schema = _openapi_object_schema("StarPosition")
    assert star_schema["additional_properties"] is False
    assert star_schema["required"] == STAR_KEYS
    assert star_schema["properties"] == STAR_KEYS

    # Derivative path (neither tz nor utc_offset_seconds in request body) must
    # still emit a full response conforming to the 0.6.0 declared shape.
    response = client.post(
        "/api/chart",
        json={
            "birth": {
                "datetime_local": "2026-06-15T12:00:00",
                "latitude": 38.7223,
                "longitude": -9.1393,
            }
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert set(body) == chart_schema["properties"]
    assert chart_schema["required"] <= set(body)
    assert set(body["birth"]) == resolved_schema["properties"]
    assert resolved_schema["required"] <= set(body["birth"])
    assert body["birth"]["tz"] == "Europe/Lisbon"
    assert isinstance(body["bodies"], list)
    assert isinstance(body["houses"], list)


def test_chart_2649_instant_and_sectors(client: Any) -> None:
    response = client.post(
        "/api/chart",
        json=_chart_payload(datetime_local="2649-12-31T23:59:59", tz="UTC"),
    )
    assert response.status_code == 200
    body = response.json()
    sectors = body["constellation_sectors"]
    assert len(sectors) == 13
    nulls = [sector for sector in sectors if sector["span_degrees"] is None]
    assert len(nulls) == 1
    assert nulls[0]["constellation"] == "sagittarius"
    capricornus = next(
        sector for sector in sectors if sector["constellation"] == "capricornus"
    )
    assert capricornus["span_degrees"] is not None
    assert body["birth"]["utc_datetime"] == "2649-12-31T23:59:59Z"


def test_chart_chiron_coverage_edges(client: Any) -> None:
    inside_start = client.post(
        "/api/chart",
        json=_chart_payload(datetime_local="1600-01-01T00:00:00", tz="UTC"),
    )
    assert inside_start.status_code == 200
    body = inside_start.json()
    assert body["chiron_unavailable_reason"] is None
    assert len(body["bodies"]) == 12
    assert body["bodies"][-1]["name"] == "chiron"
    assert len(body["dignities"]) == 12

    outside_start = client.post(
        "/api/chart",
        json=_chart_payload(datetime_local="1599-12-31T23:59:59", tz="UTC"),
    )
    assert outside_start.status_code == 200
    body = outside_start.json()
    assert body["chiron_unavailable_reason"] == "outside_chiron_coverage"
    assert len(body["bodies"]) == 11
    assert len(body["dignities"]) == 11
    assert all(
        a["body_a"] != "chiron" and a["body_b"] != "chiron" for a in body["aspects"]
    )

    inside_end = client.post(
        "/api/chart",
        json=_chart_payload(datetime_local="2500-12-31T00:00:00", tz="UTC"),
    )
    assert inside_end.status_code == 200
    assert inside_end.json()["chiron_unavailable_reason"] is None
    assert len(inside_end.json()["bodies"]) == 12

    outside_end = client.post(
        "/api/chart",
        json=_chart_payload(datetime_local="2500-12-31T00:00:01", tz="UTC"),
    )
    assert outside_end.status_code == 200
    assert outside_end.json()["chiron_unavailable_reason"] == "outside_chiron_coverage"
    assert len(outside_end.json()["bodies"]) == 11


def test_geocode_endpoint_missing_key_is_502_with_no_store(client: Any) -> None:
    response = client.get("/api/geocode", params={"address": "Sao Paulo"})
    assert response.status_code == 502
    body = response.json()
    _assert_error(body, "upstream_unavailable")
    assert "key" not in body["detail"].lower()
    assert response.headers.get("cache-control") == "no-store"


def test_geocode_endpoint_validation(client: Any) -> None:
    for params in (
        {},
        {"address": ""},
        {"address": "   "},
        {"address": "x" * 257},
        {"address": "ok", "language": "bad lang"},
        {"address": "ok", "language": "x"},
    ):
        response = client.get("/api/geocode", params=params)
        assert response.status_code == 422, params
        body = response.json()
        assert isinstance(body["detail"], list) and body["detail"]
        assert {"loc", "msg", "type"} <= set(body["detail"][0])


def test_geocode_endpoint_with_fake_provider(make_client: Any) -> None:
    seen_urls: list[str] = []

    def transport(url: str, timeout: float) -> bytes:
        seen_urls.append(url)
        assert timeout == 5.0
        if "ZeroResults" in url:
            return b'{"status":"ZERO_RESULTS","results":[]}'
        if "BadKey" in url:
            return b'{"status":"REQUEST_DENIED","error_message":"secret key bad"}'
        if "Boom" in url:
            raise TimeoutError("upstream timed out with key=FAKEKEY")
        return (
            b'{"status":"OK","results":[{"formatted_address":'
            b'"Av. Paulista, Sao Paulo", "geometry":{"location":'
            b'{"lat":-23.5614,"lng":-46.6559}}, "place_id":"place1",'
            b'"types":["street_address"]}]}'
        )

    geocoder = GoogleGeocoder("FAKEKEY", transport=transport)
    client = make_client(geocoder=geocoder)
    ok = client.get(
        "/api/geocode",
        params={"address": "  Avenida Paulista, Sao Paulo  ", "language": "pt-BR"},
    )
    assert ok.status_code == 200
    assert ok.headers.get("cache-control") == "no-store"
    body = ok.json()
    assert set(body) == {"results", "meta"}
    _assert_meta(body["meta"])
    assert body["results"] == [
        {
            "formatted_address": "Av. Paulista, Sao Paulo",
            "latitude": -23.5614,
            "longitude": -46.6559,
            "place_id": "place1",
            "types": ["street_address"],
            "time_zone": "America/Sao_Paulo",
        }
    ]
    assert seen_urls
    assert "Avenida+Paulista" in seen_urls[0]
    assert "language=pt-BR" in seen_urls[0]
    assert "key=FAKEKEY" in seen_urls[0]
    # Trimmed address must have been forwarded: no leading/trailing spaces.
    assert "address=Avenida" in seen_urls[0]

    empty = client.get("/api/geocode", params={"address": "ZeroResults"})
    assert empty.status_code == 200
    assert empty.json()["results"] == []
    assert empty.headers.get("cache-control") == "no-store"

    denied = client.get("/api/geocode", params={"address": "BadKey"})
    assert denied.status_code == 502
    assert denied.json() == {
        "detail": "Geocoding service unavailable",
        "code": "upstream_unavailable",
    }
    assert "secret" not in denied.text
    assert "FAKEKEY" not in denied.text
    assert denied.headers.get("cache-control") == "no-store"

    timeout = client.get("/api/geocode", params={"address": "Boom"})
    assert timeout.status_code == 502
    assert "FAKEKEY" not in timeout.text
    assert "timed out" not in timeout.text

    # No caching/persistence: two identical queries hit the provider twice.
    before = len(seen_urls)
    assert (
        client.get("/api/geocode", params={"address": "Sao Paulo"}).status_code == 200
    )
    assert (
        client.get("/api/geocode", params={"address": "Sao Paulo"}).status_code == 200
    )
    assert len(seen_urls) == before + 2


def test_geocode_endpoint_derives_time_zone_per_result(make_client: Any) -> None:
    def transport(url: str, timeout: float) -> bytes:
        return (
            b'{"status":"OK","results":['
            b'{"formatted_address":"Sao Paulo","geometry":{"location":'
            b'{"lat":-23.5614,"lng":-46.6559}},"place_id":"p1",'
            b'"types":["locality"]},'
            b'{"formatted_address":"Mid-Pacific","geometry":{"location":'
            b'{"lat":0.0,"lng":-140.0}},"place_id":"p2",'
            b'"types":["natural_feature"]},'
            b'{"formatted_address":"New York","geometry":{"location":'
            b'{"lat":40.7128,"lng":-74.006}},"place_id":"p3",'
            b'"types":["locality"]}]}'
        )

    client = make_client(geocoder=GoogleGeocoder("FAKEKEY", transport=transport))
    response = client.get("/api/geocode", params={"address": "mixed"})
    assert response.status_code == 200
    body = response.json()
    by_place = {item["place_id"]: item for item in body["results"]}
    assert set(by_place) == {"p1", "p2", "p3"}
    assert by_place["p1"]["time_zone"] == "America/Sao_Paulo"
    assert by_place["p2"]["time_zone"] is None
    assert by_place["p3"]["time_zone"] == "America/New_York"
    assert set(by_place["p1"]) == {
        "formatted_address",
        "latitude",
        "longitude",
        "place_id",
        "types",
        "time_zone",
    }


def test_geocode_time_zone_failure_is_null_and_never_fails_geocode(
    make_client: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    def transport(url: str, timeout: float) -> bytes:
        return (
            b'{"status":"OK","results":[{"formatted_address":"Sao Paulo",'
            b'"geometry":{"location":{"lat":-23.5614,"lng":-46.6559}},'
            b'"place_id":"p1","types":["locality"]}]}'
        )

    def _boom(latitude: float, longitude: float) -> str | None:
        raise RuntimeError("lookup exploded")

    import sys

    app_module = sys.modules["astrolabio.api.app"]
    monkeypatch.setattr(app_module, "coords_to_tz", _boom)
    client = make_client(geocoder=GoogleGeocoder("FAKEKEY", transport=transport))
    response = client.get("/api/geocode", params={"address": "Sao Paulo"})
    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 1
    assert results[0]["time_zone"] is None


def test_geocode_endpoint_tzfpy_absent_returns_200_with_null_zones(
    make_client: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    def transport(url: str, timeout: float) -> bytes:
        return (
            b'{"status":"OK","results":['
            b'{"formatted_address":"Sao Paulo","geometry":{"location":'
            b'{"lat":-23.5614,"lng":-46.6559}},"place_id":"p1",'
            b'"types":["locality"]},'
            b'{"formatted_address":"Mid-Pacific","geometry":{"location":'
            b'{"lat":0.0,"lng":-140.0}},"place_id":"p2",'
            b'"types":["natural_feature"]}]}'
        )

    client = make_client(geocoder=GoogleGeocoder("FAKEKEY", transport=transport))
    # Simulate tzfpy not being installed: its lazy import must fail contained.
    monkeypatch.setitem(sys.modules, "tzfpy", None)
    response = client.get("/api/geocode", params={"address": "anywhere"})
    assert response.status_code == 200
    assert response.headers.get("cache-control") == "no-store"
    results = response.json()["results"]
    assert len(results) == 2
    for result in results:
        assert result["time_zone"] is None


def test_geocode_results_conform_to_openapi_v040_schema(make_client: Any) -> None:
    schema = _openapi_geocode_result_schema()
    assert schema["additional_properties"] is False
    assert schema["required"] == {
        "formatted_address",
        "latitude",
        "longitude",
        "place_id",
        "types",
    }
    assert "time_zone" not in schema["required"]
    assert schema["properties"] == schema["required"] | {"time_zone"}
    assert schema["time_zone_type"] is not None
    assert "string" in schema["time_zone_type"]
    assert "null" in schema["time_zone_type"]

    def transport(url: str, timeout: float) -> bytes:
        return (
            b'{"status":"OK","results":['
            b'{"formatted_address":"Sao Paulo","geometry":{"location":'
            b'{"lat":-23.5614,"lng":-46.6559}},"place_id":"p1",'
            b'"types":["locality"]},'
            b'{"formatted_address":"Mid-Pacific","geometry":{"location":'
            b'{"lat":0.0,"lng":-140.0}},"place_id":"p2",'
            b'"types":["natural_feature"]}]}'
        )

    client = make_client(geocoder=GoogleGeocoder("FAKEKEY", transport=transport))
    response = client.get("/api/geocode", params={"address": "mixed"})
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"results", "meta"}
    [[land, ocean]] = [body["results"]]
    for result in (land, ocean):
        # additionalProperties: false -> exact property set, all required present.
        assert set(result) == schema["properties"]
        assert schema["required"] <= set(result)
        assert result["time_zone"] is None or isinstance(result["time_zone"], str)
    assert land["time_zone"] == "America/Sao_Paulo"
    assert ocean["time_zone"] is None


def test_geocode_rate_limit_and_upstream_error_unit() -> None:
    now = [100.0]
    calls = [0]

    def transport(url: str, timeout: float) -> bytes:
        calls[0] += 1
        return b'{"status":"ZERO_RESULTS","results":[]}'

    geocoder = GoogleGeocoder(
        "KEY",
        rate_limit_per_second=10.0,
        transport=transport,
        clock=lambda: now[0],
    )
    for _ in range(10):
        assert geocoder.search("place") == []
    with pytest.raises(GeocodeUpstreamError):
        geocoder.search("place")
    assert calls[0] == 10
    now[0] += 0.5
    assert geocoder.search("place") == []
    assert calls[0] == 11

    no_key = GoogleGeocoder(None, transport=transport)
    with pytest.raises(GeocodeUpstreamError):
        no_key.search("place")


def test_static_frontend_serving_does_not_shadow_api(
    tmp_path: Path, make_client: Any
) -> None:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html><body>SPA</body></html>")
    (dist / "assets" / "app.js").write_text("console.log('astrolabio');")
    client = make_client(frontend_dist=dist)

    root = client.get("/")
    assert root.status_code == 200
    assert "SPA" in root.text
    asset = client.get("/assets/app.js")
    assert asset.status_code == 200
    assert "astrolabio" in asset.text
    route = client.get("/some/client/route")
    assert route.status_code == 200
    assert "SPA" in route.text
    # API routes are not shadowed by the SPA fallback.
    cap = client.get("/api/capabilities")
    assert cap.status_code == 200
    assert cap.json()["supported_year_min"] == 1550
    health = client.get("/healthz")
    assert health.status_code == 200
    assert health.json() == {"status": "ok"}
    unknown_api = client.get("/api/does-not-exist")
    assert unknown_api.status_code == 404
    missing_asset = client.get("/assets/missing.js")
    assert missing_asset.status_code == 404


def test_static_frontend_cache_headers_and_missing_files(
    tmp_path: Path, make_client: Any
) -> None:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html><body>SPA</body></html>")
    (dist / "assets" / "index-abc123.js").write_text("console.log('astrolabio');")
    (dist / "favicon.svg").write_text("<svg></svg>")
    client = make_client(frontend_dist=dist)

    # index.html must revalidate so stale HTML does not survive deploys.
    for index_path in ("/", "/index.html"):
        index = client.get(index_path)
        assert index.status_code == 200
        assert "SPA" in index.text
        assert index.headers["cache-control"] == "no-cache"

    # Content-hashed Vite bundles under assets/ are immutable.
    asset = client.get("/assets/index-abc123.js")
    assert asset.status_code == 200
    assert "astrolabio" in asset.text
    assert asset.headers["cache-control"] == "public, max-age=31536000, immutable"

    # Non-hashed static files revalidate.
    favicon = client.get("/favicon.svg")
    assert favicon.status_code == 200
    assert favicon.headers["cache-control"] == "no-cache"

    # Missing file-extension paths 404, never index.html with HTTP 200.
    for missing in (
        "/assets/anything.js",
        "/assets/index-STALE.css",
        "/foo.css",
    ):
        response = client.get(missing)
        assert response.status_code == 404
        assert "SPA" not in response.text

    # Extensionless routes keep the SPA fallback.
    route = client.get("/some/route")
    assert route.status_code == 200
    assert "SPA" in route.text


def test_static_frontend_traversal_never_escapes_dist(
    tmp_path: Path, make_client: Any
) -> None:
    secret_txt = tmp_path / "secret.txt"
    secret_txt.write_text("TOP-SECRET-OUTSIDE-DIST")
    secret_no_ext = tmp_path / "secret"
    secret_no_ext.write_text("TOP-SECRET-OUTSIDE-DIST")
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html><body>SPA</body></html>")
    (dist / "assets" / "app.js").write_text("console.log('astrolabio');")
    client = make_client(frontend_dist=dist)

    for attempt in (
        "/assets/%2e%2e/%2e%2e/etc/passwd",
        "/assets/..%2f..%2fetc%2fpasswd",
        "/assets/%2e%2e/secret.txt",
        "/assets/%2e%2e/%2e%2e/secret",
    ):
        response = client.get(attempt)
        assert attempt  # keep attempt visible on failure
        assert response.status_code == 404
        assert "TOP-SECRET" not in response.text
        assert "root:" not in response.text

    # TestClient/httpx collapses raw dot segments before the request reaches
    # the app (turning this into an extensionless SPA route); assert it never
    # leaks an outside file either way.
    raw = client.get("/assets/../../etc/passwd")
    assert raw.status_code in (200, 404)
    assert "root:" not in raw.text


def test_settings_reads_env_and_ignores_blank_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GOOGLE_GEOCODER_API_KEY", "  env-key  ")
    settings = Settings(_env_file=None)  # type: ignore[call-arg]
    assert settings.google_geocoder_api_key == "env-key"
    monkeypatch.setenv("GOOGLE_GEOCODER_API_KEY", "   ")
    settings_blank = Settings(_env_file=None)  # type: ignore[call-arg]
    assert settings_blank.google_geocoder_api_key is None


def test_static_meta_delta_t_is_evaluated_at_computed_at(client: Any) -> None:
    body = client.get("/api/capabilities").json()
    computed_at = datetime.fromisoformat(
        body["meta"]["computed_at"].replace("Z", "+00:00")
    )
    assert body["meta"]["delta_t"] == pytest.approx(delta_t_at(computed_at), abs=1e-9)
    ingress = client.get("/api/ingress", params={"year": 2026}).json()
    computed_at_ingress = datetime.fromisoformat(
        ingress["meta"]["computed_at"].replace("Z", "+00:00")
    )
    assert ingress["meta"]["delta_t"] == pytest.approx(
        delta_t_at(computed_at_ingress), abs=1e-9
    )
    assert len({entry["delta_t"] for entry in ingress["ingresses"]}) > 1


def test_internal_error_response_is_generic_and_has_no_meta(
    make_client: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from astrolabio.chart import ChartCalculator

    def _boom(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError("secret internal failure detail")

    monkeypatch.setattr(ChartCalculator, "compute", _boom)
    client = make_client(raise_server_exceptions=False)
    response = client.post("/api/chart", json=_chart_payload())
    assert response.status_code == 500
    body = response.json()
    assert body == {
        "detail": "Internal server error",
        "code": "internal_error",
    }
    assert "secret" not in response.text


def test_ingress_local_preserves_subminute_lmt_offset(client: Any) -> None:
    response = client.get(
        "/api/ingress", params={"year": 1600, "tz": "America/Sao_Paulo"}
    )
    assert response.status_code == 200
    local = response.json()["ingresses"][0]["ingress_local"]
    assert local is not None
    assert local.endswith("-03:06:28")
