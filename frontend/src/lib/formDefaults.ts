/**
 * Initial birth-form values shown on first load (the app computes this chart
 * once capabilities arrive). Defined here — the shipped path does not import
 * `src/api/mocks.ts`, which is test-only since milestone 2.
 *
 * The default wall clock (2026-11-01T01:30 at New York coordinates) is the DST
 * fall-back fold, so the ambiguity banner + one-click override are exercised
 * out of the box once the backend derives the zone from the coordinates.
 *
 * Hidden timezone fields (SPEC §7.11 v3): the form has no timezone input, so
 * the defaults leave `tz`/`offsetSeconds` empty — a fresh manual entry sends
 * neither to /api/chart and the backend derives the zone from lat/lon. The
 * fields exist in the form state only so share-link hydration (payload v1)
 * can carry a tz/offset through validation to the API verbatim.
 */
import type { OffsetPreference } from '../api/types';
import type { BirthFormValues } from './validation';

export const DEFAULT_OFFSET_PREFERENCE: OffsetPreference = 'earlier';

export const DEFAULT_BIRTH_FORM_VALUES: BirthFormValues = {
  datetimeLocal: '2026-11-01T01:30:00',
  tzMode: 'iana',
  tz: '',
  offsetSeconds: '',
  latitude: '40.7128',
  longitude: '-74.006',
  houseSystem: 'placidus',
};
