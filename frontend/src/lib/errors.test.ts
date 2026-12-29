import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import i18n from '../i18n';
import { failureMessage, failureMessageOrGeneric, isBackendUnavailable } from './errors';
import type { UiFailure } from './errors';

const t = i18n.t.bind(i18n) as unknown as TFunction;

describe('failure classification', () => {
  it('classifies unreachable / out-of-contract responses as backend unavailable', () => {
    expect(isBackendUnavailable({ kind: 'network', message: 'Failed to fetch' })).toBe(true);
    expect(isBackendUnavailable({ kind: 'unknown', status: 500 })).toBe(true);
    expect(isBackendUnavailable({ kind: 'unknown', status: 404 })).toBe(true);
    expect(isBackendUnavailable({ kind: 'unknown', status: 200 })).toBe(true);
  });

  it('keeps coded API failures, validation bodies and unexpected client exceptions out of that class', () => {
    expect(
      isBackendUnavailable({
        kind: 'api',
        status: 400,
        code: 'year_out_of_range',
        detail: 'x',
      }),
    ).toBe(false);
    expect(
      isBackendUnavailable({ kind: 'api', status: 500, code: 'internal_error', detail: 'x' }),
    ).toBe(false);
    expect(isBackendUnavailable({ kind: 'validation', status: 422, issues: [] })).toBe(false);
    expect(isBackendUnavailable('generic')).toBe(false);
  });
});

describe('localized failure messages (branch on code, never show detail)', () => {
  it('maps year_out_of_range with the server-provided bounds', () => {
    const failure: UiFailure = {
      kind: 'api',
      status: 400,
      code: 'year_out_of_range',
      detail: 'Year out of supported range 1550-2649',
      supportedYearMin: 1550,
      supportedYearMax: 2649,
    };
    expect(failureMessageOrGeneric(failure, t)).toBe(
      'The resolved instant falls outside the supported years 1550–2649.',
    );
  });

  it('stays renderable when year_out_of_range arrives without bounds', () => {
    const message = failureMessageOrGeneric(
      { kind: 'api', status: 400, code: 'year_out_of_range', detail: 'x' },
      t,
    );
    expect(message).not.toContain('{{');
    expect(message).toContain('…');
  });

  it('maps coded errors by code and never echoes the English detail', () => {
    const raw = 'SECRET raw detail';
    expect(
      failureMessage({ kind: 'api', status: 400, code: 'invalid_timezone', detail: raw }, t),
    ).toBe('Unknown time zone. Check the IANA zone name (e.g. America/Sao_Paulo).');
    expect(
      failureMessage({ kind: 'api', status: 500, code: 'internal_error', detail: raw }, t),
    ).toBe('The server could not complete the computation. Please try again.');
    expect(
      failureMessage({ kind: 'api', status: 400, code: 'timezone_unresolved', detail: raw }, t),
    ).toBe(
      'These coordinates have no time zone. Pick a location on land or enter different coordinates.',
    );
    expect(
      failureMessage({ kind: 'api', status: 502, code: 'upstream_unavailable', detail: raw }, t),
    ).toBe('The address service is unavailable right now. Enter latitude and longitude manually.');
    for (const code of [
      'invalid_timezone',
      'timezone_unresolved',
      'internal_error',
      'upstream_unavailable',
    ] as const) {
      expect(failureMessage({ kind: 'api', status: 400, code, detail: raw }, t)).not.toContain(raw);
    }
  });

  it('maps validation, unknown and generic failures', () => {
    expect(failureMessageOrGeneric({ kind: 'validation', status: 422, issues: [] }, t)).toBe(
      'The server rejected some fields. Check the highlighted inputs and try again.',
    );
    expect(failureMessageOrGeneric({ kind: 'unknown', status: 503 }, t)).toBe(
      'Unexpected server response (HTTP 503).',
    );
    expect(failureMessageOrGeneric('generic', t)).toBe('Something went wrong. Please try again.');
  });

  it('exposes the friendly backend-unavailable copy in both locales', () => {
    expect(t('errors.backendUnavailableTitle')).toBe('Backend unavailable');
    expect(t('errors.backendUnavailable')).toContain('server');
    expect(t('common.retry')).toBe('Try again');
  });
});
