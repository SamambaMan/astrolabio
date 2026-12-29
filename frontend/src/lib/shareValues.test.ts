import { describe, expect, it } from 'vitest';
import { mockChart } from '../api/mocks';
import type { ChartRequest } from '../api/types';
import { decodeShareToken, encodeShareToken } from './share';
import { shareValuesFromChart } from './shareValues';

const BASE_REQUEST: ChartRequest = {
  birth: {
    datetime_local: '2026-03-15T14:30:45',
    latitude: 38.7223,
    longitude: -9.1393,
    altitude_m: 0,
  },
  house_system: 'campanus',
};

describe('shareValuesFromChart (SPEC §7.10 amended)', () => {
  it('returns null when there is no successful chart', () => {
    expect(shareValuesFromChart(null)).toBeNull();
  });

  it('uses ResolvedBirth.tz for IANA/derived charts', () => {
    const chart = mockChart({
      ...BASE_REQUEST,
      birth: { ...BASE_REQUEST.birth, tz: 'Europe/Lisbon' },
    });
    const values = shareValuesFromChart(chart);
    expect(values).toMatchObject({
      datetimeLocal: '2026-03-15T14:30:45',
      tzMode: 'iana',
      tz: 'Europe/Lisbon',
      latitude: '38.7223',
      longitude: '-9.1393',
      houseSystem: 'campanus',
    });
    const token = encodeShareToken(values!);
    expect(token).not.toBeNull();
    expect(decodeShareToken(token!)).toMatchObject({ tzMode: 'iana', tz: 'Europe/Lisbon' });
  });

  it('uses ResolvedBirth.utc_offset_seconds when tz is null (fixed-offset chart)', () => {
    const chart = mockChart({
      ...BASE_REQUEST,
      birth: { ...BASE_REQUEST.birth, utc_offset_seconds: -11028 },
    });
    // Mock/backend contract: fixed-offset resolution carries tz: null + offset.
    expect(chart.birth.tz).toBeNull();
    expect(chart.birth.utc_offset_seconds).toBe(-11028);
    const values = shareValuesFromChart(chart);
    expect(values).toMatchObject({
      tzMode: 'offset',
      tz: '',
      offsetSeconds: '-11028',
      houseSystem: 'campanus',
    });
    const token = encodeShareToken(values!);
    expect(token).not.toBeNull();
    expect(decodeShareToken(token!)).toMatchObject({
      tzMode: 'offset',
      offsetSeconds: '-11028',
    });
  });
});
