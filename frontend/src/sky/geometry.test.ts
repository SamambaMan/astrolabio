import { describe, expect, it } from 'vitest';
import type { ConstellationSector, StarPosition } from '../api/types';
import {
  OFF_PLANE_LABELS,
  SKY_HEIGHT,
  SKY_PIXELS_PER_DEGREE,
  SKY_WIDTH,
  SKY_WINDOW_DEGREES,
  buildBands,
  buildDividers,
  buildLongitudeTicks,
  buildOffPlaneLabels,
  isLatitudeVisible,
  isLongitudeVisible,
  normalizePan,
  panFromDrag,
  projectSegmentX,
  projectX,
  projectY,
  relativeLongitude,
  selectVisibleStars,
  starGlowRadius,
  starRadius,
} from './geometry';
import { ZODIAC_LINES, resolveZodiacFigures, type ResolvedFigureSegment } from './zodiacLines';
import { MOCK_DEFAULT_BIRTH, mockChart } from '../api/mocks';

const SEAM_SECTORS: readonly ConstellationSector[] = [
  { constellation: 'pisces', start_longitude: 350, span_degrees: 30 },
  { constellation: 'aries', start_longitude: 20, span_degrees: 30 },
];

describe('sky strip projection + pan (SPEC §7.14-1)', () => {
  it('places the ecliptic centerline at the vertical middle and clips ±40°', () => {
    expect(projectY(0)).toBe(SKY_HEIGHT / 2);
    expect(projectY(40)).toBe(0);
    expect(projectY(-40)).toBe(SKY_HEIGHT);
    expect(isLatitudeVisible(40)).toBe(true);
    expect(isLatitudeVisible(-40)).toBe(true);
    expect(isLatitudeVisible(40.001)).toBe(false);
    expect(isLatitudeVisible(-40.001)).toBe(false);
  });

  it('maps longitude to X with 10 px/deg inside a 140° window', () => {
    expect(SKY_PIXELS_PER_DEGREE).toBe(10);
    expect(SKY_WINDOW_DEGREES).toBe(140);
    expect(projectX(0, 0)).toBe(0);
    expect(projectX(140, 0)).toBe(SKY_WIDTH);
    expect(isLongitudeVisible(140, 0)).toBe(true);
    expect(isLongitudeVisible(140.01, 0)).toBe(false);
    expect(isLongitudeVisible(359.9, 0)).toBe(false);
  });

  it('keeps X continuous across the 0/360 seam (signed relative offset)', () => {
    // Object at λ=2° as the window slides past 360° → 0°: linear, no jump.
    const xs = [356, 357, 358, 359, 0, 1, 2, 3].map((pan) => projectX(2, pan));
    expect(xs).toEqual([60, 50, 40, 30, 20, 10, 0, -10]);
    for (let index = 1; index < xs.length; index += 1) {
      expect(xs[index]! - xs[index - 1]!).toBe(-10);
    }
    // Object just before the seam slides off the left edge smoothly.
    const seam = [358, 359, 0, 1].map((pan) => projectX(358, pan));
    expect(seam).toEqual([0, -10, -20, -30]);
    expect(relativeLongitude(358, 0)).toBe(-2);
    expect(relativeLongitude(2, 359)).toBe(3);
  });

  it('normalizes pan to [0, 360) and drags 1:1 with wrap-around', () => {
    expect(normalizePan(360)).toBe(0);
    expect(normalizePan(-10)).toBe(350);
    expect(normalizePan(730)).toBe(10);
    // Drag right (dx > 0) reveals earlier longitudes; drag left advances.
    expect(panFromDrag(0, 100, 10)).toBe(350);
    expect(panFromDrag(358, -50, 10)).toBe(3);
    expect(panFromDrag(10, 0, 10)).toBe(10);
    expect(panFromDrag(10, 50, 0)).toBe(10);
  });
});

