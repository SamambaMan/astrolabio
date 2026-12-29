/**
 * Build the birth-form values encoded into a share token from the LAST
 * SUCCESSFUL chart response (SPEC §7.10, amended 2026-12-29 with §7.11 v3).
 *
 * The form no longer holds a timezone, so the token's payload-v1 tz tail comes
 * from the chart the user is actually looking at:
 * - IANA-resolved birth (explicit hydrated tz or backend-derived) →
 *   `ResolvedBirth.tz` (tz_mode = 0 tail);
 * - fixed-offset birth (hydrated offset) → `ResolvedBirth.tz` is null and the
 *   applied `ResolvedBirth.utc_offset_seconds` becomes the tz_mode = 1 tail.
 *
 * Every other field is taken from the same response (`birth.*` +
 * `house_system`) rather than live form inputs, so the link always reproduces
 * the rendered chart — never a stale/mismatched form/response combination.
 * Returns null when there is no successful chart to share.
 */
import type { ChartResponse } from '../api/types';
import type { BirthFormValues } from './validation';

export function shareValuesFromChart(chart: ChartResponse | null): BirthFormValues | null {
  if (chart === null) return null;
  const { birth, house_system } = chart;
  const base = {
    datetimeLocal: birth.datetime_local,
    latitude: String(birth.latitude),
    longitude: String(birth.longitude),
    houseSystem: house_system,
  };
  if (birth.tz !== null) {
    return { ...base, tzMode: 'iana', tz: birth.tz, offsetSeconds: '' };
  }
  return {
    ...base,
    tzMode: 'offset',
    tz: '',
    offsetSeconds: String(birth.utc_offset_seconds),
  };
}
