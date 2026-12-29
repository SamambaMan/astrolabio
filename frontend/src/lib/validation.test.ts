import { describe, expect, it } from 'vitest';
import type { ChartRequest } from '../api/types';
import {
  isValidIanaZone,
  parseDecimal,
  validateBirthForm,
  withOffsetPreference,
} from './validation';
import type { BirthFormValues } from './validation';

const LIMITS = { minYear: 1550, maxYear: 2649 };

function form(overrides: Partial<BirthFormValues> = {}): BirthFormValues {
  return {
    datetimeLocal: '2026-03-15T14:30:00',
    tzMode: 'iana',
    tz: 'America/Sao_Paulo',
    offsetSeconds: '-10800',
    latitude: '-23.5505',
    longitude: '-46.6333',
    houseSystem: 'placidus',
    ...overrides,
  };
}

describe('parseDecimal / isValidIanaZone', () => {
  it('accepts dot and comma decimals and rejects junk', () => {
    expect(parseDecimal('-23.5505')).toBe(-23.5505);
    expect(parseDecimal(' -23,5505 ')).toBe(-23.5505);
    expect(parseDecimal('+12')).toBe(12);
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal('12.3.4')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });

  it('validates IANA zone names via Intl', () => {
    expect(isValidIanaZone('America/Sao_Paulo')).toBe(true);
    expect(isValidIanaZone('UTC')).toBe(true);
    expect(isValidIanaZone('Mars/Olympus_Mons')).toBe(false);
    expect(isValidIanaZone('  ')).toBe(false);
  });
});