describe('sky strip territories, dividers and axes (SPEC §7.14-2)', () => {
  it('tiles all 13 bands across a full 360° window and labels 13', () => {
    const sectors = [
      { constellation: 'aries', start_longitude: 29.1, span_degrees: 24.6 },
      { constellation: 'taurus', start_longitude: 53.7, span_degrees: 36.3 },
      { constellation: 'gemini', start_longitude: 90.0, span_degrees: 29.1 },
      { constellation: 'cancer', start_longitude: 119.1, span_degrees: 18.9 },
      { constellation: 'leo', start_longitude: 138.0, span_degrees: 37.2 },
      { constellation: 'virgo', start_longitude: 175.2, span_degrees: 42.9 },
      { constellation: 'libra', start_longitude: 218.1, span_degrees: 22.8 },
      { constellation: 'scorpius', start_longitude: 240.9, span_degrees: 6.1 },
      { constellation: 'ophiuchus', start_longitude: 247.0, span_degrees: 19.2 },
      { constellation: 'sagittarius', start_longitude: 266.2, span_degrees: 33.0 },
      { constellation: 'capricornus', start_longitude: 299.2, span_degrees: 28.4 },
      { constellation: 'aquarius', start_longitude: 327.6, span_degrees: 24.5 },
      { constellation: 'pisces', start_longitude: 352.1, span_degrees: 37.0 },
    ] satisfies ConstellationSector[];
    const bands = buildBands(sectors, 0, 360);
    // 13 unique territories; Pisces wraps the 0/360 seam so it contributes two slices.
    expect(new Set(bands.map((band) => band.constellation)).size).toBe(13);
    expect(bands).toHaveLength(14);
    expect(bands.filter((band) => band.constellation === 'pisces')).toHaveLength(2);
    expect(bands.map((band) => band.constellation)).toContain('ophiuchus');
    // Every non-wrapping sector is fully visible with its label; split Pisces is not.
    expect(
      bands.filter((band) => band.constellation !== 'pisces').every((band) => band.labelVisible),
    ).toBe(true);
    expect(
      bands.filter((band) => band.constellation === 'pisces').every((b) => !b.labelVisible),
    ).toBe(true);
    const totalWidth = bands.reduce((sum, band) => sum + band.width, 0);
    expect(totalWidth).toBeCloseTo(360 * SKY_PIXELS_PER_DEGREE, 6);
  });

  it('clips a territory straddling the pan seam and keeps it continuous across 0/360', () => {
    // Pisces-like sector 350..380 (wraps the seam).
    const before = buildBands(SEAM_SECTORS, 355);
    const pisces = before.find((band) => band.constellation === 'pisces');
    expect(pisces).toMatchObject({ x: 0, width: 250, labelVisible: false });

    // Right edge (λ 380 ≡ 20) moves linearly: 220 → 210 → 200 → 190 px.
    const rightEdges = [358, 359, 0, 1].map((pan) => {
      const band = buildBands(SEAM_SECTORS, pan).find((item) => item.constellation === 'pisces');
      expect(band).toBeDefined();
      return (band?.x ?? 0) + (band?.width ?? 0);
    });
    expect(rightEdges).toEqual([220, 210, 200, 190]);

    // Fully visible sector in the window gets its letterspaced label position.
    const full = buildBands(SEAM_SECTORS, 330).find((band) => band.constellation === 'pisces');
    expect(full).toMatchObject({ x: 200, width: 300, labelX: 350, labelVisible: true });

    // A sector sliced by the right window edge is clipped and gets no label.
    const cropped = buildBands(
      [{ constellation: 'leo', start_longitude: 100, span_degrees: 100 }],
      0,
    );
    expect(cropped).toEqual([
      { constellation: 'leo', x: 1000, width: 400, labelX: 1200, labelVisible: false },
    ]);
  });

  it('places dividers at visible territory start boundaries with wrap', () => {
    const dividers = buildDividers(SEAM_SECTORS, 355);
    // starts: 350 (rel −5 behind) and 20 (rel 25 → x 250)
    expect(dividers).toEqual([{ constellation: 'aries', x: 250 }]);
    const wrapped = buildDividers(SEAM_SECTORS, 340);
    expect(wrapped).toEqual([
      { constellation: 'pisces', x: 100 },
      { constellation: 'aries', x: 400 },
    ]);
    // A boundary exactly on the left edge is not doubled with the band edge.
    const atEdge = buildDividers(SEAM_SECTORS, 350);
    expect(atEdge.map((divider) => divider.constellation)).toEqual(['aries']);
  });

  it('builds 30° longitude ticks with wrapped labels across the seam', () => {
    const atZero = buildLongitudeTicks(0);
    expect(atZero.map((tick) => tick.longitude)).toEqual([0, 30, 60, 90, 120]);
    expect(atZero.map((tick) => tick.x)).toEqual([0, 300, 600, 900, 1200]);

    const across = buildLongitudeTicks(350);
    expect(across.map((tick) => tick.longitude)).toEqual([0, 30, 60, 90, 120]);
    expect(across.map((tick) => tick.x)).toEqual([100, 400, 700, 1000, 1300]);

    const beforeSeam = buildLongitudeTicks(320);
    expect(beforeSeam.map((tick) => tick.longitude)).toEqual([330, 0, 30, 60, 90]);
  });

  it('shows the three off-plane dim labels where they fall inside the window', () => {
    expect(OFF_PLANE_LABELS.map((label) => label.constellation)).toEqual([
      'orion',
      'canis_minor',
      'hydra',
    ]);
    const atZero = buildOffPlaneLabels(0);
    expect(atZero.map((label) => label.constellation)).toEqual(['orion', 'canis_minor']);
    expect(atZero[0]).toMatchObject({ x: 860, y: 70 });
    const panned = buildOffPlaneLabels(30);
    expect(panned.map((label) => label.constellation)).toEqual(['orion', 'canis_minor', 'hydra']);
  });
});

