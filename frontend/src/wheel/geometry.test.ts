import { describe, expect, it } from 'vitest';
import { MOCK_DEFAULT_BIRTH, mockChart } from '../api/mocks';
import {
  MIN_BODY_SEPARATION_DEGREES,
  WHEEL_CENTER,
  WHEEL_RADII,
  annularSectorPath,
  buildAspectLines,
  buildHouseGeometry,
  buildSectorGeometry,
  houseOfLongitude,
  layoutBodyMarkers,
  normalizeLongitude,
  offsetWithinSector,
  participantLongitudeMap,
  polarPoint,
  radialLine,
  resolveSectors,
  sectorAt,
  sectorConstellationAt,
} from './geometry';

const chart = mockChart({ birth: MOCK_DEFAULT_BIRTH });
const sectors = chart.constellation_sectors;

describe('normalizeLongitude', () => {
  it('wraps into [0, 360)', () => {
    expect(normalizeLongitude(0)).toBe(0);
    expect(normalizeLongitude(360)).toBe(0);
    expect(normalizeLongitude(725)).toBe(5);
    expect(normalizeLongitude(-10)).toBe(350);
    expect(normalizeLongitude(-360)).toBe(0);
    expect(Object.is(normalizeLongitude(-0), 0)).toBe(true);
  });
});

describe('polarPoint / radialLine', () => {
  it('places 0° at 9 o’clock and increases counterclockwise', () => {
    expect(polarPoint(0, 100)).toEqual({ x: WHEEL_CENTER - 100, y: WHEEL_CENTER });
    expect(polarPoint(90, 100)).toEqual({ x: WHEEL_CENTER, y: WHEEL_CENTER + 100 });
    expect(polarPoint(180, 100)).toEqual({ x: WHEEL_CENTER + 100, y: WHEEL_CENTER });
    expect(polarPoint(270, 100)).toEqual({ x: WHEEL_CENTER, y: WHEEL_CENTER - 100 });
  });

  it('builds radial lines from inner to outer radius', () => {
    const line = radialLine(0, 10, 20);
    expect(line).toEqual({
      x1: WHEEL_CENTER - 10,
      y1: WHEEL_CENTER,
      x2: WHEEL_CENTER - 20,
      y2: WHEEL_CENTER,
    });
  });
});

describe('constellation sectors (13 real, unequal)', () => {
  it('resolves the 13 fixture sectors with spans summing to 360°', () => {
    const resolved = resolveSectors(sectors);
    expect(resolved).toHaveLength(13);
    const total = resolved.reduce((sum, sector) => sum + sector.resolvedSpan, 0);
    expect(total).toBeCloseTo(360, 6);
    for (const sector of resolved) expect(sector.derivedSpan).toBe(false);
    expect(resolved.map((sector) => sector.constellation)).toContain('ophiuchus');
    expect(resolved.map((sector) => sector.constellation)).toContain('scorpius');
    const ophiuchus = resolved.find((sector) => sector.constellation === 'ophiuchus');
    expect(ophiuchus?.spanDegrees).toBe(19.2);
    // spans are genuinely unequal — nothing like 30° signs
    const spans = new Set(resolved.map((sector) => sector.spanDegrees));
    expect(spans.size).toBeGreaterThan(8);
  });

  it('derives a null span from the next sector start (never assumes 30°)', () => {
    const patched = sectors.map((sector) =>
      sector.constellation === 'capricornus' ? { ...sector, span_degrees: null } : sector,
    );
    const resolved = resolveSectors(patched);
    const capricornus = resolved.find((sector) => sector.constellation === 'capricornus');
    expect(capricornus?.derivedSpan).toBe(true);
    expect(capricornus?.spanDegrees).toBeNull();
    // aquarius starts at 327.6, capricornus at 299.2 → 28.4
    expect(capricornus?.resolvedSpan).toBeCloseTo(28.4, 6);
    expect(resolved.filter((sector) => sector.derivedSpan)).toHaveLength(1);
  });

  it('maps longitudes to sectors with start-inclusive boundaries and wrap-around', () => {
    const resolved = resolveSectors(sectors);
    expect(sectorConstellationAt(resolved, 29.1)).toBe('aries');
    expect(sectorConstellationAt(resolved, 53.69)).toBe('aries');
    expect(sectorConstellationAt(resolved, 53.7)).toBe('taurus');
    expect(sectorConstellationAt(resolved, 0)).toBe('pisces');
    expect(sectorConstellationAt(resolved, 359.9)).toBe('pisces');
    expect(sectorConstellationAt(resolved, 250.5)).toBe('ophiuchus');
    expect(sectorConstellationAt(resolved, 266.2)).toBe('sagittarius');
    // Scorpius is the narrow graze between Libra and Ophiuchus in the fixture
    expect(sectorConstellationAt(resolved, 243)).toBe('scorpius');
    expect(sectorAt(resolved, 250.5)?.constellation).toBe('ophiuchus');
  });

  it('computes the offset within the containing sector', () => {
    const resolved = resolveSectors(sectors);
    expect(offsetWithinSector(resolved, 250.5)).toBeCloseTo(3.5, 6);
    expect(offsetWithinSector(resolved, 10)).toBeCloseTo(17.9, 6); // pisces 352.1 → +17.9
  });

  it('marks only narrow sectors (Scorpius) in buildSectorGeometry', () => {
    const geometry = buildSectorGeometry(sectors);
    expect(geometry).toHaveLength(13);
    expect(
      geometry.filter((sector) => sector.narrow).map((sector) => sector.constellation),
    ).toEqual(['scorpius']);
    for (const sector of geometry) {
      expect(sector.outerPath).toContain('M ');
      expect(sector.outerPath).toContain('A ');
      expect(sector.outerPath).not.toContain('NaN');
    }
  });

  it('builds annular sector paths (including wrap and full-circle guards)', () => {
    const path = annularSectorPath(10, 40, WHEEL_RADII.sectorOuter, WHEEL_RADII.sectorInner);
    expect(path.startsWith('M ')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);
    expect(path.match(/A /g)).toHaveLength(2);
    expect(annularSectorPath(10, 10, 300, 200)).toBe('');
    const wrapped = annularSectorPath(350, 380, 300, 200);
    expect(wrapped).not.toContain('NaN');
    expect(wrapped).toContain('Z');
  });
});

