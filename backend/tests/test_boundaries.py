"""Constellation boundary parsing, classification and frame-rule tests.

Expected classifications were cross-checked against Bill Gray's reference
``conbound.c`` implementation over the same ``constbnd.dat`` (all 324 compacted
segments match its embedded table exactly).
"""

from __future__ import annotations

from datetime import UTC, datetime

import numpy as np
import pytest
from skyfield.api import Star
from skyfield.jpllib import SpiceKernel

from astrolabio.boundaries import (
    B1875_JD_TDB,
    CANONICAL_SEGMENT_COUNT,
    POLYGON_COUNT,
    BoundaryCatalog,
    constellation_of,
    precess_equatorial_b1875_to_date,
    precess_equatorial_date_to_b1875,
    precession_date_to_b1875_matrix,
)
from astrolabio.ephemeris import DEFAULT_DATA_DIR, Ephemeris
from astrolabio.model import BodyName, ConstellationName, EclipticConstellation


def test_catalog_loads_all_88_constellations_and_canonical_segments(
    catalog: BoundaryCatalog,
) -> None:
    assert len(catalog.constellations) == 88
    assert set(catalog.constellations) == set(ConstellationName)
    assert len(catalog.polygon_names) == POLYGON_COUNT == 88
    assert len(catalog.segments) == CANONICAL_SEGMENT_COUNT == 324


def test_compacted_segment_table_matches_reference_endpoints(
    catalog: BoundaryCatalog,
) -> None:
    # First/last entries of Bill Gray's canonical conbound.c table.
    first = catalog.segments[0]
    assert (
        first.spd_arcmin,
        first.min_ra_sec,
        first.max_ra_sec,
        first.constellation,
    ) == (10680, 82800, 115200, ConstellationName.CEPHEUS)
    last = catalog.segments[-1]
    assert (
        last.spd_arcmin,
        last.min_ra_sec,
        last.max_ra_sec,
        last.constellation,
    ) == (300, 0, 43200, ConstellationName.OCTANS)
    # The merged Serpens Caput/Cauda processing generates the equator segment
    # at dec 0, RA 15.0833h..16.2667h owned by Serpens.
    assert any(
        segment.spd_arcmin == 5400
        and segment.min_ra_sec == 54300
        and segment.max_ra_sec == 58560
        and segment.constellation is ConstellationName.SERPENS
        for segment in catalog.segments
    )


@pytest.mark.parametrize(
    ("ra_hours", "dec_deg", "expected"),
    [
        # North celestial pole / polar cap -> Ursa Minor.
        (0.0, 89.9, ConstellationName.URSA_MINOR),
        (6.0, 89.9, ConstellationName.URSA_MINOR),
        (12.0, 89.9, ConstellationName.URSA_MINOR),
        (18.0, 89.9, ConstellationName.URSA_MINOR),
        (2.53, 89.26, ConstellationName.URSA_MINOR),  # Polaris region
        # South celestial pole / pole-enclosing Octans special cases.
        (0.0, -89.9, ConstellationName.OCTANS),
        (6.0, -89.9, ConstellationName.OCTANS),
        (12.0, -89.9, ConstellationName.OCTANS),
        (18.0, -89.9, ConstellationName.OCTANS),
        (0.0, -85.0, ConstellationName.OCTANS),
        (6.0, -85.0, ConstellationName.MENSA),  # Mensa notch at dec -85
        (12.0, -85.0, ConstellationName.OCTANS),
        (18.0, -85.0, ConstellationName.OCTANS),
        (0.0, -83.0, ConstellationName.OCTANS),
        (9.5, -83.0, ConstellationName.OCTANS),
        # 0h/24h RA seam.
        (23.99, 30.0, ConstellationName.PEGASUS),
        (0.01, 30.0, ConstellationName.ANDROMEDA),
        (23.99, 50.0, ConstellationName.CASSIOPEIA),
        (0.01, 50.0, ConstellationName.CASSIOPEIA),
        (23.99, -10.0, ConstellationName.CETUS),
        (0.01, -10.0, ConstellationName.CETUS),
        # Scorpius vs Ophiuchus around Antares.
        (16.42, -26.1, ConstellationName.SCORPIUS),
        (16.90, -26.1, ConstellationName.OPHIUCHUS),
        (17.50, -8.0, ConstellationName.OPHIUCHUS),
        # Off-ecliptic regions (planet/lunar latitude excursions).
        (17.50, -12.0, ConstellationName.SERPENS),
        (15.50, -1.0, ConstellationName.SERPENS),
        (15.50, 1.0, ConstellationName.SERPENS),
        (15.50, -4.0, ConstellationName.LIBRA),
        (18.00, 2.0, ConstellationName.OPHIUCHUS),
        (18.00, 8.0, ConstellationName.OPHIUCHUS),
        (12.40, -60.0, ConstellationName.CRUX),
        (0.00, 0.0, ConstellationName.PISCES),
        (12.00, 0.0, ConstellationName.VIRGO),
        (6.00, 23.0, ConstellationName.GEMINI),
        (18.00, -23.0, ConstellationName.SAGITTARIUS),
        # Exact grid-line points follow Bill Gray's integer-grid semantics.
        (23.33333333, 50.0, ConstellationName.ANDROMEDA),
        (23.7, 48.0, ConstellationName.CASSIOPEIA),
        (23.7, 48.0 + 2.0 / 3600.0, ConstellationName.CASSIOPEIA),
        (23.7, 48.0 - 2.0 / 3600.0, ConstellationName.ANDROMEDA),
        (15.08333333, 0.0, ConstellationName.VIRGO),
        (16.26666666, 0.0, ConstellationName.SERPENS),
    ],
)
def test_classify_b1875_known_points(
    catalog: BoundaryCatalog,
    ra_hours: float,
    dec_deg: float,
    expected: ConstellationName,
) -> None:
    assert catalog.classify_b1875(ra_hours, dec_deg) is expected


