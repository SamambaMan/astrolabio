import { describe, expect, it } from 'vitest';
import { MOCK_ASPECT_ORBS, MOCK_DEFAULT_BIRTH, mockChart } from '../api/mocks';
import type { AspectOrbs, BodyName } from '../api/types';
import {
  ASPECT_ANGLES,
  ASPECT_ORDER,
  angularSeparation,
  collectAspectInputs,
  computeAspects,
  findAspect,
  foldAngle,
  orbAt,
  participantOrder,
} from './aspects';

const chart = mockChart({ birth: MOCK_DEFAULT_BIRTH });
const alerts: readonly BodyName[] = ['sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter'];

describe('foldAngle / angularSeparation / orbAt', () => {
  it('folds angular differences to [0, 180]', () => {
    expect(foldAngle(0)).toBe(0);
    expect(foldAngle(10)).toBe(10);
    expect(foldAngle(180)).toBe(180);
    expect(foldAngle(190)).toBe(170);
    expect(foldAngle(-10)).toBe(10);
    expect(foldAngle(350)).toBe(10);
    expect(foldAngle(720)).toBe(0);
  });

  it('is symmetric and measures the short way around', () => {
    expect(angularSeparation(350, 10)).toBe(20);
    expect(angularSeparation(10, 350)).toBe(20);
    expect(angularSeparation(0, 180)).toBe(180);
    expect(angularSeparation(359, 1)).toBe(2);
  });

  it('computes the deviation from an exact angle', () => {
    expect(orbAt(0, 8, 0)).toBe(8);
    expect(orbAt(0, 115, 120)).toBe(5);
    expect(orbAt(0, 268, 90)).toBe(2); // separation 92
  });
});

describe('findAspect', () => {
  const orbs: AspectOrbs = { conjunction: 8, sextile: 4, square: 6, trine: 6, opposition: 8 };

  it('finds each major aspect at exact separation', () => {
    for (const type of ASPECT_ORDER) {
      const angle = ASPECT_ANGLES[type];
      const match = findAspect(
        { participant: 'sun', longitude: 10, speed: 0 },
        { participant: 'moon', longitude: 10 + angle, speed: 0 },
        orbs,
      );
      expect(match?.type).toBe(type);
      expect(match?.angle).toBe(angle);
      expect(match?.orb).toBeCloseTo(0, 9);
    }
  });

  it('applies orbs inclusively (deviation <= limit)', () => {
    const atLimit = findAspect(
      { participant: 'sun', longitude: 0, speed: 0 },
      { participant: 'moon', longitude: 8, speed: 0 },
      orbs,
    );
    expect(atLimit?.type).toBe('conjunction');
    expect(atLimit?.orb).toBeCloseTo(8, 9);

    const beyond = findAspect(
      { participant: 'sun', longitude: 0, speed: 0 },
      { participant: 'moon', longitude: 8.01, speed: 0 },
      orbs,
    );
    expect(beyond).toBeNull();

    const trineLimit = findAspect(
      { participant: 'sun', longitude: 0, speed: 0 },
      { participant: 'moon', longitude: 126, speed: 0 },
      orbs,
    );
    expect(trineLimit?.type).toBe('trine');
    expect(trineLimit?.orb).toBeCloseTo(6, 9);

    const trineBeyond = findAspect(
      { participant: 'sun', longitude: 0, speed: 0 },
      { participant: 'moon', longitude: 126.5, speed: 0 },
      orbs,
    );
    expect(trineBeyond).toBeNull();
  });

  it('picks the sextile rather than the square around 60–64°', () => {
    const match = findAspect(
      { participant: 'sun', longitude: 0, speed: 0 },
      { participant: 'moon', longitude: 62, speed: 0 },
      orbs,
    );
    expect(match?.type).toBe('sextile');
    expect(match?.orb).toBeCloseTo(2, 9);
  });

  it('detects applying vs separating motion from signed speeds', () => {
    // Sun at 118° moving forward closes on the 120° trine to the Moon at 0°.
    const applying = findAspect(
      { participant: 'sun', longitude: 118, speed: 1 },
      { participant: 'moon', longitude: 0, speed: 0 },
      orbs,
    );
    expect(applying?.type).toBe('trine');
    expect(applying?.applying).toBe(true);

    // Sun at 122° moving forward widens the trine.
    const separating = findAspect(
      { participant: 'sun', longitude: 122, speed: 1 },
      { participant: 'moon', longitude: 0, speed: 0 },
      orbs,
    );
    expect(separating?.type).toBe('trine');
    expect(separating?.applying).toBe(false);

    // Conjunction applying across the 0°/360° seam
    const seam = findAspect(
      { participant: 'sun', longitude: 358, speed: 1 },
      { participant: 'moon', longitude: 1, speed: 0 },
      orbs,
    );
    expect(seam?.type).toBe('conjunction');
    expect(seam?.orb).toBeCloseTo(3, 9);
    expect(seam?.applying).toBe(true);
  });

  it('returns null when no aspect is within orb', () => {
    const match = findAspect(
      { participant: 'sun', longitude: 0, speed: 0 },
      { participant: 'moon', longitude: 45, speed: 0 },
      orbs,
    );
    expect(match).toBeNull();
  });
});