describe('houses (separate inner ring)', () => {
  const houses = buildHouseGeometry(chart.houses);

  it('builds 12 house sectors whose spans sum to 360°', () => {
    expect(houses).toHaveLength(12);
    expect(houses.reduce((sum, house) => sum + house.spanDegrees, 0)).toBeCloseTo(360, 6);
  });

  it('flags the Ascendant (house 1) and Midheaven (house 10)', () => {
    const first = houses.find((house) => house.house === 1);
    const tenth = houses.find((house) => house.house === 10);
    expect(first?.isAscendant).toBe(true);
    expect(first?.angleLabel).toBe('asc');
    expect(tenth?.isMidheaven).toBe(true);
    expect(tenth?.angleLabel).toBe('mc');
    expect(houses.filter((house) => house.angleLabel !== null)).toHaveLength(2);
  });

  it('finds the house containing a longitude across the 0° seam', () => {
    expect(houseOfLongitude(chart.houses, 135)).toBe(1);
    expect(houseOfLongitude(chart.houses, 224.9)).toBe(3);
    expect(houseOfLongitude(chart.houses, 225)).toBe(4);
    expect(houseOfLongitude(chart.houses, 46.5)).toBe(10);
    // House 8 spans cusp 8 (342°) → cusp 9 (9°), wrapping the 0° seam
    expect(houseOfLongitude(chart.houses, 0)).toBe(8);
    expect(houseOfLongitude(chart.houses, 9)).toBe(9);
    expect(houseOfLongitude(chart.houses, 341.9)).toBe(7);
    expect(houseOfLongitude(chart.houses, 342)).toBe(8);
    for (const body of chart.bodies) {
      expect(body.house).toBe(houseOfLongitude(chart.houses, body.longitude));
    }
  });
});

