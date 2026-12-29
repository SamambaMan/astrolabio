"""Self-implemented Asc/MC and house systems (SPEC §3.5.1-§3.5.2).

Pure spherical astronomy: no astrology library is used in the core. Local
apparent sidereal time comes from Skyfield's Earth rotation (``Time.gast``);
the obliquity is the true obliquity of date (mean obliquity + nutation in
obliquity from Skyfield's IAU 2000A model). Only the obliquity and sidereal
time feed these formulas; the ecliptic of date with true obliquity defines the
zodiac longitudes of the cusps.

Systems implemented (Q2): Placidus (primary), Koch, Regiomontanus, Campanus,
Equal. Placidus and Koch are undefined inside the polar circles and fall back
to Porphyry, matching the standard convention.

The spherical-trig formulas follow the classic definitions:
* Ascendant / Midheaven: intersections of the ecliptic with the horizon /
  meridian of date.
* Regiomontanus, Campanus, Koch and Placidus: division of great circles with
  pole heights (``Asc1(x, f)``), where ``x`` is the equator intersection and
  ``f`` the pole height; Placidus solves its pole heights iteratively.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Final

from skyfield.timelib import Time

from astrolabio.model import HouseSystem

_VERY_SMALL: Final[float] = 1e-7
_MAX_PLACIDUS_ITERATIONS: Final[int] = 100


@dataclass(frozen=True)
class HouseResult:
    """Computed chart angles and 12 house cusps (longitudes of date)."""

    system: HouseSystem
    asc: float
    mc: float
    cusps: tuple[float, ...]  # house 1..12, each in [0, 360)
    armc: float
    obliquity_deg: float
    used_polar_fallback: bool = False


def _norm360(value: float) -> float:
    result = value % 360.0
    return 0.0 if result == 0.0 else result


def _difdeg2n(a: float, b: float) -> float:
    """Difference a - b in (-180, 180]."""
    diff = (a - b) % 360.0
    if diff > 180.0:
        diff -= 360.0
    return diff


def _sind(deg: float) -> float:
    return math.sin(math.radians(deg))


def _cosd(deg: float) -> float:
    return math.cos(math.radians(deg))


def _tand(deg: float) -> float:
    return math.tan(math.radians(deg))


def _asind(value: float) -> float:
    return math.degrees(math.asin(max(-1.0, min(1.0, value))))


def _atand(value: float) -> float:
    return math.degrees(math.atan(value))


def _asc2(x: float, pole: float, sine: float, cose: float) -> float:
    """Ecliptic intersection of a great circle with pole height ``base``."""
    ass = -_tand(pole) * sine + cose * _cosd(x)
    if abs(ass) < _VERY_SMALL:
        ass = 0.0
    sinx = _sind(x)
    if abs(sinx) < _VERY_SMALL:
        sinx = 0.0
    if sinx == 0.0:
        ass = -_VERY_SMALL if ass < 0.0 else _VERY_SMALL
    elif ass == 0.0:
        ass = -90.0 if sinx < 0.0 else 90.0
    else:
        ass = _atand(sinx / ass)
    if ass < 0.0:
        ass = 180.0 + ass
    return ass


def _asc1(x1: float, pole: float, sine: float, cose: float) -> float:
    """Ecliptic longitude where the ecliptic meets a house circle.

    ``x1`` is the circle's intersection with the equator (degrees RA), and
    ``pole`` the pole height of the great circle (geographic latitude for the
    horizon / Ascendant).
    """
    x1 = _norm360(x1)
    quadrant = int(x1 / 90.0 + 1)
    if abs(90.0 - pole) < _VERY_SMALL:
        return 180.0
    if abs(90.0 + pole) < _VERY_SMALL:
        return 0.0
    if quadrant == 1:
        ass = _asc2(x1, pole, sine, cose)
    elif quadrant == 2:
        ass = 180.0 - _asc2(180.0 - x1, -pole, sine, cose)
    elif quadrant == 3:
        ass = 180.0 + _asc2(x1 - 180.0, -pole, sine, cose)
    else:
        ass = 360.0 - _asc2(360.0 - x1, pole, sine, cose)
    ass = _norm360(ass)
    for exact, replacement in (
        (90.0, 90.0),
        (180.0, 180.0),
        (270.0, 270.0),
        (360.0, 0.0),
    ):
        if abs(ass - exact) < _VERY_SMALL:
            ass = replacement
    return ass


def _mc_from_armc(armc: float, cose: float) -> float:
    th = _norm360(armc)
    if abs(th - 90.0) > _VERY_SMALL and abs(th - 270.0) > _VERY_SMALL:
        mc = _atand(_tand(th) / cose)
        if 90.0 < th <= 270.0:
            mc = _norm360(mc + 180.0)
    else:
        mc = 90.0 if abs(th - 90.0) <= _VERY_SMALL else 270.0
    return _norm360(mc)


def _porphyry(
    armc: float,
    latitude: float,
    obliquity: float,
    sine: float,
    cose: float,
    mc: float,
    asc: float,
) -> tuple[float, float, list[float]]:
    """Porphyry quadrant trisection (also the polar fallback for P/K)."""
    acmc = _difdeg2n(asc, mc)
    if acmc < 0.0:
        asc = _norm360(asc + 180.0)
        acmc = _difdeg2n(asc, mc)
    cusp = [0.0] * 13
    cusp[1] = asc
    cusp[10] = mc
    cusp[2] = _norm360(asc + (180.0 - acmc) / 3.0)
    cusp[3] = _norm360(asc + (180.0 - acmc) / 3.0 * 2.0)
    cusp[11] = _norm360(mc + acmc / 3.0)
    cusp[12] = _norm360(mc + acmc / 3.0 * 2.0)
    return asc, mc, cusp


def _placidus_cusp(
    rectasc: float,
    factor: float,
    initial_pole: float,
    tanfi: float,
    sine: float,
    cose: float,
) -> float:
    """Iterative Placidus cusp for equator intersection ``rectasc``.

    ``factor`` is 1/3 for cusps 11/3 and 2/3 for cusps 12/2 (the fraction of
    the semi-arc); the pole height of the house circle depends on the cusp's
    own declination and is solved by fixed-point iteration.
    """
    tant = _tand(_asind(sine * _sind(_asc1(rectasc, initial_pole, sine, cose))))
    if abs(tant) < _VERY_SMALL:
        return _norm360(rectasc)
    v = tanfi * tant
    if abs(v) >= 1.0:
        raise ValueError("Placidus pole height undefined near polar circle")
    f = _atand(_sind(_asind(v) * factor) / tant)
    cusp = _asc1(rectasc, f, sine, cose)
    previous = 0.0
    converged = False
    for iteration in range(1, _MAX_PLACIDUS_ITERATIONS + 1):
        tant = _tand(_asind(sine * _sind(cusp)))
        if abs(tant) < _VERY_SMALL:
            return _norm360(rectasc)
        v = tanfi * tant
        if abs(v) >= 1.0:
            break
        f = _atand(_sind(_asind(v) * factor) / tant)
        cusp = _asc1(rectasc, f, sine, cose)
        if iteration > 1 and abs(_difdeg2n(cusp, previous)) < 1e-9:
            converged = True
            break
        previous = cusp
    if not converged:
        raise ValueError("Placidus iteration did not converge near polar circle")
    return _norm360(cusp)


def compute_houses(
    t: Time,
    latitude: float,
    longitude: float,
    system: HouseSystem | str = HouseSystem.PLACIDUS,
) -> HouseResult:
    """Compute Asc/MC and the 12 house cusps for an instant and observer.

    ``longitude`` is geographic east-positive; ``t`` carries the Earth
    rotation (UT1) and the nutation/obliquity models.
    """
    house_system = HouseSystem(system)
    fi = max(-90.0 + _VERY_SMALL, min(90.0 - _VERY_SMALL, float(latitude)))
    armc = _norm360(float(t.gast) * 15.0 + float(longitude))
    true_obliquity = math.degrees(
        t._mean_obliquity_radians + t._nutation_angles_radians[1]
    )
    ekl = true_obliquity
    sine = _sind(ekl)
    cose = _cosd(ekl)
    tane = _tand(ekl)
    tanfi = _tand(fi)
    th = armc
    mc = _mc_from_armc(th, cose)
    asc = _asc1(th + 90.0, fi, sine, cose)
    cusp = [0.0] * 13
    cusp[1] = asc
    cusp[10] = mc
    used_polar_fallback = False

    if house_system is HouseSystem.EQUAL:
        acmc = _difdeg2n(asc, mc)
        if acmc < 0.0:
            asc = _norm360(asc + 180.0)
            cusp[1] = asc
        for i in range(2, 13):
            cusp[i] = _norm360(cusp[1] + (i - 1) * 30.0)
    elif house_system is HouseSystem.CAMPANUS:
        fh1 = _asind(_sind(fi) / 2.0)
        fh2 = _asind(math.sqrt(3.0) / 2.0 * _sind(fi))
        cosfi = _cosd(fi)
        if cosfi == 0.0:
            xh1 = xh2 = 90.0 if fi > 0.0 else 270.0
        else:
            xh1 = _atand(math.sqrt(3.0) / cosfi)
            xh2 = _atand(1.0 / math.sqrt(3.0) / cosfi)
        cusp[11] = _asc1(th + 90.0 - xh1, fh1, sine, cose)
        cusp[12] = _asc1(th + 90.0 - xh2, fh2, sine, cose)
        cusp[2] = _asc1(th + 90.0 + xh2, fh2, sine, cose)
        cusp[3] = _asc1(th + 90.0 + xh1, fh1, sine, cose)
        if abs(fi) >= 90.0 - ekl:
            acmc = _difdeg2n(asc, mc)
            if acmc < 0.0:
                asc = _norm360(asc + 180.0)
                mc = _norm360(mc + 180.0)
                for i in range(1, 13):
                    if 4 <= i < 10:
                        continue
                    cusp[i] = _norm360(cusp[i] + 180.0)
    elif house_system is HouseSystem.REGIOMONTANUS:
        fh1 = _atand(tanfi * 0.5)
        fh2 = _atand(tanfi * _cosd(30.0))
        cusp[11] = _asc1(30.0 + th, fh1, sine, cose)
        cusp[12] = _asc1(60.0 + th, fh2, sine, cose)
        cusp[2] = _asc1(120.0 + th, fh2, sine, cose)
        cusp[3] = _asc1(150.0 + th, fh1, sine, cose)
        if abs(fi) >= 90.0 - ekl:
            acmc = _difdeg2n(asc, mc)
            if acmc < 0.0:
                asc = _norm360(asc + 180.0)
                mc = _norm360(mc + 180.0)
                for i in range(1, 13):
                    if 4 <= i < 10:
                        continue
                    cusp[i] = _norm360(cusp[i] + 180.0)
    elif house_system is HouseSystem.KOCH:
        if abs(fi) >= 90.0 - ekl:
            asc, mc, cusp = _porphyry(th, fi, ekl, sine, cose, mc, asc)
            used_polar_fallback = True
        else:
            sina = _sind(mc) * sine / _cosd(fi)
            sina = max(-1.0, min(1.0, sina))
            cosa = math.sqrt(1.0 - sina * sina)
            c = _atand(tanfi / cosa)
            ad3 = _asind(_sind(c) * sina) / 3.0
            cusp[11] = _asc1(th + 30.0 - 2.0 * ad3, fi, sine, cose)
            cusp[12] = _asc1(th + 60.0 - ad3, fi, sine, cose)
            cusp[2] = _asc1(th + 120.0 + ad3, fi, sine, cose)
            cusp[3] = _asc1(th + 150.0 + 2.0 * ad3, fi, sine, cose)
    elif house_system is HouseSystem.PLACIDUS:
        if abs(fi) >= 90.0 - ekl:
            asc, mc, cusp = _porphyry(th, fi, ekl, sine, cose, mc, asc)
            used_polar_fallback = True
        else:
            a = _asind(tanfi * tane)
            fh1 = _atand(_sind(a / 3.0) / tane)
            fh2 = _atand(_sind(a * 2.0 / 3.0) / tane)
            try:
                cusp[11] = _placidus_cusp(
                    _norm360(30.0 + th), 1.0 / 3.0, fh1, tanfi, sine, cose
                )
                cusp[12] = _placidus_cusp(
                    _norm360(60.0 + th), 2.0 / 3.0, fh2, tanfi, sine, cose
                )
                cusp[2] = _placidus_cusp(
                    _norm360(120.0 + th), 2.0 / 3.0, fh2, tanfi, sine, cose
                )
                cusp[3] = _placidus_cusp(
                    _norm360(150.0 + th), 1.0 / 3.0, fh1, tanfi, sine, cose
                )
            except ValueError:
                asc, mc, cusp = _porphyry(th, fi, ekl, sine, cose, mc, asc)
                used_polar_fallback = True
    else:  # pragma: no cover - HouseSystem enum is exhaustive
        raise ValueError(f"unsupported house system: {system!r}")

    cusp[4] = _norm360(cusp[10] + 180.0)
    cusp[5] = _norm360(cusp[11] + 180.0)
    cusp[6] = _norm360(cusp[12] + 180.0)
    cusp[7] = _norm360(cusp[1] + 180.0)
    cusp[8] = _norm360(cusp[2] + 180.0)
    cusp[9] = _norm360(cusp[3] + 180.0)

    cusps = tuple(_norm360(cusp[i]) for i in range(1, 13))
    return HouseResult(
        system=house_system,
        asc=_norm360(asc),
        mc=_norm360(mc),
        cusps=cusps,
        armc=armc,
        obliquity_deg=true_obliquity,
        used_polar_fallback=used_polar_fallback,
    )


def house_of_longitude(cusps: tuple[float, ...] | list[float], longitude: float) -> int:
    """House number (1..12) containing an ecliptic longitude."""
    if len(cusps) != 12:
        raise ValueError("expected 12 house cusps")
    lon = longitude % 360.0
    c = [value % 360.0 for value in cusps]
    forward = ((c[1] - c[0]) % 360.0) < 180.0
    widths: list[float] = []
    if forward:
        offset = (lon - c[0]) % 360.0
        for i in range(12):
            widths.append((c[(i + 1) % 12] - c[i]) % 360.0)
    else:
        offset = (c[0] - lon) % 360.0
        for i in range(12):
            widths.append((c[i] - c[(i + 1) % 12]) % 360.0)
    cumulative = 0.0
    for index, width in enumerate(widths):
        cumulative += width
        # Include the starting cusp, exclude the ending cusp, except wrap.
        if offset < cumulative or index == 11:
            return index + 1
    return 12
