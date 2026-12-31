import { describe, expect, it } from 'vitest';
import {
  BODY_ALBEDOS,
  BODY_TINTS,
  MOON_FIXED_GLOW_RADIUS,
  SUN_GLOW_RADIUS,
  bodyGlowRadius,
} from './bodyStyle';

describe('sky strip body style constants (SPEC §7.14-3)', () => {
  it('commits the approved curated tints and published geometric albedos', () => {
    expect(BODY_TINTS.mercury).toBe('#9ca3af');
    expect(BODY_TINTS.venus).toBe('#fff4d6');
    expect(BODY_TINTS.mars).toBe('#e8703a');
    expect(BODY_TINTS.jupiter).toBe('#f5e6c8');
    expect(BODY_TINTS.saturn).toBe('#ecd9a0');
    expect(BODY_TINTS.uranus).toBe('#a8e6e0');
    expect(BODY_TINTS.neptune).toBe('#7aa8ff');
    expect(BODY_TINTS.moon).toBe('#e2e8f0');
    expect(BODY_TINTS.sun).toBe('#e8b84b');

    expect(BODY_ALBEDOS.mercury).toBe(0.14);
    expect(BODY_ALBEDOS.venus).toBe(0.69);
    expect(BODY_ALBEDOS.mars).toBe(0.25);
    expect(BODY_ALBEDOS.jupiter).toBe(0.54);
    expect(BODY_ALBEDOS.saturn).toBe(0.5);
    expect(BODY_ALBEDOS.uranus).toBe(0.3);
    expect(BODY_ALBEDOS.neptune).toBe(0.29);
    expect(BODY_ALBEDOS.moon).toBe(0.14);
  });

  it('computes glow as 7 + albedo·9, with Moon fixed 16px and Sun special', () => {
    expect(bodyGlowRadius('mercury')).toBeCloseTo(7 + 0.14 * 9, 6);
    expect(bodyGlowRadius('venus')).toBeCloseTo(7 + 0.69 * 9, 6);
    expect(bodyGlowRadius('mars')).toBeCloseTo(7 + 0.25 * 9, 6);
    expect(bodyGlowRadius('jupiter')).toBeCloseTo(7 + 0.54 * 9, 6);
    expect(bodyGlowRadius('saturn')).toBeCloseTo(7 + 0.5 * 9, 6);
    expect(bodyGlowRadius('uranus')).toBeCloseTo(7 + 0.3 * 9, 6);
    expect(bodyGlowRadius('neptune')).toBeCloseTo(7 + 0.29 * 9, 6);
    // Moon exempt from albedo (owner decision): fixed 16px even though albedo is 0.14.
    expect(bodyGlowRadius('moon')).toBe(16);
    expect(bodyGlowRadius('moon')).not.toBeCloseTo(7 + 0.14 * 9, 3);
    expect(bodyGlowRadius('moon')).toBe(MOON_FIXED_GLOW_RADIUS);
    expect(bodyGlowRadius('sun')).toBe(SUN_GLOW_RADIUS);
  });

  it('defines a glow radius for every contract body', () => {
    for (const name of Object.keys(BODY_TINTS)) {
      expect(Number.isFinite(bodyGlowRadius(name as keyof typeof BODY_TINTS))).toBe(true);
    }
  });
});
