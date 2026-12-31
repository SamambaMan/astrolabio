import { describe, expect, it, vi } from 'vitest';
import type { StarPosition } from '../api/types';
import {
  CLASSICAL_TO_CATALOG,
  CLASSICAL_TO_CATALOG_ID,
  FIGURE_HIT_STROKE_WIDTH,
  FIGURE_LINE_COLOR,
  FIGURE_LINE_WIDTH,
  ZODIAC_LINES,
  collectFigureEndpointStars,
  resolveZodiacFigures,
  warnUnresolvedFigures,
  type FigureStarKey,
} from './zodiacLines';

const EXPECTED_KEYS = [
  'aries',
  'taurus',
  'gemini',
  'cancer',
  'leo',
  'virgo',
  'libra',
  'scorpius',
  'ophiuchus',
  'sagittarius',
  'capricornus',
  'aquarius',
  'pisces',
];

function starFor(
  name: string | null,
  catalogId: number,
  index: number,
  magnitude = 3,
): StarPosition {
  return { catalog_id: catalogId, name, magnitude, longitude: index, latitude: 0 };
}

/**
 * Build a catalog-shaped star list for every figure endpoint: alias spellings
 * are emitted as their exact BSC catalog names (never the classical variant),
 * and HR-keyed stars are emitted unnamed with the catalog_id from the map —
 * exactly how the vendored magnitude≤5 CSV / API behaves.
 */
function allNamedStars(): StarPosition[] {
  const seen = new Set<string>();
  const stars: StarPosition[] = [];
  let nextId = 9000;
  const add = (key: FigureStarKey) => {
    const marker = String(key);
    if (seen.has(marker)) return;
    seen.add(marker);
    const index = stars.length;
    if (typeof key === 'number') {
      stars.push(starFor(null, key, index));
      return;
    }
    const hrId = CLASSICAL_TO_CATALOG_ID[key];
    if (hrId !== undefined) {
      stars.push(starFor(null, hrId, index));
      return;
    }
    const catalogName = CLASSICAL_TO_CATALOG[key] ?? key;
    stars.push(starFor(catalogName, nextId++, index));
  };
  for (const segments of Object.values(ZODIAC_LINES)) {
    for (const [from, to] of segments) {
      add(from);
      add(to);
    }
  }
  return stars;
}

