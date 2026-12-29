"""IAU 1930 constellation boundaries in B1875, classification, precession (§3.1, §3.3).

The vendored ``constbnd.dat`` (VizieR VI/49 via Bill Gray's transcription,
B1875 rendition) lists every constellation polygon as a sequence of vertices
whose edges are lines of constant RA or constant Dec in the B1875 equatorial
frame. The classification algorithm is Bill Gray's recommended north-ray
test, implemented here by porting his canonical preprocessing/lookup logic:

* Keep only east/west boundary segments that have the polygon's constellation
  on their south side (rectilinear B1875 grid).
* For a query direction, find the lowest boundary segment north of the point
  whose RA span covers the point's RA; its constellation is the answer.
* If no boundary lies north (polar cap), the answer is Ursa Minor.
* Octans' pole-enclosing segments are the documented special cases at
  dec -85° and -82.5°.

Positions arrive as apparent equatorial coordinates of date and are rotated
into B1875 with the full precession matrix (Skyfield's IAU 2006 precession,
Capitaine et al. 2003 — not a low-accuracy approximation), giving one frame
for the comparison (SPEC §3.1 rule).
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from itertools import pairwise
from math import asin, atan2, cos, degrees, radians, sin
from pathlib import Path
from typing import Final

import numpy as np
from skyfield.framelib import build_ecliptic_matrix
from skyfield.precessionlib import compute_precession
from skyfield.timelib import Time

from astrolabio.ephemeris import DEFAULT_DATA_DIR, Ephemeris
from astrolabio.model import BodyName, ConstellationName

#: Besselian epoch B1875.0 as a Julian Date (TT/TDB; TDB-TT is negligible).
B1875_JD_TDB: Final[float] = 2405889.258550475

#: IAU three-letter abbreviations (as used by constbnd.dat) to machine ids.
_ABBREVIATION_TO_NAME: Final[dict[str, ConstellationName]] = {
    "And": ConstellationName.ANDROMEDA,
    "Ant": ConstellationName.ANTLIA,
    "Aps": ConstellationName.APUS,
    "Aql": ConstellationName.AQUILA,
    "Aqr": ConstellationName.AQUARIUS,
    "Ara": ConstellationName.ARA,
    "Ari": ConstellationName.ARIES,
    "Aur": ConstellationName.AURIGA,
    "Boo": ConstellationName.BOOTES,
    "Cae": ConstellationName.CAELUM,
    "Cam": ConstellationName.CAMELOPARDALIS,
    "Cap": ConstellationName.CAPRICORNUS,
    "Car": ConstellationName.CARINA,
    "Cas": ConstellationName.CASSIOPEIA,
    "Cen": ConstellationName.CENTAURUS,
    "Cep": ConstellationName.CEPHEUS,
    "Cet": ConstellationName.CETUS,
    "Cha": ConstellationName.CHAMAELEON,
    "Cir": ConstellationName.CIRCINUS,
    "CMa": ConstellationName.CANIS_MAJOR,
    "CMi": ConstellationName.CANIS_MINOR,
    "Cnc": ConstellationName.CANCER,
    "Col": ConstellationName.COLUMBA,
    "Com": ConstellationName.COMA_BERENICES,
    "CrA": ConstellationName.CORONA_AUSTRALIS,
    "CrB": ConstellationName.CORONA_BOREALIS,
    "Crt": ConstellationName.CRATER,
    "Cru": ConstellationName.CRUX,
    "Crv": ConstellationName.CORVUS,
    "CVn": ConstellationName.CANES_VENATICI,
    "Cyg": ConstellationName.CYGNUS,
    "Del": ConstellationName.DELPHINUS,
    "Dor": ConstellationName.DORADUS,
    "Dra": ConstellationName.DRACO,
    "Equ": ConstellationName.EQUULEUS,
    "Eri": ConstellationName.ERIDANUS,
    "For": ConstellationName.FORNAX,
    "Gem": ConstellationName.GEMINI,
    "Gru": ConstellationName.GRUS,
    "Her": ConstellationName.HERCULES,
    "Hor": ConstellationName.HOROLOGIUM,
    "Hya": ConstellationName.HYDRA,
    "Hyi": ConstellationName.HYDRUS,
    "Ind": ConstellationName.INDUS,
    "Lac": ConstellationName.LACERTA,
    "Leo": ConstellationName.LEO,
    "Lep": ConstellationName.LEPUS,
    "Lib": ConstellationName.LIBRA,
    "LMi": ConstellationName.LEO_MINOR,
    "Lup": ConstellationName.LUPUS,
    "Lyn": ConstellationName.LYNX,
    "Lyr": ConstellationName.LYRA,
    "Men": ConstellationName.MENSA,
    "Mic": ConstellationName.MICROSCOPIUM,
    "Mon": ConstellationName.MONOCEROS,
    "Mus": ConstellationName.MUSCA,
    "Nor": ConstellationName.NORMA,
    "Oct": ConstellationName.OCTANS,
    "Oph": ConstellationName.OPHIUCHUS,
    "Ori": ConstellationName.ORION,
    "Pav": ConstellationName.PAVO,
    "Peg": ConstellationName.PEGASUS,
    "Per": ConstellationName.PERSEUS,
    "Phe": ConstellationName.PHOENIX,
    "Pic": ConstellationName.PICTOR,
    "PsA": ConstellationName.PISCIS_AUSTRINUS,
    "Psc": ConstellationName.PISCES,
    "Pup": ConstellationName.PUPPIS,
    "Pyx": ConstellationName.PYXIS,
    "Ret": ConstellationName.RETICULUM,
    "Scl": ConstellationName.SCULPTOR,
    "Sco": ConstellationName.SCORPIUS,
    "Sct": ConstellationName.SCUTUM,
    "Ser": ConstellationName.SERPENS,
    "Ser1": ConstellationName.SERPENS,
    "Ser2": ConstellationName.SERPENS,
    "Sex": ConstellationName.SEXTANS,
    "Sge": ConstellationName.SAGITTA,
    "Sgr": ConstellationName.SAGITTARIUS,
    "Tau": ConstellationName.TAURUS,
    "Tel": ConstellationName.TELESCOPIUM,
    "TrA": ConstellationName.TRIANGULUM_AUSTRALE,
    "Tri": ConstellationName.TRIANGULUM,
    "Tuc": ConstellationName.TUCANA,
    "UMa": ConstellationName.URSA_MAJOR,
    "UMi": ConstellationName.URSA_MINOR,
    "Vel": ConstellationName.VELA,
    "Vir": ConstellationName.VIRGO,
    "Vol": ConstellationName.VOLANS,
    "Vul": ConstellationName.VULPECULA,
}

#: Number of boundary blocks after the canonical preprocessing: the 88 IAU
#: constellations. Bill Gray's preprocessor keys blocks on the 3-letter
#: abbreviation, so the adjacent Serpens Caput (``Ser1``) and Serpens Cauda
#: (``Ser2``) blocks are processed as one constellation (one ``serpens``).
POLYGON_COUNT: Final[int] = 88

#: Number of compacted north-south boundary segments in Bill Gray's
#: canonical preprocessed table (constbnd.c / conbound.c).
CANONICAL_SEGMENT_COUNT: Final[int] = 324


@dataclass(frozen=True)
class BoundarySegment:
    """One horizontal (east-west) boundary segment in the B1875 grid.

    ``spd_arcmin`` is south-polar distance ``(dec + 90) * 60`` in arcminutes;
    ``min_ra_sec`` / ``max_ra_sec`` delimit the RA span in seconds of time
    (``max_ra_sec`` may exceed 86400 when the segment crosses the 0h/24h
    seam). ``constellation`` is the constellation south of the segment.
    """

    spd_arcmin: int
    min_ra_sec: int
    max_ra_sec: int
    constellation: ConstellationName


@dataclass(frozen=True)
class BoundaryEdge:
    """One rectilinear B1875 polygon edge (constant RA or constant Dec).

    ``kind`` is ``"ra"`` for a vertical (constant-RA) edge or ``"dec"`` for a
    horizontal (constant-Dec) edge. ``coordinate_deg`` is the constant
    coordinate (RA degrees [0, 360) or Dec degrees); ``span_min_deg`` /
    ``span_max_deg`` bound the varying coordinate along the edge.
    """

    kind: str
    coordinate_deg: float
    span_min_deg: float
    span_max_deg: float


@dataclass(frozen=True)
class _Point:
    """Integer B1875 grid vertex: RA in seconds of time, south-polar distance."""

    x: int
    y: int


def _parse_polygons(path: Path) -> list[tuple[ConstellationName, list[_Point]]]:
    """Parse constbnd.dat into cleaned integer polygon vertex lists.

    Port of Bill Gray's constbnd.c reader: RA/Dec digits become integers
    (0.0001 s RA / 1 arcmin Dec grid), consecutive points are unwrapped across
    the 0h seam, polygons that dip below 0h are shifted by +24h, and redundant
    collinear vertices are dropped.
    """
    rows: list[tuple[str, int, int]] = []
    for raw_line in path.read_text(encoding="ascii").splitlines():
        fields = raw_line.split()
        if len(fields) < 3:
            continue
        abbreviation = fields[2]
        block_key = abbreviation[:3]
        if block_key not in _ABBREVIATION_TO_NAME:
            raise ValueError(
                f"unknown constellation abbreviation {abbreviation!r} in {path.name}"
            )
        x = int(float(fields[0]) * 3600.0 + 0.5)
        y = int(float(fields[1]) * 60.0 + 5400.5)
        rows.append((block_key, x, y))

    blocks: list[tuple[str, list[tuple[int, int]]]] = []
    for abbreviation, x, y in rows:
        if not blocks or blocks[-1][0] != abbreviation:
            blocks.append((abbreviation, [(x, y)]))
        else:
            blocks[-1][1].append((x, y))

    polygons: list[tuple[ConstellationName, list[_Point]]] = []
    for abbreviation, raw_points in blocks:
        points: list[_Point] = []
        shift_24 = False
        for index, (raw_x, raw_y) in enumerate(raw_points):
            x, y = raw_x, raw_y
            if index > 0:
                delta = x - points[-1].x
                if delta > 43200:
                    x -= 86400
                elif delta < -43200:
                    x += 86400
            if x < 0:
                shift_24 = True
            if len(points) >= 2 and (
                (points[-2].x == points[-1].x == x)
                or (points[-2].y == points[-1].y == y)
            ):
                points[-1] = _Point(x, y)
            else:
                points.append(_Point(x, y))
        if shift_24:
            points = [_Point(point.x + 86400, point.y) for point in points]
        polygons.append((_ABBREVIATION_TO_NAME[abbreviation], points))
    return polygons


def _extract_segments(
    polygons: list[tuple[ConstellationName, list[_Point]]],
) -> list[BoundarySegment]:
    """Compactly extract the horizontal east-west boundary segments.

    Port of Bill Gray's dump_lines(): for every eastward horizontal polygon
    edge, determine the full RA span bounded by the polygon's westward and
    eastward vertical edges crossing that declination.
    """
    segments: list[BoundarySegment] = []
    for constellation, points in polygons:
        n_points = len(points)
        for i in range(n_points - 1):
            start, end = points[i], points[i + 1]
            if start.y != end.y or start.x >= end.x:
                continue
            spd0 = start.y
            ra0 = start.x
            min_ra = -49 * 3600
            max_ra = 49 * 3600
            for j in range(n_points - 1):
                a, b = points[j], points[j + 1]
                if a.x != b.x:
                    continue
                ra1 = a.x
                while ra1 + 43200 < ra0:
                    ra1 += 86400
                while ra1 - 43200 > ra0:
                    ra1 -= 86400
                if a.y < spd0 <= b.y and ra1 <= ra0 and ra1 > min_ra:
                    min_ra = ra1
                if a.y >= spd0 > b.y and ra0 < ra1 < max_ra:
                    max_ra = ra1
            if min_ra >= 86400:
                min_ra -= 86400
                max_ra -= 86400
            if min_ra < 0:
                min_ra += 86400
                max_ra += 86400
            if spd0 == 300:  # dec -85: Octans contains the south pole
                min_ra = 0
                max_ra = 24 * 3600
            if spd0 == 450:  # dec -82.5: Octans wraps 7h40m .. 3h30m (27h30m)
                min_ra = (7 * 60 + 40) * 60
                max_ra = (27 * 60 + 30) * 60

            if max_ra - min_ra > 65000:
                # Bill Gray's storage split; kept so the compacted segment
                # count matches the canonical table for sanity checking.
                middle = (min_ra + max_ra) // 2
                segments.append(BoundarySegment(spd0, min_ra, middle, constellation))
                segments.append(BoundarySegment(spd0, middle, max_ra, constellation))
            else:
                segments.append(BoundarySegment(spd0, min_ra, max_ra, constellation))
    return segments


def _sort_and_dedupe(segments: list[BoundarySegment]) -> list[BoundarySegment]:
    """Sort by decreasing declination then increasing RA, dropping duplicates."""
    # Matches Bill Gray's canonical ordering: decreasing declination, and
    # within one declination by decreasing western RA.
    ordered = sorted(
        segments, key=lambda segment: (-segment.spd_arcmin, -segment.min_ra_sec)
    )
    unique: list[BoundarySegment] = []
    for segment in ordered:
        if not unique or unique[-1] != segment:
            unique.append(segment)
    return unique


class BoundaryCatalog:
    """Loaded B1875 constellation boundaries with classification methods."""

    def __init__(
        self,
        segments: list[BoundarySegment],
        polygons: list[tuple[ConstellationName, list[_Point]]],
    ) -> None:
        self.segments: tuple[BoundarySegment, ...] = tuple(segments)
        self.polygon_names: tuple[ConstellationName, ...] = tuple(
            name for name, _ in polygons
        )
        self.constellations: frozenset[ConstellationName] = frozenset(
            self.polygon_names
        )
        horizontal: set[tuple[int, int, int]] = set()
        vertical: set[tuple[int, int, int]] = set()
        for _, points in polygons:
            for start, end in pairwise(points):
                if start.x == end.x and start.y != end.y:
                    vertical.add((start.x, min(start.y, end.y), max(start.y, end.y)))
                elif start.y == end.y and start.x != end.x:
                    horizontal.add((start.y, min(start.x, end.x), max(start.x, end.x)))
        self._horizontal_edges: tuple[tuple[int, int, int], ...] = tuple(
            sorted(horizontal)
        )
        self._vertical_edges: tuple[tuple[int, int, int], ...] = tuple(sorted(vertical))

    @classmethod
    def from_file(cls, path: Path | str) -> BoundaryCatalog:
        """Load and compact ``constbnd.dat`` (B1875 rendition)."""
        file_path = Path(path)
        polygons = _parse_polygons(file_path)
        if len(polygons) != POLYGON_COUNT:
            raise ValueError(
                f"expected {POLYGON_COUNT} constellation polygons in "
                f"{file_path.name}, found {len(polygons)}"
            )
        names = {name for name, _ in polygons}
        if len(names) != 88:
            raise ValueError(
                f"expected 88 distinct constellations in {file_path.name}, "
                f"found {len(names)}"
            )
        segments = _sort_and_dedupe(_extract_segments(polygons))
        return cls(segments, polygons)

    # ------------------------------------------------------- classification

    def classify_b1875(self, ra_hours: float, dec_deg: float) -> ConstellationName:
        """Classify a B1875 equatorial position (RA in hours, Dec in degrees)."""
        return self.classify_b1875_deg(ra_hours * 15.0, dec_deg)

    def classify_b1875_deg(self, ra_deg: float, dec_deg: float) -> ConstellationName:
        """Classify a B1875 equatorial position in decimal degrees."""
        if not -90.0 <= dec_deg <= 90.0:
            raise ValueError(f"declination out of range [-90, 90]: {dec_deg}")
        ra = int((ra_deg % 360.0) * 240.0) % 86400  # seconds of time
        spd = int((dec_deg + 90.0) * 60.0)  # arcminutes of south polar distance
        segments = self.segments

        # Binary search for the last entry whose declination lies north of the
        # point (segments are sorted from north to south, i.e. SPD ascending).
        idx = -1
        step = 512
        while True:
            step >>= 1
            if step == 0:
                break
            if idx + step < len(segments) and spd < segments[idx + step].spd_arcmin:
                idx += step

        while idx >= 0:
            segment = segments[idx]
            min_ra = segment.min_ra_sec
            max_ra = segment.max_ra_sec
            if (min_ra <= ra < max_ra) or (min_ra <= ra + 86400 < max_ra):
                return segment.constellation
            idx -= 1
        # No boundary to the north: inside the Ursa Minor polar cap.
        return ConstellationName.URSA_MINOR

    def find_crossed_edge(
        self,
        ra0_deg: float,
        dec0_deg: float,
        ra1_deg: float,
        dec1_deg: float,
    ) -> BoundaryEdge | None:
        """Identify the rectilinear B1875 boundary edge between two positions.

        Used by ingress refinement: given B1875 positions just before and
        after a classification transition, find the horizontal (constant-Dec)
        or vertical (constant-RA) polygon edge crossed by the short path.
        Returns the edge whose crossing lies closest to the path midpoint.
        """
        ra0 = ra0_deg % 360.0
        delta = ((ra1_deg - ra0 + 180.0) % 360.0) - 180.0
        ra1 = ra0 + delta
        mid_ra = (ra0 + ra1) / 2.0
        eps = 1e-9
        best: tuple[float, BoundaryEdge] | None = None

        for spd, x_min, x_max in self._horizontal_edges:
            dec_edge = spd / 60.0 - 90.0
            if dec0_deg == dec1_deg:
                continue
            fraction = (dec_edge - dec0_deg) / (dec1_deg - dec0_deg)
            if fraction < -eps or fraction > 1.0 + eps:
                continue
            ra_at = ra0 + fraction * delta
            lo = x_min / 240.0
            hi = x_max / 240.0
            shift = round((mid_ra - (lo + hi) / 2.0) / 360.0) * 360.0
            lo_shift, hi_shift = lo + shift, hi + shift
            if lo_shift - eps <= ra_at <= hi_shift + eps:
                edge = BoundaryEdge("dec", dec_edge, lo_shift, hi_shift)
                score = abs(fraction - 0.5)
                if best is None or score < best[0]:
                    best = (score, edge)

        if delta != 0.0:
            for x_sec, y_min, y_max in self._vertical_edges:
                ra_edge = (x_sec % 86400) / 240.0
                ra_adj = ra_edge + 360.0 * round((mid_ra - ra_edge) / 360.0)
                fraction = (ra_adj - ra0) / delta
                if fraction < -eps or fraction > 1.0 + eps:
                    continue
                dec_at = dec0_deg + fraction * (dec1_deg - dec0_deg)
                lo = y_min / 60.0 - 90.0
                hi = y_max / 60.0 - 90.0
                if lo - eps <= dec_at <= hi + eps:
                    edge = BoundaryEdge("ra", ra_edge, lo, hi)
                    score = abs(fraction - 0.5)
                    if best is None or score < best[0]:
                        best = (score, edge)

        return None if best is None else best[1]

    # ------------------------------------------------------------ precession

    def classify_of_date(
        self, ra_deg_of_date: float, dec_deg_of_date: float, t: Time
    ) -> ConstellationName:
        """Classify an apparent equatorial-of-date position (SPEC §3.1 rule)."""
        ra_hours, dec = precess_equatorial_date_to_b1875(
            ra_deg_of_date, dec_deg_of_date, t
        )
        return self.classify_b1875(ra_hours, dec)

    def classify_ecliptic_of_date(
        self, longitude_deg: float, latitude_deg: float, t: Time
    ) -> ConstellationName:
        """Classify an apparent true-ecliptic-of-date position (λ, β)."""
        ra_hours, dec = ecliptic_of_date_to_b1875(longitude_deg, latitude_deg, t)
        return self.classify_b1875(ra_hours, dec)


# ---------------------------------------------------------------- precession

_P_B1875: Final[np.ndarray] = np.asarray(compute_precession(B1875_JD_TDB))


def _unit_vector(ra_deg: float, dec_deg: float) -> np.ndarray:
    ra = radians(ra_deg)
    dec = radians(dec_deg)
    cos_dec = cos(dec)
    return np.array([cos_dec * cos(ra), cos_dec * sin(ra), sin(dec)])


def _ra_dec(vector: np.ndarray) -> tuple[float, float]:
    ra_deg = degrees(atan2(float(vector[1]), float(vector[0]))) % 360.0
    dec_deg = degrees(asin(max(-1.0, min(1.0, float(vector[2])))))
    return ra_deg, dec_deg


def precession_date_to_b1875_matrix(jd_tdb: float) -> np.ndarray:
    """3x3 rotation taking mean/true-equator-of-date vectors into B1875.

    Skyfield's ``compute_precession`` is the full IAU 2006 (Capitaine et al.
    2003) precession matrix from J2000 to the mean equator/equinox of epoch.
    Composing it with the inverse date matrix gives the date → B1875 rotation;
    the ICRS→J2000 frame bias cancels because both epochs share it.
    """
    p_date = np.asarray(compute_precession(jd_tdb))
    return np.asarray(_P_B1875 @ p_date.T)


def precess_equatorial_date_to_b1875(
    ra_deg_of_date: float, dec_deg_of_date: float, t: Time
) -> tuple[float, float]:
    """Precess apparent equatorial of date coordinates into B1875.

    Returns ``(ra_hours_b1875, dec_deg_b1875)`` with RA in [0, 24).
    """
    matrix = precession_date_to_b1875_matrix(float(t.tdb))
    vector_b1875 = matrix @ _unit_vector(ra_deg_of_date, dec_deg_of_date)
    ra_deg_b1875, dec_b1875 = _ra_dec(vector_b1875)
    return ra_deg_b1875 / 15.0, dec_b1875


def ecliptic_of_date_to_b1875(
    longitude_deg: float, latitude_deg: float, t: Time
) -> tuple[float, float]:
    """Convert apparent true-ecliptic-of-date (λ, β) into B1875 RA/Dec.

    Returns ``(ra_hours_b1875, dec_deg_b1875)``. The ecliptic-of-date direction
    is rotated to the true equator of date, then precessed to B1875 with the
    same full precession matrix used for equatorial positions (§3.1 rule).
    """
    lon = radians(longitude_deg)
    lat = radians(latitude_deg)
    cos_lat = cos(lat)
    vector_ecliptic = np.array([cos_lat * cos(lon), cos_lat * sin(lon), sin(lat)])
    # Ecliptic of date -> ICRS -> true equator of date (t.M includes bias,
    # precession and nutation; never touch Time.P / Time.N).
    vector_icrs = build_ecliptic_matrix(t).T @ vector_ecliptic
    vector_equatorial = t.M @ vector_icrs
    matrix = precession_date_to_b1875_matrix(float(t.tdb))
    vector_b1875 = matrix @ vector_equatorial
    ra_deg, dec_deg = _ra_dec(vector_b1875)
    return ra_deg / 15.0, dec_deg


def radec_of_date_to_b1875_many(
    ra_deg: np.ndarray, dec_deg: np.ndarray, t: Time
) -> tuple[np.ndarray, np.ndarray]:
    """Vectorized date -> B1875 precession for arrays of RA/Dec (degrees).

    Returns ``(ra_hours_b1875_array, dec_deg_b1875_array)`` and uses the same
    full IAU 2006 precession composition as the scalar path.
    """
    ra = np.radians(np.asarray(ra_deg, dtype=float))
    dec = np.radians(np.asarray(dec_deg, dtype=float))
    cos_dec = np.cos(dec)
    vectors = np.stack(
        [cos_dec * np.cos(ra), cos_dec * np.sin(ra), np.sin(dec)], axis=-1
    )
    p_date = np.asarray(compute_precession(np.asarray(t.tdb, dtype=float)))
    # compute_precession returns shape (3, 3, n); transpose each to (3, 3)
    p_date_n = np.transpose(p_date, (2, 1, 0))
    matrices = np.matmul(_P_B1875, p_date_n)
    vectors_b1875 = np.einsum("nij,nj->ni", matrices, vectors)
    ra_b_deg = np.degrees(np.arctan2(vectors_b1875[:, 1], vectors_b1875[:, 0])) % 360.0
    dec_b_deg = np.degrees(np.arcsin(np.clip(vectors_b1875[:, 2], -1.0, 1.0)))
    return ra_b_deg / 15.0, dec_b_deg


def precess_equatorial_b1875_to_date(
    ra_hours_b1875: float, dec_deg_b1875: float, t: Time
) -> tuple[float, float]:
    """Inverse of :func:`precess_equatorial_date_to_b1875` (test/diagnostic aid).

    Returns ``(ra_deg_of_date, dec_deg_of_date)``.
    """
    p_date = np.asarray(compute_precession(float(t.tdb)))
    matrix = p_date @ _P_B1875.T
    vector_date = matrix @ _unit_vector(ra_hours_b1875 * 15.0, dec_deg_b1875)
    return _ra_dec(vector_date)


# -------------------------------------------------------------- loaders API


@lru_cache(maxsize=4)
def _catalog_for_path(path: str) -> BoundaryCatalog:
    return BoundaryCatalog.from_file(path)


def load_catalog(data_dir: Path | str | None = None) -> BoundaryCatalog:
    """Load (and cache) the vendored boundary catalog."""
    base = Path(data_dir) if data_dir is not None else DEFAULT_DATA_DIR
    return _catalog_for_path(str(base / "constbnd.dat"))


def constellation_of(
    name: BodyName,
    eph: Ephemeris,
    t: Time,
    catalog: BoundaryCatalog | None = None,
) -> ConstellationName:
    """True IAU constellation of a body's apparent direction (SPEC §3.3)."""
    active_catalog = catalog if catalog is not None else load_catalog()
    ra_deg, dec_deg = eph.apparent_radec(name, t)
    return active_catalog.classify_of_date(ra_deg, dec_deg, t)
