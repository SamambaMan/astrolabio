import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { mockChart } from './api/mocks';
import type { ChartRequest } from './api/types';
import { changeLanguage } from './i18n';
import { DEFAULT_BIRTH_FORM_VALUES } from './lib/formDefaults';
import { SHARE_HASH_PREFIX, encodeShareHash, encodeShareToken, decodeShareHash } from './lib/share';
import type { BirthFormValues } from './lib/validation';
import { installApiFetch, jsonReply } from './test/fetchStub';
import type { ApiFetchStub } from './test/fetchStub';

/**
 * Auto share-anchor on chart generation (SPEC §7.14-14b): every successful
 * chart writes `#c=<token>` via history.replaceState (never pushState), using
 * the EXISTING frozen payload-v1 codec (lib/share.ts) + shareValuesFromChart.
 * Refresh re-hydrates the chart; the token stays in the fragment only.
 */
let api: ApiFetchStub;

function resetLocation(): void {
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
}

beforeEach(() => {
  api = installApiFetch();
  resetLocation();
});

afterEach(() => {
  void changeLanguage('en');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetLocation();
});

const DEFAULT_CHART_SHARE_VALUES: BirthFormValues = {
  ...DEFAULT_BIRTH_FORM_VALUES,
  tzMode: 'iana',
  tz: 'America/New_York',
  offsetSeconds: '',
};

describe('auto share-anchor (SPEC §7.14-14b)', () => {
  it('writes #c=<token> via replaceState after a successful compute and never pushState', async () => {
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const lengthBefore = window.history.length;

    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });

    const expectedHash = encodeShareHash(DEFAULT_CHART_SHARE_VALUES) as string;
    expect(window.location.hash).toBe(expectedHash);
    expect(window.location.hash.startsWith(SHARE_HASH_PREFIX)).toBe(true);
    expect(replaceSpy).toHaveBeenCalledWith(null, '', expectedHash);
    expect(pushSpy).not.toHaveBeenCalled();
    expect(window.history.length).toBe(lengthBefore);

    // Round-trip: decodeShareHash reproduces the birth values that produced the chart.
    expect(decodeShareHash(window.location.hash)).toEqual({
      datetimeLocal: '2026-11-01T01:30:00',
      tzMode: 'iana',
      tz: 'America/New_York',
      offsetSeconds: '0',
      latitude: '40.7128',
      longitude: '-74.006',
      houseSystem: 'placidus',
    });

    // Privacy: the token appears nowhere except location.hash — not in any
    // request URL, header or body, nor anywhere in the DOM/markup.
    const token = window.location.hash.slice(SHARE_HASH_PREFIX.length);
    expect(token.length).toBeGreaterThan(0);
    expect(window.location.search).toBe('');
    for (const call of api.calls) {
      expect(call.url.href).not.toContain(token);
      expect(JSON.stringify(call.headers)).not.toContain(token);
      expect(call.rawBody ?? '').not.toContain(token);
    }
    expect(document.documentElement.innerHTML).not.toContain(token);
  });

  it('does not write a share anchor when the chart request fails', async () => {
    api = installApiFetch({
      chart: () => jsonReply({ code: 'timezone_unresolved', detail: 'ocean' }, 400),
    });
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    render(<App />);
    await screen.findByTestId('chart-error', {}, { timeout: 2000 });

    expect(window.location.hash).toBe('');
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('keeps the last valid token when a later recompute fails (no new anchor written)', async () => {
    let failNext = false;
    api = installApiFetch({
      chart: (call) => {
        if (failNext) return jsonReply({ code: 'internal_error', detail: 'boom' }, 500);
        return jsonReply(mockChart(call.body as ChartRequest));
      },
    });
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });
    const firstHash = window.location.hash;
    expect(firstHash).toBe(encodeShareHash(DEFAULT_CHART_SHARE_VALUES));
    replaceSpy.mockClear();

    failNext = true;
    await user.click(screen.getByRole('button', { name: 'Compute chart' }));
    await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(window.location.hash).toBe(firstHash);
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('hydrates from a valid #c= anchor, recomputes, and idempotently rewrites the same token', async () => {
    const values: BirthFormValues = {
      datetimeLocal: '2026-03-15T14:30:45',
      tzMode: 'iana',
      tz: 'Europe/Lisbon',
      offsetSeconds: '0',
      latitude: '38.7223',
      longitude: '-9.1393',
      houseSystem: 'campanus',
    };
    const token = encodeShareToken(values) as string;
    const hash = `${SHARE_HASH_PREFIX}${token}`;
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${hash}`,
    );
    const lengthBefore = window.history.length;
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });
    await waitFor(() => expect(replaceSpy).toHaveBeenCalled());

    // Hydration fired the chart request with the decoded values.
    expect(api.callsTo('/api/chart')).toHaveLength(1);
    expect(api.callsTo('/api/chart')[0]?.body).toEqual({
      birth: {
        datetime_local: '2026-03-15T14:30:45',
        tz: 'Europe/Lisbon',
        latitude: 38.7223,
        longitude: -9.1393,
        altitude_m: 0,
        offset_preference: 'earlier',
      },
      house_system: 'campanus',
    });

    // Same token rewritten, replaceState only, no history growth.
    expect(window.location.hash).toBe(hash);
    expect(replaceSpy).toHaveBeenCalledWith(null, '', hash);
    expect(pushSpy).not.toHaveBeenCalled();
    expect(window.history.length).toBe(lengthBefore);
    expect(decodeShareHash(window.location.hash)).toMatchObject(values);
  });

  it('rewrites the anchor on every subsequent successful compute (new chart → new token)', async () => {
    const user = userEvent.setup();
    const pushSpy = vi.spyOn(window.history, 'pushState');
    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });
    const firstHash = window.location.hash;
    expect(decodeShareHash(firstHash)).toMatchObject({ houseSystem: 'placidus' });

    fireEvent.change(screen.getByLabelText('House system'), { target: { value: 'koch' } });
    await user.click(screen.getByRole('button', { name: 'Compute chart' }));
    await waitFor(() => expect(api.callsTo('/api/chart')).toHaveLength(2));
    await waitFor(() => expect(decodeShareHash(window.location.hash)?.houseSystem).toBe('koch'));
    expect(window.location.hash).not.toBe(firstHash);
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('replaces an invalid incoming hash with the valid token after compute', async () => {
    window.location.hash = '#c=this-is-not-a-valid-token';
    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });

    expect(window.location.hash).toBe(encodeShareHash(DEFAULT_CHART_SHARE_VALUES));
    expect(decodeShareHash(window.location.hash)).toMatchObject({
      datetimeLocal: DEFAULT_BIRTH_FORM_VALUES.datetimeLocal,
      latitude: DEFAULT_BIRTH_FORM_VALUES.latitude,
      longitude: DEFAULT_BIRTH_FORM_VALUES.longitude,
      houseSystem: DEFAULT_BIRTH_FORM_VALUES.houseSystem,
    });
  });
});
