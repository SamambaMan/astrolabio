/**
 * Aspect (orb) math — pure, testable (SPEC §3.5.3, §10.4).
 *
 * Contract rules (backend/openapi.yaml, Aspect / AspectOrbs):
 * - Major five only: conjunction 0°, sextile 60°, square 90°, trine 120°, opposition 180°.
 * - Orb testing is inclusive: |separation − angle| <= limit.
 * - At least one participant must be a body; angle-to-angle pairs are excluded.
 * - Pairs are canonical: body_a precedes body_b in BodyName order; angles (asc, mc)
 *   sort after all bodies.
 * - `applying` is true when the orb is shrinking over time (signed speeds; angles fixed).
 */
import type {
  Angles,
  Aspect,
  AspectOrbs,
  AspectParticipant,
  AspectType,
  BodyName,
  BodyPosition,
} from '../api/types';

export const ASPECT_ORDER: readonly AspectType[] = [
  'conjunction',
  'sextile',
  'square',
  'trine',
  'opposition',
];

export const ASPECT_ANGLES: Record<AspectType, Aspect['angle']> = {
  conjunction: 0,
  sextile: 60,
  square: 90,
  trine: 120,
  opposition: 180,
};

/** Angles sort after every body (canonical aspect pair ordering). */
export const ANGLE_PARTICIPANTS: readonly AspectParticipant[] = ['asc', 'mc'];

export interface AspectInput {
  participant: AspectParticipant;
  longitude: number;
  /** Signed ecliptic-longitude rate, degrees/day. Zero for chart angles. */
  speed: number;
}

export interface AspectMatch {
  type: AspectType;
  angle: Aspect['angle'];
  separation: number;
  orb: number;
  applying: boolean;
}

/** Fold an angular difference to [0, 180]. */
export function foldAngle(deltaDegrees: number): number {
  const m = ((deltaDegrees % 360) + 360) % 360;
  return m > 180 ? 360 - m : m;
}

/** Unsigned angular separation between two ecliptic longitudes, in [0, 180]. */
export function angularSeparation(a: number, b: number): number {
  return foldAngle(b - a);
}

/** |separation − exactAngle| for a pair of longitudes. */
export function orbAt(longitudeA: number, longitudeB: number, exactAngle: number): number {
  return Math.abs(angularSeparation(longitudeA, longitudeB) - exactAngle);
}

function isAngleParticipant(participant: AspectParticipant): boolean {
  return participant === 'asc' || participant === 'mc';
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Check one ordered pair for the single best (smallest-orb) major aspect within orb.
 * Ties resolve in ASPECT_ORDER order (deterministic).
 */
export function findAspect(a: AspectInput, b: AspectInput, orbs: AspectOrbs): AspectMatch | null {
  const EPS = 1e-9;
  const separation = angularSeparation(a.longitude, b.longitude);
  let best: { type: AspectType; orb: number } | null = null;
  for (const type of ASPECT_ORDER) {
    const orb = Math.abs(separation - ASPECT_ANGLES[type]);
    if (orb <= orbs[type] + EPS && (best === null || orb < best.orb)) {
      best = { type, orb };
    }
  }
  if (best === null) return null;

  // Applying test: advance both participants by a tiny dt using their signed speeds.
  const dt = 0.001; // days
  const laterSeparation = angularSeparation(a.longitude + a.speed * dt, b.longitude + b.speed * dt);
  const laterOrb = Math.abs(laterSeparation - ASPECT_ANGLES[best.type]);
  const applying = laterOrb < best.orb - 1e-12;

  return {
    type: best.type,
    angle: ASPECT_ANGLES[best.type],
    separation,
    orb: best.orb,
    applying,
  };
}

/** Bodies in contract order, followed by asc and mc (fixed angles). */
export function collectAspectInputs(
  bodies: readonly Pick<BodyPosition, 'name' | 'longitude' | 'speed'>[],
  angles: Angles,
): AspectInput[] {
  const inputs: AspectInput[] = bodies.map((body) => ({
    participant: body.name,
    longitude: body.longitude,
    speed: body.speed,
  }));
  inputs.push({ participant: 'asc', longitude: angles.asc, speed: 0 });
  inputs.push({ participant: 'mc', longitude: angles.mc, speed: 0 });
  return inputs;
}

/**
 * Full contract-ordered aspect list for a set of bodies + angles.
 * Used to build self-consistent mock fixtures and available to tests; the real
 * chart's `aspects` array always comes from the backend.
 */
export function computeAspects(
  bodies: readonly Pick<BodyPosition, 'name' | 'longitude' | 'speed'>[],
  angles: Angles,
  orbs: AspectOrbs,
): Aspect[] {
  const inputs = collectAspectInputs(bodies, angles);
  const result: Aspect[] = [];
  for (let i = 0; i < inputs.length; i += 1) {
    for (let j = i + 1; j < inputs.length; j += 1) {
      const a = inputs[i];
      const b = inputs[j];
      if (!a || !b) continue;
      // Angle-to-angle aspects are excluded by contract (SPEC §6.1-4).
      if (isAngleParticipant(a.participant) && isAngleParticipant(b.participant)) continue;
      const match = findAspect(a, b, orbs);
      if (match === null) continue;
      result.push({
        body_a: a.participant,
        body_b: b.participant,
        type: match.type,
        angle: match.angle,
        separation: round2(match.separation),
        orb: round2(match.orb),
        applying: match.applying,
      });
    }
  }
  return result;
}

/** Canonical position index helper: bodies in order, then asc, mc. */
export function participantOrder(
  participants: readonly AspectParticipant[],
  bodies: readonly Pick<BodyPosition, 'name'>[],
): Map<AspectParticipant, number> {
  const map = new Map<AspectParticipant, number>();
  bodies.forEach((body: { name: BodyName }, index: number) => map.set(body.name, index));
  ANGLE_PARTICIPANTS.forEach((participant, index) => map.set(participant, bodies.length + index));
  participants.forEach((participant) => {
    if (!map.has(participant)) map.set(participant, Number.MAX_SAFE_INTEGER);
  });
  return map;
}
