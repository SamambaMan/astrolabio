import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { mockCapabilities, mockChart } from './api/mocks';
import type { ChartRequest } from './api/types';
import { DEFAULT_BIRTH_FORM_VALUES } from './lib/formDefaults';
import { browserTimeZone } from './lib/format';
import { decodeShareHash, encodeShareToken } from './lib/share';
import type { BirthFormValues } from './lib/validation';
import { installApiFetch, jsonReply, withoutChiron } from './test/fetchStub';
import type { ApiFetchStub } from './test/fetchStub';

/**
 * The app now runs on the LIVE data path (dataSource → typed client → fetch).
 * Tests stub global fetch with contract-typed fixtures and assert the request
 * shapes against backend/openapi.yaml v0.3.0.
 */
let api: ApiFetchStub;

beforeEach(() => {
  api = installApiFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
  // Share tests stub Web Share / clipboard on navigator; always restore.
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(navigator, 'share');
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
});

function mockClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
}

function mockShare(share: (data: { url: string }) => Promise<void>): void {
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
}

/** Render the app and wait for the fixture chart to finish computing. */
async function renderApp(): Promise<void> {
  render(<App />);
  await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });
}

describe('App (single screen, SPEC §7, live data path)', () => {
  it('renders header, input panel, the 13-sector wheel and the positions table', async () => {
    await renderApp();

    expect(screen.getByRole('heading', { level: 1, name: 'Astrolabio' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Birth data' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compute chart' })).toBeEnabled();

    // Frame badge shows the chart year + meta.frame
    expect(screen.getByText('Sectors for 2026 · frame ecliptic_of_date')).toBeInTheDocument();

    // Wheel: aria-label, 13 unequal sectors, Ophiuchus present and labeled
    const wheel = screen.getByTestId('chart-wheel');
    expect(wheel).toHaveAttribute('role', 'group');
    expect(wheel.getAttribute('aria-label')).toContain('13 unequal constellation sectors');
    expect(screen.getAllByTestId(/^wheel-sector-/)).toHaveLength(13);
    const ophiuchus = screen.getByTestId('wheel-sector-ophiuchus');
    expect(ophiuchus).toHaveAttribute('role', 'button');
    expect(ophiuchus).toHaveAttribute('aria-label', expect.stringContaining('Ophiuchus sector'));
    expect(within(ophiuchus).getByText('Oph')).toBeInTheDocument();
    expect(within(ophiuchus).getByText(/⛎/)).toBeInTheDocument();
    // Scorpius is the narrow graze sector
    expect(screen.getByTestId('wheel-sector-scorpius')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Scorpius sector: 6.1° wide'),
    );
    // 12 bodies + retrograde marker on Mercury, Asc/MC labels on the house ring
    expect(screen.getAllByTestId(/^wheel-body-/)).toHaveLength(12);
    expect(within(wheel).getByText('Asc')).toBeInTheDocument();
    expect(within(wheel).getByText('MC')).toBeInTheDocument();

    // Positions table = text equivalent; TRUE constellation is shown for the Moon
    const moonRow = screen.getByTestId('position-row-moon');
    expect(within(moonRow).getByText('Serpens')).toBeInTheDocument();
    expect(within(moonRow).getByText('≠ wheel sector (Ophiuchus)')).toBeInTheDocument();
    expect(within(moonRow).getByText('4.9', { exact: false })).toBeInTheDocument();
    expect(
      within(screen.getByTestId('position-row-mercury')).getByText('Retrograde'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('position-row-sun')).toHaveTextContent('Sun');
    expect(screen.getByTestId('position-row-asc')).toHaveTextContent('Ascendant · angle');
    expect(screen.getByTestId('position-row-mc')).toHaveTextContent('Midheaven · angle');

    // Live response: the Provenance demo-data notice is gone
    expect(screen.queryByTestId('demo-notice')).not.toBeInTheDocument();
  });

  it('sends contract-shaped requests over the live API (v0.3.0)', async () => {
    await renderApp();

    const capsCall = api.callsTo('/api/capabilities')[0];
    expect(capsCall?.method).toBe('GET');
    expect(capsCall?.url.search).toBe('');
    expect(capsCall?.headers).toEqual({ accept: 'application/json' });
    expect(capsCall?.rawBody).toBeUndefined();

    const constsCall = api.callsTo('/api/constellations')[0];
    expect(constsCall?.method).toBe('GET');
    expect(constsCall?.url.search).toBe('');
    expect(constsCall?.headers).toEqual({ accept: 'application/json' });

    // POST /api/chart: JSON body generated from the form values
    const chartCall = api.callsTo('/api/chart')[0];
    expect(chartCall?.method).toBe('POST');
    expect(chartCall?.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
    });
    expect(chartCall?.body).toEqual({
      birth: {
        datetime_local: '2026-11-01T01:30:00',
        tz: 'America/New_York',
        latitude: 40.7128,
        longitude: -74.006,
        altitude_m: 0,
        offset_preference: 'earlier',
      },
      house_system: 'placidus',
    });

    // GET /api/ingress: year + browser tz so ingress_local is rendered in-zone
    const ingressCalls = api.callsTo('/api/ingress');
    expect(ingressCalls.length).toBeGreaterThanOrEqual(2);
    expect(ingressCalls.map((call) => call.url.searchParams.get('year')).sort()).toEqual([
      '2025',
      '2026',
    ]);
    for (const call of ingressCalls) {
      expect(call.method).toBe('GET');
      expect(call.headers).toEqual({ accept: 'application/json' });
      expect(call.headers['content-type']).toBeUndefined();
      expect(call.url.searchParams.get('tz')).toBe(browserTimeZone());
      expect([...call.url.searchParams.keys()]).toEqual(['year', 'tz']);
    }
  });

  it('links positions rows and wheel bodies both ways (hover, focus, click)', async () => {
    await renderApp();

    const sunBody = screen.getByTestId('wheel-body-sun');
    const sunRow = screen.getByTestId('position-row-sun');
    expect(sunRow).toHaveAttribute('data-active', 'false');

    // wheel → table: hover
    fireEvent.mouseEnter(sunBody);
    expect(sunRow).toHaveAttribute('data-active', 'true');
    const tooltip = screen.getByTestId('wheel-tooltip');
    expect(tooltip).toHaveTextContent('True constellation');
    expect(tooltip).toHaveTextContent('Libra');
    fireEvent.mouseLeave(sunBody);
    expect(sunRow).toHaveAttribute('data-active', 'false');
    expect(screen.queryByTestId('wheel-tooltip')).not.toBeInTheDocument();

    // wheel → table: keyboard focus surfaces the tooltip too
    fireEvent.focus(sunBody);
    expect(sunRow).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('wheel-tooltip')).toHaveTextContent('Speed');
    fireEvent.blur(sunBody);
    expect(sunRow).toHaveAttribute('data-active', 'false');

    // table → wheel: hover and focus
    fireEvent.mouseEnter(sunRow);
    expect(sunBody).toHaveAttribute('data-active', 'true');
    fireEvent.mouseLeave(sunRow);
    expect(sunBody).toHaveAttribute('data-active', 'false');
    fireEvent.focus(sunRow);
    expect(sunBody).toHaveAttribute('data-active', 'true');
    fireEvent.blur(sunRow);
    expect(sunBody).toHaveAttribute('data-active', 'false');

    // click selects persistently
    const mercuryRow = screen.getByTestId('position-row-mercury');
    const mercuryBody = screen.getByTestId('wheel-body-mercury');
    fireEvent.click(mercuryRow);
    expect(mercuryRow).toHaveAttribute('data-selected', 'true');
    expect(mercuryBody).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('wheel-readout')).toHaveTextContent('Mercury · λ 232.00');

    // hovering another row temporarily overrides the selection highlight
    const venusRow = screen.getByTestId('position-row-venus');
    fireEvent.mouseEnter(venusRow);
    expect(screen.getByTestId('wheel-body-venus')).toHaveAttribute('data-active', 'true');
    fireEvent.mouseLeave(venusRow);
    expect(mercuryBody).toHaveAttribute('data-active', 'true');

    // clicking the wheel body toggles the selection off
    fireEvent.click(mercuryBody);
    expect(mercuryBody).toHaveAttribute('data-active', 'false');
    expect(screen.getByTestId('wheel-readout').textContent).toBe('');
  });

  it('shows a sector tooltip with span/start and the narrow-sector hint on focus', async () => {
    await renderApp();
    const scorpius = screen.getByTestId('wheel-sector-scorpius');
    fireEvent.focus(scorpius);
    const tooltip = screen.getByTestId('wheel-tooltip');
    expect(tooltip).toHaveTextContent('Scorpius');
    expect(tooltip).toHaveTextContent('Span in 2026');
    expect(tooltip).toHaveTextContent('Real constellation boundary crossing for 2026');
    expect(tooltip).toHaveTextContent('6.1°');
    expect(tooltip).toHaveTextContent('brief crossing');
    expect(tooltip.textContent ?? '').not.toContain('{{');
    fireEvent.blur(scorpius);
    expect(screen.queryByTestId('wheel-tooltip')).not.toBeInTheDocument();
  });

  it('clicking every outer-ring sector shows its description with the chart year interpolated and no raw placeholders (BUG #1)', async () => {
    await renderApp();
    const sectorEls = screen.getAllByTestId(/^wheel-sector-/);
    expect(sectorEls).toHaveLength(13);

    for (const sector of sectorEls) {
      fireEvent.click(sector);
      const tooltip = screen.getByTestId('wheel-tooltip');
      const sectorCard = within(tooltip).getByTestId('wheel-tooltip-sector');
      expect(sectorCard).toHaveTextContent('Span in 2026');
      expect(sectorCard).toHaveTextContent('Real constellation boundary crossing for 2026');
      const text = tooltip.textContent ?? '';
      expect(text).not.toContain('{{');
      expect(text).not.toContain('}}');
    }
    expect(document.body.textContent ?? '').not.toContain('{{');
  });

  it('interpolates the year bounds in the birth-year validation error (no raw placeholders)', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText('Local date & time (wall clock)'), {
      target: { value: '1500-01-01T00:00:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Compute chart' }));

    const error = await screen.findByText('The year must be between 1550 and 2649.');
    expect(error.textContent ?? '').not.toContain('{{');
    expect(document.body.textContent ?? '').not.toContain('{{');
    // The invalid wall clock never reaches the API (only the initial compute was sent).
    expect(api.callsTo('/api/chart')).toHaveLength(1);
  });

  it('shows the DST ambiguity banner and re-resolves via the one-click override', async () => {
    const user = userEvent.setup();
    await renderApp();

    const datetimeInput = screen.getByLabelText('Local date & time (wall clock)');
    expect(screen.getByLabelText('IANA time zone')).toHaveValue('America/New_York');

    // The default fixture is 2026-11-01T01:30 in America/New_York — the DST fall-back fold.
    const initialBanner = await screen.findByTestId('dst-banner', {}, { timeout: 3000 });
    expect(initialBanner).toHaveTextContent('Ambiguous local time (DST fall-back)');

    // An unambiguous wall clock clears the banner…
    fireEvent.change(datetimeInput, { target: { value: '2026-11-02T01:30:00' } });
    await user.click(screen.getByRole('button', { name: 'Compute chart' }));
    await waitFor(() => expect(screen.queryByTestId('dst-banner')).not.toBeInTheDocument(), {
      timeout: 3000,
    });

    // …and re-entering the ambiguous wall clock brings it back (earlier offset first).
    fireEvent.change(datetimeInput, { target: { value: '2026-11-01T01:30:00' } });
    await user.click(screen.getByRole('button', { name: 'Compute chart' }));
    const banner = await screen.findByTestId('dst-banner', {}, { timeout: 3000 });
    expect(banner).toHaveTextContent('Ambiguous local time (DST fall-back)');
    expect(banner).toHaveTextContent(/resolved it with the earlier offset \(UTC−04:00\)/);
    expect(banner).toHaveTextContent(/5:30:00/);

    await user.click(within(banner).getByRole('button', { name: 'Use the later offset' }));
    await waitFor(
      () => {
        expect(screen.getByTestId('dst-banner')).toHaveTextContent(
          /resolved it with the later offset \(UTC−05:00\)/,
        );
      },
      { timeout: 3000 },
    );
    const updated = screen.getByTestId('dst-banner');
    expect(updated).toHaveTextContent(/6:30:00/);
    expect(within(updated).getByRole('button', { name: 'Use the earlier offset' })).toBeEnabled();

    // The override re-posted the same birth with offset_preference: "later"
    const chartCalls = api.callsTo('/api/chart');
    expect(chartCalls).toHaveLength(4);
    const overrideBody = chartCalls.at(-1)?.body as ChartRequest;
    expect(overrideBody.birth.offset_preference).toBe('later');
    expect(overrideBody.birth.tz).toBe('America/New_York');
    expect(overrideBody.birth.utc_offset_seconds).toBeUndefined();
    expect(overrideBody.house_system).toBe('placidus');

    // The resolved birth shown in the Provenance tab reflects the override
    await user.click(screen.getByRole('tab', { name: 'Provenance' }));
    expect(screen.queryByTestId('demo-notice')).not.toBeInTheDocument();
    expect(screen.getByText('ΔT (TT − UT1)')).toBeInTheDocument();
    expect(screen.getByText(/ambiguous/)).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('{{');
  });

  it('switches language to pt-BR, localizes labels, and persists the choice', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: 'Português (Brasil)' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Calcular mapa' })).toBeInTheDocument(),
    );
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(localStorage.getItem('astrolabio.lang')).toBe('pt-BR');
    expect(screen.getByRole('tab', { name: 'Posições' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Ingressos' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Procedência' })).toBeInTheDocument();
    await waitFor(() =>
      expect(document.title).toBe('Astrolabio — mapa natal nas 13 constelações reais'),
    );
    expect(screen.getByTestId('wheel-sector-ophiuchus')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Ofiúco'),
    );
    const moonRow = screen.getByTestId('position-row-moon');
    expect(within(moonRow).getByText('Serpente')).toBeInTheDocument();

    // Print surface also follows the active language (pt-BR accents rendered)
    expect(screen.getByRole('button', { name: 'Imprimir / Salvar em PDF' })).toBeInTheDocument();
    expect(screen.getByTestId('print-footer')).toHaveTextContent(
      'Astrolabio — fronteiras reais da IAU',
    );
    expect(screen.getByTestId('print-birth-houses')).toHaveTextContent(
      'Sistema de casas: Placidus',
    );
    expect(screen.getByTestId('print-birth-utc')).toHaveTextContent('Instante UTC resolvido');
    expect(screen.getByTestId('print-footer-meta')).toHaveTextContent(/calculado em/);

    // Switch back; the persisted choice updates too.
    await user.click(screen.getByRole('button', { name: 'English' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Compute chart' })).toBeInTheDocument(),
    );
    expect(localStorage.getItem('astrolabio.lang')).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('renders ingress and provenance tabs with year-over-year deltas and response meta', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('tab', { name: 'Ingresses' }));
    const ingressPanel = screen.getByRole('tabpanel');
    const ophiuchusRow = await screen.findByTestId('ingress-row-ophiuchus', {}, { timeout: 3000 });
    expect(screen.getAllByTestId(/^ingress-row-/)).toHaveLength(13);
    expect(ophiuchusRow).toHaveTextContent('Ophiuchus');
    expect(ophiuchusRow).toHaveTextContent(/\d+d \d{2}:\d{2}:\d{2}/);
    // 2026 has a 2025 comparison available → a signed delta, not "n/a"
    expect(within(ophiuchusRow).queryByText('n/a')).not.toBeInTheDocument();
    expect(ophiuchusRow).toHaveTextContent(/[+−±]/);
    expect(within(ingressPanel).getByText(/year 2026/)).toBeInTheDocument();

    // Year picker: next year re-fetches and updates caption + input
    const yearInput = screen.getByLabelText('Year');
    expect(yearInput).toHaveValue('2026');
    await user.click(screen.getByRole('button', { name: 'Next year' }));
    await waitFor(() => expect(screen.getByLabelText('Year')).toHaveValue('2027'));
    expect(within(ingressPanel).getByText(/year 2027/)).toBeInTheDocument();

    // Out-of-range year shows the validation message (bounds from capabilities: 1550–2649)
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '9999' } });
    fireEvent.blur(screen.getByLabelText('Year'));
    expect(await screen.findByText('Enter a year between 1550 and 2649.')).toBeInTheDocument();

    // The next-year request also carried the browser zone and re-fetched the prior year
    const years = api.callsTo('/api/ingress').map((call) => call.url.searchParams.get('year'));
    expect(years).toContain('2027');
    expect(years).toContain('2026');
    expect(
      api
        .callsTo('/api/ingress')
        .every((call) => call.url.searchParams.get('tz') === browserTimeZone()),
    ).toBe(true);

    // Keyboard navigation on the tablist
    const ingressTab = screen.getByRole('tab', { name: 'Ingresses' });
    ingressTab.focus();
    fireEvent.keyDown(ingressTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Provenance' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Provenance tab (live): no demo notice; meta from every response
    const panel = screen.getByRole('tabpanel');
    expect(await within(panel).findByText('ecliptic_of_date')).toBeInTheDocument();
    expect(screen.queryByTestId('demo-notice')).not.toBeInTheDocument();
    expect(within(panel).getByText('de440_apparent')).toBeInTheDocument();
    expect(within(panel).getByText('69.2 s')).toBeInTheDocument();
    expect(within(panel).getByText('ΔT (TT − UT1)')).toBeInTheDocument();
    expect(within(panel).getByText('B1875')).toBeInTheDocument();
    expect(within(panel).getByText(/Bill Gray constbnd\.dat/)).toBeInTheDocument();
    expect(within(panel).getByText('Capabilities document')).toBeInTheDocument();
    expect(within(panel).getByText('Constellations reference')).toBeInTheDocument();
    expect(within(panel).getByText('Ingress table')).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('{{');
  });

  it('opens the About/Method modal, traps focus, and closes on Escape', async () => {
    const user = userEvent.setup();
    await renderApp();

    const trigger = screen.getByRole('button', { name: 'About & Method' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: /About Astrolabio/ });
    expect(within(dialog).getByText('What we deviate from (deliberately)')).toBeInTheDocument();
    expect(within(dialog).getByText(/Ophiuchus included/)).toBeInTheDocument();
    expect(within(dialog).getByText('How to read the wheel')).toBeInTheDocument();
    expect(within(dialog).getByText('Accuracy doctrine')).toBeInTheDocument();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(dialog.textContent ?? '').not.toContain('{{');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('validates the birth form and flags the Equal-house convention', async () => {
    await renderApp();

    const latInput = screen.getByLabelText('Latitude (°)');
    fireEvent.change(latInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Compute chart' }));
    expect(await screen.findByText('Enter a latitude.')).toBeInTheDocument();
    expect(latInput).toHaveAttribute('aria-invalid', 'true');

    // editing the field clears its error
    fireEvent.change(latInput, { target: { value: '-23.55' } });
    expect(screen.queryByText('Enter a latitude.')).not.toBeInTheDocument();

    // Fixed-offset mode validates the seconds range
    fireEvent.click(screen.getByLabelText('Fixed UTC offset'));
    const offsetInput = screen.getByLabelText('UTC offset (seconds)');
    fireEvent.change(offsetInput, { target: { value: '999999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Compute chart' }));
    expect(
      await screen.findByText(
        'The offset must be between −43200 and 50400 seconds (−12 h to +14 h).',
      ),
    ).toBeInTheDocument();

    // Equal houses carry the convention flag
    fireEvent.change(screen.getByLabelText('House system'), { target: { value: 'equal' } });
    expect(screen.getByText(/Equal houses are a convention/)).toBeInTheDocument();
  });

  it('re-posts the chart request when the house system changes', async () => {
    const user = userEvent.setup();
    await renderApp();
    expect(api.callsTo('/api/chart')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText('House system'), { target: { value: 'koch' } });
    await user.click(screen.getByRole('button', { name: 'Compute chart' }));
    await waitFor(() => expect(screen.getByText(/houses: Koch/)).toBeInTheDocument());
    const calls = api.callsTo('/api/chart');
    expect(calls).toHaveLength(2);
    expect((calls[1]?.body as ChartRequest).house_system).toBe('koch');
    expect((calls[1]?.body as ChartRequest).birth.datetime_local).toBe('2026-11-01T01:30:00');
    expect(screen.getByTestId('chart-wheel')).toBeInTheDocument();
  });

  it('shows the loading state while a slow chart compute is in flight', async () => {
    const pending: Array<() => void> = [];
    api = installApiFetch({
      chart: (call) =>
        new Promise((resolve) => {
          pending.push(() => resolve(jsonReply(mockChart(call.body as ChartRequest))));
        }),
    });
    render(<App />);

    // Capabilities resolve first, then the initial compute starts and stays pending.
    const wheelSection = screen.getByRole('heading', { name: 'Chart wheel' }).closest('section');
    expect(wheelSection).not.toBeNull();
    expect(
      await within(wheelSection as HTMLElement).findByText('Computing the chart…'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Computing…' })).toBeDisabled();
    expect(screen.queryByTestId('chart-wheel')).not.toBeInTheDocument();
    await waitFor(() => expect(pending).toHaveLength(1));
    pending[0]?.();

    await screen.findByTestId('chart-wheel', {}, { timeout: 2000 });
    expect(screen.getByRole('button', { name: 'Compute chart' })).toBeEnabled();
  });

  it('keeps the previous wheel visible (dimmed, aria-busy) during a slow recompute', async () => {
    let chartCalls = 0;
    const pending: Array<() => void> = [];
    api = installApiFetch({
      chart: (call) => {
        chartCalls += 1;
        const reply = jsonReply(mockChart(call.body as ChartRequest));
        if (chartCalls === 1) return reply;
        return new Promise((resolve) => {
          pending.push(() => resolve(reply));
        });
      },
    });
    await renderApp();

    const wheelSection = screen.getByRole('heading', { name: 'Chart wheel' }).closest('section');
    expect(wheelSection).toHaveAttribute('aria-busy', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Compute chart' }));
    expect(await screen.findByRole('button', { name: 'Computing…' })).toBeDisabled();
    expect(wheelSection).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Computing the chart…')).toBeInTheDocument();
    expect(screen.getByTestId('chart-wheel')).toBeInTheDocument();

    await waitFor(() => expect(pending).toHaveLength(1));
    pending[0]?.();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Compute chart' })).toBeEnabled(),
    );
    expect(wheelSection).toHaveAttribute('aria-busy', 'false');
  });

  it('renders the Chiron-unavailable placeholder for charts where Chiron is out of instant-level coverage', async () => {
    api = installApiFetch({
      chart: (call) => jsonReply(withoutChiron(mockChart(call.body as ChartRequest))),
    });
    await renderApp();

    // 11 bodies + Asc/MC rows; no Chiron row, explicit placeholder instead
    expect(screen.queryByTestId('position-row-chiron')).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^wheel-body-/)).toHaveLength(11);
    expect(screen.queryByTestId('wheel-body-chiron')).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^position-row-/)).toHaveLength(13);
    const placeholder = screen.getByTestId('chiron-unavailable-row');
    expect(placeholder).toHaveTextContent('Chiron — unavailable');
    expect(placeholder).toHaveTextContent('1600-01-01 00:00 → 2500-12-31 00:00 UTC');
    expect(within(placeholder).getByText(/Chiron — unavailable/)).toHaveAttribute(
      'title',
      expect.stringContaining('Chiron is outside'),
    );
  });

  it('honours the 2649 upper bound and the range-edge null duration in the ingress table', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('tab', { name: 'Ingresses' }));
    const ingressPanel = screen.getByRole('tabpanel');
    await screen.findByTestId('ingress-row-ophiuchus', {}, { timeout: 3000 });

    const yearInput = screen.getByLabelText('Year');
    fireEvent.change(yearInput, { target: { value: '2649' } });
    fireEvent.blur(yearInput);
    await waitFor(() => expect(screen.getByLabelText('Year')).toHaveValue('2649'));
    expect(within(ingressPanel).getByText(/year 2649/)).toBeInTheDocument();

    // Range edge: the final ingress's duration (next boundary beyond coverage) is null → "—"
    const sagittariusRow = await screen.findByTestId(
      'ingress-row-sagittarius',
      {},
      { timeout: 3000 },
    );
    expect(within(sagittariusRow).getByText('—')).toBeInTheDocument();
    expect(within(sagittariusRow).getByText('n/a')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next year' })).toBeDisabled();

    const years = api.callsTo('/api/ingress').map((call) => call.url.searchParams.get('year'));
    expect(years).toContain('2649');
    expect(years).toContain('2648');
    expect(years).not.toContain('2650');
  });

  it('has a keyboard-reachable Print / Save as PDF button that calls window.print() (SPEC §7.8)', async () => {
    const printSpy = vi.fn();
    vi.stubGlobal('print', printSpy);
    const user = userEvent.setup();
    await renderApp();

    const button = screen.getByRole('button', { name: 'Print / Save as PDF' });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute('data-testid', 'print-button');

    // Keyboard reachable: focus lands on it, Enter activates print
    button.focus();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(printSpy).toHaveBeenCalledTimes(1);

    await user.click(button);
    expect(printSpy).toHaveBeenCalledTimes(2);
  });

  it('renders the print-only birth header, provenance footer and panel structure for every tab state', async () => {
    const user = userEvent.setup();
    await renderApp();

    // Print-only blocks are hidden on screen and carry all §7.8 content
    const printHeader = screen.getByTestId('print-header');
    expect(printHeader).toHaveStyle({ display: 'none' });
    expect(printHeader).toHaveAttribute('data-print', 'print-only');
    expect(printHeader).toHaveTextContent('Astrolabio');
    expect(screen.getByTestId('print-birth-time')).toHaveTextContent(
      'Nov 1, 2026, 1:30 AM · America/New_York (UTC−04:00)',
    );
    expect(screen.getByTestId('print-birth-place')).toHaveTextContent(
      'Latitude +40.7128°, longitude −74.0060°',
    );
    expect(screen.getByTestId('print-birth-utc')).toHaveTextContent('Resolved UTC instant:');
    expect(screen.getByTestId('print-birth-utc')).toHaveTextContent('5:30:00');
    expect(screen.getByTestId('print-birth-houses')).toHaveTextContent('House system: Placidus');

    const printFooter = screen.getByTestId('print-footer');
    expect(printFooter).toHaveStyle({ display: 'none' });
    expect(printFooter).toHaveAttribute('data-print', 'print-only');
    expect(printFooter).toHaveTextContent('Astrolabio — real IAU boundaries');
    const footerMeta = screen.getByTestId('print-footer-meta');
    expect(footerMeta).toHaveTextContent('ecliptic_of_date');
    expect(footerMeta).toHaveTextContent('69.2 s');
    expect(footerMeta).toHaveTextContent('(TT − UT1)');
    expect(footerMeta).toHaveTextContent('de440_apparent');
    expect(footerMeta).toHaveTextContent(/computed/);

    // Interactive chrome is tagged for hide-in-print
    expect(document.querySelector('header')).toHaveAttribute('data-print', 'hide');
    expect(document.querySelector('footer')).toHaveAttribute('data-print', 'hide');
    expect(screen.getByTestId('print-button').closest('header')).toHaveAttribute(
      'data-print',
      'hide',
    );

    // All tab panels stay mounted; inactive ones are hidden; ingresses are excluded from print
    const positionsPanel = document.getElementById('tab-panel-positions');
    const ingressPanel = document.getElementById('tab-panel-ingresses');
    const provenancePanel = document.getElementById('tab-panel-provenance');
    expect(positionsPanel).not.toBeNull();
    expect(positionsPanel).not.toHaveStyle({ display: 'none' });
    expect(ingressPanel).toHaveStyle({ display: 'none' });
    expect(ingressPanel).toHaveAttribute('data-print', 'exclude');
    expect(provenancePanel).toHaveStyle({ display: 'none' });
    expect(provenancePanel).not.toHaveAttribute('data-print');

    // Switching to Provenance hides the positions panel on screen, yet the
    // positions table remains in the DOM so it always prints (forced visible).
    await user.click(screen.getByRole('tab', { name: 'Provenance' }));
    expect(screen.getByRole('tabpanel')).toBe(provenancePanel);
    expect(positionsPanel).toHaveStyle({ display: 'none' });
    expect(within(positionsPanel as HTMLElement).getAllByTestId(/^position-row-/)).toHaveLength(14);
    expect(
      within(positionsPanel as HTMLElement).getByTestId('position-row-moon'),
    ).toHaveTextContent('Serpens');

    // Tab chrome and interactive-only hints are tagged hide-in-print
    expect(screen.getByRole('tablist')).toHaveAttribute('data-print', 'hide');
    expect(
      screen.getByText('Hover, focus or select a row to highlight the body on the wheel.'),
    ).toHaveAttribute('data-print', 'hide');
  });

  it('opens with no selected sector, selects exactly one at a time, and styles all 13 sectors identically by default (BUG #2)', async () => {
    await renderApp();
    const allSectors = () => screen.getAllByTestId(/^wheel-sector-/);
    const selectedSectors = () =>
      allSectors().filter((sector) => sector.getAttribute('data-selected') === 'true');
    const sectorPathClass = (sector: HTMLElement) =>
      sector.querySelector('path')?.getAttribute('class') ?? '';
    const sectorLabelClasses = (sector: HTMLElement) =>
      Array.from(sector.querySelectorAll('text')).map((text) => text.getAttribute('class'));

    const ophiuchus = () => screen.getByTestId('wheel-sector-ophiuchus');
    const aries = () => screen.getByTestId('wheel-sector-aries');
    const taurus = () => screen.getByTestId('wheel-sector-taurus');

    // Default (resting) styling: only the two parity classes, shared by all 13 sectors.
    const DEFAULT_EVEN = 'fill-night-800/80 stroke-night-600';
    const DEFAULT_ODD = 'fill-night-850/70 stroke-night-600';
    const restingClasses = allSectors().map(sectorPathClass);
    expect(restingClasses).toHaveLength(13);
    expect(new Set(restingClasses)).toEqual(new Set([DEFAULT_EVEN, DEFAULT_ODD]));
    expect(restingClasses.every((cls) => !/gold|amber|aurora/.test(cls))).toBe(true);

    // Ophiuchus is rendered exactly like the other 12: same parity default class as
    // every other even-indexed sector (Aries, Gemini, …), same label classes, and
    // no emphasis marker anywhere in the wheel.
    expect(sectorPathClass(ophiuchus())).toBe(DEFAULT_EVEN);
    expect(sectorPathClass(ophiuchus())).toBe(sectorPathClass(aries()));
    expect(sectorLabelClasses(ophiuchus())).toEqual(sectorLabelClasses(aries()));
    expect(allSectors().some((sector) => sector.hasAttribute('data-emphasis'))).toBe(false);
    expect(document.querySelector('[data-emphasis]')).toBeNull();

    // On open: NO selection, no tooltip
    expect(selectedSectors()).toHaveLength(0);
    expect(ophiuchus()).toHaveAttribute('data-selected', 'false');
    expect(ophiuchus()).toHaveAttribute('data-active', 'false');
    expect(ophiuchus()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('wheel-tooltip')).not.toBeInTheDocument();

    // Click A → only A selected; Ophiuchus keeps the plain default class
    fireEvent.click(aries());
    expect(selectedSectors()).toEqual([aries()]);
    expect(aries()).toHaveAttribute('data-selected', 'true');
    expect(aries()).toHaveAttribute('aria-pressed', 'true');
    expect(ophiuchus()).toHaveAttribute('data-selected', 'false');
    expect(sectorPathClass(ophiuchus())).toBe(DEFAULT_EVEN);
    const selectedAriesClass = sectorPathClass(aries());
    expect(selectedAriesClass).not.toBe(DEFAULT_EVEN);
    // Selection is the only extra visual state (cyan interaction accent)
    expect(selectedAriesClass).toContain('aurora');
    expect(selectedAriesClass).not.toMatch(/gold|amber/);

    // Click B → A is cleared, only B is selected; Ophiuchus is never dragged in
    fireEvent.click(taurus());
    expect(selectedSectors()).toEqual([taurus()]);
    expect(aries()).toHaveAttribute('data-selected', 'false');
    expect(aries()).toHaveAttribute('aria-pressed', 'false');
    expect(sectorPathClass(aries())).toBe(DEFAULT_EVEN);
    expect(taurus()).toHaveAttribute('data-selected', 'true');
    expect(sectorPathClass(taurus())).not.toBe(DEFAULT_ODD);
    expect(sectorPathClass(ophiuchus())).toBe(DEFAULT_EVEN);

    // Clicking B again deselects it → zero selected
    fireEvent.click(taurus());
    expect(selectedSectors()).toHaveLength(0);
    expect(sectorPathClass(taurus())).toBe(DEFAULT_ODD);

    // Selecting Ophiuchus: it gets the same cyan selection style as any other sector
    fireEvent.click(ophiuchus());
    expect(selectedSectors()).toEqual([ophiuchus()]);
    expect(ophiuchus()).toHaveAttribute('data-selected', 'true');
    const selectedOphiuchusClass = sectorPathClass(ophiuchus());
    expect(selectedOphiuchusClass).toBe(selectedAriesClass);
    fireEvent.click(ophiuchus());
    expect(selectedSectors()).toHaveLength(0);
    expect(ophiuchus()).toHaveAttribute('data-selected', 'false');
    expect(sectorPathClass(ophiuchus())).toBe(DEFAULT_EVEN);

    // Hovering another sector while A is pinned never moves the selection (hover = transient active)
    fireEvent.click(aries());
    fireEvent.mouseEnter(taurus());
    expect(selectedSectors()).toEqual([aries()]);
    expect(taurus()).toHaveAttribute('data-selected', 'false');
    expect(taurus()).toHaveAttribute('data-active', 'true');
    expect(sectorPathClass(taurus())).toContain('aurora');
    expect(screen.getByTestId('wheel-tooltip')).toHaveTextContent('Taurus');
    fireEvent.mouseLeave(taurus());
    expect(selectedSectors()).toEqual([aries()]);
    expect(sectorPathClass(taurus())).toBe(DEFAULT_ODD);
    // Pinned sector's tooltip comes back once hover ends (tooltip behavior unchanged)
    expect(screen.getByTestId('wheel-tooltip')).toHaveTextContent('Aries');
  });

  it('share button builds the URL from current form state, syncs location.hash and copies to the clipboard (SPEC §7.10)', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    await renderApp();

    // Privacy note is always visible next to the action
    expect(
      screen.getByText('Anyone with this link can see these birth details.'),
    ).toBeInTheDocument();
    const shareButton = screen.getByRole('button', { name: 'Share chart link' });
    expect(shareButton).toBeEnabled();
    expect(shareButton).toHaveAttribute('aria-describedby', 'share-privacy');

    // Change fields first: the token must be built from the CURRENT form state
    fireEvent.change(screen.getByLabelText('House system'), { target: { value: 'koch' } });
    fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '-23.55' } });
    await user.click(shareButton);

    const feedback = await screen.findByTestId('share-feedback');
    expect(feedback).toHaveTextContent('Link copied to the clipboard.');

    const expectedToken = encodeShareToken({
      ...DEFAULT_BIRTH_FORM_VALUES,
      houseSystem: 'koch',
      latitude: '-23.55',
    }) as string;
    const expectedUrl = `${window.location.origin}${window.location.pathname}#c=${expectedToken}`;
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(expectedUrl);
    expect(window.location.hash).toBe(`#c=${expectedToken}`);
    expect(decodeShareHash(window.location.hash)).toMatchObject({
      houseSystem: 'koch',
      latitude: '-23.55',
      longitude: '-74.006',
      tzMode: 'iana',
      tz: 'America/New_York',
      datetimeLocal: '2026-11-01T01:30:00',
    });
  });

  it('prefers navigator.share on mobile and does not touch the clipboard', async () => {
    const user = userEvent.setup();
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockShare(share);
    mockClipboard(writeText);
    await renderApp();

    await user.click(screen.getByRole('button', { name: 'Share chart link' }));
    const feedback = await screen.findByTestId('share-feedback');
    expect(feedback).toHaveTextContent('Link shared.');

    const expectedToken = encodeShareToken(DEFAULT_BIRTH_FORM_VALUES) as string;
    const expectedUrl = `${window.location.origin}${window.location.pathname}#c=${expectedToken}`;
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ url: expectedUrl });
    expect(writeText).not.toHaveBeenCalled();
    expect(window.location.hash).toBe(`#c=${expectedToken}`);
  });

  it('falls back to a revealed read-only link field when clipboard and Web Share are unavailable or rejected', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('permission denied')) },
    });
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'Share chart link' }));

    const input = await screen.findByTestId('share-url-input');
    const expectedToken = encodeShareToken(DEFAULT_BIRTH_FORM_VALUES) as string;
    expect(input).toHaveValue(
      `${window.location.origin}${window.location.pathname}#c=${expectedToken}`,
    );
    expect(input).toHaveAttribute('readonly');
    expect(
      screen.getByText(/Automatic sharing is unavailable in this browser/),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe(`#c=${expectedToken}`);
  });

  it('shows the manual link field when the browser has no clipboard API at all', async () => {
    // No userEvent.setup() here on purpose: it installs its own clipboard stub.
    // jsdom itself exposes neither navigator.share nor navigator.clipboard.
    await renderApp();
    expect(typeof (navigator as Navigator & { share?: unknown }).share).toBe('undefined');
    expect(navigator.clipboard).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Share chart link' }));

    const input = await screen.findByTestId('share-url-input');
    const expectedToken = encodeShareToken(DEFAULT_BIRTH_FORM_VALUES) as string;
    expect(input).toHaveValue(
      `${window.location.origin}${window.location.pathname}#c=${expectedToken}`,
    );
    expect(window.location.hash).toBe(`#c=${expectedToken}`);
  });

  it('disables sharing while the form is incomplete and explains why', async () => {
    await renderApp();
    const shareButton = screen.getByRole('button', { name: 'Share chart link' });
    expect(shareButton).toBeEnabled();

    fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '' } });
    expect(shareButton).toBeDisabled();
    expect(
      screen.getByText('Complete the birth data to create a shareable link.'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '10' } });
    expect(shareButton).toBeEnabled();
  });

  it('hydrates the form from a #c= link (fixed-offset mode) before the first-load compute and fires the chart request', async () => {
    const sharedValues: BirthFormValues = {
      datetimeLocal: '1900-01-01T12:00:00',
      tzMode: 'offset',
      tz: '',
      offsetSeconds: '-11028',
      latitude: '-23.5505',
      longitude: '-46.6333',
      houseSystem: 'koch',
    };
    const token = encodeShareToken(sharedValues) as string;
    window.location.hash = `#c=${token}`;

    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });

    // Fields are filled from the token (fixed-offset branch). jsdom's
    // datetime-local input omits zero seconds in its displayed value; the
    // request body below still carries the full second precision.
    expect(screen.getByLabelText('Local date & time (wall clock)')).toHaveValue('1900-01-01T12:00');
    expect(screen.getByLabelText('Fixed UTC offset')).toBeChecked();
    expect(screen.getByLabelText('UTC offset (seconds)')).toHaveValue('-11028');
    expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5505');
    expect(screen.getByLabelText('Longitude (°)')).toHaveValue('-46.6333');
    expect(screen.getByLabelText('House system')).toHaveValue('koch');

    // The existing first-load effect computed the hydrated birth automatically
    const chartCalls = api.callsTo('/api/chart');
    expect(chartCalls).toHaveLength(1);
    expect(chartCalls[0]?.body).toEqual({
      birth: {
        datetime_local: '1900-01-01T12:00:00',
        utc_offset_seconds: -11028,
        latitude: -23.5505,
        longitude: -46.6333,
        altitude_m: 0,
      },
      house_system: 'koch',
    });
    // The hash stays in the address bar (single-page app; never cleared)
    expect(window.location.hash).toBe(`#c=${token}`);
  });

  it('hydrates an IANA-mode link with second precision, coordinates and house system', async () => {
    const sharedValues: BirthFormValues = {
      datetimeLocal: '2026-03-15T14:30:45',
      tzMode: 'iana',
      tz: 'Europe/Lisbon',
      offsetSeconds: '0',
      latitude: '38.7223',
      longitude: '-9.1393',
      houseSystem: 'campanus',
    };
    const token = encodeShareToken(sharedValues) as string;
    window.location.hash = `#c=${token}`;

    render(<App />);
    await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });

    expect(screen.getByLabelText('IANA time zone')).toHaveValue('Europe/Lisbon');
    expect(screen.getByLabelText('Local date & time (wall clock)')).toHaveValue(
      '2026-03-15T14:30:45',
    );
    expect(screen.getByLabelText('House system')).toHaveValue('campanus');
    expect(screen.getByLabelText('Latitude (°)')).toHaveValue('38.7223');
    expect(screen.getByLabelText('Longitude (°)')).toHaveValue('-9.1393');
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
    expect(window.location.hash).toBe(`#c=${token}`);
  });

  it('ignores an invalid #c= token and keeps the default birth behaviour (no error UI)', async () => {
    window.location.hash = '#c=this-is-not-a-valid-token';
    await renderApp();

    expect(screen.getByLabelText('Local date & time (wall clock)')).toHaveValue('2026-11-01T01:30');
    expect(screen.getByLabelText('IANA time zone')).toHaveValue(DEFAULT_BIRTH_FORM_VALUES.tz);
    expect(screen.getByLabelText('Latitude (°)')).toHaveValue(DEFAULT_BIRTH_FORM_VALUES.latitude);
    expect(screen.getByLabelText('Longitude (°)')).toHaveValue(DEFAULT_BIRTH_FORM_VALUES.longitude);
    expect(screen.getByLabelText('House system')).toHaveValue(
      DEFAULT_BIRTH_FORM_VALUES.houseSystem,
    );
    expect(api.callsTo('/api/chart')).toHaveLength(1);
    expect((api.callsTo('/api/chart')[0]?.body as ChartRequest).birth.datetime_local).toBe(
      DEFAULT_BIRTH_FORM_VALUES.datetimeLocal,
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The foreign/invalid hash is simply ignored — not cleared, no error
    expect(window.location.hash).toBe('#c=this-is-not-a-valid-token');
  });

  describe('timezone derivation from geocode pick (SPEC §7.11, amended 2026-12-29)', () => {
    function installGeocode(result: Record<string, unknown>): void {
      api = installApiFetch({
        geocode: () =>
          jsonReply({
            results: [
              {
                formatted_address: 'Av. Paulista, São Paulo - SP, Brazil',
                latitude: -23.5614,
                longitude: -46.6559,
                place_id: 'place-1',
                types: ['street_address'],
                ...result,
              },
            ],
            meta: mockCapabilities().meta,
          }),
      });
    }

    async function searchAndPick(user: ReturnType<typeof userEvent.setup>): Promise<void> {
      fireEvent.change(screen.getByLabelText('Address search (optional)'), {
        target: { value: 'Av. Paulista, Sao Paulo' },
      });
      await user.click(screen.getByRole('button', { name: 'Search' }));
      const option = await screen.findByRole('button', { name: /Av\. Paulista, São Paulo/ });
      await user.click(option);
    }

    it('replaces the tz input with a read-only badge on a pick with a zone (no override affordance)', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const user = userEvent.setup();
      await renderApp();
      const chartCallsBefore = api.callsTo('/api/chart').length;

      expect(screen.getByLabelText('IANA time zone')).toHaveValue('America/New_York');
      await searchAndPick(user);

      // Badge replaces the input in the same slot, with an accessible name.
      const badge = screen.getByTestId('derived-timezone-badge');
      expect(badge).toHaveTextContent('America/Sao_Paulo');
      expect(badge).toHaveAccessibleName('Time zone derived from location: America/Sao_Paulo');
      expect(screen.queryByLabelText('IANA time zone')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5614');
      expect(screen.getByLabelText('Longitude (°)')).toHaveValue('-46.6559');
      // Never auto-submitted: picking only fills the form.
      expect(api.callsTo('/api/chart')).toHaveLength(chartCallsBefore);

      // No override affordance anywhere: the badge is static text, not a
      // control, and its tz block contains no input/button/link/select/menu.
      expect(badge.tagName).toBe('P');
      expect(badge).not.toHaveAttribute('tabindex');
      expect(badge).not.toHaveAttribute('contenteditable');
      const badgeBlock = badge.parentElement as HTMLElement;
      expect(within(badgeBlock).queryByRole('textbox')).not.toBeInTheDocument();
      expect(within(badgeBlock).queryByRole('button')).not.toBeInTheDocument();
      expect(within(badgeBlock).queryByRole('link')).not.toBeInTheDocument();
      expect(within(badgeBlock).queryByRole('combobox')).not.toBeInTheDocument();
      expect(within(badgeBlock).queryByRole('menu')).not.toBeInTheDocument();
      expect(badgeBlock.querySelectorAll('input, button, a, select, textarea')).toHaveLength(0);
      expect(
        screen.queryByRole('button', { name: /zone|adjust|override|edit/i }),
      ).not.toBeInTheDocument();
      // No datalist of zone overrides remains mounted in the input panel.
      expect(document.getElementById('tz-suggestions')).not.toBeInTheDocument();

      // The hidden derived value still validates and reaches the chart request.
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      const lastChartCall = api.callsTo('/api/chart').at(-1);
      expect(lastChartCall?.body).toMatchObject({
        birth: { tz: 'America/Sao_Paulo', latitude: -23.5614, longitude: -46.6559 },
      });
    });

    it('shows the derived zone in the Provenance tab while badged', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const user = userEvent.setup();
      await renderApp();

      await searchAndPick(user);
      expect(screen.getByTestId('derived-timezone-badge')).toHaveTextContent('America/Sao_Paulo');
      expect(screen.queryByLabelText('IANA time zone')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      await user.click(screen.getByRole('tab', { name: 'Provenance' }));

      // Provenance displays the same form state: the derived tz reached /api/chart
      // and is reflected in the resolved-birth Zone row.
      expect(api.callsTo('/api/chart').at(-1)?.body).toMatchObject({
        birth: { tz: 'America/Sao_Paulo' },
      });
      const zoneRow = screen.getByText('Zone').closest('div');
      expect(zoneRow).toHaveTextContent('America/Sao_Paulo');
      expect(screen.getByTestId('derived-timezone-badge')).toHaveTextContent('America/Sao_Paulo');
    });

    it('shows the editable tz input when time_zone is null', async () => {
      installGeocode({ time_zone: null });
      const user = userEvent.setup();
      await renderApp();

      await searchAndPick(user);

      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      expect(screen.getByLabelText('IANA time zone')).toHaveValue('America/New_York');
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5614');
    });

    it('shows the editable tz input when time_zone is absent from the payload', async () => {
      installGeocode({});
      const user = userEvent.setup();
      await renderApp();

      await searchAndPick(user);

      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      expect(screen.getByLabelText('IANA time zone')).toHaveValue('America/New_York');
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5614');
    });

    it('shows the editable tz input when time_zone is an empty string', async () => {
      installGeocode({ time_zone: '' });
      const user = userEvent.setup();
      await renderApp();

      await searchAndPick(user);

      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      expect(screen.getByLabelText('IANA time zone')).toHaveValue('America/New_York');
    });

    it('reverts the badge to the editable input when coordinates are edited by hand after a pick', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const user = userEvent.setup();
      await renderApp();

      await searchAndPick(user);
      expect(screen.getByTestId('derived-timezone-badge')).toBeInTheDocument();
      expect(screen.queryByLabelText('IANA time zone')).not.toBeInTheDocument();

      // Manual latitude edit → stale badge would lie, so the input returns.
      fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '-23.55' } });
      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      const tzInput = screen.getByLabelText('IANA time zone');
      expect(tzInput).toHaveValue('America/Sao_Paulo');
      expect(tzInput).not.toBeDisabled();

      // Another pick re-badges; a manual longitude edit reverts again.
      await searchAndPick(user);
      expect(screen.getByTestId('derived-timezone-badge')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Longitude (°)'), { target: { value: '-46.6' } });
      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      const restored = screen.getByLabelText('IANA time zone');
      expect(restored).toHaveValue('America/Sao_Paulo');

      // The now-editable field can be changed and is used on submit.
      fireEvent.change(restored, { target: { value: 'America/Fortaleza' } });
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      const lastChartCall = api.callsTo('/api/chart').at(-1);
      expect(lastChartCall?.body).toMatchObject({
        birth: { tz: 'America/Fortaleza', latitude: -23.5614, longitude: -46.6 },
      });
    });

    it('keeps the editable tz input on manual coordinate entry (no pick state)', async () => {
      const user = userEvent.setup();
      await renderApp();

      fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '10' } });
      fireEvent.change(screen.getByLabelText('Longitude (°)'), { target: { value: '20' } });

      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      const tzInput = screen.getByLabelText('IANA time zone');
      expect(tzInput).toHaveValue('America/New_York');
      fireEvent.change(tzInput, { target: { value: 'UTC' } });
      expect(tzInput).toHaveValue('UTC');
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      expect(api.callsTo('/api/chart').at(-1)?.body).toMatchObject({
        birth: { tz: 'UTC', latitude: 10, longitude: 20 },
      });
    });

    it('keeps the offset input shown in offset mode and shows no derived badge', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const user = userEvent.setup();
      await renderApp();

      await user.click(screen.getByLabelText('Fixed UTC offset'));
      expect(screen.getByLabelText('UTC offset (seconds)')).toHaveValue('-14400');

      await searchAndPick(user);

      expect(screen.getByLabelText('Fixed UTC offset')).toBeChecked();
      expect(screen.queryByLabelText('IANA time zone')).not.toBeInTheDocument();
      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      expect(screen.getByLabelText('UTC offset (seconds)')).toHaveValue('-14400');
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5614');
      // Switching back to IANA later still shows the untouched previous zone
      await user.click(screen.getByLabelText('IANA zone (DST-aware)'));
      expect(screen.getByLabelText('IANA time zone')).toHaveValue('America/New_York');
      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
    });

    it('hides an IANA-mode badge while offset mode is active and restores it on return', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const user = userEvent.setup();
      await renderApp();

      await searchAndPick(user);
      expect(screen.getByTestId('derived-timezone-badge')).toHaveTextContent('America/Sao_Paulo');

      await user.click(screen.getByLabelText('Fixed UTC offset'));
      expect(screen.getByLabelText('UTC offset (seconds)')).toBeInTheDocument();
      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();

      await user.click(screen.getByLabelText('IANA zone (DST-aware)'));
      expect(screen.getByTestId('derived-timezone-badge')).toHaveTextContent('America/Sao_Paulo');
      expect(screen.queryByLabelText('IANA time zone')).not.toBeInTheDocument();
    });

    it('shows the editable input after share hydration, and a pick replaces it with a badge', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const sharedValues: BirthFormValues = {
        datetimeLocal: '2026-03-15T14:30:45',
        tzMode: 'iana',
        tz: 'Europe/Lisbon',
        offsetSeconds: '0',
        latitude: '38.7223',
        longitude: '-9.1393',
        houseSystem: 'campanus',
      };
      window.location.hash = `#c=${encodeShareToken(sharedValues) as string}`;
      const user = userEvent.setup();
      await renderApp();

      // Share hydration fills raw coords → no pick state → input shown.
      expect(screen.getByLabelText('IANA time zone')).toHaveValue('Europe/Lisbon');
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('38.7223');
      const chartCallsBefore = api.callsTo('/api/chart').length;

      await searchAndPick(user);

      expect(screen.queryByLabelText('IANA time zone')).not.toBeInTheDocument();
      expect(screen.getByTestId('derived-timezone-badge')).toHaveTextContent('America/Sao_Paulo');
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5614');
      // Hash stays put; no auto-compute on pick
      expect(window.location.hash).toBe(`#c=${encodeShareToken(sharedValues) as string}`);
      expect(api.callsTo('/api/chart')).toHaveLength(chartCallsBefore);

      // The picked zone reaches the next chart request from hidden form state.
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      const lastChartCall = api.callsTo('/api/chart').at(-1);
      expect(lastChartCall?.body).toMatchObject({
        birth: {
          datetime_local: '2026-03-15T14:30:45',
          tz: 'America/Sao_Paulo',
          latitude: -23.5614,
          longitude: -46.6559,
        },
        house_system: 'campanus',
      });
    });

    it('clears a submitted tz error when a pick badges (no hidden error blocks submit), but leaves it on null', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const user = userEvent.setup();
      await renderApp();

      fireEvent.change(screen.getByLabelText('IANA time zone'), { target: { value: '' } });
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      expect(
        await screen.findByText('Enter an IANA time zone name (e.g. America/Sao_Paulo).'),
      ).toBeInTheDocument();

      await searchAndPick(user);
      expect(screen.getByTestId('derived-timezone-badge')).toHaveTextContent('America/Sao_Paulo');
      expect(screen.queryByLabelText('IANA time zone')).not.toBeInTheDocument();
      expect(
        screen.queryByText('Enter an IANA time zone name (e.g. America/Sao_Paulo).'),
      ).not.toBeInTheDocument();

      // Submit succeeds with the hidden derived value — no invisible error state.
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      expect(api.callsTo('/api/chart').at(-1)?.body).toMatchObject({
        birth: { tz: 'America/Sao_Paulo' },
      });

      // Revert to the input, produce a tz error again, then pick with null:
      // the field stays visible and the error is not cleared.
      fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '-23.55' } });
      fireEvent.change(screen.getByLabelText('IANA time zone'), { target: { value: '' } });
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      expect(
        await screen.findByText('Enter an IANA time zone name (e.g. America/Sao_Paulo).'),
      ).toBeInTheDocument();

      installGeocode({ time_zone: null });
      await searchAndPick(user);
      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      expect(screen.getByLabelText('IANA time zone')).toHaveValue('');
      expect(
        screen.getByText('Enter an IANA time zone name (e.g. America/Sao_Paulo).'),
      ).toBeInTheDocument();
    });
  });
});
