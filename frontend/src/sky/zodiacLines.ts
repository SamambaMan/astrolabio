/**
 * Sky-strip zodiac stick figures (SPEC §7.14-2 amended 2026-12-31) — our own
 * name-keyed rendition of the classical shapes for the 13 ecliptic
 * constellations. Not a third-party figure dataset: each segment is a pair of
 * classical star keys resolved at render time against the chart's `sky.stars`
 * (the vendored Yale BSC subset). Resolution order per endpoint: exact catalog
 * `name`, then alias catalog spelling, then numeric `catalog_id` (HR) for
 * stars BSC leaves unnamed. A segment whose endpoint fails all three is
 * dropped (never guessed, never thrown). Off-plane figures stay excluded by
 * design (§7.14-2).
 *
 * Self-contained pure module: no React, no DOM, no catalog import.
 */
import type { EclipticConstellation, StarPosition } from '../api/types';

/** Mockup variant-A figure style: cyan, thin, round caps. */
export const FIGURE_LINE_COLOR = '#7dd3fc';
export const FIGURE_LINE_WIDTH = 1.2;
/** Invisible wide stroke so thin 1.2px lines are still tappable on touch. */
export const FIGURE_HIT_STROKE_WIDTH = 12;

const FIGURE_KEYS: readonly EclipticConstellation[] = [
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

/** A figure endpoint: classical star name (string) or BSC catalog_id/HR (number). */
export type FigureStarKey = string | number;

/**
 * Classical owner/SPEC vocabulary → exact BSC catalog `name` spelling where
 * the vendored CSV differs. Verified character-for-character against
 * `backend/data/stars_bsc5.csv` (magnitude <= 5 subset).
 */
export const CLASSICAL_TO_CATALOG: Record<string, string> = {
  Sheratan: 'Sharatan',
  Elnath: 'Alnath',
  'Secunda Hyadum': 'Hyadum II',
  Tarf: 'Altarf',
  Rasalas: 'Ras Elased Borealis',
  Chertan: 'Chort',
  Zavijava: 'Zavijah',
  Zubenelgenubi: 'Zuben Elgenubi',
  Zubeneschamali: 'Zuben Elschemali',
  'Kaus Media': 'Kaus Meridionalis',
  Algedi: 'Prima Giedi',
  Sadachbia: 'Sadalachbia',
  Alrescha: 'Alrisha',
};

/**
 * Classical names for stars the BSC leaves unnamed (empty `name` column) →
 * their HR number, which the API exposes as `StarPosition.catalog_id`.
 */
export const CLASSICAL_TO_CATALOG_ID: Record<string, number> = {
  'Prima Hyadum': 1346,
  Tianguan: 1910,
  Fang: 5944,
  'Kullat Nunu': 437,
};

/**
 * Constellation key → segments of classical star names (owner-validated
 * shapes). Keys stay in SPEC/owner vocabulary; the resolver maps spelling
 * variants via CLASSICAL_TO_CATALOG and unnamed BSC stars via
 * CLASSICAL_TO_CATALOG_ID. Unresolvable endpoints drop their segment
 * (reported by tests / dev warning, never guessed).
 */
export const ZODIAC_LINES: Record<string, Array<[FigureStarKey, FigureStarKey]>> = {
  aries: [
    ['Mesarthim', 'Sheratan'],
    ['Sheratan', 'Hamal'],
  ],
  taurus: [
    ['Elnath', 'Aldebaran'],
    ['Aldebaran', 'Prima Hyadum'],
    ['Prima Hyadum', 'Secunda Hyadum'],
    ['Aldebaran', 'Tianguan'],
  ],
  gemini: [
    ['Castor', 'Meissa'],
    ['Meissa', 'Pollux'],
    ['Castor', 'Wasat'],
    ['Wasat', 'Alhena'],
    ['Pollux', 'Wasat'],
  ],
  cancer: [
    ['Tarf', 'Asellus Borealis'],
    ['Asellus Borealis', 'Asellus Australis'],
    ['Asellus Australis', 'Acubens'],
  ],
  leo: [
    ['Rasalas', 'Adhafera'],
    ['Adhafera', 'Algieba'],
    ['Algieba', 'Regulus'],
    ['Algieba', 'Zosma'],
    ['Zosma', 'Denebola'],
    ['Zosma', 'Chertan'],
    ['Chertan', 'Regulus'],
  ],
  virgo: [
    ['Zavijava', 'Porrima'],
    ['Porrima', 'Vindemiatrix'],
    ['Porrima', 'Heze'],
    ['Heze', 'Spica'],
  ],
  libra: [
    ['Zubenelgenubi', 'Zubeneschamali'],
    ['Zubeneschamali', 'Brachium'],
    ['Brachium', 'Zubenelgenubi'],
  ],
  scorpius: [
    ['Graffias', 'Dschubba'],
    ['Dschubba', 'Fang'],
    ['Dschubba', 'Antares'],
    ['Antares', 'Sargas'],
    ['Sargas', 'Shaula'],
    ['Shaula', 'Lesath'],
  ],
  ophiuchus: [
    ['Rasalhague', 'Cebalrai'],
    ['Rasalhague', 'Yed Prior'],
    ['Yed Prior', 'Yed Posterior'],
  ],
  sagittarius: [
    ['Kaus Borealis', 'Kaus Media'],
    ['Kaus Media', 'Kaus Australis'],
    ['Kaus Australis', 'Ascella'],
    ['Ascella', 'Nunki'],
    ['Nunki', 'Kaus Borealis'],
  ],
  capricornus: [
    ['Algedi', 'Dabih'],
    ['Dabih', 'Deneb Algedi'],
    ['Deneb Algedi', 'Nashira'],
    ['Nashira', 'Algedi'],
  ],
  aquarius: [
    ['Sadalsuud', 'Sadalmelik'],
    ['Sadalsuud', 'Sadachbia'],
    ['Sadalmelik', 'Skat'],
    ['Sadalmelik', 'Albali'],
  ],
  pisces: [['Kullat Nunu', 'Alrescha']],
};

export interface ResolvedFigureSegment {
  from: StarPosition;
  to: StarPosition;
}

export interface ResolvedZodiacFigure {
  constellation: EclipticConstellation;
  segments: ResolvedFigureSegment[];
}

export interface UnresolvedFigureSegment {
  constellation: EclipticConstellation;
  from: FigureStarKey;
  to: FigureStarKey;
  /** Which endpoint key(s) were not found in the chart's star list. */
  missing: FigureStarKey[];
}

export interface ZodiacFigureResolution {
  figures: ResolvedZodiacFigure[];
  unresolved: UnresolvedFigureSegment[];
}

function resolveEndpoint(
  key: FigureStarKey,
  byName: ReadonlyMap<string, StarPosition>,
  byId: ReadonlyMap<number, StarPosition>,
): StarPosition | undefined {
  if (typeof key === 'number') return byId.get(key);
  const exact = byName.get(key);
  if (exact) return exact;
  const catalogName = CLASSICAL_TO_CATALOG[key];
  if (catalogName !== undefined) {
    const aliased = byName.get(catalogName);
    if (aliased) return aliased;
  }
  const catalogId = CLASSICAL_TO_CATALOG_ID[key];
  if (catalogId !== undefined) return byId.get(catalogId);
  return undefined;
}

/**
 * Resolve classical figure keys against the chart's stars: exact `name`, then
 * catalog alias spelling, then numeric `catalog_id` (HR). Segments with any
 * unresolved endpoint are dropped and listed in `unresolved` — this function
 * never throws and never invents coordinates.
 */
export function resolveZodiacFigures(stars: readonly StarPosition[]): ZodiacFigureResolution {
  const byName = new Map<string, StarPosition>();
  const byId = new Map<number, StarPosition>();
  for (const star of stars) {
    if (star.name !== null && !byName.has(star.name)) byName.set(star.name, star);
    if (!byId.has(star.catalog_id)) byId.set(star.catalog_id, star);
  }
  const figures: ResolvedZodiacFigure[] = [];
  const unresolved: UnresolvedFigureSegment[] = [];
  for (const constellation of FIGURE_KEYS) {
    const segments: ResolvedFigureSegment[] = [];
    for (const [fromKey, toKey] of ZODIAC_LINES[constellation] ?? []) {
      const from = resolveEndpoint(fromKey, byName, byId);
      const to = resolveEndpoint(toKey, byName, byId);
      if (!from || !to) {
        const missing: FigureStarKey[] = [];
        if (!from) missing.push(fromKey);
        if (!to) missing.push(toKey);
        unresolved.push({ constellation, from: fromKey, to: toKey, missing });
        continue;
      }
      segments.push({ from, to });
    }
    figures.push({ constellation, segments });
  }
  return { figures, unresolved };
}

/**
 * Stars that are endpoints of at least one resolved zodiac figure segment
 * (SPEC §7.14-13a): the strip renders only these; the field-star carpet is
 * dropped. Derived directly from the resolver's output (deduped by catalog_id)
 * — never re-resolves names or invents coordinates.
 */
export function collectFigureEndpointStars(
  figures: readonly ResolvedZodiacFigure[],
): StarPosition[] {
  const byId = new Map<number, StarPosition>();
  for (const figure of figures) {
    for (const segment of figure.segments) {
      byId.set(segment.from.catalog_id, segment.from);
      byId.set(segment.to.catalog_id, segment.to);
    }
  }
  return Array.from(byId.values());
}

/**
 * Dev-only diagnostics for dropped segments: silent in production, one
 * `console.warn` with every dropped segment in development.
 */
export function warnUnresolvedFigures(
  unresolved: readonly UnresolvedFigureSegment[],
  isDev: boolean,
  warn: (message: string) => void = (message) => console.warn(message),
): void {
  if (!isDev || unresolved.length === 0) return;
  const details = unresolved
    .map(
      (drop) =>
        `${drop.constellation}: ${String(drop.from)}–${String(drop.to)} (missing ${drop.missing
          .map(String)
          .join(', ')})`,
    )
    .join('; ');
  warn(
    `[sky] dropped ${unresolved.length} zodiac figure segment(s) with unresolved star names — ${details}`,
  );
}
