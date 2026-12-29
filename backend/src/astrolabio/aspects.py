"""Major aspect detection on the ecliptic (SPEC §3.5.3 / Q4).

Fixed v1 orb limits: conjunction 8°, sextile 4°, square 6°, trine 6°,
opposition 8° (inclusive: deviation <= limit). At least one participant in a
pair must be a chart body; angle-to-angle pairs are excluded.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from astrolabio.model import ALL_BODY_NAMES, AspectParticipant, AspectType

#: Exact geometric angle for each major aspect type (degrees).
ASPECT_ANGLES: Final[dict[AspectType, float]] = {
    AspectType.CONJUNCTION: 0.0,
    AspectType.SEXTILE: 60.0,
    AspectType.SQUARE: 90.0,
    AspectType.TRINE: 120.0,
    AspectType.OPPOSITION: 180.0,
}

#: Fixed orb limits in degrees (Q4 / §6.1-4).
ASPECT_ORBS: Final[dict[AspectType, float]] = {
    AspectType.CONJUNCTION: 8.0,
    AspectType.SEXTILE: 4.0,
    AspectType.SQUARE: 6.0,
    AspectType.TRINE: 6.0,
    AspectType.OPPOSITION: 8.0,
}

#: Canonical participant order: bodies in BodyName order, then asc, mc.
PARTICIPANT_ORDER: Final[dict[AspectParticipant, int]] = {
    participant: index
    for index, participant in enumerate(
        [AspectParticipant(body.value) for body in ALL_BODY_NAMES]
        + [AspectParticipant.ASC, AspectParticipant.MC]
    )
}


@dataclass(frozen=True)
class ParticipantPosition:
    """Longitude and signed daily motion of one aspect participant."""

    participant: AspectParticipant
    longitude: float
    speed: float = 0.0


@dataclass(frozen=True)
class AspectHit:
    """One major aspect within orb."""

    body_a: AspectParticipant
    body_b: AspectParticipant
    type: AspectType
    angle: float
    separation: float
    orb: float
    applying: bool


def folded_separation(longitude_a: float, longitude_b: float) -> float:
    """Angular separation folded to 0..180 degrees."""
    diff = (longitude_b - longitude_a) % 360.0
    if diff > 180.0:
        diff = 360.0 - diff
    return diff


def _applying(
    lon_a: float,
    speed_a: float,
    lon_b: float,
    speed_b: float,
    angle: float,
    separation: float,
) -> bool:
    """True when the orb is shrinking over the next instant."""
    eps = 1e-4  # days
    future_sep = folded_separation(lon_a + speed_a * eps, lon_b + speed_b * eps)
    future_orb = abs(future_sep - angle)
    current_orb = abs(separation - angle)
    return future_orb < current_orb


def compute_aspects(participants: list[ParticipantPosition]) -> list[AspectHit]:
    """All major aspects among ``participants`` in canonical pair order.

    Participants are ordered canonically (bodies in BodyName order, angles
    asc/mc last) regardless of input order. Angle-to-angle pairs are skipped.
    """
    ordered = sorted(participants, key=lambda item: PARTICIPANT_ORDER[item.participant])
    angles = {AspectParticipant.ASC, AspectParticipant.MC}
    hits: list[AspectHit] = []
    for i, first in enumerate(ordered):
        for second in ordered[i + 1 :]:
            if first.participant in angles and second.participant in angles:
                continue
            separation = folded_separation(first.longitude, second.longitude)
            for aspect_type in AspectType:
                exact = ASPECT_ANGLES[aspect_type]
                orb = abs(separation - exact)
                if orb <= ASPECT_ORBS[aspect_type] + 1e-12:
                    hits.append(
                        AspectHit(
                            body_a=first.participant,
                            body_b=second.participant,
                            type=aspect_type,
                            angle=exact,
                            separation=separation,
                            orb=orb,
                            applying=_applying(
                                first.longitude,
                                first.speed,
                                second.longitude,
                                second.speed,
                                exact,
                                separation,
                            ),
                        )
                    )
                    break
    return hits


def aspect_orbs_by_name() -> dict[str, float]:
    """Orb limits keyed by AspectType value (for API meta/capabilities)."""
    return {aspect_type.value: limit for aspect_type, limit in ASPECT_ORBS.items()}
