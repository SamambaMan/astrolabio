/**
 * Sky-strip body appearance constants (SPEC §7.14-3, Q13) — committed frontend
 * data with provenance, documented in the Provenance panel.
 *
 * HUE — curated apparent-color constants (owner-approved 2026-12-31, spec
 * §7.14-3): Mercury #9ca3af, Venus #fff4d6, Mars #e8703a, Jupiter #f5e6c8,
 * Saturn #ecd9a0, Uranus #a8e6e0, Neptune #7aa8ff, Moon #e2e8f0; Sun golden
 * #e8b84b (special gradient). These are illustrative apparent-colour hues, not
 * measured spectra. The remaining chart bodies extend the same table:
 * Pluto #c7a3ea (wheel palette), Chiron #e0b884 (wheel palette), True Node
 * #b5f2f8 (cyan accent — a geometric orbit point, not a physical disc).
 *
 * GLOW — published geometric albedo, deliberately thin:
 *   glow radius = 7 + albedo · 9 px
 * (SPEC §7.14-3 values: Mercury 0.14, Venus 0.69, Mars 0.25, Jupiter 0.54,
 * Saturn 0.50, Uranus 0.30, Neptune 0.29, Moon 0.14). The Moon is EXEMPT from
 * the albedo scaling — satellite, own class — and uses a fixed 16 px glow
 * (owner decision: albedo 0.14 made it vanish). The Sun uses a larger special
 * golden gradient (glow radius 34, core radius 11 per the mockup).
 * Extensions use published geometric albedos: Pluto ≈ 0.52, Chiron ≈ 0.057;
 * the True Node is not a physical body (albedo 0 → glow floor 7 px).
 */
import type { BodyName } from '../api/types';

export const BODY_TINTS: Record<BodyName, string> = {
  sun: '#e8b84b',
  moon: '#e2e8f0',
  mercury: '#9ca3af',
  venus: '#fff4d6',
  mars: '#e8703a',
  jupiter: '#f5e6c8',
  saturn: '#ecd9a0',
  uranus: '#a8e6e0',
  neptune: '#7aa8ff',
  pluto: '#c7a3ea',
  true_node: '#b5f2f8',
  chiron: '#e0b884',
};

/** Published geometric albedos (SPEC §7.14-3 exact values for the eight listed bodies). */
export const BODY_ALBEDOS: Record<BodyName, number> = {
  sun: 1,
  moon: 0.14,
  mercury: 0.14,
  venus: 0.69,
  mars: 0.25,
  jupiter: 0.54,
  saturn: 0.5,
  uranus: 0.3,
  neptune: 0.29,
  pluto: 0.52,
  true_node: 0,
  chiron: 0.057,
};

/** Order for the Provenance albedo documentation row (Moon listed with its albedo; glow still fixed). */
export const BODY_ALBEDO_DOC_ORDER: readonly BodyName[] = [
  'mercury',
  'venus',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'moon',
  'pluto',
  'chiron',
  'true_node',
];

export const BODY_DISC_RADIUS = 7;
export const MOON_FIXED_GLOW_RADIUS = 16;
export const SUN_GLOW_RADIUS = 34;
export const SUN_CORE_RADIUS = 11;

/**
 * Glow radius in SVG user units. Moon: fixed 16 px (exempt from albedo).
 * Sun: special golden gradient at mockup radius 34. All others: 7 + albedo·9.
 */
export function bodyGlowRadius(name: BodyName): number {
  if (name === 'moon') return MOON_FIXED_GLOW_RADIUS;
  if (name === 'sun') return SUN_GLOW_RADIUS;
  return 7 + BODY_ALBEDOS[name] * 9;
}
