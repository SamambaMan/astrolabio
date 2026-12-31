import { describe, expect, it } from 'vitest';
import { sameSelection, toggleSelection } from './selection';

describe('shared chart selection store (SPEC §7.14-5)', () => {
  it('selects an entity and clears on clicking the same entity again', () => {
    const sun = { type: 'body' as const, id: 'sun' as const };
    expect(toggleSelection(null, sun)).toEqual(sun);
    expect(toggleSelection(sun, sun)).toBeNull();
  });

  it('replaces a different entity regardless of type', () => {
    const sun = { type: 'body' as const, id: 'sun' as const };
    const moon = { type: 'body' as const, id: 'moon' as const };
    const aries = { type: 'constellation' as const, id: 'aries' as const };
    expect(toggleSelection(sun, moon)).toEqual(moon);
    expect(toggleSelection(sun, aries)).toEqual(aries);
    expect(toggleSelection(aries, sun)).toEqual(sun);
    expect(toggleSelection(aries, aries)).toBeNull();
  });

  it('compares selections by type and id', () => {
    expect(sameSelection(null, null)).toBe(true);
    expect(sameSelection(null, { type: 'body', id: 'sun' })).toBe(false);
    expect(sameSelection({ type: 'body', id: 'sun' }, { type: 'body', id: 'sun' })).toBe(true);
    expect(sameSelection({ type: 'body', id: 'sun' }, { type: 'body', id: 'moon' })).toBe(false);
    expect(
      sameSelection({ type: 'constellation', id: 'aries' }, { type: 'constellation', id: 'aries' }),
    ).toBe(true);
  });
});
