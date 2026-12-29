"""Traditional domicile/exaltation dignities over the 13 constellations.

SPEC §3.5.4 / Q3: the twelve traditional rulerships (Aries..Pisces) are
re-expressed over the real ecliptic constellations; Ophiuchus has no
traditional domicile or exaltation (explicit ``None`` — never invented).
Bodies in constellations outside the traditional twelve (which can happen at
nonzero ecliptic latitude, Q1) likewise report ``None`` rulers.

Traditional tables used (standard Hellenistic/medieval scheme, as in Ptolemy,
*Tetrabiblos* I.19 and Lilly, *Christian Astrology*):

* Domicile: Aries-Mars, Taurus-Venus, Gemini-Mercury, Cancer-Moon, Leo-Sun,
  Virgo-Mercury, Libra-Venus, Scorpius-Mars, Sagittarius-Jupiter,
  Capricornus-Saturn, Aquarius-Saturn, Pisces-Jupiter.
* Exaltation: Aries-Sun, Taurus-Moon, Cancer-Jupiter, Virgo-Mercury,
  Libra-Saturn, Capricornus-Mars, Pisces-Venus; the remaining traditional
  constellations have no exaltation ruler.
* Ophiuchus: no domicile, no exaltation.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from astrolabio.model import BodyName, ConstellationName, EclipticConstellation

#: Domicile rulers for the 12 traditional ecliptic constellations.
DOMICILE_RULERS: Final[dict[ConstellationName, BodyName]] = {
    ConstellationName.ARIES: BodyName.MARS,
    ConstellationName.TAURUS: BodyName.VENUS,
    ConstellationName.GEMINI: BodyName.MERCURY,
    ConstellationName.CANCER: BodyName.MOON,
    ConstellationName.LEO: BodyName.SUN,
    ConstellationName.VIRGO: BodyName.MERCURY,
    ConstellationName.LIBRA: BodyName.VENUS,
    ConstellationName.SCORPIUS: BodyName.MARS,
    ConstellationName.SAGITTARIUS: BodyName.JUPITER,
    ConstellationName.CAPRICORNUS: BodyName.SATURN,
    ConstellationName.AQUARIUS: BodyName.SATURN,
    ConstellationName.PISCES: BodyName.JUPITER,
}

#: Exaltation rulers where the tradition assigns one.
EXALTATION_RULERS: Final[dict[ConstellationName, BodyName]] = {
    ConstellationName.ARIES: BodyName.SUN,
    ConstellationName.TAURUS: BodyName.MOON,
    ConstellationName.CANCER: BodyName.JUPITER,
    ConstellationName.VIRGO: BodyName.MERCURY,
    ConstellationName.LIBRA: BodyName.SATURN,
    ConstellationName.CAPRICORNUS: BodyName.MARS,
    ConstellationName.PISCES: BodyName.VENUS,
}


@dataclass(frozen=True)
class DignityResult:
    """Dignity status of one body in its true constellation."""

    body: BodyName
    constellation: ConstellationName
    domicile_ruler: BodyName | None
    exaltation_ruler: BodyName | None
    in_domicile: bool
    in_exaltation: bool


def rulers_for(
    constellation: ConstellationName,
) -> tuple[BodyName | None, BodyName | None]:
    """Return (domicile_ruler, exaltation_ruler) for any IAU constellation."""
    return DOMICILE_RULERS.get(constellation), EXALTATION_RULERS.get(constellation)


def dignity_for(body: BodyName, constellation: ConstellationName) -> DignityResult:
    """Compute traditional dignity status for a body in a constellation."""
    domicile, exaltation = rulers_for(constellation)
    return DignityResult(
        body=body,
        constellation=constellation,
        domicile_ruler=domicile,
        exaltation_ruler=exaltation,
        in_domicile=domicile is not None and body is domicile,
        in_exaltation=exaltation is not None and body is exaltation,
    )


def ecliptic_rulers() -> dict[
    EclipticConstellation, tuple[BodyName | None, BodyName | None]
]:
    """Rulers for all 13 ecliptic constellations (zodiacal order)."""
    return {
        constellation: rulers_for(ConstellationName(constellation.value))
        for constellation in EclipticConstellation
    }