def test_classification_is_total_and_single_valued(catalog: BoundaryCatalog) -> None:
    rng = np.random.default_rng(20261229)
    for ra in rng.uniform(0.0, 24.0, size=500):
        for dec in rng.uniform(-90.0, 90.0, size=5):
            assert isinstance(
                catalog.classify_b1875(float(ra), float(dec)), ConstellationName
            )


def test_ra_wraps_modulo_24_hours(catalog: BoundaryCatalog) -> None:
    for ra, dec in [(0.75, 38.0), (23.5, -15.0), (12.3, 70.0)]:
        expected = catalog.classify_b1875(ra, dec)
        assert catalog.classify_b1875(ra + 24.0, dec) is expected
        assert catalog.classify_b1875(ra - 24.0, dec) is expected


@pytest.mark.parametrize("dec", [-90.001, 90.001])
def test_classify_rejects_impossible_declination(
    catalog: BoundaryCatalog, dec: float
) -> None:
    with pytest.raises(ValueError, match="declination"):
        catalog.classify_b1875(0.0, dec)


def test_precession_matrix_is_orthogonal_and_round_trips(
    ephemeris: Ephemeris,
) -> None:
    matrix = precession_date_to_b1875_matrix(2405889.258550475)
    np.testing.assert_allclose(matrix @ matrix.T, np.eye(3), atol=1e-12)
    for year in (1900, 2000, 2026, 2400):
        t = ephemeris.time_from_datetime(datetime(year, 6, 15, tzinfo=UTC))
        ra = 123.456789
        dec = -23.456789
        ra_b, dec_b = precess_equatorial_date_to_b1875(ra, dec, t)
        ra_back, dec_back = precess_equatorial_b1875_to_date(ra_b, dec_b, t)
        assert abs(((ra_back - ra + 180.0) % 360.0) - 180.0) < 1e-8
        assert abs(dec_back - dec) < 1e-8


def test_precession_at_b1875_epoch_is_identity(ephemeris: Ephemeris) -> None:
    matrix = precession_date_to_b1875_matrix(B1875_JD_TDB)
    np.testing.assert_allclose(matrix, np.eye(3), atol=1e-12)
    t = ephemeris.timescale.tdb_jd(B1875_JD_TDB)
    ra_b, dec_b = precess_equatorial_date_to_b1875(123.4, -23.4, t)
    assert abs(ra_b - 123.4 / 15.0) < 1e-9
    assert abs(dec_b - (-23.4)) < 1e-9