describe('computeAspects', () => {
  const exactSquareAngles = { asc: 0, mc: 90 };

  it('excludes angle-to-angle pairs even when they are exactly square', () => {
    const aspects = computeAspects(
      [{ name: 'sun', longitude: 200, speed: 1 }],
      exactSquareAngles,
      MOCK_ASPECT_ORBS,
    );
    for (const aspect of aspects) {
      expect(aspect.body_a === 'asc' && aspect.body_b === 'mc').toBe(false);
      expect(aspect.body_a === 'mc' && aspect.body_b === 'asc').toBe(false);
    }
    // sun @200 vs asc @0 → opposition (160? no: sep 160 → orb 20 → none); vs mc @90 → sep 110 → orb 10 → none
    expect(aspects).toHaveLength(0);
  });

  it('includes body-to-angle aspects', () => {
    const aspects = computeAspects(
      [{ name: 'sun', longitude: 90, speed: 1 }],
      exactSquareAngles,
      MOCK_ASPECT_ORBS,
    );
    const toAsc = aspects.find((a) => a.body_a === 'sun' && a.body_b === 'asc');
    const toMc = aspects.find((a) => a.body_a === 'sun' && a.body_b === 'mc');
    expect(toAsc?.type).toBe('square');
    expect(toMc?.type).toBe('conjunction');
  });

  it('emits canonical pairs, valid angles, and orbs within limits on the fixture chart', () => {
    expect(chart.aspects.length).toBeGreaterThan(0);
    const order = participantOrder(
      chart.bodies.map((body) => body.name),
      chart.bodies,
    );
    for (const aspect of chart.aspects) {
      const a = order.get(aspect.body_a);
      const b = order.get(aspect.body_b);
      expect(a).toBeDefined();
      expect(b).toBeDefined();
      expect((a ?? 0) < (b ?? 0)).toBe(true);
      expect(aspect.angle).toBe(ASPECT_ANGLES[aspect.type]);
      expect(aspect.orb).toBeLessThanOrEqual(MOCK_ASPECT_ORBS[aspect.type] + 1e-6);
      expect(Math.abs(Math.abs(aspect.separation - aspect.angle) - aspect.orb)).toBeLessThan(0.02);
      const atLeastOneBody =
        aspect.body_a !== 'asc' && aspect.body_a !== 'mc'
          ? true
          : aspect.body_b !== 'asc' && aspect.body_b !== 'mc';
      expect(atLeastOneBody).toBe(true);
    }
  });

  it('is deterministic and matches the fixture chart aspects when recomputed', () => {
    const recomputed = computeAspects(chart.bodies, chart.angles, MOCK_ASPECT_ORBS);
    expect(recomputed).toEqual(chart.aspects);
    expect(computeAspects(chart.bodies, chart.angles, MOCK_ASPECT_ORBS)).toEqual(recomputed);
  });

  it('collects bodies in order followed by asc and mc with fixed-angle zero speed', () => {
    const inputs = collectAspectInputs(
      alerts.map((name) => ({ name, longitude: 0, speed: 1 })),
      {
        asc: 10,
        mc: 20,
      },
    );
    expect(inputs.map((input) => input.participant)).toEqual([...alerts, 'asc', 'mc']);
    expect(inputs.at(-2)?.speed).toBe(0);
    expect(inputs.at(-1)?.speed).toBe(0);
  });
});
