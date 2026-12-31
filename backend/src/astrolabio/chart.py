"""Natal chart assembly facade (SPEC §3.5, §6).

Combines the ephemeris positions, B1875 constellation classification, house
systems, aspects, dignities, Chiron coverage handling, and year-varying wheel
sectors into a single core result. API wire shapes live in the adapter.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

from skyfield.timelib import Time

from astrolabio.aspects import (
    AspectHit,
    ParticipantPosition,
    compute_aspects,
)
from astrolabio.birth import ResolvedBirthData
from astrolabio.boundaries import BoundaryCatalog, load_catalog
from astrolabio.chiron import ChironTable, load_chiron_table
from astrolabio.dignities import DignityResult, dignity_for, rulers_for
from astrolabio.ephemeris import (
    SUPPORTED_YEAR_MAX,
    Ephemeris,
    julian_date_from_utc,
)
from astrolabio.houses import compute_houses, house_of_longitude
from astrolabio.ingresses import IngressCalculator
from astrolabio.model import (
    ALL_BODY_NAMES,
    AspectParticipant,
    BodyName,
    ChironUnavailableReason,
    ConstellationName,
    EclipticConstellation,
    EclipticPosition,
    HouseSystem,
)
from astrolabio.stars import SkyStar, StarCatalog, load_star_catalog, rotate_catalog


@dataclass(frozen=True)
class ChartBodyPosition:
    name: BodyName
    longitude: float
    latitude: float
    speed: float
    constellation: ConstellationName
    degree_in_constellation: float
    retrograde: bool
    house: int


@dataclass(frozen=True)
class ChartAngles:
    asc: float
    mc: float


@dataclass(frozen=True)
class ChartHouseCusp:
    house: int
    cusp_longitude: float
    constellation: ConstellationName
    ruler: BodyName | None


@dataclass(frozen=True)
class ChartSector:
    constellation: EclipticConstellation
    start_longitude: float
    span_degrees: float | None


@dataclass(frozen=True)
class ChartResult:
    birth: ResolvedBirthData
    house_system: HouseSystem
    bodies: tuple[ChartBodyPosition, ...]
    chiron_unavailable_reason: ChironUnavailableReason | None
    angles: ChartAngles
    houses: tuple[ChartHouseCusp, ...]
    aspects: tuple[AspectHit, ...]
    dignities: tuple[DignityResult, ...]
    constellation_sectors: tuple[ChartSector, ...]
    stars: tuple[SkyStar, ...]
    delta_t: float
    computed_at: datetime


class ChartCalculator:
    """Facade assembling complete natal charts from resolved birth data."""

    def __init__(
        self,
        ephemeris: Ephemeris,
        catalog: BoundaryCatalog | None = None,
        chiron_table: ChironTable | None = None,
        ingress_calculator: IngressCalculator | None = None,
        star_catalog: StarCatalog | None = None,
    ) -> None:
        self._ephemeris = ephemeris
        self._catalog = catalog if catalog is not None else load_catalog()
        self._chiron = chiron_table if chiron_table is not None else load_chiron_table()
        self._ingress = (
            ingress_calculator
            if ingress_calculator is not None
            else IngressCalculator(ephemeris, self._catalog)
        )
        self._stars = star_catalog if star_catalog is not None else load_star_catalog()

    @property
    def ephemeris(self) -> Ephemeris:
        return self._ephemeris

    @property
    def catalog(self) -> BoundaryCatalog:
        return self._catalog

    @property
    def chiron_table(self) -> ChironTable:
        return self._chiron

    @property
    def ingress_calculator(self) -> IngressCalculator:
        return self._ingress

    @property
    def star_catalog(self) -> StarCatalog:
        return self._stars

    # ------------------------------------------------------------- sectors

    def _build_sectors(
        self, year: int
    ) -> tuple[tuple[ChartSector, ...], dict[EclipticConstellation, float]]:
        year_ingress = self._ingress.for_year(year)
        events = year_ingress.events
        starts: dict[EclipticConstellation, float] = {
            event.constellation: event.longitude for event in events
        }
        spans: dict[EclipticConstellation, float | None] = {}
        next_year_first = None
        if year < SUPPORTED_YEAR_MAX:
            next_year_first = self._ingress.for_year(year + 1).events[0]
        for index, event in enumerate(events):
            if index + 1 < len(events):
                next_lon = events[index + 1].longitude
                spans[event.constellation] = (next_lon - event.longitude) % 360.0
            elif next_year_first is not None:
                spans[event.constellation] = (
                    next_year_first.longitude - event.longitude
                ) % 360.0
            else:
                spans[event.constellation] = None
        sectors = tuple(
            ChartSector(
                constellation=constellation,
                start_longitude=starts[constellation],
                span_degrees=spans[constellation],
            )
            for constellation in EclipticConstellation
        )
        # Internal geometry spans: derive a cyclic span for the one range-edge
        # null (Sagittarius of 2649) from the next zodiacal sector start.
        geometry_spans: dict[EclipticConstellation, float] = {}
        constellation_list = list(EclipticConstellation)
        for index, constellation in enumerate(constellation_list):
            span = spans[constellation]
            if span is None:
                next_constellation = constellation_list[
                    (index + 1) % len(constellation_list)
                ]
                span = (starts[next_constellation] - starts[constellation]) % 360.0
            geometry_spans[constellation] = span
        return sectors, geometry_spans

    @staticmethod
    def _degree_in_constellation(
        longitude: float,
        starts: dict[EclipticConstellation, float],
        spans: dict[EclipticConstellation, float],
    ) -> float:
        lon = longitude % 360.0
        for constellation in EclipticConstellation:
            offset = (lon - starts[constellation]) % 360.0
            if offset < spans[constellation] + 1e-9:
                return offset
        # Numerical last resort (should be unreachable): offset from Pisces.
        return (lon - starts[EclipticConstellation.PISCES]) % 360.0

    def _body_position(
        self,
        position: EclipticPosition,
        t: Time,
        starts: dict[EclipticConstellation, float],
        spans: dict[EclipticConstellation, float],
        cusps: tuple[float, ...],
    ) -> ChartBodyPosition:
        constellation = self._catalog.classify_ecliptic_of_date(
            position.longitude, position.latitude, t
        )
        return ChartBodyPosition(
            name=position.name,
            longitude=position.longitude,
            latitude=position.latitude,
            speed=position.speed,
            constellation=constellation,
            degree_in_constellation=self._degree_in_constellation(
                position.longitude, starts, spans
            ),
            retrograde=position.speed < 0.0,
            house=house_of_longitude(cusps, position.longitude),
        )

    # --------------------------------------------------------------- compute

    def compute(
        self,
        birth: ResolvedBirthData,
        house_system: HouseSystem | str = HouseSystem.PLACIDUS,
        *,
        computed_at: datetime | None = None,
    ) -> ChartResult:
        system = HouseSystem(house_system)
        t = self._ephemeris.time_from_datetime(birth.utc_datetime)
        now = computed_at if computed_at is not None else datetime.now(UTC)
        year = birth.utc_datetime.year
        sectors, geometry_spans = self._build_sectors(year)
        starts = {sector.constellation: sector.start_longitude for sector in sectors}

        house_result = compute_houses(t, birth.latitude, birth.longitude, system)
        cusps = house_result.cusps

        positions = self._ephemeris.positions(t)

        # Chiron: only if the resolved instant is within exact table coverage.
        jd_utc = julian_date_from_utc(birth.utc_datetime)
        chiron_reason: ChironUnavailableReason | None = None
        if self._chiron.is_in_coverage_datetime(birth.utc_datetime):
            positions.append(self._chiron.position(jd_utc))
        else:
            chiron_reason = ChironUnavailableReason.OUTSIDE_CHIRON_COVERAGE

        # Sort into canonical BodyName order (Chiron is last if present).
        order = {name: index for index, name in enumerate(ALL_BODY_NAMES)}
        positions.sort(key=lambda position: order[position.name])
        bodies = tuple(
            self._body_position(position, t, starts, geometry_spans, cusps)
            for position in positions
        )

        angles = ChartAngles(asc=house_result.asc, mc=house_result.mc)
        houses = []
        for index, cusp_longitude in enumerate(cusps):
            cusp_constellation = self._catalog.classify_ecliptic_of_date(
                cusp_longitude, 0.0, t
            )
            domicile, _exaltation = rulers_for(cusp_constellation)
            houses.append(
                ChartHouseCusp(
                    house=index + 1,
                    cusp_longitude=cusp_longitude,
                    constellation=cusp_constellation,
                    ruler=domicile,
                )
            )

        participants: list[ParticipantPosition] = [
            ParticipantPosition(
                participant=AspectParticipant(body.name.value),
                longitude=body.longitude,
                speed=body.speed,
            )
            for body in bodies
        ]
        participants.append(
            ParticipantPosition(
                participant=AspectParticipant.ASC,
                longitude=angles.asc,
                speed=0.0,
            )
        )
        participants.append(
            ParticipantPosition(
                participant=AspectParticipant.MC,
                longitude=angles.mc,
                speed=0.0,
            )
        )
        aspects = tuple(compute_aspects(participants))
        dignities = tuple(dignity_for(body.name, body.constellation) for body in bodies)
        stars = rotate_catalog(self._stars, t)

        return ChartResult(
            birth=birth,
            house_system=system,
            bodies=bodies,
            chiron_unavailable_reason=chiron_reason,
            angles=angles,
            houses=tuple(houses),
            aspects=aspects,
            dignities=dignities,
            constellation_sectors=sectors,
            stars=stars,
            delta_t=self._ephemeris.delta_t(t),
            computed_at=now,
        )