def test_frame_consistency_survives_one_arcsecond_boundary_offsets(
    catalog: BoundaryCatalog, ephemeris: Ephemeris
) -> None:
    """Precess-to-B1875 agreement well inside the 1 arcsecond budget (§4)."""
    t = ephemeris.time_from_datetime(datetime(2026, 3, 20, 14, 46, tzinfo=UTC))
    boundary_ra_hours = 23.7
    boundary_dec = 48.0
    north_b1875 = (boundary_ra_hours, boundary_dec + 1.0 / 3600.0)
    south_b1875 = (boundary_ra_hours, boundary_dec - 1.0 / 3600.0)
    assert catalog.classify_b1875(*north_b1875) is ConstellationName.CASSIOPEIA
    assert catalog.classify_b1875(*south_b1875) is ConstellationName.ANDROMEDA
    for (ra_h, dec), expected in (
        (north_b1875, ConstellationName.CASSIOPEIA),
        (south_b1875, ConstellationName.ANDROMEDA),
    ):
        ra_date, dec_date = precess_equatorial_b1875_to_date(ra_h, dec, t)
        assert catalog.classify_of_date(ra_date, dec_date, t) is expected


def test_named_stars_classify_through_full_skyfield_precession_pipeline(
    catalog: BoundaryCatalog, ephemeris: Ephemeris
) -> None:
    kernel = SpiceKernel(str(DEFAULT_DATA_DIR / "de440.bsp"))
    try:
        _assert_named_stars(catalog, ephemeris, kernel)
    finally:
        kernel.close()


def _assert_named_stars(
    catalog: BoundaryCatalog, ephemeris: Ephemeris, kernel: SpiceKernel
) -> None:
    earth = kernel["earth"]
    t = ephemeris.time_from_datetime(datetime(2026, 6, 15, tzinfo=UTC))
    stars = {
        # J2000 positions (hours, degrees) from SIMBAD/Bright Star Catalogue.
        "polaris": (2 + 31 / 60 + 49.09 / 3600, 89 + 15 / 60 + 50.8 / 3600),
        "antares": (16 + 29 / 60 + 24.459 / 3600, -(26 + 25 / 60 + 55.209 / 3600)),
        "spica": (13 + 25 / 60 + 11.579 / 3600, -(11 + 9 / 60 + 40.75 / 3600)),
        "regulus": (10 + 8 / 60 + 22.311 / 3600, 11 + 58 / 60 + 1.95 / 3600),
        "aldebaran": (4 + 35 / 60 + 55.239 / 3600, 16 + 30 / 60 + 33.49 / 3600),
        "betelgeuse": (5 + 55 / 60 + 10.305 / 3600, 7 + 24 / 60 + 25.43 / 3600),
        "vega": (18 + 36 / 60 + 56.336 / 3600, 38 + 47 / 60 + 1.28 / 3600),
        "sirius": (6 + 45 / 60 + 8.917 / 3600, -(16 + 42 / 60 + 58.02 / 3600)),
        "arcturus": (14 + 15 / 60 + 39.672 / 3600, 19 + 10 / 60 + 56.67 / 3600),
        "acrux": (12 + 26 / 60 + 35.896 / 3600, -(63 + 5 / 60 + 56.73 / 3600)),
        "fomalhaut": (22 + 57 / 60 + 39.047 / 3600, -(29 + 37 / 60 + 20.05 / 3600)),
        "sigma_octantis": (
            21 + 8 / 60 + 33.0 / 3600,
            -(88 + 57 / 60 + 34.0 / 3600),
        ),
        "kaus_australis": (
            18 + 24 / 60 + 10.318 / 3600,
            -(34 + 23 / 60 + 4.62 / 3600),
        ),
        "unukalhai": (15 + 44 / 60 + 16.074 / 3600, 6 + 25 / 60 + 32.15 / 3600),
        "rasalhague": (17 + 34 / 60 + 56.069 / 3600, 12 + 33 / 60 + 36.13 / 3600),
        "altair": (19 + 50 / 60 + 46.999 / 3600, 8 + 52 / 60 + 5.96 / 3600),
    }
    expected = {
        "polaris": ConstellationName.URSA_MINOR,
        "antares": ConstellationName.SCORPIUS,
        "spica": ConstellationName.VIRGO,
        "regulus": ConstellationName.LEO,
        "aldebaran": ConstellationName.TAURUS,
        "betelgeuse": ConstellationName.ORION,
        "vega": ConstellationName.LYRA,
        "sirius": ConstellationName.CANIS_MAJOR,
        "arcturus": ConstellationName.BOOTES,
        "acrux": ConstellationName.CRUX,
        "fomalhaut": ConstellationName.PISCIS_AUSTRINUS,
        "sigma_octantis": ConstellationName.OCTANS,
        "kaus_australis": ConstellationName.SAGITTARIUS,
        "unukalhai": ConstellationName.SERPENS,
        "rasalhague": ConstellationName.OPHIUCHUS,
        "altair": ConstellationName.AQUILA,
    }
    for name, (ra_h, dec_deg) in stars.items():
        star = Star(ra_hours=ra_h, dec_degrees=dec_deg)
        apparent = earth.at(t).observe(star).apparent()
        ra, dec_obj, _ = apparent.radec(epoch="date")
        got = catalog.classify_of_date(ra.hours * 15.0, dec_obj.degrees, t)
        assert got is expected[name], name

        # Independent path: precess the J2000 direction straight to B1875.
        matrix = precession_date_to_b1875_matrix(2451545.0)
        ra_rad = np.radians(ra_h * 15.0)
        dec_rad = np.radians(dec_deg)
        vector = matrix @ np.array(
            [
                np.cos(dec_rad) * np.cos(ra_rad),
                np.cos(dec_rad) * np.sin(ra_rad),
                np.sin(dec_rad),
            ]
        )
        ra_b = np.degrees(np.arctan2(vector[1], vector[0])) % 360.0
        dec_b = np.degrees(np.arcsin(vector[2]))
        assert catalog.classify_b1875(ra_b / 15.0, dec_b) is expected[name], (
            f"J2000->B1875 direct path: {name}"
        )


