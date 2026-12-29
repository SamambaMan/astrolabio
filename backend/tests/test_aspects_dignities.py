"""Aspects and dignities unit tests (SPEC §3.5.3-§3.5.4 / Q3-Q4)."""

from __future__ import annotations

import pytest

from astrolabio.aspects import (
    ASPECT_ANGLES,
    ASPECT_ORBS,
    ParticipantPosition,
    compute_aspects,
    folded_separation,
)
from astrolabio.dignities import (
    DOMICILE_RULERS,
    EXALTATION_RULERS,
    dignity_for,
    ecliptic_rulers,
)
from astrolabio.model import (
    AspectParticipant,
    AspectType,
    BodyName,
    ConstellationName,
    EclipticConstellation,
)


def test_folded_separation() -> None:
    assert folded_separation(0.0, 0.0) == pytest.approx(0.0)
    assert folded_separation(350.0, 10.0) == pytest.approx(20.0)
    assert folded_separation(10.0, 190.0) == pytest.approx(180.0)
    assert folded_separation(0.0, 270.0) == pytest.approx(90.0)


def test_aspect_angles_and_orb_limits() -> None:
    assert ASPECT_ANGLES == {
        AspectType.CONJUNCTION: 0.0,
        AspectType.SEXTILE: 60.0,
        AspectType.SQUARE: 90.0,
        AspectType.TRINE: 120.0,
        AspectType.OPPOSITION: 180.0,
    }
    assert ASPECT_ORBS == {
        AspectType.CONJUNCTION: 8.0,
        AspectType.SEXTILE: 4.0,
        AspectType.SQUARE: 6.0,
        AspectType.TRINE: 6.0,
        AspectType.OPPOSITION: 8.0,
    }


@pytest.mark.parametrize(
    ("lon_a", "speed_a", "lon_b", "speed_b", "expected_type", "expected_angle"),
    [
        (10.0, 0.5, 17.9, 0.0, AspectType.CONJUNCTION, 0.0),
        (10.0, 0.5, 66.0, 0.0, AspectType.SEXTILE, 60.0),
        (10.0, 0.5, 94.0, 0.0, AspectType.SQUARE, 90.0),
        (10.0, 0.5, 124.0, 0.0, AspectType.TRINE, 120.0),
        (10.0, 0.5, 182.0, 0.0, AspectType.OPPOSITION, 180.0),
    ],
)
def test_exact_aspect_detection_at_orb_boundaries(
    lon_a: float,
    speed_a: float,
    lon_b: float,
    speed_b: float,
    expected_type: AspectType,
    expected_angle: float,
) -> None:
    hits = compute_aspects(
        [
            ParticipantPosition(AspectParticipant.SUN, lon_a, speed_a),
            ParticipantPosition(AspectParticipant.MOON, lon_b, speed_b),
        ]
    )
    assert len(hits) == 1
    hit = hits[0]
    assert hit.type is expected_type
    assert hit.angle == expected_angle
    assert hit.orb <= ASPECT_ORBS[expected_type] + 1e-9
    assert hit.body_a is AspectParticipant.SUN
    assert hit.body_b is AspectParticipant.MOON


def test_outside_orb_is_not_reported() -> None:
    hits = compute_aspects(
        [
            ParticipantPosition(AspectParticipant.SUN, 0.0, 1.0),
            ParticipantPosition(AspectParticipant.MOON, 9.0, 13.0),
        ]
    )
    # 9 degrees apart: beyond 8-degree conjunction orb.
    assert hits == []


def test_applying_vs_separating() -> None:
    # Moon moving backward toward the Sun -> orb shrinking -> applying.
    applying = compute_aspects(
        [
            ParticipantPosition(AspectParticipant.SUN, 10.0, 1.0),
            ParticipantPosition(AspectParticipant.MOON, 15.0, -13.0),
        ]
    )[0]
    assert applying.applying
    # Moon moving faster forward away from the Sun -> separating.
    separating = compute_aspects(
        [
            ParticipantPosition(AspectParticipant.SUN, 10.0, 1.0),
            ParticipantPosition(AspectParticipant.MOON, 15.0, 13.0),
        ]
    )[0]
    assert not separating.applying


