/**
 * Maps normalized API failures to localized messages (SPEC §6: the frontend
 * MUST branch on `code`, never display the server's English `detail`).
 */
import type { TFunction } from 'i18next';
import type { ApiFailure } from '../api/client';

/** Failure state stored by UI hooks: a normalized API failure or an unexpected error. */
export type UiFailure = ApiFailure | 'generic';

/**
 * True when a failure means the backend could not be reached or answered
 * outside the contract (offline, dev-proxy 5xx/HTML, missing route, non-JSON
 * body). The UI then shows the friendly "backend unavailable" state instead of
 * a coded error message.
 */
export function isBackendUnavailable(failure: UiFailure): boolean {
  return failure !== 'generic' && (failure.kind === 'network' || failure.kind === 'unknown');
}

/** Localized message for a stored failure ('generic' covers non-API exceptions). */
export function failureMessageOrGeneric(failure: UiFailure, t: TFunction): string {
  return failure === 'generic' ? t('errors.generic') : failureMessage(failure, t);
}

export function failureMessage(failure: ApiFailure, t: TFunction): string {
  switch (failure.kind) {
    case 'api': {
      if (failure.code === 'year_out_of_range') {
        // Contract: supported_year_min/max accompany this code; stay defensive if omitted.
        return t('errors.year_out_of_range', {
          min: failure.supportedYearMin ?? '…',
          max: failure.supportedYearMax ?? '…',
        });
      }
      if (failure.code === 'timezone_unresolved') {
        // Contract 0.5.0: neither tz nor utc_offset_seconds was sent and no
        // IANA zone covers the coordinates (e.g. open ocean).
        return t('errors.timezone_unresolved');
      }
      return t(`errors.${failure.code}`, { defaultValue: t('errors.generic') });
    }
    case 'validation':
      return t('errors.validation');
    case 'network':
      return t('errors.network');
    case 'unknown':
      return t('errors.unknown', { status: failure.status });
  }
}