describe('validateBirthForm → ChartRequest', () => {
  it('builds an IANA-zone request with altitude_m defaulted', () => {
    const result = validateBirthForm(form(), LIMITS);
    expect(result.errors).toEqual({});
    expect(result.request).toEqual({
      birth: {
        datetime_local: '2026-03-15T14:30:00',
        tz: 'America/Sao_Paulo',
        latitude: -23.5505,
        longitude: -46.6333,
        altitude_m: 0,
      },
      house_system: 'placidus',
    });
  });

  it('normalizes a datetime without seconds and accepts comma decimals', () => {
    const result = validateBirthForm(
      form({ datetimeLocal: '2026-03-15T14:30', latitude: '-23,5505', houseSystem: 'equal' }),
      LIMITS,
    );
    expect(result.request?.birth.datetime_local).toBe('2026-03-15T14:30:00');
    expect(result.request?.birth.latitude).toBe(-23.5505);
    expect(result.request?.house_system).toBe('equal');
  });

  it('sends exactly one of tz / utc_offset_seconds (XOR)', () => {
    const offset = validateBirthForm(
      form({ tzMode: 'offset', offsetSeconds: '-11028', tz: 'America/Sao_Paulo' }),
      LIMITS,
    );
    expect(offset.errors).toEqual({});
    expect(offset.request?.birth.utc_offset_seconds).toBe(-11028);
    expect(offset.request?.birth.tz).toBeUndefined();
  });

  it('reports i18n keys for invalid datetimes, calendar dates and year bounds', () => {
    expect(validateBirthForm(form({ datetimeLocal: '' }), LIMITS).errors.datetimeLocal).toBe(
      'input.errors.datetimeRequired',
    );
    expect(
      validateBirthForm(form({ datetimeLocal: '2026-02-30T10:00' }), LIMITS).errors.datetimeLocal,
    ).toBe('input.errors.datetimeInvalid');
    expect(
      validateBirthForm(form({ datetimeLocal: '2026-03-15 14:30' }), LIMITS).errors.datetimeLocal,
    ).toBe('input.errors.datetimeInvalid');
    expect(
      validateBirthForm(form({ datetimeLocal: '1549-12-31T23:59' }), LIMITS).errors.datetimeLocal,
    ).toBe('input.errors.yearRange');
    expect(
      validateBirthForm(form({ datetimeLocal: '2026-03-15T14:30:00' }), LIMITS).errors
        .datetimeLocal,
    ).toBeUndefined();
  });

  it('validates time zone / offset fields', () => {
    expect(validateBirthForm(form({ tz: '' }), LIMITS).errors.tz).toBe('input.errors.tzRequired');
    expect(validateBirthForm(form({ tz: 'Not/AZone' }), LIMITS).errors.tz).toBe(
      'input.errors.tzInvalid',
    );
    expect(
      validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '' }), LIMITS).errors.offsetSeconds,
    ).toBe('input.errors.offsetRequired');
    expect(
      validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '1.5' }), LIMITS).errors
        .offsetSeconds,
    ).toBe('input.errors.offsetInvalid');
    expect(
      validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '50401' }), LIMITS).errors
        .offsetSeconds,
    ).toBe('input.errors.offsetRange');
    expect(
      validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '-43200' }), LIMITS).errors,
    ).toEqual({});
    expect(
      validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '50400' }), LIMITS).errors,
    ).toEqual({});
  });

  it('passes a hidden geocode-derived IANA zone through validation with no error (SPEC §7.11)', () => {
    const derived = validateBirthForm(
      form({
        tz: 'America/Sao_Paulo',
        latitude: '-23.5614',
        longitude: '-46.6559',
      }),
      LIMITS,
    );
    expect(derived.errors).toEqual({});
    expect(derived.request?.birth.tz).toBe('America/Sao_Paulo');
    expect(derived.request?.birth.utc_offset_seconds).toBeUndefined();
    expect(derived.request?.birth.latitude).toBe(-23.5614);
    expect(derived.request?.birth.longitude).toBe(-46.6559);
  });

  it('validates latitude and longitude ranges', () => {
    expect(validateBirthForm(form({ latitude: '' }), LIMITS).errors.latitude).toBe(
      'input.errors.latitudeRequired',
    );
    expect(validateBirthForm(form({ latitude: 'north' }), LIMITS).errors.latitude).toBe(
      'input.errors.latitudeInvalid',
    );
    expect(validateBirthForm(form({ latitude: '90.1' }), LIMITS).errors.latitude).toBe(
      'input.errors.latitudeRange',
    );
    expect(validateBirthForm(form({ latitude: '-90' }), LIMITS).errors.latitude).toBeUndefined();
    expect(validateBirthForm(form({ longitude: 'abc' }), LIMITS).errors.longitude).toBe(
      'input.errors.longitudeInvalid',
    );
    expect(validateBirthForm(form({ longitude: '-180.5' }), LIMITS).errors.longitude).toBe(
      'input.errors.longitudeRange',
    );
    expect(
      validateBirthForm(form({ latitude: '95', longitude: '200' }), LIMITS).request,
    ).toBeNull();
  });
});

describe('withOffsetPreference', () => {
  const ianaRequest: ChartRequest = {
    birth: {
      datetime_local: '2026-11-01T01:30:00',
      tz: 'America/New_York',
      latitude: 40,
      longitude: -74,
      altitude_m: 0,
    },
    house_system: 'placidus',
  };

  it('adds offset_preference for zone-based births', () => {
    const later = withOffsetPreference(ianaRequest, 'later');
    expect(later.birth.offset_preference).toBe('later');
    expect(later.birth.tz).toBe('America/New_York');
    // does not mutate the original request
    expect(ianaRequest.birth.offset_preference).toBeUndefined();
  });

  it('does not send offset_preference for fixed-offset births (ignored by contract)', () => {
    const fixed: ChartRequest = {
      birth: {
        datetime_local: '1900-01-01T12:00:00',
        utc_offset_seconds: -11028,
        latitude: 40,
        longitude: -74,
        altitude_m: 0,
      },
    };
    const later = withOffsetPreference(fixed, 'later');
    expect(later.birth.offset_preference).toBeUndefined();
    expect(later.birth.utc_offset_seconds).toBe(-11028);
  });
});