def test_angles_are_valid_participants_but_angle_pairs_excluded() -> None:
    hits = compute_aspects(
        [
            ParticipantPosition(AspectParticipant.ASC, 100.0, 0.0),
            ParticipantPosition(AspectParticipant.MC, 190.0, 0.0),  # square ASC
            ParticipantPosition(AspectParticipant.SUN, 190.0, 1.0),  # conj MC
        ]
    )
    pairs = {(hit.body_a, hit.body_b) for hit in hits}
    assert (AspectParticipant.ASC, AspectParticipant.MC) not in pairs
    assert (AspectParticipant.SUN, AspectParticipant.ASC) in pairs
    assert (AspectParticipant.SUN, AspectParticipant.MC) in pairs
    # Canonical order: bodies precede angles.
    for hit in hits:
        assert list(AspectParticipant).index(hit.body_a) < list(
            AspectParticipant
        ).index(hit.body_b)


def test_chiron_participates_when_present() -> None:
    hits = compute_aspects(
        [
            ParticipantPosition(AspectParticipant.CHIRON, 30.0, 0.1),
            ParticipantPosition(AspectParticipant.MC, 120.0, 0.0),
        ]
    )
    assert len(hits) == 1
    assert hits[0].type is AspectType.SQUARE
    assert hits[0].body_a is AspectParticipant.CHIRON
    assert hits[0].body_b is AspectParticipant.MC


def test_dignity_tables_cover_13_with_ophiuchus_none() -> None:
    assert len(DOMICILE_RULERS) == 12
    assert ConstellationName.OPHIUCHUS not in DOMICILE_RULERS
    assert ConstellationName.OPHIUCHUS not in EXALTATION_RULERS
    rulers = ecliptic_rulers()
    assert set(rulers) == set(EclipticConstellation)
    assert rulers[EclipticConstellation.OPHIUCHUS] == (None, None)
    assert rulers[EclipticConstellation.ARIES] == (BodyName.MARS, BodyName.SUN)
    assert rulers[EclipticConstellation.CAPRICORNUS] == (
        BodyName.SATURN,
        BodyName.MARS,
    )


def test_dignity_for_body_and_ophiuchus() -> None:
    mars_in_aries = dignity_for(BodyName.MARS, ConstellationName.ARIES)
    assert mars_in_aries.in_domicile
    assert not mars_in_aries.in_exaltation
    sun_in_aries = dignity_for(BodyName.SUN, ConstellationName.ARIES)
    assert sun_in_aries.in_exaltation
    assert not sun_in_aries.in_domicile
    ophiuchus = dignity_for(BodyName.JUPITER, ConstellationName.OPHIUCHUS)
    assert ophiuchus.domicile_ruler is None
    assert ophiuchus.exaltation_ruler is None
    assert not ophiuchus.in_domicile
    assert not ophiuchus.in_exaltation
    # Non-traditional constellation (Q1 off-ecliptic bodies) -> None rulers.
    orion = dignity_for(BodyName.MOON, ConstellationName.ORION)
    assert orion.domicile_ruler is None
    assert orion.exaltation_ruler is None
    assert not orion.in_domicile


def test_dignity_self_rulership_cases() -> None:
    assert dignity_for(BodyName.MERCURY, ConstellationName.VIRGO).in_domicile
    assert dignity_for(BodyName.MERCURY, ConstellationName.VIRGO).in_exaltation
    assert dignity_for(BodyName.SATURN, ConstellationName.AQUARIUS).in_domicile
    assert not dignity_for(BodyName.SATURN, ConstellationName.AQUARIUS).in_exaltation
