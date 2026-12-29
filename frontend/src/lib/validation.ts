/**
 * Birth-form validation → contract-typed ChartRequest (pure, unit-tested).
 * Mirrors the contract's constraints so most mistakes never reach the server:
 * - datetime_local pattern (naive wall clock, seconds optional),
 * - calendar validity + supported year range from /api/capabilities,
 * - latitude [-90, 90], longitude [-180, 180].
 *
 * Timezone (SPEC §7.11 v3, contract 0.5.0): the form has NO timezone input.
 * Hidden `tzMode`/`tz`/`offsetSeconds` values exist only for share-link
 * hydration (payload v1 carries a tz/offset tail): a hydrated valid value is
 * sent verbatim (at most one of `tz` / `utc_offset_seconds`); when both are
 * empty/absent the request omits both keys and the backend derives the zone
 * from latitude/longitude at chart time. There are no tz/offset validation
 * errors anymore.
 * Error values are i18n keys under `input.errors.*`.
 */
import type { BirthInput, ChartRequest, HouseSystem, OffsetPreference } from '../api/types';

export type TzMode = 'iana' | 'offset';

export interface BirthFormValues {
  datetimeLocal: string;
  tzMode: TzMode;
  tz: string;
  offsetSeconds: string;
  latitude: string;
  longitude: string;
  houseSystem: HouseSystem;
}

export type BirthFormField = keyof BirthFormValues;
export type BirthFormErrors = Partial<Record<BirthFormField, string>>;

export interface BirthFormLimits {
  minYear: number;
  maxYear: number;
}

export interface BirthValidationResult {
  request: ChartRequest | null;
  errors: BirthFormErrors;
}

const DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?$/;
const DECIMAL_PATTERN = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
const INTEGER_PATTERN = /^[+-]?\d+$/;

export const OFFSET_MIN_SECONDS = -43200;
export const OFFSET_MAX_SECONDS = 50400;
export const LATITUDE_MIN = -90;
export const LATITUDE_MAX = 90;
export const LONGITUDE_MIN = -180;
export const LONGITUDE_MAX = 180;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  const table = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return table[month - 1] ?? 0;
}

/** Parse a decimal that may use a comma as decimal separator. Null if not numeric. */
export function parseDecimal(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (!DECIMAL_PATTERN.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function isValidIanaZone(tz: string): boolean {
  if (!tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Validates the wall-clock string; returns an i18n key or null. */
export function validateDateTimeLocal(
  raw: string,
  limits: BirthFormLimits,
): { key: string | null; normalized: string | null; year: number | null } {
  const value = raw.trim();
  if (!value) return { key: 'input.errors.datetimeRequired', normalized: null, year: null };
  const match = DATETIME_PATTERN.exec(value);
  if (!match) return { key: 'input.errors.datetimeInvalid', normalized: null, year: null };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return { key: 'input.errors.datetimeInvalid', normalized: null, year: null };
  }
  if (year < limits.minYear || year > limits.maxYear) {
    return { key: 'input.errors.yearRange', normalized: null, year };
  }
  const normalized =
    match[6] === undefined ? `${value.slice(0, 16)}:00` : value.slice(0, value.length);
  return { key: null, normalized, year };
}

export function validateBirthForm(
  values: BirthFormValues,
  limits: BirthFormLimits,
): BirthValidationResult {
  const errors: BirthFormErrors = {};

  const datetime = validateDateTimeLocal(values.datetimeLocal, limits);
  if (datetime.key) errors.datetimeLocal = datetime.key;

  // Hidden share-hydrated timezone state (never rendered, never editable).
  // A valid hydrated value is honored verbatim; empty/invalid hidden state is
  // omitted so the backend derives the zone from the coordinates (contract
  // 0.5.0). Only the branch selected by tzMode can ever be sent → XOR holds.
  let tzValue: string | null = null;
  let offsetValue: number | null = null;
  if (values.tzMode === 'iana') {
    const tz = values.tz.trim();
    if (tz !== '' && isValidIanaZone(tz)) tzValue = tz;
  } else {
    const raw = values.offsetSeconds.trim();
    if (INTEGER_PATTERN.test(raw)) {
      const parsed = Number(raw);
      if (parsed >= OFFSET_MIN_SECONDS && parsed <= OFFSET_MAX_SECONDS) offsetValue = parsed;
    }
  }

  let latitude: number | null = null;
  if (!values.latitude.trim()) {
    errors.latitude = 'input.errors.latitudeRequired';
  } else {
    const parsed = parseDecimal(values.latitude);
    if (parsed === null) errors.latitude = 'input.errors.latitudeInvalid';
    else if (parsed < LATITUDE_MIN || parsed > LATITUDE_MAX)
      errors.latitude = 'input.errors.latitudeRange';
    else latitude = parsed;
  }

  let longitude: number | null = null;
  if (!values.longitude.trim()) {
    errors.longitude = 'input.errors.longitudeRequired';
  } else {
    const parsed = parseDecimal(values.longitude);
    if (parsed === null) errors.longitude = 'input.errors.longitudeInvalid';
    else if (parsed < LONGITUDE_MIN || parsed > LONGITUDE_MAX)
      errors.longitude = 'input.errors.longitudeRange';
    else longitude = parsed;
  }

  if (Object.keys(errors).length > 0 || latitude === null || longitude === null) {
    return { request: null, errors };
  }

  const baseBirth = {
    datetime_local: datetime.normalized ?? values.datetimeLocal.trim(),
    latitude,
    longitude,
    altitude_m: 0,
  };
  const birth: BirthInput =
    tzValue !== null
      ? { ...baseBirth, tz: tzValue }
      : offsetValue !== null
        ? { ...baseBirth, utc_offset_seconds: offsetValue }
        : baseBirth;

  return {
    request: { birth, house_system: values.houseSystem },
    errors: {},
  };
}

/** Re-post the same birth with an explicit offset preference (DST one-click override, Q7). */
export function withOffsetPreference(
  request: ChartRequest,
  preference: OffsetPreference,
): ChartRequest {
  const birth: BirthInput = { ...request.birth };
  if (birth.utc_offset_seconds !== null && birth.utc_offset_seconds !== undefined) {
    // offset_preference is ignored for fixed offsets (contract note) — do not send it.
    return { ...request, birth };
  }
  return { ...request, birth: { ...birth, offset_preference: preference } };
}
