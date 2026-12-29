"""Chart facade tests: bodies, sectors, houses, aspects, dignities, Chiron."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from astrolabio.birth import resolve_birth
from astrolabio.chart import ChartCalculator
from astrolabio.ephemeris import YearOutOfRangeError
from astrolabio.model import (
    ALL_BODY_NAMES,
    BodyName,
    ChironUnavailableReason,
    ConstellationName,
    EclipticConstellation,
    HouseSystem,
)

FIXED_NOW = datetime(2026, 12, 29, 14, 3, 22, tzinfo=UTC)


def _birth_2026():
    return resolve_birth(
        datetime_local="2026-11-01T01:30:00",
        tz="America/New_York",
        latitude=40.7128,
        longitude=-74.006,
        altitude_m=10,
    )


def test_chart_2026_structure_and_ordering(chart_calculator: ChartCalculator) -> None:
    chart = chart_calculator.compute(
        _birth_2026(), HouseSystem.PLACIDUS, computed_at=FIXED_NOW
    )
    assert chart.house_system is HouseSystem.PLACIDUS
    assert chart.computed_at == FIXED_NOW
    assert chart.chiron_unavailable_reason is None
    assert [body.name for body in chart.bodies] == list(ALL_BODY_NAMES)
    assert [dignity.body for dignity in chart.dignities] == [
        body.name for body in chart.bodies
    ]
    assert len(chart.houses) == 12
    assert [house.house for house in chart.houses] == list(range(1, 13))
    assert len(chart.constellation_sectors) == 13
    assert [sector.constellation for sector in chart.constellation_sectors] == list(
        EclipticConstellation
    )
    assert chart.birth.ambiguous and not chart.birth.nonexistent
    assert chart.delta_t > 0.0


def test_sector_spans_cover_full_circle(
    chart_calculator: ChartCalculator,
) -> None:
    chart = chart_calculator.compute(_birth_2026(), computed_at=FIXED_NOW)
    spans = [sector.span_degrees for sector in chart.constellation_sectors]
    assert all(span is not None for span in spans)
    # Spans follow the Sun's chronological boundary crossings: the last
    # (Sagittarius) span ends at next year's Capricornus ingress longitude,
    # which differs from this year's by the boundary's annual drift (~0.014°).
    assert sum(span for span in spans if span is not None) == pytest.approx(
        360.0, abs=0.1
    )
    starts = [sector.start_longitude for sector in chart.constellation_sectors]
    assert starts == sorted(starts)


def test_degree_in_constellation_is_projection_offset(
    chart_calculator: ChartCalculator,
) -> None:
    chart = chart_calculator.compute(_birth_2026(), computed_at=FIXED_NOW)
    sectors = chart.constellation_sectors
    for body in chart.bodies:
        matches = []
        for index, sector in enumerate(sectors):
            next_sector = sectors[(index + 1) % 13]
            span = (next_sector.start_longitude - sector.start_longitude) % 360.0
            offset = (body.longitude - sector.start_longitude) % 360.0
            if offset < span:
                matches.append((sector, offset))
        assert len(matches) == 1
        assert body.degree_in_constellation == pytest.approx(matches[0][1], abs=1e-9)
        assert 0.0 <= body.degree_in_constellation < 360.0


def test_off_ecliptic_true_constellation_differs_from_wheel_sector(
    chart_calculator: ChartCalculator,
) -> None:
    chart = chart_calculator.compute(_birth_2026(), computed_at=FIXED_NOW)
    saturn = next(body for body in chart.bodies if body.name is BodyName.SATURN)
    # Saturn is at ecliptic latitude ~-2.7 deg, inside Cetus (true constellation)
    # while its projected longitude lies in the Pisces ecliptic sector.
    assert saturn.constellation is ConstellationName.CETUS
    assert saturn.degree_in_constellation < 37.0  # Pisces sector offset
    saturn_dignity = next(
        dignity for dignity in chart.dignities if dignity.body is BodyName.SATURN
    )
    assert saturn_dignity.constellation is ConstellationName.CETUS
    assert saturn_dignity.domicile_ruler is None
    assert saturn_dignity.exaltation_ruler is None
    assert not saturn_dignity.in_domicile
    assert not saturn_dignity.in_exaltation


def test_house_cusps_and_angles(chart_calculator: ChartCalculator) -> None:
    chart = chart_calculator.compute(_birth_2026(), HouseSystem.PLACIDUS)
    assert chart.houses[0].cusp_longitude == pytest.approx(chart.angles.asc)
    assert chart.houses[9].cusp_longitude == pytest.approx(chart.angles.mc)
    for cusp in chart.houses:
        assert 0.0 <= cusp.cusp_longitude < 360.0
        assert cusp.constellation.value in {
            member.value for member in EclipticConstellation
        }
        assert cusp.ruler is None or cusp.ruler.value in {
            member.value for member in BodyName
        }
    for body in chart.bodies:
        assert 1 <= body.house <= 12


def test_equal_house_system_cusps_convention(
    chart_calculator: ChartCalculator,
) -> None:
    equal = chart_calculator.compute(_birth_2026(), HouseSystem.EQUAL)
    placidus = chart_calculator.compute(_birth_2026(), HouseSystem.PLACIDUS)
    assert equal.angles.asc == pytest.approx(placidus.angles.asc)
    assert equal.angles.mc == pytest.approx(placidus.angles.mc)
    for index, cusp in enumerate(equal.houses):
        expected = (equal.angles.asc + index * 30.0) % 360.0
        assert (
            (cusp.cusp_longitude - expected + 180.0) % 360.0
        ) - 180.0 == pytest.approx(0.0, abs=1e-6)
    assert abs(equal.houses[9].cusp_longitude - equal.angles.mc) > 1.0


def test_aspects_are_canonical_and_include_angles(
    chart_calculator: ChartCalculator,
) -> None:
    chart = chart_calculator.compute(_birth_2026())
    assert len(chart.aspects) > 0
    order = list(ALL_BODY_NAMES)
    participant_order = [name.value for name in order] + ["asc", "mc"]
    for aspect in chart.aspects:
        assert participant_order.index(aspect.body_a.value) < participant_order.index(
            aspect.body_b.value
        )
        assert not (
            aspect.body_a.value in ("asc", "mc")
            and aspect.body_b.value in ("asc", "mc")
        )
        assert aspect.orb <= 8.0 + 1e-9
        assert aspect.angle in (0.0, 60.0, 90.0, 120.0, 180.0)


def test_chiron_in_coverage_exact_start_boundary(
    chart_calculator: ChartCalculator,
) -> None:
    birth = resolve_birth(
        datetime_local="1600-01-01T00:00:00",
        tz="UTC",
        latitude=0.0,
        longitude=0.0,
    )
    chart = chart_calculator.compute(birth)
    assert chart.chiron_unavailable_reason is None
    assert len(chart.bodies) == 12
    assert chart.bodies[-1].name is BodyName.CHIRON
    assert len(chart.dignities) == 12
    assert all(aspect.body_a is not None for aspect in chart.aspects)


def test_chiron_out_of_coverage_before_1600(
    chart_calculator: ChartCalculator,
) -> None:
    birth = resolve_birth(
        datetime_local="1599-12-31T23:59:59",
        tz="UTC",
        latitude=0.0,
        longitude=0.0,
    )
    chart = chart_calculator.compute(birth)
    assert chart.chiron_unavailable_reason is (
        ChironUnavailableReason.OUTSIDE_CHIRON_COVERAGE
    )
    assert len(chart.bodies) == 11
    assert len(chart.dignities) == 11
    assert all(body.name is not BodyName.CHIRON for body in chart.bodies)
    assert all(dignity.body is not BodyName.CHIRON for dignity in chart.dignities)
    assert all(
        aspect.body_a.value != "chiron" and aspect.body_b.value != "chiron"
        for aspect in chart.aspects
    )


def test_chiron_coverage_exact_end_boundary(
    chart_calculator: ChartCalculator,
) -> None:
    at_end = chart_calculator.compute(
        resolve_birth(
            datetime_local="2500-12-31T00:00:00",
            tz="UTC",
            latitude=0.0,
            longitude=0.0,
        )
    )
    assert at_end.chiron_unavailable_reason is None
    assert len(at_end.bodies) == 12
    after_end = chart_calculator.compute(
        resolve_birth(
            datetime_local="2500-12-31T00:00:01",
            tz="UTC",
            latitude=0.0,
            longitude=0.0,
        )
    )
    assert after_end.chiron_unavailable_reason is (
        ChironUnavailableReason.OUTSIDE_CHIRON_COVERAGE
    )
    assert len(after_end.bodies) == 11


def test_2649_sector_range_edge_null_is_sagittarius_only(
    chart_calculator: ChartCalculator,
) -> None:
    chart = chart_calculator.compute(
        resolve_birth(
            datetime_local="2649-12-31T23:59:59",
            tz="UTC",
            latitude=0.0,
            longitude=0.0,
        )
    )
    sectors = chart.constellation_sectors
    assert len(sectors) == 13
    null_sectors = [s for s in sectors if s.span_degrees is None]
    assert [s.constellation.value for s in null_sectors] == ["sagittarius"]
    capricornus = next(
        s for s in sectors if s.constellation is EclipticConstellation.CAPRICORNUS
    )
    assert capricornus.span_degrees is not None
    assert capricornus.span_degrees > 0.0
    # All other spans computed; sum of spans + derived Sagittarius span = 360.
    derived_sagittarius = (
        capricornus.start_longitude
        - next(
            s for s in sectors if s.constellation is EclipticConstellation.SAGITTARIUS
        ).start_longitude
    ) % 360.0
    total = sum(
        s.span_degrees if s.span_degrees is not None else derived_sagittarius
        for s in sectors
    )
    assert total == pytest.approx(360.0, abs=1e-6)


def test_2650_instant_rejected(chart_calculator: ChartCalculator) -> None:
    birth = resolve_birth(
        datetime_local="2650-01-01T00:00:00",
        tz="UTC",
        latitude=0.0,
        longitude=0.0,
    )
    with pytest.raises(YearOutOfRangeError):
        chart_calculator.compute(birth)
