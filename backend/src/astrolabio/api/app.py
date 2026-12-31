"""FastAPI adapter for Astrolabio (thin web layer over the pure core).

Implements all six contract endpoints (``backend/openapi.yaml`` v0.6.0):
``/healthz``, ``/api/capabilities``, ``/api/constellations``, ``/api/chart``,
``/api/ingress`` and ``/api/geocode``. Calculation logic lives in the
web-free core modules; this module only validates/parses requests, maps core
results to the contract's wire models, and attaches the accuracy ``meta``
envelope. Static frontend serving (``frontend/dist``) is added only when the
build directory exists and never shadows ``/api``.
"""

from __future__ import annotations

import logging
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Final, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import Field, field_validator

from astrolabio.api.geocode import GeocodeUpstreamError, GoogleGeocoder
from astrolabio.api.reference import (
    BOUNDARY_DATASET_SOURCE,
    CONSTELLATION_ABBREVIATIONS,
    CONSTELLATION_GLYPHS,
    STAR_CATALOG_SOURCE,
)
from astrolabio.api.schemas import (
    Angles,
    ApiErrorCode,
    ApiErrorResponse,
    Aspect,
    AspectOrbs,
    BirthInput,
    BodyPosition,
    CapabilitiesResponse,
    ChartMeta,
    ChartRequest,
    ChartResponse,
    ConstellationInfo,
    ConstellationSector,
    ConstellationsResponse,
    Dignity,
    GeocodeResponse,
    GeocodeResult,
    HealthResponse,
    HouseCusp,
    IngressEntry,
    IngressResponse,
    Meta,
    ResolvedBirth,
    SkyBlock,
    StarPosition,
    _StrictModel,
)
from astrolabio.api.settings import REPO_ROOT, Settings, get_settings
from astrolabio.api.timezone import coords_to_tz
from astrolabio.aspects import aspect_orbs_by_name
from astrolabio.birth import InvalidTimezoneError, ResolvedBirthData, resolve_birth
from astrolabio.boundaries import BoundaryCatalog, load_catalog
from astrolabio.chart import ChartCalculator, ChartResult
from astrolabio.chiron import (
    CHIRON_COVERAGE_MAX_YEAR,
    CHIRON_COVERAGE_MIN_YEAR,
    ChironTable,
    load_chiron_table,
)
from astrolabio.dignities import ecliptic_rulers
from astrolabio.ephemeris import (
    SUPPORTED_YEAR_MAX,
    SUPPORTED_YEAR_MIN,
    Ephemeris,
    YearOutOfRangeError,
    delta_t_at,
)
from astrolabio.ingresses import (
    IngressCalculator,
    format_duration_hms,
)
from astrolabio.model import (
    ALL_BODY_NAMES,
    ECLIPTIC_CONSTELLATIONS,
    EphemerisMode,
    Frame,
    HouseSystem,
)
from astrolabio.stars import (
    STAR_CATALOG_FRAME,
    STAR_CATALOG_MAGNITUDE_LIMIT,
    StarCatalog,
    load_star_catalog,
)

logger = logging.getLogger("astrolabio.api")

_ASPECT_ANGLE_LITERAL: Final[dict[float, Literal[0, 60, 90, 120, 180]]] = {
    0.0: 0,
    60.0: 60,
    90.0: 90,
    120.0: 120,
    180.0: 180,
}


