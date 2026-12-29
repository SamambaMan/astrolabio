/**
 * Initial birth-form values shown on first load (the app computes this chart
 * once capabilities arrive). Defined here — the shipped path does not import
 * `src/api/mocks.ts`, which is test-only since milestone 2.
 *
 * The default wall clock (2026-11-01T01:30 in America/New_York) is the DST
 * fall-back fold, so the ambiguity banner + one-click override are exercised
 * out of the box; the test fixtures in `src/api/mocks.ts` mirror these values.
 */
import type { OffsetPreference } from '../api/types';
import type { BirthFormValues } from './validation';

export const DEFAULT_OFFSET_PREFERENCE: OffsetPreference = 'earlier';

export const DEFAULT_BIRTH_FORM_VALUES: BirthFormValues = {
  datetimeLocal: '2026-11-01T01:30:00',
  tzMode: 'iana',
  tz: 'America/New_York',
  offsetSeconds: '-14400',
  latitude: '40.7128',
  longitude: '-74.006',
  houseSystem: 'placidus',
};