@pytest.mark.parametrize(
    ("when", "expected"),
    [
        (datetime(2026, 1, 25, tzinfo=UTC), ConstellationName.CAPRICORNUS),
        (datetime(2026, 2, 20, tzinfo=UTC), ConstellationName.AQUARIUS),
        (datetime(2026, 3, 10, tzinfo=UTC), ConstellationName.AQUARIUS),
        (datetime(2026, 4, 1, tzinfo=UTC), ConstellationName.PISCES),
        (datetime(2026, 4, 25, tzinfo=UTC), ConstellationName.ARIES),
        (datetime(2026, 5, 20, tzinfo=UTC), ConstellationName.TAURUS),
        (datetime(2026, 6, 25, tzinfo=UTC), ConstellationName.GEMINI),
        (datetime(2026, 7, 25, tzinfo=UTC), ConstellationName.CANCER),
        (datetime(2026, 8, 20, tzinfo=UTC), ConstellationName.LEO),
        (datetime(2026, 10, 1, tzinfo=UTC), ConstellationName.VIRGO),
        (datetime(2026, 11, 10, tzinfo=UTC), ConstellationName.LIBRA),
        # SPEC §1.1/§2: brief Scorpius crossing, then Ophiuchus ~Nov 29 - Dec 18.
        (datetime(2026, 11, 26, tzinfo=UTC), ConstellationName.SCORPIUS),
        (datetime(2026, 12, 1, tzinfo=UTC), ConstellationName.OPHIUCHUS),
        (datetime(2026, 12, 10, tzinfo=UTC), ConstellationName.OPHIUCHUS),
        (datetime(2026, 12, 20, tzinfo=UTC), ConstellationName.SAGITTARIUS),
    ],
)
def test_sun_constellations_2026_match_published_transit_dates(
    catalog: BoundaryCatalog,
    ephemeris: Ephemeris,
    when: datetime,
    expected: ConstellationName,
) -> None:
    t = ephemeris.time_from_datetime(when)
    assert constellation_of(BodyName.SUN, ephemeris, t, catalog) is expected


def test_sun_is_in_pisces_at_2026_march_equinox(
    catalog: BoundaryCatalog, ephemeris: Ephemeris
) -> None:
    # Published 2026 March equinox instant: 2026-03-20 14:46 UTC.
    t = ephemeris.time_from_datetime(datetime(2026, 3, 20, 14, 46, tzinfo=UTC))
    sun = ephemeris.position(BodyName.SUN, t)
    offset = (sun.longitude + 180.0) % 360.0 - 180.0
    assert abs(offset) < 0.001  # ~1 arcmin budget at minute-granular published time
    assert (
        constellation_of(BodyName.SUN, ephemeris, t, catalog)
        is ConstellationName.PISCES
    )


def test_off_ecliptic_moon_uses_full_88_constellation_set(
    catalog: BoundaryCatalog, ephemeris: Ephemeris
) -> None:
    """Q1 / §3.3: the Moon at high ecliptic latitude can leave the 13."""
    t = ephemeris.time_from_datetime(datetime(2026, 1, 30, tzinfo=UTC))
    moon = ephemeris.position(BodyName.MOON, t)
    assert moon.latitude > 4.0
    constellation = constellation_of(BodyName.MOON, ephemeris, t, catalog)
    assert constellation is ConstellationName.AURIGA
    assert constellation.value not in {member.value for member in EclipticConstellation}
