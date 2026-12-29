import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { mockCapabilities, mockChart, mockIngress } from './api/mocks';
import { changeLanguage } from './i18n';
import ptBR from './locales/pt-BR.json';
import type { ChartRequest } from './api/types';
import { emptyReply, installApiFetch, jsonReply } from './test/fetchStub';
import type { ApiFetchStub } from './test/fetchStub';

/**
 * Graceful degradation on the LIVE data path: the backend may be down, slow,
 * or answering with coded/contract errors. Network failures, non-JSON proxy
 * responses and missing routes must surface the friendly "backend unavailable"
 * state (never a crash or an empty wheel) with a working retry; coded API
 * errors must map to localized copy by `code`.
 */
let api: ApiFetchStub;

beforeEach(() => {
  api = installApiFetch();
});

afterEach(() => {
  void changeLanguage('en');
  vi.unstubAllGlobals();
});

describe('App degradation (backend unreachable)', () => {
  it('shows the friendly backend-unavailable state when capabilities fail, and recovers on retry', async () => {
    let failCaps = true;
    api = installApiFetch({
      capabilities: () => {
        if (failCaps) throw new TypeError('Failed to fetch');
        return jsonReply(mockCapabilities());
      },
    });
    render(<App />);

    // Both the wheel panel and the input panel explain the outage.
    const states = await screen.findAllByTestId('backend-unavailable', {}, { timeout: 2000 });
    expect(states.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('heading', { name: 'Chart wheel' })).toBeInTheDocument();
    expect(screen.getAllByText('Backend unavailable').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/can't be reached right now/).length).toBeGreaterThanOrEqual(1);
    // No chart / ingress requests are attempted without reference data.
    expect(screen.getByRole('button', { name: 'Compute chart' })).toBeDisabled();
    expect(api.callsTo('/api/chart')).toHaveLength(0);
    expect(api.callsTo('/api/ingress')).toHaveLength(0);
    // The Ingresses tab degrades too instead of hanging on "Loading…".
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Ingresses' }));
    const ingressPanel = screen.getByRole('tabpanel');
    expect(within(ingressPanel).getByTestId('backend-unavailable')).toBeInTheDocument();

    // Backend comes back → retry reloads reference data and computes the initial chart.
    failCaps = false;
    fireEvent.click(within(ingressPanel).getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('chart-wheel', {}, { timeout: 2000 });
    expect(screen.queryByTestId('backend-unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compute chart' })).toBeEnabled();
    expect(api.callsTo('/api/capabilities')).toHaveLength(2);
    expect(api.callsTo('/api/chart')).toHaveLength(1);
  });

  it('treats a non-JSON proxy 500 as backend unavailable (not an unexpected-response crash)', async () => {
    api = installApiFetch({ capabilities: () => emptyReply(500) });
    render(<App />);

    const states = await screen.findAllByTestId('backend-unavailable', {}, { timeout: 2000 });
    expect(states.length).toBeGreaterThan(0);
    expect(states[0]).toHaveTextContent('Backend unavailable');
    expect(screen.queryByText(/Unexpected server response/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compute chart' })).toBeDisabled();
  });

  it('shows a friendly ingress-unavailable state when the ingress fetch fails, and retries in place', async () => {
    let failIngress = true;
    api = installApiFetch({
      ingress: (call) => {
        if (failIngress) throw new TypeError('Failed to fetch');
        return jsonReply(mockIngress(Number(call.url.searchParams.get('year'))));
      },
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 2000 });
    await user.click(screen.getByRole('tab', { name: 'Ingresses' }));

    const panel = screen.getByRole('tabpanel');
    const state = await within(panel).findByTestId('backend-unavailable', {}, { timeout: 2000 });
    expect(state).toHaveTextContent('Backend unavailable');
    expect(within(panel).queryByTestId('ingress-row-ophiuchus')).not.toBeInTheDocument();

    failIngress = false;
    fireEvent.click(within(state).getByRole('button', { name: 'Try again' }));
    expect(
      await within(panel).findByTestId('ingress-row-ophiuchus', {}, { timeout: 2000 }),
    ).toBeInTheDocument();
    expect(within(panel).queryByTestId('backend-unavailable')).not.toBeInTheDocument();
    expect(within(panel).getAllByTestId(/^ingress-row-/)).toHaveLength(13);
  });

  it('still renders the chart with fallback glyphs when only the constellations reference fails', async () => {
    api = installApiFetch({
      constellations: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 2000 });
    expect(screen.queryByTestId('backend-unavailable')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Provenance' }));
    expect(await screen.findByText(/Boundary dataset metadata unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });
});

describe('App errors (coded API failures)', () => {
  it('maps a 400 year_out_of_range error to localized copy with server bounds and never shows raw detail', async () => {
    api = installApiFetch({
      chart: () =>
        jsonReply(
          {
            code: 'year_out_of_range',
            detail: 'Year out of supported range 1550-2649',
            supported_year_min: 1550,
            supported_year_max: 2649,
          },
          400,
        ),
    });
    render(<App />);

    const alert = await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent(
      'The resolved instant falls outside the supported years 1550–2649.',
    );
    expect(screen.queryByText(/Year out of supported range/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('backend-unavailable')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chart-wheel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compute chart' })).toBeEnabled();
  });

  it('maps a 400 timezone_unresolved error to the localized no-timezone message (SPEC §7.11 v3)', async () => {
    api = installApiFetch({
      chart: () =>
        jsonReply(
          {
            code: 'timezone_unresolved',
            detail: 'No time zone covers latitude 0, longitude -140',
          },
          400,
        ),
    });
    render(<App />);

    const alert = await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent(
      'These coordinates have no time zone. Pick a location on land or enter different coordinates.',
    );
    expect(screen.queryByText(/No time zone covers/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('backend-unavailable')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chart-wheel')).not.toBeInTheDocument();
  });

  it('maps a 400 timezone_unresolved to the localized pt-BR message (SPEC §7.11 v3)', async () => {
    api = installApiFetch({
      chart: () =>
        jsonReply(
          {
            code: 'timezone_unresolved',
            detail: 'No time zone covers latitude 0, longitude -140',
          },
          400,
        ),
    });
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    await user.click(screen.getByRole('button', { name: 'Português (Brasil)' }));
    const alert = await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent(/Estas coordenadas não têm fuso horário/);
    expect(alert).not.toHaveTextContent(/No time zone covers/);
    expect(ptBR.errors.timezone_unresolved).toBe(alert.textContent);
  });

  it('still maps a 400 invalid_timezone (old explicit share link) to its localized copy', async () => {
    api = installApiFetch({
      chart: () => jsonReply({ code: 'invalid_timezone', detail: 'Unknown zone Mars/Base' }, 400),
    });
    render(<App />);

    const alert = await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(alert).toHaveTextContent(
      'Unknown time zone. Check the IANA zone name (e.g. America/Sao_Paulo).',
    );
    expect(screen.queryByText(/Mars\/Base/)).not.toBeInTheDocument();
  });

  it('maps a non-JSON 500 with a coded internal_error body to the internal-error message', async () => {
    api = installApiFetch({
      chart: () => jsonReply({ code: 'internal_error', detail: 'Traceback: hidden' }, 500),
    });
    render(<App />);

    const alert = await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(alert).toHaveTextContent(
      'The server could not complete the computation. Please try again.',
    );
    expect(screen.queryByText(/Traceback/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('backend-unavailable')).not.toBeInTheDocument();
  });

  it('maps a 422 validation body to the generic validation message', async () => {
    api = installApiFetch({
      chart: () =>
        jsonReply(
          {
            detail: [
              {
                loc: ['body', 'birth', 'latitude'],
                msg: 'Input should be less than or equal to 90',
                type: 'less_than_equal',
                input: 91,
              },
            ],
          },
          422,
        ),
    });
    render(<App />);

    const alert = await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(alert).toHaveTextContent(
      'The server rejected some fields. Check the highlighted inputs and try again.',
    );
    expect(screen.queryByText(/less than or equal/)).not.toBeInTheDocument();
  });

  it('shows the coded ingress error (not the unavailable state) for an internal_error response', async () => {
    api = installApiFetch({
      ingress: () => jsonReply({ code: 'internal_error', detail: 'boom' }, 500),
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 2000 });
    await user.click(screen.getByRole('tab', { name: 'Ingresses' }));

    const panel = screen.getByRole('tabpanel');
    const alert = await within(panel).findByRole('alert', {}, { timeout: 2000 });
    expect(alert).toHaveTextContent('Could not load ingresses for 2026.');
    expect(alert).toHaveTextContent(
      'The server could not complete the computation. Please try again.',
    );
    expect(within(panel).queryByTestId('backend-unavailable')).not.toBeInTheDocument();
  });

  it('shows the friendly backend-unavailable panel when the chart request fails and retries the same request', async () => {
    let failChart = true;
    api = installApiFetch({
      chart: (call) => {
        if (failChart) throw new TypeError('Failed to fetch');
        return jsonReply(mockChart(call.body as ChartRequest));
      },
    });
    render(<App />);

    const states = await screen.findAllByTestId('backend-unavailable', {}, { timeout: 2000 });
    const wheelState = states[0];
    expect(wheelState).toHaveTextContent('Backend unavailable');
    expect(wheelState).toHaveTextContent(/Charts, ingress tables and reference data/);
    // The form stays usable while the backend is down.
    expect(screen.getByRole('button', { name: 'Compute chart' })).toBeEnabled();
    expect(screen.queryByTestId('chart-wheel')).not.toBeInTheDocument();

    failChart = false;
    const retry = within(wheelState as HTMLElement).getByRole('button', { name: 'Try again' });
    fireEvent.click(retry);
    await screen.findByTestId('chart-wheel', {}, { timeout: 2000 });
    await waitFor(() =>
      expect(screen.queryByTestId('backend-unavailable')).not.toBeInTheDocument(),
    );
    const chartCalls = api.callsTo('/api/chart');
    expect(chartCalls).toHaveLength(2);
    expect(chartCalls[0]?.body).toEqual(chartCalls[1]?.body);
  });
});
