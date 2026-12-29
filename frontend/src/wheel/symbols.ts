/**
 * Language-independent symbols and colors used by the wheel SVG.
 * Human-readable labels are NEVER stored here — they come from i18n keys
 * (`bodies.<name>`, `constellations.<name>`, `aspects.<type>`, …).
 */
import type { AspectType, BodyName, ConstellationName, EclipticConstellation } from '../api/types';

/** Body glyphs (astronomical/astrological symbols, not localized text). */
export const BODY_GLYPHS: Record<BodyName, string> = {
  sun: '☉',
  moon: '☽',
  mercury: '☿',
  venus: '♀',
  mars: '♂',
  jupiter: '♃',
  saturn: '♄',
  uranus: '♅',
  neptune: '♆',
  pluto: '♇',
  true_node: '☊',
  chiron: '⚷',
};

/** Body marker colors tuned for the dark observatory background. */
export const BODY_COLORS: Record<BodyName, string> = {
  sun: '#f6d68a',
  moon: '#e2ecf8',
  mercury: '#9ad9e6',
  venus: '#f2c4a6',
  mars: '#f2907c',
  jupiter: '#e8c37a',
  saturn: '#cfbf96',
  uranus: '#8ee9f2',
  neptune: '#86aef5',
  pluto: '#c7a3ea',
  true_node: '#b5f2f8',
  chiron: '#e0b884',
};

/**
 * Fallback glyphs/abbreviations for the 13 ecliptic constellations. The primary
 * source is /api/constellations (`glyph`, `abbreviation`); these are used only
 * until that reference document is available or for an unknown entry.
 */
export const ECLIPTIC_CONSTELLATION_GLYPHS: Record<EclipticConstellation, string> = {
  aries: '♈',
  taurus: '♉',
  gemini: '♊',
  cancer: '♋',
  leo: '♌',
  virgo: '♍',
  libra: '♎',
  scorpius: '♏',
  ophiuchus: '⛎',
  sagittarius: '♐',
  capricornus: '♑',
  aquarius: '♒',
  pisces: '♓',
};

export const ECLIPTIC_CONSTELLATION_ABBR: Record<EclipticConstellation, string> = {
  aries: 'Ari',
  taurus: 'Tau',
  gemini: 'Gem',
  cancer: 'Cnc',
  leo: 'Leo',
  virgo: 'Vir',
  libra: 'Lib',
  scorpius: 'Sco',
  ophiuchus: 'Oph',
  sagittarius: 'Sgr',
  capricornus: 'Cap',
  aquarius: 'Aqr',
  pisces: 'Psc',
};

/** Aspect line colors tuned for the dark observatory background. */
export const ASPECT_COLORS: Record<AspectType, string> = {
  conjunction: '#cbd5e1',
  sextile: '#38bdf8',
  square: '#fb7185',
  trine: '#4ade80',
  opposition: '#eec165',
};

/**
 * Request monochrome text presentation for a zodiac glyph by appending the
 * VARIATION SELECTOR-15 (U+FE0E) when absent. Without it, browsers substitute
 * a color emoji font (e.g. ⛎ as a purple emoji tile) that ignores the SVG fill.
 */
export function textGlyph(glyph: string): string {
  const base = glyph.replace(/\uFE0F/g, '');
  return base.includes('\uFE0E') ? base : `${base}\uFE0E`;
}

/** Returns the glyph for any of the 88 IAU constellations when known. */
export function constellationGlyph(
  name: ConstellationName | EclipticConstellation,
  fromApi?: ReadonlyMap<string, { glyph: string; abbreviation: string }>,
): string {
  const api = fromApi?.get(name);
  if (api) return api.glyph;
  return ECLIPTIC_CONSTELLATION_GLYPHS[name as EclipticConstellation] ?? '✧';
}

export function constellationAbbreviation(
  name: ConstellationName | EclipticConstellation,
  fromApi?: ReadonlyMap<string, { glyph: string; abbreviation: string }>,
): string {
  const api = fromApi?.get(name);
  if (api) return api.abbreviation;
  return ECLIPTIC_CONSTELLATION_ABBR[name as EclipticConstellation] ?? name.slice(0, 3);
}
