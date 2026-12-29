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

/** Fresh manual entry: hidden timezone state empty (the form has no tz input). */
function form(overrides: Partial<BirthFormValues> = {}): BirthFormValues {
  return {
    datetimeLocal: '2026-03-15T14:30:00',
    tzMode: 'iana',
    tz: '',
    offsetSeconds: '',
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
  it('validates a fresh manual entry with no timezone anywhere and omits tz/offset keys', () => {
    const result = validateBirthForm(form(), LIMITS);
    expect(result.errors).toEqual({});
    expect(result.request).toEqual({
      birth: {
        datetime_local: '2026-03-15T14:30:00',
        latitude: -23.5505,
        longitude: -46.6333,
        altitude_m: 0,
      },
      house_system: 'placidus',
    });
    expect(result.request?.birth).not.toHaveProperty('tz');
    expect(result.request?.birth).not.toHaveProperty('utc_offset_seconds');
  });

  it('sends a hydrated IANA zone verbatim with altitude_m defaulted (share link)', () => {
    const result = validateBirthForm(form({ tz: 'America/Sao_Paulo' }), LIMITS);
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
    expect(result.request?.birth).not.toHaveProperty('utc_offset_seconds');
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

  it('sends at most one of tz / utc_offset_seconds (hydrated XOR)', () => {
    const offset = validateBirthForm(
      form({ tzMode: 'offset', offsetSeconds: '-11028', tz: 'America/Sao_Paulo' }),
      LIMITS,
    );
    expect(offset.errors).toEqual({});
    expect(offset.request?.birth.utc_offset_seconds).toBe(-11028);
    expect(offset.request?.birth.tz).toBeUndefined();

    const iana = validateBirthForm(
      form({ tzMode: 'iana', tz: 'America/Sao_Paulo', offsetSeconds: '-11028' }),
      LIMITS,
    );
    expect(iana.errors).toEqual({});
    expect(iana.request?.birth.tz).toBe('America/Sao_Paulo');
    expect(iana.request?.birth.utc_offset_seconds).toBeUndefined();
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

  it('drops all tz/offset requirements: empty or invalid hidden values never error', () => {
    expect(validateBirthForm(form({ tz: '' }), LIMITS).errors).toEqual({});
    expect(validateBirthForm(form({ tz: 'Not/AZone' }), LIMITS).errors).toEqual({});
    expect(validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '' }), LIMITS).errors).toEqual(
      {},
    );
    expect(
      validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '1.5' }), LIMITS).errors,
    ).toEqual({});
    expect(
      validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '50401' }), LIMITS).errors,
    ).toEqual({});

    // Invalid hidden values are omitted so the backend derives from coords.
    const badTz = validateBirthForm(form({ tz: 'Not/AZone' }), LIMITS);
    expect(badTz.request?.birth).not.toHaveProperty('tz');
    expect(badTz.request?.birth).not.toHaveProperty('utc_offset_seconds');
    const badOffset = validateBirthForm(form({ tzMode: 'offset', offsetSeconds: '50401' }), LIMITS);
    expect(badOffset.request?.birth).not.toHaveProperty('utc_offset_seconds');
    expect(badOffset.request?.birth).not.toHaveProperty('tz');
  });

  it('accepts hydrated offset boundaries and an offset-mode share payload', () => {
    for (const seconds of ['-43200', '50400', '-11028']) {
      const result = validateBirthForm(form({ tzMode: 'offset', offsetSeconds: seconds }), LIMITS);
      expect(result.errors).toEqual({});
      expect(result.request?.birth.utc_offset_seconds).toBe(Number(seconds));
      expect(result.request?.birth.tz).toBeUndefined();
    }
  });

  it('passes a hydrated IANA zone through validation with no error (SPEC §7.11 v3)', () => {
    const hydrated = validateBirthForm(
      form({
        tz: 'America/Sao_Paulo',
        latitude: '-23.5614',
        longitude: '-46.6559',
      }),
      LIMITS,
    );
    expect(hydrated.errors).toEqual({});
    expect(hydrated.request?.birth.tz).toBe('America/Sao_Paulo');
    expect(hydrated.request?.birth.utc_offset_seconds).toBeUndefined();
    expect(hydrated.request?.birth.latitude).toBe(-23.5614);
    expect(hydrated.request?.birth.longitude).toBe(-46.6559);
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

  it('adds offset_preference for derived-zone births (neither tz nor offset sent)', () => {
    const derived: ChartRequest = {
      birth: {
        datetime_local: '2026-11-01T01:30:00',
        latitude: 40.7128,
        longitude: -74.006,
        altitude_m: 0,
      },
      house_system: 'placidus',
    };
    const later = withOffsetPreference(derived, 'later');
    expect(later.birth.offset_preference).toBe('later');
    expect(later.birth).not.toHaveProperty('tz');
    expect(later.birth).not.toHaveProperty('utc_offset_seconds');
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