describe('sky strip stars', () => {
  it('uses the mockup-final radius and halved glow formulas', () => {
    expect(starRadius(0)).toBeCloseTo(11.275, 6);
    expect(starRadius(5)).toBeCloseTo(3.525, 6);
    expect(starRadius(-1.46)).toBeCloseTo(13.538, 6);
    expect(starRadius(8)).toBe(1.6);
    expect(starGlowRadius(starRadius(0))).toBeCloseTo(11.275 * 1.7 + 4, 6);
    expect(starGlowRadius(starRadius(4.5))).toBeCloseTo(starRadius(4.5) * 1.7 + 4, 6);
  });

  it('clips stars to the ±40° latitude window and the visible longitude window', () => {
    const stars: StarPosition[] = [
      { catalog_id: 1, name: 'Inside', magnitude: 1, longitude: 10, latitude: 0 },
      { catalog_id: 2, name: 'Too far north', magnitude: 1, longitude: 10, latitude: 45 },
      { catalog_id: 3, name: 'South edge', magnitude: 1, longitude: 10, latitude: -40 },
      { catalog_id: 4, name: 'Behind', magnitude: 1, longitude: 200, latitude: 0 },
      { catalog_id: 5, name: 'Wrap visible', magnitude: 1, longitude: 355, latitude: 0 },
    ];
    expect(selectVisibleStars(stars, 0).map((star) => star.catalog_id)).toEqual([1, 3]);
    expect(selectVisibleStars(stars, 350).map((star) => star.catalog_id)).toEqual([1, 3, 5]);
  });
});

