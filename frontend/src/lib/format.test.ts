import { describe, expect, it } from 'vitest';
import {
  formatDegreeInSector,
  formatDegrees,
  formatDms,
  formatDurationDays,
  formatInstant,
  formatOffsetSuffix,
  formatSignedDecimal,
  formatSignedDuration,
  formatUtcOffset,
  formatWallClock,
  formatYear,
  utcYearOfIso,
} from './format';

const units = { hours: 'h', minutes: 'm', seconds: 's' };

describe('locale-aware formatting', () => {
  it('formats decimal degrees per locale', () => {
    expect(formatDegrees(219.3, 'en', 1)).toBe('219.3°');
    expect(formatDegrees(219.3, 'pt-BR', 1)).toBe('219,3°');
  });

  it('formats signed decimals with a real minus sign', () => {
    expect(formatSignedDecimal(1.2, 'en', 2)).toBe('+1.20');
    expect(formatSignedDecimal(-1.2, 'en', 2)).toBe('−1.20');
    expect(formatSignedDecimal(0, 'en', 2)).toBe('0.00');
    expect(formatSignedDecimal(-1.2, 'pt-BR', 2)).toBe('−1,20');
    expect(formatSignedDecimal(-1.2, 'pt-BR', 2)).not.toContain('-');
  });

  it('formats DMS and wraps to [0, 360)', () => {
    expect(formatDms(219.3, 'en')).toBe('219°18′00″');
    expect(formatDms(219.3, 'en')).toBe(formatDms(219.3, 'en'));
    expect(formatDms(359.9999, 'en')).toBe('0°00′00″');
    expect(formatDms(-0.5, 'en')).toBe('359°30′00″');
  });

  it('formats degrees within a sector to the arcminute', () => {
    expect(formatDegreeInSector(12.44, 'en')).toBe('12°26′');
    expect(formatDegreeInSector(3.5, 'en')).toBe('3°30′');
    expect(formatDegreeInSector(0, 'en')).toBe('0°00′');
  });

  it('formats years without grouping', () => {
    expect(formatYear(2026, 'en')).toBe('2026');
    expect(formatYear(1550, 'pt-BR')).toBe('1550');
  });

  it('formats UTC offsets including sub-minute historical LMT', () => {
    expect(formatOffsetSuffix(-14400, 'en')).toBe('−04:00');
    expect(formatOffsetSuffix(19800, 'en')).toBe('+05:30');
    expect(formatOffsetSuffix(-11028, 'en')).toBe('−03:03:48');
    expect(formatUtcOffset(-14400, 'en')).toBe('UTC−04:00');
    expect(formatUtcOffset(0, 'en')).toBe('UTC+00:00');
  });

  it('formats signed duration deltas', () => {
    expect(formatSignedDuration(90, 'en', units)).toBe('+1m 30s');
    expect(formatSignedDuration(-3661, 'en', units)).toBe('−1h 01m 01s');
    expect(formatSignedDuration(0, 'en', units)).toBe('±0s');
    expect(formatSignedDuration(3600, 'en', units)).toBe('+1h 00m 00s');
  });

  it('formats durations in days and falls back for unparseable instants', () => {
    expect(formatDurationDays(30.41, 'en', 'd')).toBe('30.41 d');
    expect(formatDurationDays(30.41, 'pt-BR', 'd')).toBe('30,41 d');
    expect(formatInstant('not-a-date', 'en')).toBe('not-a-date');
    expect(formatInstant('2026-11-01T05:30:00Z', 'en', { timeZone: 'UTC' })).toContain('2026');
  });

  it('formats a naive wall clock without shifting it into the browser zone', () => {
    const formatted = formatWallClock('2026-11-01T01:30:00', 'en-US');
    expect(formatted).toContain('2026');
    expect(formatted).toContain('1:30');
    expect(formatWallClock('garbage', 'en-US')).toBe('garbage');
  });

  it('extracts the UTC year of an ISO instant', () => {
    expect(utcYearOfIso('2026-12-31T23:30:00Z')).toBe(2026);
    expect(utcYearOfIso('2027-01-01T00:30:00Z')).toBe(2027);
    expect(utcYearOfIso('nonsense')).toBeNull();
  });
});
