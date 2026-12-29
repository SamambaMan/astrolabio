"""Vendored Chiron table: interpolation, coverage guard, no extrapolation."""

from __future__ import annotations

from datetime import UTC, datetime

import numpy as np
import pytest

from astrolabio.chiron import (
    CHIRON_COVERAGE_MAX_YEAR,
    CHIRON_COVERAGE_MIN_YEAR,
    ChironCoverageError,
    ChironTable,
    _not_a_knot_second_derivatives,
    jd_to_iso,
    load_chiron_table,
)
from astrolabio.ephemeris import DEFAULT_DATA_DIR, julian_date_from_utc
from astrolabio.model import BodyName, EclipticPosition


def _read_rows() -> np.ndarray:
    rows: list[tuple[float, float, float]] = []
    for raw in (DEFAULT_DATA_DIR / "chiron.csv").read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        jd, lon, beta = (float(field) for field in line.split(","))
        rows.append((jd, lon, beta))
    return np.asarray(rows, dtype=np.float64)


def test_table_metadata_and_data_derived_coverage(
    chiron_table: ChironTable,
) -> None:
    rows = _read_rows()
    assert chiron_table.row_count == len(rows) == 10813
    assert (CHIRON_COVERAGE_MIN_YEAR, CHIRON_COVERAGE_MAX_YEAR) == (1600, 2500)
    # Row labels are true JD at 0h UTC (v1.3 regeneration; no loader offset).
    assert chiron_table.first_jd_utc == pytest.approx(rows[0, 0])
    assert chiron_table.last_jd_utc == pytest.approx(rows[-1, 0])
    assert chiron_table.first_jd_utc == 2305447.5
    assert chiron_table.last_jd_utc == 2634530.5
    assert chiron_table.first_jd_utc == pytest.approx(
        julian_date_from_utc(datetime(1600, 1, 1, tzinfo=UTC))
    )
    assert chiron_table.last_jd_utc == pytest.approx(
        julian_date_from_utc(datetime(2500, 12, 31, tzinfo=UTC))
    )
    assert jd_to_iso(chiron_table.first_jd_utc).startswith("1600-01-01 00:00")
    assert jd_to_iso(chiron_table.last_jd_utc).startswith("2500-12-31 00:00")


@pytest.mark.parametrize("index", [0, 1, 7, 100, 1234, 5000, 10812])
def test_spline_reproduces_tabulated_rows_exactly(
    chiron_table: ChironTable, index: int
) -> None:
    rows = _read_rows()
    jd = float(rows[index, 0])
    position = chiron_table.position(jd)
    assert isinstance(position, EclipticPosition)
    assert position.name is BodyName.CHIRON
    expected_lon = float(rows[index, 1])
    lon_diff = (position.longitude - expected_lon + 180.0) % 360.0 - 180.0
    assert lon_diff == pytest.approx(0.0, abs=1e-9)
    assert position.latitude == pytest.approx(float(rows[index, 2]), abs=1e-9)


def test_interpolation_is_continuous_across_longitude_wrap(
    chiron_table: ChironTable,
) -> None:
    rows = _read_rows()
    # Find a tabulated 360 -> 0 wrap and probe both sides of the seam.
    wraps = np.where(np.abs(np.diff(rows[:, 1])) > 180.0)[0]
    assert len(wraps) > 0
    index = int(wraps[0])
    jd = float(rows[index, 0])
    before = chiron_table.position(jd - 0.01)
    after = chiron_table.position(jd + 0.01)
    delta = (after.longitude - before.longitude + 180.0) % 360.0 - 180.0
    assert abs(delta) < 0.01  # smooth, continuous in unwrapped longitude
    assert 0.0 <= before.longitude < 360.0
    assert 0.0 <= after.longitude < 360.0


def test_speed_is_derivative_of_interpolated_longitude(
    chiron_table: ChironTable,
) -> None:
    rows = _read_rows()
    for index in (10, 400, 4321, 9000):
        jd = float(rows[index, 0]) + 7.5  # mid-interval
        h = 0.05
        position = chiron_table.position(jd)
        right = chiron_table.position(jd + h)
        left = chiron_table.position(jd - h)
        delta = (right.longitude - left.longitude + 180.0) % 360.0 - 180.0
        numeric = delta / (2.0 * h)
        assert position.speed == pytest.approx(numeric, abs=1e-4)


def test_cubic_spline_reproduces_cubic_polynomial() -> None:
    x = np.array([0.0, 1.0, 2.5, 4.0, 7.0, 9.5])
    y = x**3 - 2.0 * x**2 + 0.5 * x + 3.0
    moments = _not_a_knot_second_derivatives(x, y)
    # Exact second derivative of a cubic polynomial is linear.
    expected = 6.0 * x - 4.0
    np.testing.assert_allclose(moments, expected, atol=1e-9)