describe('sky strip figure segment wrapping invariant (SPEC §7.14-13b)', () => {
  const fixtureSegments: ResolvedFigureSegment[] = (() => {
    const chart = mockChart({ birth: MOCK_DEFAULT_BIRTH });
    const stars = chart.sky?.stars ?? [];
    return resolveZodiacFigures(stars).figures.flatMap((figure) => figure.segments);
  })();

  // Explicit 0/360 seam-crossing segment: Pisces Kullat Nunu (HR 437, λ 355) → Alrisha (λ 2).
  const seamSegment: ResolvedFigureSegment = (() => {
    const stars: StarPosition[] = [
      { catalog_id: 437, name: null, magnitude: 3, longitude: 355, latitude: 0 },
      { catalog_id: 500, name: 'Alrisha', magnitude: 3, longitude: 2, latitude: 0 },
    ];
    return resolveZodiacFigures(stars).figures.find((f) => f.constellation === 'pisces')!
      .segments[0]!;
  })();

  it('resolves real figure segments from the fixture plus a seam-crossing segment', () => {
    expect(fixtureSegments.length).toBeGreaterThan(0);
    expect(seamSegment.from.longitude).toBe(355);
    expect(seamSegment.to.longitude).toBe(2);
    // Sanity: ZODIAC_LINES still has all 13 keys.
    expect(Object.keys(ZODIAC_LINES)).toHaveLength(13);
  });

  function clippedSpan(x1: number, x2: number): { left: number; right: number; width: number } {
    const lo = Math.min(x1, x2);
    const hi = Math.max(x1, x2);
    const left = Math.max(0, lo);
    const right = Math.min(SKY_WIDTH, hi);
    return { left, right, width: Math.max(0, right - left) };
  }

  it('property: rendered span never exceeds true angular length across pans, seam and window edges', () => {
    const segments = [...fixtureSegments, seamSegment];
    const pans = new Set<number>();
    for (const base of [0, 45, 90, 135, 180, 225, 270, 315]) pans.add(base);
    for (const edge of [0.001, 0.5, 1, 179.9, 180, 180.1, 359, 359.5, 359.999]) pans.add(edge);
    for (const segment of segments) {
      for (const longitude of [segment.from.longitude, segment.to.longitude]) {
        for (const offset of [
          0,
          -SKY_WINDOW_DEGREES,
          -SKY_WINDOW_DEGREES + 0.01,
          -180,
          -179.99,
          -0.01,
          0.01,
        ]) {
          pans.add(normalizePan(longitude + offset));
        }
      }
    }
    expect(pans.size).toBeGreaterThan(100);
    let checked = 0;
    for (const segment of segments) {
      const from = segment.from.longitude;
      const to = segment.to.longitude;
      const trueSpanPx = Math.abs(relativeLongitude(to, from)) * SKY_PIXELS_PER_DEGREE;
      for (const pan of pans) {
        const { x1, x2 } = projectSegmentX(from, to, pan);
        const renderedSpanPx = Math.abs(x2 - x1);
        expect(renderedSpanPx).toBeLessThanOrEqual(trueSpanPx + 1);
        expect(renderedSpanPx).toBeCloseTo(trueSpanPx, 6);
        // Clipping cannot widen a segment; real segments are all shorter than
        // the 140° window, so no segment can visibly touch both edges.
        const clipped = clippedSpan(x1, x2);
        expect(clipped.width).toBeLessThanOrEqual(trueSpanPx + 1);
        expect(
          Math.min(x1, x2) >= 0 || Math.max(x1, x2) <= SKY_WIDTH || trueSpanPx >= SKY_WIDTH,
        ).toBe(true);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('renders nothing visible for a segment entirely outside the window (both sides)', () => {
    const segment = fixtureSegments[0]!;
    const { from, to } = segment;
    // Right of the window: both endpoints beyond SKY_WIDTH.
    const right = projectSegmentX(from.longitude, to.longitude, normalizePan(from.longitude - 179));
    expect(Math.min(right.x1, right.x2)).toBeGreaterThanOrEqual(SKY_WIDTH);
    expect(clippedSpan(right.x1, right.x2).width).toBe(0);
    // Left of the window: both endpoints before x = 0.
    const left = projectSegmentX(from.longitude, to.longitude, normalizePan(from.longitude + 120));
    expect(Math.max(left.x1, left.x2)).toBeLessThanOrEqual(0);
    expect(clippedSpan(left.x1, left.x2).width).toBe(0);
  });

  it('renders exactly one piece entering from the left edge for a segment straddling it', () => {
    // Aries Mesarthim (29.8) → Sharatan (31.6): pan 30.5 → x1 = −7, x2 = 11.
    const segment = fixtureSegments.find(
      (item) => item.from.name === 'Mesarthim' && item.to.name === 'Sharatan',
    )!;
    const { x1, x2 } = projectSegmentX(segment.from.longitude, segment.to.longitude, 30.5);
    expect(x1).toBeLessThan(0);
    expect(x2).toBeGreaterThan(0);
    expect(x2).toBeLessThan(SKY_WIDTH);
    const clipped = clippedSpan(x1, x2);
    expect(clipped.left).toBe(0);
    expect(clipped.right).toBeCloseTo(x2, 6);
    // Only the on-canvas slice (0…11 px) is visible; the −7 px piece is clipped.
    expect(clipped.width).toBeCloseTo(11, 6);
    expect(clipped.width).toBeLessThan(18);
    // No phantom right-side piece: nothing visible beyond the true end x2.
    expect(clipped.right).toBeLessThan(SKY_WIDTH);
  });
});