class GeocodeQuery(_StrictModel):
    """Query parameters for GET /api/geocode (address trimmed server-side)."""

    address: str = Field(min_length=1, max_length=256)
    language: str | None = Field(
        default=None,
        min_length=1,
        pattern=r"^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$",
    )

    @field_validator("address")
    @classmethod
    def _trim_address(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("address must not be blank")
        return stripped


class AppServices:
    """Lazily constructed calculation services (never touched by /healthz)."""

    def __init__(self, data_dir: Path | None = None) -> None:
        self._data_dir = data_dir
        self._lock = threading.RLock()
        self._ephemeris: Ephemeris | None = None
        self._catalog: BoundaryCatalog | None = None
        self._chiron: ChironTable | None = None
        self._ingress: IngressCalculator | None = None
        self._stars: StarCatalog | None = None
        self._chart: ChartCalculator | None = None

    @property
    def ephemeris(self) -> Ephemeris:
        if self._ephemeris is None:
            with self._lock:
                if self._ephemeris is None:
                    self._ephemeris = Ephemeris(self._data_dir)
        return self._ephemeris

    @property
    def catalog(self) -> BoundaryCatalog:
        if self._catalog is None:
            with self._lock:
                if self._catalog is None:
                    self._catalog = load_catalog(self._data_dir)
        return self._catalog

    @property
    def chiron_table(self) -> ChironTable:
        if self._chiron is None:
            with self._lock:
                if self._chiron is None:
                    self._chiron = load_chiron_table(self._data_dir)
        return self._chiron

    @property
    def ingress_calculator(self) -> IngressCalculator:
        if self._ingress is None:
            with self._lock:
                if self._ingress is None:
                    self._ingress = IngressCalculator(self.ephemeris, self.catalog)
        return self._ingress

    @property
    def star_catalog(self) -> StarCatalog:
        if self._stars is None:
            with self._lock:
                if self._stars is None:
                    self._stars = load_star_catalog(self._data_dir)
        return self._stars

    @property
    def chart_calculator(self) -> ChartCalculator:
        if self._chart is None:
            with self._lock:
                if self._chart is None:
                    self._chart = ChartCalculator(
                        self.ephemeris,
                        self.catalog,
                        self.chiron_table,
                        self.ingress_calculator,
                        self.star_catalog,
                    )
        return self._chart


def _now() -> datetime:
    return datetime.now(UTC)


def _meta_at(now: datetime) -> Meta:
    return Meta(
        frame=Frame.ECLIPTIC_OF_DATE,
        delta_t=delta_t_at(now),
        ephemeris_mode=EphemerisMode.DE440_APPARENT,
        computed_at=now,
    )


def _error_response(
    status_code: int,
    code: ApiErrorCode,
    detail: str,
    *,
    supported_year_min: int | None = None,
    supported_year_max: int | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    payload = ApiErrorResponse(
        detail=detail,
        code=code,
        supported_year_min=supported_year_min,
        supported_year_max=supported_year_max,
    )
    return JSONResponse(
        status_code=status_code,
        content=jsonable_encoder(payload, exclude_none=True),
        headers=headers,
    )


def _validated_zone(tz: str | None) -> ZoneInfo | None:
    if tz is None:
        return None
    try:
        return ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError, OSError) as exc:
        raise InvalidTimezoneError(tz) from exc


def _attach_time_zone(result: GeocodeResult) -> GeocodeResult:
    """Derive ``time_zone`` from the result's own coordinates; miss/error -> None."""
    try:
        time_zone = coords_to_tz(result.latitude, result.longitude)
    except Exception:
        time_zone = None
    return result.model_copy(update={"time_zone": time_zone})


def _resolved_birth_schema(data: ResolvedBirthData) -> ResolvedBirth:
    return ResolvedBirth(
        datetime_local=data.datetime_local,
        tz=data.tz,
        utc_offset_seconds=data.utc_offset_seconds,
        utc_datetime=data.utc_datetime,
        latitude=data.latitude,
        longitude=data.longitude,
        altitude_m=data.altitude_m,
        ambiguous=data.ambiguous,
        nonexistent=data.nonexistent,
    )


def _aspect_orbs_schema() -> AspectOrbs:
    orbs = aspect_orbs_by_name()
    return AspectOrbs(
        conjunction=orbs["conjunction"],
        sextile=orbs["sextile"],
        square=orbs["square"],
        trine=orbs["trine"],
        opposition=orbs["opposition"],
    )


def _chart_response(chart: ChartResult) -> ChartResponse:
    bodies = [
        BodyPosition(
            name=body.name,
            longitude=body.longitude,
            latitude=body.latitude,
            speed=body.speed,
            constellation=body.constellation,
            degree_in_constellation=body.degree_in_constellation,
            retrograde=body.retrograde,
            house=body.house,
        )
        for body in chart.bodies
    ]
    houses = [
        HouseCusp(
            house=house.house,
            cusp_longitude=house.cusp_longitude,
            constellation=house.constellation,
            ruler=house.ruler,
        )
        for house in chart.houses
    ]
    aspects = [
        Aspect(
            body_a=hit.body_a,
            body_b=hit.body_b,
            type=hit.type,
            angle=_ASPECT_ANGLE_LITERAL[hit.angle],
            separation=hit.separation,
            orb=hit.orb,
            applying=hit.applying,
        )
        for hit in chart.aspects
    ]
    dignities = [
        Dignity(
            body=dignity.body,
            constellation=dignity.constellation,
            domicile_ruler=dignity.domicile_ruler,
            exaltation_ruler=dignity.exaltation_ruler,
            in_domicile=dignity.in_domicile,
            in_exaltation=dignity.in_exaltation,
        )
        for dignity in chart.dignities
    ]
    sectors = [
        ConstellationSector(
            constellation=sector.constellation,
            start_longitude=sector.start_longitude,
            span_degrees=sector.span_degrees,
        )
        for sector in chart.constellation_sectors
    ]
    sky = SkyBlock(
        stars=[
            StarPosition(
                catalog_id=star.catalog_id,
                name=star.name,
                magnitude=star.magnitude,
                longitude=star.longitude,
                latitude=star.latitude,
            )
            for star in chart.stars
        ],
        star_catalog_frame=STAR_CATALOG_FRAME,
        star_catalog_source=STAR_CATALOG_SOURCE,
        star_catalog_magnitude_limit=STAR_CATALOG_MAGNITUDE_LIMIT,
    )
    return ChartResponse(
        birth=_resolved_birth_schema(chart.birth),
        house_system=chart.house_system,
        bodies=bodies,
        chiron_unavailable_reason=chart.chiron_unavailable_reason,
        angles=Angles(asc=chart.angles.asc, mc=chart.angles.mc),
        houses=houses,
        aspects=aspects,
        dignities=dignities,
        constellation_sectors=sectors,
        meta=ChartMeta(
            frame=Frame.ECLIPTIC_OF_DATE,
            delta_t=chart.delta_t,
            ephemeris_mode=EphemerisMode.DE440_APPARENT,
            computed_at=chart.computed_at,
            aspect_orbs=_aspect_orbs_schema(),
        ),
        sky=sky,
    )


def create_app(
    settings: Settings | None = None,
    *,
    data_dir: Path | str | None = None,
    geocoder: GoogleGeocoder | None = None,
    frontend_dist: Path | str | None = None,
) -> FastAPI:
    """Build the FastAPI application with all six contract endpoints."""
    active_settings = settings if settings is not None else get_settings()
    resolved_data_dir = (
        Path(data_dir) if data_dir is not None else active_settings.data_dir
    )
    app = FastAPI(
        title="Astrolabio API",
        version="0.6.0",
        description=(
            "Astronomically accurate natal charts over the 13 real IAU "
            "ecliptic constellations (SPEC §1-§3)."
        ),
    )
    app.state.settings = active_settings
    app.state.services = AppServices(resolved_data_dir)
    app.state.geocoder = (
        geocoder
        if geocoder is not None
        else GoogleGeocoder(
            active_settings.google_geocoder_api_key,
            rate_limit_per_second=active_settings.geocode_rate_limit_per_second,
        )
    )

    @app.exception_handler(RequestValidationError)
    async def _validation_error_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        del request
        errors: list[dict[str, object]] = []
        for error in exc.errors():
            item: dict[str, object] = {
                "loc": list(error.get("loc", ())),
                "msg": str(error.get("msg", "")),
                "type": str(error.get("type", "")),
            }
            if "input" in error:
                item["input"] = jsonable_encoder(
                    error["input"], custom_encoder={Exception: str}
                )
            if "ctx" in error:
                item["ctx"] = jsonable_encoder(
                    error["ctx"], custom_encoder={Exception: str}
                )
            if "url" in error:
                item["url"] = str(error["url"])
            errors.append(item)
        return JSONResponse(status_code=422, content={"detail": errors})

    @app.exception_handler(Exception)
    async def _unhandled_error_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        logger.exception("unhandled error on %s", request.url.path)
        del exc
        return _error_response(
            500, ApiErrorCode.INTERNAL_ERROR, "Internal server error"
        )

    # ------------------------------------------------------------- health

    @app.get("/healthz", response_model=HealthResponse, tags=["System"])
    def get_healthz() -> HealthResponse:
        """Liveness probe: constant-time, dependency-free, no meta."""
        return HealthResponse(status="ok")

    # ------------------------------------------------------- reference API

    @app.get(
        "/api/capabilities",
        response_model=CapabilitiesResponse,
        tags=["Reference"],
    )
    def get_capabilities() -> CapabilitiesResponse:
        now = _now()
        orbs = _aspect_orbs_schema()
        return CapabilitiesResponse(
            supported_year_min=SUPPORTED_YEAR_MIN,
            supported_year_max=SUPPORTED_YEAR_MAX,
            chiron_coverage_min_year=CHIRON_COVERAGE_MIN_YEAR,
            chiron_coverage_max_year=CHIRON_COVERAGE_MAX_YEAR,
            house_systems=list(HouseSystem),
            bodies=list(ALL_BODY_NAMES),
            ecliptic_constellations=list(ECLIPTIC_CONSTELLATIONS),
            aspect_orbs=orbs,
            meta=_meta_at(now),
        )

    @app.get(
        "/api/constellations",
        response_model=ConstellationsResponse,
        tags=["Reference"],
    )
    def get_constellations() -> ConstellationsResponse:
        now = _now()
        rulers = ecliptic_rulers()
        constellations = [
            ConstellationInfo(
                name=constellation,
                order=index,
                glyph=CONSTELLATION_GLYPHS[constellation.value],
                abbreviation=CONSTELLATION_ABBREVIATIONS[constellation.value],
                domicile_ruler=rulers[constellation][0],
                exaltation_ruler=rulers[constellation][1],
            )
            for index, constellation in enumerate(ECLIPTIC_CONSTELLATIONS)
        ]
        return ConstellationsResponse(
            constellations=constellations,
            boundary_dataset_frame="B1875",
            boundary_dataset_source=BOUNDARY_DATASET_SOURCE,
            meta=_meta_at(now),
        )

    @app.get("/api/ingress", response_model=IngressResponse, tags=["Reference"])
    def get_ingress(
        request: Request,
        year: Annotated[int, Query(ge=SUPPORTED_YEAR_MIN, le=SUPPORTED_YEAR_MAX)],
        tz: Annotated[str | None, Query(min_length=1)] = None,
    ) -> IngressResponse | JSONResponse:
        try:
            zone = _validated_zone(tz)
        except InvalidTimezoneError as exc:
            return _error_response(400, ApiErrorCode.INVALID_TIMEZONE, str(exc))
        now = _now()
        services: AppServices = request.app.state.services
        table = services.ingress_calculator.for_year(year)
        entries: list[IngressEntry] = []
        for event, duration in zip(table.events, table.durations_seconds, strict=True):
            local = event.utc_datetime.astimezone(zone) if zone is not None else None
            entries.append(
                IngressEntry(
                    constellation=event.constellation,
                    ingress_utc=event.utc_datetime,
                    ingress_local=local,
                    delta_t=event.delta_t,
                    duration_seconds=duration,
                    duration_days=(
                        duration / 86400.0 if duration is not None else None
                    ),
                    duration_hms=(
                        format_duration_hms(duration) if duration is not None else None
                    ),
                )
            )
        return IngressResponse(
            year=year,
            ingresses=entries,
            meta=_meta_at(now),
        )

    # ------------------------------------------------------------- chart

    @app.post("/api/chart", response_model=ChartResponse, tags=["Chart"])
    def post_chart(
        payload: ChartRequest, request: Request
    ) -> ChartResponse | JSONResponse:
        birth_input: BirthInput = payload.birth
        birth_tz = birth_input.tz
        if birth_tz is None and birth_input.utc_offset_seconds is None:
            # SPEC §7.11 v3 / Q12 (contract 0.5.0): neither zone nor offset
            # supplied -> derive the IANA zone from birth coordinates at
            # chart time. Derivation stays in this adapter layer; the pure
            # core only ever sees an explicit tz string.
            try:
                birth_tz = coords_to_tz(birth_input.latitude, birth_input.longitude)
            except Exception:
                birth_tz = None
            if birth_tz is None:
                return _error_response(
                    400,
                    ApiErrorCode.TIMEZONE_UNRESOLVED,
                    "No IANA time zone covers these coordinates",
                )
        try:
            birth = resolve_birth(
                datetime_local=birth_input.datetime_local,
                tz=birth_tz,
                utc_offset_seconds=birth_input.utc_offset_seconds,
                latitude=birth_input.latitude,
                longitude=birth_input.longitude,
                altitude_m=birth_input.altitude_m,
                offset_preference=birth_input.offset_preference,
            )
        except InvalidTimezoneError as exc:
            return _error_response(400, ApiErrorCode.INVALID_TIMEZONE, str(exc))
        now = _now()
        services: AppServices = request.app.state.services
        try:
            chart = services.chart_calculator.compute(
                birth, payload.house_system, computed_at=now
            )
        except YearOutOfRangeError:
            return _error_response(
                400,
                ApiErrorCode.YEAR_OUT_OF_RANGE,
                f"Year out of supported range {SUPPORTED_YEAR_MIN}-{SUPPORTED_YEAR_MAX}",
                supported_year_min=SUPPORTED_YEAR_MIN,
                supported_year_max=SUPPORTED_YEAR_MAX,
            )
        return _chart_response(chart)

    # ------------------------------------------------------------ geocode

    @app.get("/api/geocode", response_model=GeocodeResponse, tags=["Geocoding"])
    def get_geocode(
        request: Request,
        response: Response,
        query: Annotated[GeocodeQuery, Query()],
    ) -> GeocodeResponse | JSONResponse:
        now = _now()
        geocoder: GoogleGeocoder = request.app.state.geocoder
        try:
            results: list[GeocodeResult] = geocoder.search(
                query.address, query.language
            )
        except GeocodeUpstreamError:
            return _error_response(
                502,
                ApiErrorCode.UPSTREAM_UNAVAILABLE,
                "Geocoding service unavailable",
                headers={"Cache-Control": "no-store"},
            )
        response.headers["Cache-Control"] = "no-store"
        results = [_attach_time_zone(result) for result in results]
        return GeocodeResponse(results=results, meta=_meta_at(now))

    # ------------------------------------------------- static frontend SPA

    dist_dir = (
        Path(frontend_dist)
        if frontend_dist is not None
        else REPO_ROOT / "frontend" / "dist"
    )
    if dist_dir.is_dir():
        resolved_dist = dist_dir.resolve()

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str) -> FileResponse:
            normalised = full_path.strip("/")
            if (
                normalised == "api"
                or normalised.startswith("api/")
                or normalised == "healthz"
            ):
                raise HTTPException(status_code=404)
            if normalised:
                candidate = (resolved_dist / normalised).resolve()
                try:
                    relative = candidate.relative_to(resolved_dist)
                except ValueError:
                    raise HTTPException(status_code=404) from None
                if candidate.is_file():
                    # Vite emits content-hashed bundles under assets/; those
                    # can be cached forever. Other static files revalidate.
                    if relative.parts and relative.parts[0] == "assets":
                        headers = {
                            "Cache-Control": ("public, max-age=31536000, immutable")
                        }
                    else:
                        headers = {"Cache-Control": "no-cache"}
                    return FileResponse(candidate, headers=headers)
                # A missing path that looks like a file (has an extension) must
                # 404 rather than falling back to index.html with HTTP 200.
                if "." in normalised.rsplit("/", 1)[-1]:
                    raise HTTPException(status_code=404)
            index_file = resolved_dist / "index.html"
            if index_file.is_file():
                return FileResponse(index_file, headers={"Cache-Control": "no-cache"})
            raise HTTPException(status_code=404)

    return app


app = create_app()
