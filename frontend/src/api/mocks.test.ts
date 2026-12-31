import { describe, expect, it } from 'vitest';
import { houseOfLongitude, resolveSectors, sectorConstellationAt } from '../wheel/geometry';
import {
  MOCK_DEFAULT_BIRTH,
  mockCapabilities,
  mockChart,
  mockConstellations,
  mockIngress,
} from './mocks';

const chart = mockChart({ birth: MOCK_DEFAULT_BIRTH });

describe('typed mock fixtures (milestone 1)', () => {
  it('serve 13 constellation sectors summing to 360°', () => {
    expect(chart.constellation_sectors).toHaveLength(13);
    const total = resolveSectors(chart.constellation_sectors).reduce(
      (sum, sector) => sum + sector.resolvedSpan,
      0,
    );
    expect(total).toBeCloseTo(360, 5);
  });

  it('carry the 12 v1 bodies with houses consistent with the cusp ring', () => {
    expect(chart.bodies).toHaveLength(12);
    expect(chart.houses).toHaveLength(12);
    expect(chart.dignities).toHaveLength(12);
    for (const body of chart.bodies) {
      expect(body.house).toBe(houseOfLongitude(chart.houses, body.longitude));
    }
  });

  it('demonstrate the §3.3 caveat: Moon is truly in Serpens but in the Ophiuchus wheel sector', () => {
    const moon = chart.bodies.find((body) => body.name === 'moon');
    expect(moon?.constellation).toBe('serpens');
    const resolved = resolveSectors(chart.constellation_sectors);
    expect(sectorConstellationAt(resolved, moon?.longitude ?? 0)).toBe('ophiuchus');
  });

  it('exposes capabilities and the 13 ecliptic constellations in zodiacal order', () => {
    const caps = mockCapabilities();
    expect(caps.supported_year_min).toBe(1550);
    expect(caps.supported_year_max).toBe(2649);
    expect(caps.house_systems).not.toContain('whole_sign');
    expect(caps.bodies).toHaveLength(12);
    expect(caps.ecliptic_constellations).toHaveLength(13);
    expect(caps.meta.frame).toBe('ecliptic_of_date');
    expect(caps.meta.ephemeris_mode).toBe('de440_apparent');

    const reference = mockConstellations();
    expect(reference.constellations.map((entry) => entry.order)).toEqual(
      Array.from({ length: 13 }, (_, index) => index),
    );
    expect(reference.boundary_dataset_frame).toBe('B1875');
    const ophiuchus = reference.constellations.find((entry) => entry.name === 'ophiuchus');
    expect(ophiuchus?.domicile_ruler).toBeNull();
  });

  it('carries a contract-0.6.0 sky block with magnitude-ordered stars (SPEC §7.14)', () => {
    expect(chart.sky).toBeDefined();
    const sky = chart.sky;
    if (!sky) throw new Error('missing sky fixture');
    expect(sky.star_catalog_frame).toBe('J2000');
    expect(sky.star_catalog_magnitude_limit).toBe(5);
    expect(sky.star_catalog_source).toContain('Yale Bright Star Catalog');
    expect(sky.stars.length).toBeGreaterThanOrEqual(3);
    const ids = new Set(sky.stars.map((star) => star.catalog_id));
    expect(ids.size).toBe(sky.stars.length);
    const sorted = [...sky.stars].sort(
      (a, b) => a.magnitude - b.magnitude || a.catalog_id - b.catalog_id,
    );
    expect(sky.stars).toEqual(sorted);
    expect(sky.stars.some((star) => star.name === null)).toBe(true);
    for (const star of sky.stars) {
      expect(star.magnitude).toBeLessThanOrEqual(sky.star_catalog_magnitude_limit);
      expect(star.magnitude).toBeGreaterThanOrEqual(-2);
      expect(star.longitude).toBeGreaterThanOrEqual(0);
      expect(star.longitude).toBeLessThan(360);
      expect(star.latitude).toBeGreaterThanOrEqual(-90);
      expect(star.latitude).toBeLessThanOrEqual(90);
    }
  });

  it('echoes the request birth and house system in the chart response', () => {
    const custom = mockChart({
      birth: { ...MOCK_DEFAULT_BIRTH, latitude: -23.5505, longitude: -46.6333 },
      house_system: 'koch',
    });
    expect(custom.house_system).toBe('koch');
    expect(custom.birth.latitude).toBe(-23.5505);
    expect(custom.birth.longitude).toBe(-46.6333);
    expect(custom.meta.aspect_orbs).toEqual(mockCapabilities().aspect_orbs);
  });

  it('flags ambiguous and nonexistent DST wall-clock times distinctly', () => {
    const ambiguous = mockChart({
      birth: {
        datetime_local: '2026-11-01T01:30:00',
        tz: 'America/New_York',
        latitude: 40,
        longitude: -74,
        altitude_m: 0,
      },
    }).birth;
    expect(ambiguous.ambiguous).toBe(true);
    expect(ambiguous.nonexistent).toBe(false);
    expect(ambiguous.utc_offset_seconds).toBe(-14400);
    expect(ambiguous.utc_datetime).toBe('2026-11-01T05:30:00Z');

    const later = mockChart({
      birth: {
        datetime_local: '2026-11-01T01:30:00',
        tz: 'America/New_York',
        latitude: 40,
        longitude: -74,
        altitude_m: 0,
        offset_preference: 'later',
      },
    }).birth;
    expect(later.ambiguous).toBe(true);
    expect(later.utc_offset_seconds).toBe(-18000);
    expect(later.utc_datetime).toBe('2026-11-01T06:30:00Z');

    const nonexistent = mockChart({
      birth: {
        datetime_local: '2026-03-08T02:30:00',
        tz: 'America/New_York',
        latitude: 40,
        longitude: -74,
        altitude_m: 0,
      },
    }).birth;
    expect(nonexistent.nonexistent).toBe(true);
    expect(nonexistent.ambiguous).toBe(false);
    expect(nonexistent.utc_offset_seconds).toBe(-18000);
  });

  it('derives the zone from coordinates when the request carries neither tz nor offset (contract 0.5.0)', () => {
    const derived = mockChart({
      birth: {
        datetime_local: '2026-11-01T01:30:00',
        latitude: 40.7128,
        longitude: -74.006,
        altitude_m: 0,
      },
    }).birth;
    expect(derived.tz).toBe('America/New_York');
    expect(derived.ambiguous).toBe(true);
    expect(derived.utc_offset_seconds).toBe(-14400);
  });

  it('serves 13 chronologically ascending ingresses with durations for 2026', () => {
    const ingress = mockIngress(2026);
    expect(ingress.year).toBe(2026);
    expect(ingress.ingresses).toHaveLength(13);
    const times = ingress.ingresses.map((entry) => Date.parse(entry.ingress_utc));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    for (const entry of ingress.ingresses) {
      expect(entry.duration_seconds).not.toBeNull();
      expect(entry.duration_hms).toMatch(/^\d+d \d{2}:\d{2}:\d{2}$/);
      expect(entry.duration_days).toBeCloseTo((entry.duration_seconds ?? 0) / 86400, 2);
    }
    const totalDuration = ingress.ingresses.reduce(
      (sum, entry) => sum + (entry.duration_seconds ?? 0),
      0,
    );
    expect(totalDuration).toBeGreaterThan(365 * 86400);
    expect(totalDuration).toBeLessThan(367 * 86400);
  });

  it('clamps ingress years to the supported range (1550–2649 per contract v0.3.0)', () => {
    expect(mockIngress(1200).year).toBe(1550);
    expect(mockIngress(9999).year).toBe(2649);
  });

  it('nulls the range-edge duration at 2649 where the next ingress exceeds coverage', () => {
    const edge = mockIngress(2649);
    expect(edge.year).toBe(2649);
    expect(edge.ingresses).toHaveLength(13);
    const durations = edge.ingresses.map((entry) => entry.duration_seconds);
    expect(durations.slice(0, 12).every((value) => value !== null)).toBe(true);
    expect(durations.at(-1)).toBeNull();
    const last = edge.ingresses.at(-1);
    expect(last?.duration_days).toBeNull();
    expect(last?.duration_hms).toBeNull();
    expect(last?.delta_t).toBeGreaterThan(0);
  });
});
