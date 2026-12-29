"""Core domain models for Astrolabio (SPEC §2, §3.6, §6).

These are the calculation core's value types. API wire shapes (request and
response envelopes, ``meta`` blocks, error bodies) are assembled in the
FastAPI adapter (milestone 2) and deliberately do not live here.
"""

from __future__ import annotations

from enum import StrEnum
from math import isfinite

from pydantic import BaseModel, ConfigDict, field_validator


class BodyName(StrEnum):
    """The 12 v1 bodies in canonical order (SPEC §3.5.5 / Q5)."""

    SUN = "sun"
    MOON = "moon"
    MERCURY = "mercury"
    VENUS = "venus"
    MARS = "mars"
    JUPITER = "jupiter"
    SATURN = "saturn"
    URANUS = "uranus"
    NEPTUNE = "neptune"
    PLUTO = "pluto"
    TRUE_NODE = "true_node"
    CHIRON = "chiron"


#: The 11 bodies whose positions come from JPL DE440 (and the lunar node
#: derived from the DE440 lunar state), in canonical order.
DE440_BODY_NAMES: tuple[BodyName, ...] = (
    BodyName.SUN,
    BodyName.MOON,
    BodyName.MERCURY,
    BodyName.VENUS,
    BodyName.MARS,
    BodyName.JUPITER,
    BodyName.SATURN,
    BodyName.URANUS,
    BodyName.NEPTUNE,
    BodyName.PLUTO,
    BodyName.TRUE_NODE,
)

#: All 12 v1 bodies in canonical order (Chiron last).
ALL_BODY_NAMES: tuple[BodyName, ...] = (*DE440_BODY_NAMES, BodyName.CHIRON)


class Frame(StrEnum):
    """Frame of returned ecliptic longitudes (SPEC §6)."""

    ECLIPTIC_OF_DATE = "ecliptic_of_date"


class EphemerisMode(StrEnum):
    """Position engine/mode label (SPEC §3.2, §6.1-4)."""

    DE440_APPARENT = "de440_apparent"


class EclipticConstellation(StrEnum):
    """The 13 IAU constellations the ecliptic passes through (SPEC §2)."""

    ARIES = "aries"
    TAURUS = "taurus"
    GEMINI = "gemini"
    CANCER = "cancer"
    LEO = "leo"
    VIRGO = "virgo"
    LIBRA = "libra"
    SCORPIUS = "scorpius"
    OPHIUCHUS = "ophiuchus"
    SAGITTARIUS = "sagittarius"
    CAPRICORNUS = "capricornus"
    AQUARIUS = "aquarius"
    PISCES = "pisces"


class ConstellationName(StrEnum):
    """All 88 IAU constellations as snake_case machine identifiers (SPEC §6.1-5).

    Serpens Caput and Serpens Cauda are one IAU constellation and therefore a
    single identifier, ``serpens``.
    """

    ANDROMEDA = "andromeda"
    ANTLIA = "antlia"
    APUS = "apus"
    AQUARIUS = "aquarius"
    AQUILA = "aquila"
    ARA = "ara"
    ARIES = "aries"
    AURIGA = "auriga"
    BOOTES = "bootes"
    CAELUM = "caelum"
    CAMELOPARDALIS = "camelopardalis"
    CANCER = "cancer"
    CANES_VENATICI = "canes_venatici"
    CANIS_MAJOR = "canis_major"
    CANIS_MINOR = "canis_minor"
    CAPRICORNUS = "capricornus"
    CARINA = "carina"
    CASSIOPEIA = "cassiopeia"
    CENTAURUS = "centaurus"
    CEPHEUS = "cepheus"
    CETUS = "cetus"
    CHAMAELEON = "chamaeleon"
    CIRCINUS = "circinus"
    COLUMBA = "columba"
    COMA_BERENICES = "coma_berenices"
    CORONA_AUSTRALIS = "corona_australis"
    CORONA_BOREALIS = "corona_borealis"
    CORVUS = "corvus"
    CRATER = "crater"
    CRUX = "crux"
    CYGNUS = "cygnus"
    DELPHINUS = "delphinus"
    DORADUS = "doradus"
    DRACO = "draco"
    EQUULEUS = "equuleus"
    ERIDANUS = "eridanus"
    FORNAX = "fornax"
    GEMINI = "gemini"
    GRUS = "grus"
    HERCULES = "hercules"
    HOROLOGIUM = "horologium"
    HYDRA = "hydra"
    HYDRUS = "hydrus"
    INDUS = "indus"
    LACERTA = "lacerta"
    LEO = "leo"
    LEO_MINOR = "leo_minor"
    LEPUS = "lepus"
    LIBRA = "libra"
    LUPUS = "lupus"
    LYNX = "lynx"
    LYRA = "lyra"
    MENSA = "mensa"
    MICROSCOPIUM = "microscopium"
    MONOCEROS = "monoceros"
    MUSCA = "musca"
    NORMA = "norma"
    OCTANS = "octans"
    OPHIUCHUS = "ophiuchus"
    ORION = "orion"
    PAVO = "pavo"
    PEGASUS = "pegasus"
    PERSEUS = "perseus"
    PHOENIX = "phoenix"
    PICTOR = "pictor"
    PISCES = "pisces"
    PISCIS_AUSTRINUS = "piscis_austrinus"
    PUPPIS = "puppis"
    PYXIS = "pyxis"
    RETICULUM = "reticulum"
    SAGITTA = "sagitta"
    SAGITTARIUS = "sagittarius"
    SCORPIUS = "scorpius"
    SCULPTOR = "sculptor"
    SCUTUM = "scutum"
    SERPENS = "serpens"
    SEXTANS = "sextans"
    TAURUS = "taurus"
    TELESCOPIUM = "telescopium"
    TRIANGULUM = "triangulum"
    TRIANGULUM_AUSTRALE = "triangulum_australe"
    TUCANA = "tucana"
    URSA_MAJOR = "ursa_major"
    URSA_MINOR = "ursa_minor"
    VELA = "vela"
    VIRGO = "virgo"
    VOLANS = "volans"
    VULPECULA = "vulpecula"