describe('sky strip zodiac stick figures (SPEC §7.14-2 amended)', () => {
  it('commits the 13 ecliptic constellations and their owner-validated figure segments', () => {
    expect(Object.keys(ZODIAC_LINES)).toEqual(EXPECTED_KEYS);
    expect(ZODIAC_LINES.aries).toEqual([
      ['Mesarthim', 'Sheratan'],
      ['Sheratan', 'Hamal'],
    ]);
    expect(ZODIAC_LINES.leo).toHaveLength(7);
    expect(ZODIAC_LINES.scorpius).toHaveLength(6);
    expect(ZODIAC_LINES.ophiuchus).toEqual([
      ['Rasalhague', 'Cebalrai'],
      ['Rasalhague', 'Yed Prior'],
      ['Yed Prior', 'Yed Posterior'],
    ]);
    expect(ZODIAC_LINES.pisces).toEqual([['Kullat Nunu', 'Alrescha']]);
    // Off-plane constellations have no figures (SPEC §7.14-2).
    expect(ZODIAC_LINES.orion).toBeUndefined();
    expect(ZODIAC_LINES.hydra).toBeUndefined();
  });

  it('uses mockup variant-A figure styling constants', () => {
    expect(FIGURE_LINE_COLOR).toBe('#7dd3fc');
    expect(FIGURE_LINE_WIDTH).toBeCloseTo(1.2, 6);
    expect(FIGURE_HIT_STROKE_WIDTH).toBeGreaterThanOrEqual(10);
  });

  it('resolves exact star names against the chart star list and drops unresolved segments', () => {
    const all = allNamedStars();
    const full = resolveZodiacFigures(all);
    expect(full.unresolved).toEqual([]);
    expect(full.figures).toHaveLength(13);
    expect(full.figures.find((f) => f.constellation === 'aries')?.segments).toHaveLength(2);
    expect(full.figures.find((f) => f.constellation === 'leo')?.segments).toHaveLength(7);
    // Resolved endpoints are the actual star records (no guessed coordinates).
    const aries = full.figures.find((f) => f.constellation === 'aries');
    expect(aries?.segments[0]?.from.name).toBe('Mesarthim');
    expect(aries?.segments[0]?.to.name).toBe('Sharatan');

    // Missing the catalog star drops both Aries segments; other figures still resolve.
    const withoutSheratan = all.filter((star) => star.name !== 'Sharatan');
    const partial = resolveZodiacFigures(withoutSheratan);
    expect(partial.figures.find((f) => f.constellation === 'aries')?.segments).toEqual([]);
    expect(partial.unresolved).toHaveLength(2);
    expect(partial.unresolved[0]).toMatchObject({
      constellation: 'aries',
      from: 'Mesarthim',
      to: 'Sheratan',
      missing: ['Sheratan'],
    });
    expect(partial.figures.find((f) => f.constellation === 'gemini')?.segments).toHaveLength(5);
  });

  it('resolves every classical key through its exact BSC catalog spelling alias', () => {
    // Fixture list carries only catalog spellings, never the classical variants.
    const stars = allNamedStars();
    for (const [classical, catalog] of Object.entries(CLASSICAL_TO_CATALOG)) {
      expect(stars.some((star) => star.name === classical)).toBe(false);
      expect(stars.some((star) => star.name === catalog)).toBe(true);
    }
    const full = resolveZodiacFigures(stars);
    expect(full.unresolved).toEqual([]);
    const aries = full.figures.find((figure) => figure.constellation === 'aries');
    expect(aries?.segments[1]?.from.name).toBe('Sharatan');
    // Classical spelling is reported as the unresolved key, not the alias.
    const withoutAlias = resolveZodiacFigures(stars.filter((star) => star.name !== 'Sharatan'));
    expect(withoutAlias.unresolved.some((drop) => drop.missing.includes('Sheratan'))).toBe(true);
  });

  it('resolves BSC-unnamed stars by catalog_id (HR key) and drops unknown HR ids', () => {
    const stars = allNamedStars();
    for (const [classical, hrId] of Object.entries(CLASSICAL_TO_CATALOG_ID)) {
      expect(stars.some((star) => star.catalog_id === hrId && star.name === null)).toBe(true);
      expect(stars.some((star) => star.name === classical)).toBe(false);
    }
    const full = resolveZodiacFigures(stars);
    expect(full.unresolved).toEqual([]);
    // Taurus: Prima Hyadum (HR 1346) anchors two segments; Tianguan (HR 1910) one.
    const taurus = full.figures.find((figure) => figure.constellation === 'taurus');
    expect(taurus?.segments).toHaveLength(4);
    expect(
      taurus?.segments.filter((segment) => segment.from.catalog_id === 1346).length,
    ).toBeGreaterThanOrEqual(1);
    const scorpius = full.figures.find((figure) => figure.constellation === 'scorpius');
    expect(
      scorpius?.segments.some(
        (segment) => segment.from.catalog_id === 5944 || segment.to.catalog_id === 5944,
      ),
    ).toBe(true);
    const pisces = full.figures.find((figure) => figure.constellation === 'pisces');
    expect(pisces?.segments[0]?.from.catalog_id).toBe(437);

    // Removing an unnamed HR star drops only its segment; the endpoint is named classically.
    const withoutNunu = resolveZodiacFigures(stars.filter((star) => star.catalog_id !== 437));
    expect(
      withoutNunu.figures.find((figure) => figure.constellation === 'pisces')?.segments,
    ).toEqual([]);
    expect(withoutNunu.unresolved).toEqual([
      {
        constellation: 'pisces',
        from: 'Kullat Nunu',
        to: 'Alrescha',
        missing: ['Kullat Nunu'],
      },
    ]);
  });

  it('supports numeric catalog_id endpoints directly', () => {
    const original = ZODIAC_LINES.pisces;
    try {
      ZODIAC_LINES.pisces = [[437, 'Alrescha']];
      const stars = allNamedStars();
      const resolution = resolveZodiacFigures(stars);
      expect(resolution.unresolved).toEqual([]);
      const pisces = resolution.figures.find((figure) => figure.constellation === 'pisces');
      expect(pisces?.segments).toHaveLength(1);
      expect(pisces?.segments[0]?.from.catalog_id).toBe(437);
      expect(pisces?.segments[0]?.from.name).toBeNull();
      expect(pisces?.segments[0]?.to.name).toBe('Alrisha');
    } finally {
      ZODIAC_LINES.pisces = original;
    }
  });

  it('never throws on an empty or nameless star list', () => {
    const nameless: StarPosition[] = [
      { catalog_id: 42, name: null, magnitude: 1, longitude: 0, latitude: 0 },
    ];
    for (const stars of [[], nameless]) {
      expect(() => resolveZodiacFigures(stars)).not.toThrow();
      const resolution = resolveZodiacFigures(stars);
      expect(resolution.figures).toHaveLength(13);
      expect(resolution.figures.every((figure) => figure.segments.length === 0)).toBe(true);
      expect(resolution.unresolved.length).toBeGreaterThan(0);
    }
  });

  it('collects only resolved figure-endpoint stars, deduped, dropping field stars (SPEC §7.14-13a)', () => {
    const fieldStar: StarPosition = {
      catalog_id: 9999,
      name: 'Sirius',
      magnitude: -1.46,
      longitude: 104.08,
      latitude: -39.58,
    };
    const stars = [...allNamedStars(), fieldStar];
    const resolution = resolveZodiacFigures(stars);
    const endpoints = collectFigureEndpointStars(resolution.figures);
    const ids = endpoints.map((star) => star.catalog_id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(9999);
    expect(endpoints.every((star) => star.name !== 'Sirius')).toBe(true);
    // Shared endpoints (e.g. Sharatan anchors both Aries segments) appear once.
    expect(endpoints.filter((star) => star.name === 'Sharatan')).toHaveLength(1);
    expect(endpoints.length).toBe(stars.length - 1);

    // Unresolved segments contribute no endpoints: without Sharatan, both Aries
    // segments drop, so Mesarthim is no longer a figure endpoint.
    const mesarthim = stars.find((star) => star.name === 'Mesarthim');
    expect(mesarthim).toBeDefined();
    const partial = resolveZodiacFigures(stars.filter((star) => star.name !== 'Sharatan'));
    const partialIds = collectFigureEndpointStars(partial.figures).map((star) => star.catalog_id);
    expect(partialIds).not.toContain(mesarthim?.catalog_id);
    expect(partialIds).not.toContain(9999);
  });

  it('warns only in dev, without touching console in production or when nothing dropped', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const resolution = resolveZodiacFigures([]);
      expect(warnSpy).not.toHaveBeenCalled();

      const prodWarn = vi.fn();
      warnUnresolvedFigures(resolution.unresolved, false, prodWarn);
      expect(prodWarn).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();

      const emptyWarn = vi.fn();
      warnUnresolvedFigures([], true, emptyWarn);
      expect(emptyWarn).not.toHaveBeenCalled();

      const devWarn = vi.fn();
      const oneDrop = resolveZodiacFigures([
        { catalog_id: 1, name: 'Hamal', magnitude: 2, longitude: 33, latitude: 10 },
      ]).unresolved;
      warnUnresolvedFigures(oneDrop, true, devWarn);
      expect(devWarn).toHaveBeenCalledTimes(1);
      const message = devWarn.mock.calls[0]?.[0] as string;
      expect(message).toContain('Mesarthim');
      expect(message).toContain('Sheratan');
      expect(message).toContain('aries');
    } finally {
      warnSpy.mockRestore();
    }
  });
});
