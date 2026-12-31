"""Pydantic wire models mirroring ``backend/openapi.yaml`` v0.6.0 exactly.

These models ARE the HTTP wire types (fields, nullability, numeric bounds and
required-vs-optional presence follow the contract). Core calculation models
live in :mod:`astrolabio.model` and the other core modules.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_serializer,
    field_validator,
    model_serializer,
    model_validator,
)

from astrolabio.birth import LOCAL_DATETIME_PATTERN, parse_local_datetime
from astrolabio.model import (
    AspectParticipant,
    AspectType,
    BodyName,
    ChironUnavailableReason,
    ConstellationName,
    EclipticConstellation,
    EphemerisMode,
    Frame,
    HouseSystem,
    OffsetPreference,
)

Longitude = Annotated[float, Field(ge=0.0, lt=360.0)]
Latitude = Annotated[float, Field(ge=-90.0, le=90.0)]
GeoLongitude = Annotated[float, Field(ge=-180.0, le=180.0)]


class ApiErrorCode(StrEnum):
    YEAR_OUT_OF_RANGE = "year_out_of_range"
    INVALID_TIMEZONE = "invalid_timezone"
    TIMEZONE_UNRESOLVED = "timezone_unresolved"
    UPSTREAM_UNAVAILABLE = "upstream_unavailable"
    INTERNAL_ERROR = "internal_error"


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------------- meta


class AspectOrbs(_StrictModel):
    conjunction: float = Field(ge=0.0)
    sextile: float = Field(ge=0.0)
    square: float = Field(ge=0.0)
    trine: float = Field(ge=0.0)
    opposition: float = Field(ge=0.0)


class Meta(_StrictModel):
    frame: Frame
    delta_t: float
    ephemeris_mode: EphemerisMode
    computed_at: datetime


class ChartMeta(Meta):
    aspect_orbs: AspectOrbs


# ------------------------------------------------------------------- inputs


class BirthInput(_StrictModel):
    datetime_local: str = Field(pattern=LOCAL_DATETIME_PATTERN)
    tz: str | None = Field(default=None, min_length=1)
    utc_offset_seconds: int | None = Field(default=None, ge=-43200, le=50400)
    latitude: float = Field(ge=-90.0, le=90.0)
    longitude: float = Field(ge=-180.0, le=180.0)
    altitude_m: float = Field(default=0.0, ge=-1000.0, le=10000.0)
    offset_preference: OffsetPreference = OffsetPreference.EARLIER

    @field_validator("datetime_local")
    @classmethod
    def _validate_datetime_local(cls, value: str) -> str:
        parse_local_datetime(value)  # calendar validity; ValueError -> 422
        return value

    @model_validator(mode="after")
    def _check_tz_xor_offset(self) -> BirthInput:
        if self.tz is not None and self.utc_offset_seconds is not None:
            raise ValueError("at most one of tz or utc_offset_seconds may be provided")
        return self


class ChartRequest(_StrictModel):
    birth: BirthInput
    house_system: HouseSystem = HouseSystem.PLACIDUS


# ------------------------------------------------------------------ outputs


class ResolvedBirth(_StrictModel):
    datetime_local: str
    tz: str | None
    utc_offset_seconds: int
    utc_datetime: datetime
    latitude: float
    longitude: float
    altitude_m: float
    ambiguous: bool
    nonexistent: bool


class BodyPosition(_StrictModel):
    name: BodyName
    longitude: Longitude
    latitude: Latitude
    speed: float
    constellation: ConstellationName
    degree_in_constellation: float = Field(ge=0.0, le=360.0)
    retrograde: bool
    house: int = Field(ge=1, le=12)


class Angles(_StrictModel):
    asc: Longitude
    mc: Longitude


class HouseCusp(_StrictModel):
    house: int = Field(ge=1, le=12)
    cusp_longitude: Longitude
    constellation: ConstellationName
    ruler: BodyName | None


class Aspect(_StrictModel):
    body_a: AspectParticipant
    body_b: AspectParticipant
    type: AspectType
    angle: Literal[0, 60, 90, 120, 180]
    separation: float = Field(ge=0.0, le=180.0)
    orb: float = Field(ge=0.0)
    applying: bool


class Dignity(_StrictModel):
    body: BodyName
    constellation: ConstellationName
    domicile_ruler: BodyName | None
    exaltation_ruler: BodyName | None
    in_domicile: bool
    in_exaltation: bool


class ConstellationSector(_StrictModel):
    constellation: EclipticConstellation
    start_longitude: Longitude
    span_degrees: float | None = Field(default=None, ge=0.0, le=360.0)


class StarPosition(_StrictModel):
    catalog_id: int = Field(ge=1)
    name: str | None
    magnitude: float = Field(ge=-2.0, le=5.0)
    longitude: Longitude
    latitude: Latitude


class SkyBlock(_StrictModel):
    stars: list[StarPosition] = Field(min_length=1)
    star_catalog_frame: Literal["J2000"]
    star_catalog_source: str
    star_catalog_magnitude_limit: float


class ChartResponse(_StrictModel):
    birth: ResolvedBirth
    house_system: HouseSystem
    bodies: list[BodyPosition] = Field(min_length=11, max_length=12)
    chiron_unavailable_reason: ChironUnavailableReason | None
    angles: Angles
    houses: list[HouseCusp] = Field(min_length=12, max_length=12)
    aspects: list[Aspect]
    dignities: list[Dignity] = Field(min_length=11, max_length=12)
    constellation_sectors: list[ConstellationSector] = Field(
        min_length=13, max_length=13
    )
    meta: ChartMeta
    # Contract 0.6.0: additive optional field on the wire (absent in
    # 0.5.0-shaped responses); 0.6.0 backends emit it on every chart.
    sky: SkyBlock | None = None


class IngressEntry(_StrictModel):
    constellation: EclipticConstellation
    ingress_utc: datetime
    ingress_local: datetime | None
    delta_t: float
    duration_seconds: float | None = Field(default=None, ge=0.0)
    duration_days: float | None = Field(default=None, ge=0.0)
    duration_hms: str | None = Field(default=None, pattern=r"^\d+d \d{2}:\d{2}:\d{2}$")

    @field_serializer("ingress_local", when_used="json")
    def _serialize_ingress_local(self, value: datetime | None) -> str | None:
        # Pydantic's default JSON datetime encoder drops sub-minute offset
        # seconds; historical LMT zones require the exact offset (SPEC §6.1-2).
        return None if value is None else value.isoformat()


class IngressResponse(_StrictModel):
    year: int = Field(ge=1550, le=2649)
    ingresses: list[IngressEntry] = Field(min_length=13, max_length=13)
    meta: Meta


class ConstellationInfo(_StrictModel):
    name: EclipticConstellation
    order: int = Field(ge=0, le=12)
    glyph: str = Field(min_length=1)
    abbreviation: str
    domicile_ruler: BodyName | None
    exaltation_ruler: BodyName | None


class ConstellationsResponse(_StrictModel):
    constellations: list[ConstellationInfo] = Field(min_length=13, max_length=13)
    boundary_dataset_frame: Literal["B1875"]
    boundary_dataset_source: str
    meta: Meta


class CapabilitiesResponse(_StrictModel):
    supported_year_min: int = Field(ge=1550, le=1550)
    supported_year_max: int = Field(ge=2649, le=2649)
    chiron_coverage_min_year: int = Field(ge=1600, le=1600)
    chiron_coverage_max_year: int = Field(ge=2500, le=2500)
    house_systems: list[HouseSystem] = Field(min_length=1)
    bodies: list[BodyName] = Field(min_length=1)
    ecliptic_constellations: list[EclipticConstellation] = Field(
        min_length=13, max_length=13
    )
    aspect_orbs: AspectOrbs
    meta: Meta


class GeocodeResult(_StrictModel):
    formatted_address: str
    latitude: Latitude
    longitude: GeoLongitude
    place_id: str
    types: list[str]
    time_zone: str | None = None


class GeocodeResponse(_StrictModel):
    results: list[GeocodeResult]
    meta: Meta


class HealthResponse(_StrictModel):
    status: Literal["ok"]


# ------------------------------------------------------------------- errors


class ApiErrorResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    detail: str
    code: ApiErrorCode
    supported_year_min: int | None = None
    supported_year_max: int | None = None

    @model_serializer(mode="wrap")
    def _drop_unused_bounds(self, handler: Any) -> dict[str, Any]:
        data = handler(self)
        if data.get("supported_year_min") is None:
            data.pop("supported_year_min", None)
        if data.get("supported_year_max") is None:
            data.pop("supported_year_max", None)
        return data


class ValidationErrorDetail(BaseModel):
    model_config = ConfigDict(extra="forbid")

    loc: list[str | int]
    msg: str
    type: str
    input: Any = None
    ctx: dict[str, Any] | None = None
    url: str | None = None


class ValidationErrorResponse(_StrictModel):
    detail: list[ValidationErrorDetail] = Field(min_length=1)