def test_coverage_guard_never_extrapolates(chiron_table: ChironTable) -> None:
    first = chiron_table.first_jd_utc
    last = chiron_table.last_jd_utc
    assert chiron_table.is_in_coverage(first)
    assert chiron_table.is_in_coverage(last)
    assert not chiron_table.is_in_coverage(first - 1e-3)
    assert not chiron_table.is_in_coverage(last + 1e-3)

    for jd in (
        first - 1e-3,
        first - 1.0,
        last + 1e-3,
        last + 1.0,
        2_300_000.0,
        2_700_000.0,
    ):
        with pytest.raises(ChironCoverageError, match="extrapolate") as excinfo:
            chiron_table.position(jd)
        assert excinfo.value.first_jd == first
        assert excinfo.value.last_jd == last
        assert excinfo.value.jd_utc == jd

    with pytest.raises(ChironCoverageError):
        chiron_table.position(float("nan"))


def test_boundary_jds_are_inclusive(chiron_table: ChironTable) -> None:
    first_pos = chiron_table.position(chiron_table.first_jd_utc)
    last_pos = chiron_table.position(chiron_table.last_jd_utc)
    assert first_pos.longitude == pytest.approx(123.6312331, abs=1e-9)
    assert first_pos.latitude == pytest.approx(-7.6492978, abs=1e-9)
    assert last_pos.longitude == pytest.approx(345.2191259, abs=1e-9)
    assert last_pos.latitude == pytest.approx(4.3620101, abs=1e-9)


def test_december_2500_tail_is_covered_and_beyond_is_not(
    chiron_table: ChironTable,
) -> None:
    """The v1.3 tail row at 2500-12-31 closes the former Dec-2500 gap."""
    for moment in (
        datetime(2500, 12, 2, tzinfo=UTC),
        datetime(2500, 12, 15, tzinfo=UTC),
        datetime(2500, 12, 31, tzinfo=UTC),
    ):
        jd = julian_date_from_utc(moment)
        assert chiron_table.is_in_coverage(jd), moment
        position = chiron_table.position(jd)
        assert 0.0 <= position.longitude < 360.0
    just_after_tail = julian_date_from_utc(datetime(2501, 1, 1, tzinfo=UTC))
    assert not chiron_table.is_in_coverage(just_after_tail)
    with pytest.raises(ChironCoverageError):
        chiron_table.position(just_after_tail)
    with pytest.raises(ChironCoverageError):
        chiron_table.position(chiron_table.last_jd_utc + 0.001)


def test_sample_positions_and_retrograde_flag(chiron_table: ChironTable) -> None:
    # Values sanity-checked against Swiss Ephemeris Chiron (seas_18.se1) to a
    # few arcseconds; see module docstring of astrolabio.chiron.
    at_2026 = chiron_table.position(
        julian_date_from_utc(datetime(2026, 3, 15, 17, 30, tzinfo=UTC))
    )
    assert at_2026.longitude == pytest.approx(24.7874, abs=0.002)
    assert at_2026.latitude == pytest.approx(0.3890, abs=0.002)
    assert at_2026.speed == pytest.approx(0.0538, abs=0.002)
    assert not at_2026.retrograde

    at_1600 = chiron_table.position(chiron_table.first_jd_utc)
    assert at_1600.speed < 0.0
    assert at_1600.retrograde


def test_from_file_matches_cached_loader() -> None:
    source = DEFAULT_DATA_DIR / "chiron.csv"
    table = ChironTable.from_file(source)
    cached = load_chiron_table()
    assert table.row_count == cached.row_count
    assert table.first_jd_utc == cached.first_jd_utc
    assert table.last_jd_utc == cached.last_jd_utc


def test_datetime_coverage_is_exact_to_the_microsecond(
    chiron_table: ChironTable,
) -> None:
    assert chiron_table.first_instant_utc == datetime(1600, 1, 1, tzinfo=UTC)
    assert chiron_table.last_instant_utc == datetime(2500, 12, 31, tzinfo=UTC)
    assert chiron_table.is_in_coverage_datetime(
        datetime(1600, 1, 1, 0, 0, 0, 1, tzinfo=UTC)
    )
    assert not chiron_table.is_in_coverage_datetime(
        datetime(1599, 12, 31, 23, 59, 59, 999999, tzinfo=UTC)
    )
    assert chiron_table.is_in_coverage_datetime(
        datetime(2500, 12, 30, 23, 59, 59, 999999, tzinfo=UTC)
    )
    assert not chiron_table.is_in_coverage_datetime(
        datetime(2500, 12, 31, 0, 0, 0, 1, tzinfo=UTC)
    )