#: The 13 ecliptic constellations in zodiacal order, starting at Aries.
ECLIPTIC_CONSTELLATIONS: tuple[EclipticConstellation, ...] = tuple(
    EclipticConstellation
)


class EclipticPosition(BaseModel):
    """Apparent geocentric ecliptic position of one body (SPEC §2, §3.2).

    ``longitude`` and ``latitude`` are degrees in the true ecliptic of date;
    ``speed`` is the signed rate of ecliptic longitude in degrees per day
    (negative = retrograde).
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    name: BodyName
    longitude: float
    latitude: float
    speed: float

    @field_validator("longitude")
    @classmethod
    def _normalize_longitude(cls, value: float) -> float:
        if not isfinite(value):
            raise ValueError("longitude must be finite")
        normalized = value % 360.0
        # Avoid serializing negative zero after modulo.
        return 0.0 if normalized == 0.0 else normalized

    @field_validator("latitude")
    @classmethod
    def _validate_latitude(cls, value: float) -> float:
        if not isfinite(value):
            raise ValueError("latitude must be finite")
        if not -90.0 <= value <= 90.0:
            raise ValueError("latitude must be in [-90, 90] degrees")
        return value

    @field_validator("speed")
    @classmethod
    def _validate_speed(cls, value: float) -> float:
        if not isfinite(value):
            raise ValueError("speed must be finite")
        return value

    @property
    def retrograde(self) -> bool:
        """True when ecliptic longitude is decreasing (``speed < 0``)."""
        return self.speed < 0.0


class BodyPosition(EclipticPosition):
    """An ecliptic position together with its true IAU constellation (Q1)."""

    constellation: ConstellationName


class HouseSystem(StrEnum):
    """v1 house systems (SPEC §3.5.2 / Q2); Whole Sign intentionally absent."""

    PLACIDUS = "placidus"
    KOCH = "koch"
    REGIOMONTANUS = "regiomontanus"
    CAMPANUS = "campanus"
    EQUAL = "equal"


class OffsetPreference(StrEnum):
    """Which UTC offset to apply for an ambiguous/nonexistent local time (Q7)."""

    EARLIER = "earlier"
    LATER = "later"


class AspectType(StrEnum):
    """Major aspects only (SPEC §3.5.3 / Q4)."""

    CONJUNCTION = "conjunction"
    SEXTILE = "sextile"
    SQUARE = "square"
    TRINE = "trine"
    OPPOSITION = "opposition"


class AspectParticipant(StrEnum):
    """Aspect endpoint: any body or the Asc/MC chart angles."""

    SUN = "sun"
    MOON = "moon"
    MERCURY = "mercury"
    VENUS = "venus"
    MARS = "mars"
    JUPITER = "jupiter"
    SATURN = "saturn"
    URANUS = "uranus"
    NEPTUNE = "neptune"
    PLUTO = "pluto"
    TRUE_NODE = "true_node"
    CHIRON = "chiron"
    ASC = "asc"
    MC = "mc"


class ChironUnavailableReason(StrEnum):
    """Sole v1 reason Chiron is omitted from a chart (SPEC §6.1-11)."""

    OUTSIDE_CHIRON_COVERAGE = "outside_chiron_coverage"