describe('layoutBodyMarkers', () => {
  it('returns an empty layout for no bodies', () => {
    expect(layoutBodyMarkers([])).toEqual([]);
  });

  it('places an isolated body exactly at its true longitude', () => {
    const [layout] = layoutBodyMarkers([{ name: 'sun', longitude: 219.3 }]);
    expect(layout?.trueLongitude).toBeCloseTo(219.3, 6);
    expect(layout?.markerLongitude).toBeCloseTo(219.3, 6);
    expect(layout?.displaced).toBe(false);
    expect(layout?.leader).toBeNull();
    expect(layout?.marker).toEqual(polarPoint(219.3, WHEEL_RADII.body));
  });

  it('keeps glyphs at least minSeparation apart while preserving true longitudes', () => {
    const clustered = [
      { name: 'sun' as const, longitude: 100.0 },
      { name: 'moon' as const, longitude: 100.4 },
      { name: 'mercury' as const, longitude: 101.1 },
      { name: 'venus' as const, longitude: 102.2 },
      { name: 'mars' as const, longitude: 103.0 },
    ];
    const layout = layoutBodyMarkers(clustered);
    expect(layout).toHaveLength(clustered.length);
    expect(layout.map((item) => item.name)).toEqual(clustered.map((item) => item.name));
    layout.forEach((item, index) => {
      expect(item.trueLongitude).toBeCloseTo(clustered[index]?.longitude ?? NaN, 6);
      expect(item.displacementDegrees).toBeGreaterThanOrEqual(0);
      expect(item.displaced).toBe(item.displacementDegrees > 0);
      expect(Boolean(item.leader)).toBe(item.displaced);
      if (item.leader) {
        expect(item.leader.x2).toBe(item.marker.x);
      }
    });
    const sorted = [...layout].sort((a, b) => a.markerLongitude - b.markerLongitude);
    for (let i = 0; i < sorted.length; i += 1) {
      const current = sorted[i];
      const next = sorted[(i + 1) % sorted.length];
      if (!current || !next) continue;
      const gap =
        i === sorted.length - 1
          ? next.markerLongitude + 360 - current.markerLongitude
          : next.markerLongitude - current.markerLongitude;
      expect(gap).toBeGreaterThanOrEqual(MIN_BODY_SEPARATION_DEGREES - 1e-6);
    }
    // at least one glyph had to move
    expect(layout.some((item) => item.displaced)).toBe(true);
  });

  it('avoids collisions across the 0°/360° seam', () => {
    const layout = layoutBodyMarkers([
      { name: 'sun', longitude: 359.0 },
      { name: 'moon', longitude: 0.5 },
      { name: 'mercury', longitude: 2.0 },
    ]);
    const sorted = [...layout]
      .map((item) => ((item.markerLongitude % 360) + 360) % 360)
      .sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i += 1) {
      const current = sorted[i] ?? 0;
      const next = sorted[(i + 1) % sorted.length] ?? 0;
      const gap = i === sorted.length - 1 ? next + 360 - current : next - current;
      expect(gap).toBeGreaterThanOrEqual(MIN_BODY_SEPARATION_DEGREES - 1e-6);
    }
  });

  it('degrades to a single forward pass when the separation constraint is impossible', () => {
    const crowded = Array.from({ length: 50 }, (_, index) => ({
      name: 'sun' as const,
      longitude: index * 7.2,
    }));
    const layout = layoutBodyMarkers(crowded);
    expect(layout).toHaveLength(50);
    for (const item of layout) {
      expect(Number.isFinite(item.marker.x)).toBe(true);
      expect(Number.isFinite(item.marker.y)).toBe(true);
    }
  });
});

describe('buildAspectLines', () => {
  it('maps every fixture aspect to a chord between participant longitudes', () => {
    const longitudes = participantLongitudeMap(chart.bodies, chart.angles);
    expect(longitudes.get('asc')).toBe(chart.angles.asc);
    expect(longitudes.get('mc')).toBe(chart.angles.mc);
    expect(longitudes.get('sun')).toBe(219.3);

    const lines = buildAspectLines(chart.aspects, chart.bodies, chart.angles);
    expect(lines).toHaveLength(chart.aspects.length);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(Number.isFinite(line.from.x)).toBe(true);
      expect(Number.isFinite(line.to.y)).toBe(true);
      expect(line.aLongitude).toBe(longitudes.get(line.a));
      expect(line.bLongitude).toBe(longitudes.get(line.b));
    }
  });

  it('marks a zero-separation conjunction chord as not drawable', () => {
    const bodies = [
      { name: 'sun' as const, longitude: 100 },
      { name: 'moon' as const, longitude: 100 },
    ];
    const lines = buildAspectLines(
      [
        {
          body_a: 'sun',
          body_b: 'moon',
          type: 'conjunction',
          angle: 0,
          separation: 0,
          orb: 0,
          applying: false,
        },
      ],
      bodies,
      { asc: 10, mc: 20 },
    );
    expect(lines[0]?.drawable).toBe(false);
  });
});
