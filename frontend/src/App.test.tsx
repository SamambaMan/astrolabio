import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { mockCapabilities, mockChart } from './api/mocks';
import type { ChartRequest } from './api/types';
import { changeLanguage } from './i18n';
import { DEFAULT_BIRTH_FORM_VALUES } from './lib/formDefaults';
import { browserTimeZone } from './lib/format';
import { decodeShareHash, encodeShareToken } from './lib/share';
import type { BirthFormValues } from './lib/validation';
import en from './locales/en.json';
import ptBR from './locales/pt-BR.json';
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
  void changeLanguage('en');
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

/** Default mock chart response → share payload values (derived NY zone). */
const DEFAULT_CHART_SHARE_VALUES: BirthFormValues = {
  ...DEFAULT_BIRTH_FORM_VALUES,
  tzMode: 'iana',
  tz: 'America/New_York',
  offsetSeconds: '',
};

function shareHash(values: BirthFormValues): string {
  return `#c=${encodeShareToken(values) as string}`;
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

  it('sends contract-shaped requests over the live API (v0.5.0)', async () => {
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
        latitude: 40.7128,
        longitude: -74.006,
        altitude_m: 0,
        offset_preference: 'earlier',
      },
      house_system: 'placidus',
    });
    // Fresh entry: no timezone in the form and none sent — backend derives it.
    const firstBirth = (chartCall?.body as ChartRequest).birth;
    expect(firstBirth).not.toHaveProperty('tz');
    expect(firstBirth).not.toHaveProperty('utc_offset_seconds');

    // GET /api/ingress: year + browser tz so ingress_local is rendered in-zone
    const ingressCalls = api.callsTo('/api/ingress');
    expect(ingressCalls.length).toBeGreaterThanOrEqual(2);
    // Chart year pair (2025/2026) plus the current calendar-year pair — computed
    // from the wall clock so the test does not break at a year rollover.
    const calendarYear = new Date().getFullYear();
    const requestedYears = new Set(ingressCalls.map((call) => call.url.searchParams.get('year')));
    expect(requestedYears).toEqual(
      new Set(['2025', '2026', String(calendarYear - 1), String(calendarYear)]),
    );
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

    // The default fixture is 2026-11-01T01:30 at New York coordinates — the
    // DST fall-back fold once the backend derives America/New_York from lat/lon.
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
    expect(overrideBody.birth).not.toHaveProperty('tz');
    expect(overrideBody.birth).not.toHaveProperty('utc_offset_seconds');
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

  it('renders the footer feedback link to GitHub Issues in both languages (SPEC §7.1 element 7)', async () => {
    const user = userEvent.setup();
    await renderApp();

    const footer = document.querySelector('footer');
    expect(footer).toHaveAttribute('data-print', 'hide');
    expect(footer).toHaveTextContent(
      'Mercury retrograde is not an excuse. Found a bug or have a suggestion? Open an issue.',
    );
    // Post-mount persistence of the pitch (SPEC §7.13): rendered in both locales.
    expect(footer).toHaveTextContent(en.about.intro);
    const openIssue = within(footer as HTMLElement).getByRole('link', { name: 'Open an issue' });
    expect(openIssue).toHaveAttribute('href', 'https://github.com/SamambaMan/astrolabio/issues');
    expect(openIssue).toHaveAttribute('target', '_blank');
    expect(openIssue).toHaveAttribute('rel', 'noopener noreferrer');

    await user.click(screen.getByRole('button', { name: 'Português (Brasil)' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Calcular mapa' })).toBeInTheDocument(),
    );
    expect(footer).toHaveTextContent(
      'Mercúrio retrógrado não é desculpa. Achou um bug ou tem uma sugestão? Abra uma issue.',
    );
    expect(footer).toHaveTextContent(ptBR.about.intro);
    const abrirIssue = within(footer as HTMLElement).getByRole('link', { name: 'Abra uma issue' });
    expect(abrirIssue).toHaveAttribute('href', 'https://github.com/SamambaMan/astrolabio/issues');
    expect(abrirIssue).toHaveAttribute('target', '_blank');
    expect(abrirIssue).toHaveAttribute('rel', 'noopener noreferrer');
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

    // There is no timezone input to validate anymore (SPEC §7.11 v3).
    expect(screen.queryByLabelText(/IANA time zone/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/UTC offset/i)).not.toBeInTheDocument();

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

  it('share button builds the URL from the last successful chart response, syncs location.hash and copies (SPEC §7.10 amended)', async () => {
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

    // Editing the form WITHOUT recomputing must not change the token: it still
    // reflects the last successful chart (link agrees with the rendered chart).
    fireEvent.change(screen.getByLabelText('House system'), { target: { value: 'koch' } });
    fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '-23.55' } });
    fireEvent.change(screen.getByLabelText('Longitude (°)'), { target: { value: '-46.63' } });
    await user.click(shareButton);

    const feedback = await screen.findByTestId('share-feedback');
    expect(feedback).toHaveTextContent('Link copied to the clipboard.');

    const firstToken = encodeShareToken(DEFAULT_CHART_SHARE_VALUES) as string;
    const firstUrl = `${window.location.origin}${window.location.pathname}#c=${firstToken}`;
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(firstUrl);
    expect(window.location.hash).toBe(`#c=${firstToken}`);
    expect(decodeShareHash(window.location.hash)).toMatchObject({
      houseSystem: 'placidus',
      latitude: '40.7128',
      longitude: '-74.006',
      tzMode: 'iana',
      tz: 'America/New_York',
      datetimeLocal: '2026-11-01T01:30:00',
    });

    // After recomputing, the token follows the new successful response —
    // including the zone the backend derived from the new coordinates.
    await user.click(screen.getByRole('button', { name: 'Compute chart' }));
    await waitFor(() => expect(api.callsTo('/api/chart')).toHaveLength(2));
    await screen.findByText(/houses: Koch/);
    await user.click(shareButton);

    const secondToken = encodeShareToken({
      datetimeLocal: '2026-11-01T01:30:00',
      tzMode: 'iana',
      tz: 'America/Sao_Paulo',
      offsetSeconds: '',
      latitude: '-23.55',
      longitude: '-46.63',
      houseSystem: 'koch',
    }) as string;
    const secondUrl = `${window.location.origin}${window.location.pathname}#c=${secondToken}`;
    expect(writeText).toHaveBeenLastCalledWith(secondUrl);
    expect(window.location.hash).toBe(`#c=${secondToken}`);
    expect(decodeShareHash(window.location.hash)).toMatchObject({
      houseSystem: 'koch',
      latitude: '-23.55',
      longitude: '-46.63',
      tzMode: 'iana',
      tz: 'America/Sao_Paulo',
    });
  });

  it('builds the share token from the response ResolvedBirth.tz, not from hidden form state', async () => {
    api = installApiFetch({
      chart: (call) => {
        const base = mockChart(call.body as ChartRequest);
        return jsonReply({ ...base, birth: { ...base.birth, tz: 'Asia/Tokyo' } });
      },
    });
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    await renderApp();

    // Fresh form has no hidden tz at all; the response resolved zone wins.
    await user.click(screen.getByRole('button', { name: 'Share chart link' }));
    await screen.findByTestId('share-feedback');
    const decoded = decodeShareHash(window.location.hash);
    expect(decoded).toMatchObject({ tzMode: 'iana', tz: 'Asia/Tokyo' });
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

    const expectedToken = encodeShareToken(DEFAULT_CHART_SHARE_VALUES) as string;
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
    const expectedToken = encodeShareToken(DEFAULT_CHART_SHARE_VALUES) as string;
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
    const expectedToken = encodeShareToken(DEFAULT_CHART_SHARE_VALUES) as string;
    expect(input).toHaveValue(
      `${window.location.origin}${window.location.pathname}#c=${expectedToken}`,
    );
    expect(window.location.hash).toBe(`#c=${expectedToken}`);
  });

  it('disables sharing until the first chart compute succeeds, then enables it', async () => {
    const pending: Array<() => void> = [];
    api = installApiFetch({
      chart: (call) =>
        new Promise((resolve) => {
          pending.push(() => resolve(jsonReply(mockChart(call.body as ChartRequest))));
        }),
    });
    render(<App />);
    const shareButton = screen.getByRole('button', { name: 'Share chart link' });

    await waitFor(() => expect(pending).toHaveLength(1));
    expect(shareButton).toBeDisabled();
    expect(
      screen.getByText('Complete the birth data to create a shareable link.'),
    ).toBeInTheDocument();

    pending[0]?.();
    await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });
    expect(shareButton).toBeEnabled();
    expect(
      screen.queryByText('Complete the birth data to create a shareable link.'),
    ).not.toBeInTheDocument();
  });

  it('disables sharing after a failed compute (there is no chart to share)', async () => {
    api = installApiFetch({
      chart: () => jsonReply({ code: 'timezone_unresolved', detail: 'ocean' }, 400),
    });
    render(<App />);

    await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(screen.getByRole('button', { name: 'Share chart link' })).toBeDisabled();
    expect(
      screen.getByText('Complete the birth data to create a shareable link.'),
    ).toBeInTheDocument();
  });

  it('disables sharing after a failure that follows a successful chart, then re-enables on recompute with the new response zone', async () => {
    let failNext = false;
    api = installApiFetch({
      chart: (call) => {
        if (failNext) {
          return jsonReply({ code: 'timezone_unresolved', detail: 'ocean' }, 400);
        }
        const base = mockChart(call.body as ChartRequest);
        return jsonReply({ ...base, birth: { ...base.birth, tz: 'Asia/Tokyo' } });
      },
    });
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    await renderApp();

    const shareButton = screen.getByRole('button', { name: 'Share chart link' });
    expect(shareButton).toBeEnabled();

    // A computed chart is lost on a failed recompute → no chart to share.
    failNext = true;
    await user.click(screen.getByRole('button', { name: 'Compute chart' }));
    await screen.findByTestId('chart-error', {}, { timeout: 2000 });
    expect(shareButton).toBeDisabled();
    expect(
      screen.getByText('Complete the birth data to create a shareable link.'),
    ).toBeInTheDocument();

    // Successful recompute restores sharing and the token decodes to the
    // response's resolved zone (Asia/Tokyo), not to hidden form state.
    failNext = false;
    await user.click(screen.getByRole('button', { name: 'Compute chart' }));
    await waitFor(() => expect(shareButton).toBeEnabled());
    expect(
      screen.queryByText('Complete the birth data to create a shareable link.'),
    ).not.toBeInTheDocument();
    await user.click(shareButton);
    await screen.findByTestId('share-feedback');
    expect(decodeShareHash(window.location.hash)).toMatchObject({
      tzMode: 'iana',
      tz: 'Asia/Tokyo',
      latitude: '40.7128',
      longitude: '-74.006',
      houseSystem: 'placidus',
    });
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
    // The offset is hidden state only — nothing rendered in the form.
    expect(screen.queryByLabelText(/UTC offset/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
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

    // Sharing the offset-mode chart round-trips the response's resolved offset
    // (ResolvedBirth.tz is null + utc_offset_seconds = -11028 → tz_mode=1 tail).
    fireEvent.click(screen.getByRole('button', { name: 'Share chart link' }));
    expect(window.location.hash).toBe(`#c=${token}`);
    expect(decodeShareHash(window.location.hash)).toMatchObject({
      tzMode: 'offset',
      tz: '',
      offsetSeconds: '-11028',
      houseSystem: 'koch',
    });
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

    // Hydrated tz is hidden: never rendered, never editable.
    expect(screen.queryByLabelText(/IANA time zone/i)).not.toBeInTheDocument();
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

    // Sharing re-encodes the response's ResolvedBirth.tz (Europe/Lisbon).
    fireEvent.click(screen.getByRole('button', { name: 'Share chart link' }));
    expect(window.location.hash).toBe(`#c=${token}`);
    expect(decodeShareHash(window.location.hash)).toMatchObject({
      tzMode: 'iana',
      tz: 'Europe/Lisbon',
      houseSystem: 'campanus',
    });
  });

  it('ignores an invalid #c= token and keeps the default birth behaviour (no error UI)', async () => {
    window.location.hash = '#c=this-is-not-a-valid-token';
    await renderApp();

    expect(screen.getByLabelText('Local date & time (wall clock)')).toHaveValue('2026-11-01T01:30');
    expect(screen.queryByLabelText(/IANA time zone/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Latitude (°)')).toHaveValue(DEFAULT_BIRTH_FORM_VALUES.latitude);
    expect(screen.getByLabelText('Longitude (°)')).toHaveValue(DEFAULT_BIRTH_FORM_VALUES.longitude);
    expect(screen.getByLabelText('House system')).toHaveValue(
      DEFAULT_BIRTH_FORM_VALUES.houseSystem,
    );
    expect(api.callsTo('/api/chart')).toHaveLength(1);
    const defaultBirth = (api.callsTo('/api/chart')[0]?.body as ChartRequest).birth;
    expect(defaultBirth.datetime_local).toBe(DEFAULT_BIRTH_FORM_VALUES.datetimeLocal);
    expect(defaultBirth).not.toHaveProperty('tz');
    expect(defaultBirth).not.toHaveProperty('utc_offset_seconds');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The foreign/invalid hash is ignored for hydration (no error). After the
    // successful compute, the auto share-anchor replaces it with the valid
    // token for the chart that was actually computed (§7.14-14b).
    expect(window.location.hash).not.toBe('#c=this-is-not-a-valid-token');
    expect(decodeShareHash(window.location.hash)).toMatchObject({
      datetimeLocal: DEFAULT_BIRTH_FORM_VALUES.datetimeLocal,
      latitude: DEFAULT_BIRTH_FORM_VALUES.latitude,
      longitude: DEFAULT_BIRTH_FORM_VALUES.longitude,
      houseSystem: DEFAULT_BIRTH_FORM_VALUES.houseSystem,
    });
  });

  describe('timezone block removed from the form (SPEC §7.11 v3, contract 0.5.0)', () => {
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

    function expectNoTimezoneControls(): void {
      const form = screen
        .getByRole('button', { name: /Compute chart|Calcular mapa/ })
        .closest('form');
      expect(form).not.toBeNull();
      const scope = form as HTMLElement;

      for (const name of [
        /IANA time zone/i,
        /time zone input/i,
        /IANA zone/i,
        /time zone derived/i,
        /UTC offset/i,
        /Fixed UTC offset/i,
        /offset \(seconds\)/i,
        /fuso horário/i,
        /deslocamento UTC/i,
      ]) {
        expect(screen.queryByLabelText(name), String(name)).not.toBeInTheDocument();
        expect(
          within(scope).queryByRole('textbox', { name }),
          String(name),
        ).not.toBeInTheDocument();
        expect(
          within(scope).queryByRole('combobox', { name }),
          String(name),
        ).not.toBeInTheDocument();
        expect(
          within(scope).queryByRole('spinbutton', { name }),
          String(name),
        ).not.toBeInTheDocument();
      }
      // No control named after any removed timezone field, no tz-mode radio,
      // no badge/testid, no suggestions datalist, no legacy copy in the form.
      expect(
        scope.querySelector('[name="tz-mode"], [name="tz"], [name="offsetSeconds"]'),
      ).toBeNull();
      expect(scope.querySelector('[aria-label*="time zone" i], [aria-label*="fuso" i]')).toBeNull();
      expect(scope.querySelector('[placeholder*="America/" i]')).toBeNull();
      expect(screen.queryByTestId('derived-timezone-badge')).not.toBeInTheDocument();
      expect(within(scope).queryByRole('radio')).not.toBeInTheDocument();
      expect(document.getElementById('birth-tz')).toBeNull();
      expect(document.getElementById('birth-offsetSeconds')).toBeNull();
      expect(document.getElementById('tz-suggestions')).toBeNull();
      expect(document.querySelector('input[name="tz-mode"]')).toBeNull();
      expect(document.querySelector('datalist')).toBeNull();
      expect(scope.textContent ?? '').not.toMatch(
        /IANA time zone|Time zone derived from location|UTC offset \(seconds\)/i,
      );
    }

    it('renders no timezone input, selector or badge anywhere in the form (both locales)', async () => {
      await renderApp();
      expectNoTimezoneControls();
      // The labels/ids of all remaining form controls are the only ones present.
      expect(screen.getByLabelText('Local date & time (wall clock)')).toBeInTheDocument();
      expect(screen.getByLabelText('Address search (optional)')).toBeInTheDocument();
      expect(screen.getByLabelText('Latitude (°)')).toBeInTheDocument();
      expect(screen.getByLabelText('Longitude (°)')).toBeInTheDocument();
      expect(screen.getByLabelText('House system')).toBeInTheDocument();

      // The invariant holds in the other locale too (no translated tz badge/label).
      await userEvent.setup().click(screen.getByRole('button', { name: 'Português (Brasil)' }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Calcular mapa' })).toBeInTheDocument(),
      );
      expectNoTimezoneControls();
      await userEvent.setup().click(screen.getByRole('button', { name: 'English' }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Compute chart' })).toBeInTheDocument(),
      );
    });

    it('places the address search first with lat/lon fields directly below it (SPEC §7.1)', async () => {
      await renderApp();
      const datetime = screen.getByLabelText('Local date & time (wall clock)');
      const address = screen.getByLabelText('Address search (optional)');
      const latitude = screen.getByLabelText('Latitude (°)');
      const longitude = screen.getByLabelText('Longitude (°)');
      const houseSystem = screen.getByLabelText('House system');
      const follows = (first: Element, second: Element): boolean =>
        Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

      expect(follows(datetime, address)).toBe(true);
      expect(follows(address, latitude)).toBe(true);
      expect(follows(latitude, longitude)).toBe(true);
      expect(follows(longitude, houseSystem)).toBe(true);
    });

    it('validates a fresh manual entry (no timezone anywhere) and posts without tz keys', async () => {
      const user = userEvent.setup();
      await renderApp();

      const firstBirth = (api.callsTo('/api/chart')[0]?.body as ChartRequest).birth;
      expect(firstBirth).not.toHaveProperty('tz');
      expect(firstBirth).not.toHaveProperty('utc_offset_seconds');

      fireEvent.change(screen.getByLabelText('Local date & time (wall clock)'), {
        target: { value: '1999-05-05T10:00:00' },
      });
      fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '-23.55' } });
      fireEvent.change(screen.getByLabelText('Longitude (°)'), { target: { value: '-46.63' } });
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));

      await waitFor(() => expect(api.callsTo('/api/chart')).toHaveLength(2));
      const secondBirth = (api.callsTo('/api/chart')[1]?.body as ChartRequest).birth;
      expect(secondBirth.datetime_local).toBe('1999-05-05T10:00:00');
      expect(secondBirth.latitude).toBe(-23.55);
      expect(secondBirth.longitude).toBe(-46.63);
      expect(secondBirth).not.toHaveProperty('tz');
      expect(secondBirth).not.toHaveProperty('utc_offset_seconds');
      // No tz validation error is rendered (validation dropped tz requirements).
      const form = screen.getByRole('button', { name: 'Compute chart' }).closest('form');
      expect(form?.querySelectorAll('[role="alert"]')).toHaveLength(0);
    });

    it('geocode pick fills coordinates only, ignores time_zone, and posts without tz keys', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const user = userEvent.setup();
      await renderApp();
      const chartCallsBefore = api.callsTo('/api/chart').length;

      await searchAndPick(user);

      expectNoTimezoneControls();
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5614');
      expect(screen.getByLabelText('Longitude (°)')).toHaveValue('-46.6559');
      // Never auto-submitted: picking only fills the form.
      expect(api.callsTo('/api/chart')).toHaveLength(chartCallsBefore);

      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      await waitFor(() => expect(api.callsTo('/api/chart')).toHaveLength(chartCallsBefore + 1));
      const lastBirth = (api.callsTo('/api/chart').at(-1)?.body as ChartRequest).birth;
      expect(lastBirth).toMatchObject({ latitude: -23.5614, longitude: -46.6559 });
      expect(lastBirth).not.toHaveProperty('tz');
      expect(lastBirth).not.toHaveProperty('utc_offset_seconds');
    });

    it('geocode pick with time_zone null still works and never shows a timezone control', async () => {
      installGeocode({ time_zone: null });
      const user = userEvent.setup();
      await renderApp();

      await searchAndPick(user);

      expectNoTimezoneControls();
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5614');
    });

    it('keeps sending a hydrated share-link tz verbatim even after a manual coordinate edit', async () => {
      const sharedValues: BirthFormValues = {
        datetimeLocal: '2026-03-15T14:30:45',
        tzMode: 'iana',
        tz: 'Europe/Lisbon',
        offsetSeconds: '0',
        latitude: '38.7223',
        longitude: '-9.1393',
        houseSystem: 'campanus',
      };
      window.location.hash = shareHash(sharedValues);
      const user = userEvent.setup();
      await renderApp();
      expectNoTimezoneControls();

      // First-load compute carried the hydrated tz verbatim.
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

      // Editing the coordinates after hydration keeps the hydrated tz — it is
      // still the user's explicit choice from the link.
      fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '-23.55' } });
      fireEvent.change(screen.getByLabelText('Longitude (°)'), { target: { value: '-46.63' } });
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      await waitFor(() => expect(api.callsTo('/api/chart')).toHaveLength(2));
      const secondBirth = (api.callsTo('/api/chart')[1]?.body as ChartRequest).birth;
      expect(secondBirth).toMatchObject({
        tz: 'Europe/Lisbon',
        latitude: -23.55,
        longitude: -46.63,
      });
      expect(secondBirth).not.toHaveProperty('utc_offset_seconds');
    });

    it('keeps sending a hydrated offset-mode share payload verbatim (utc_offset_seconds)', async () => {
      const sharedValues: BirthFormValues = {
        datetimeLocal: '1900-01-01T12:00:00',
        tzMode: 'offset',
        tz: '',
        offsetSeconds: '-11028',
        latitude: '-23.5505',
        longitude: '-46.6333',
        houseSystem: 'koch',
      };
      window.location.hash = shareHash(sharedValues);
      await renderApp();
      expectNoTimezoneControls();

      const calls = api.callsTo('/api/chart');
      expect(calls).toHaveLength(1);
      expect(calls[0]?.body).toEqual({
        birth: {
          datetime_local: '1900-01-01T12:00:00',
          utc_offset_seconds: -11028,
          latitude: -23.5505,
          longitude: -46.6333,
          altitude_m: 0,
        },
        house_system: 'koch',
      });
    });

    it('keeps sending a hydrated offset verbatim after coordinate edits and a geocode pick', async () => {
      installGeocode({ time_zone: 'America/Sao_Paulo' });
      const sharedValues: BirthFormValues = {
        datetimeLocal: '1900-01-01T12:00:00',
        tzMode: 'offset',
        tz: '',
        offsetSeconds: '-11028',
        latitude: '-23.5505',
        longitude: '-46.6333',
        houseSystem: 'koch',
      };
      window.location.hash = shareHash(sharedValues);
      const user = userEvent.setup();
      await renderApp();
      expectNoTimezoneControls();
      expect((api.callsTo('/api/chart')[0]?.body as ChartRequest).birth).toEqual({
        datetime_local: '1900-01-01T12:00:00',
        utc_offset_seconds: -11028,
        latitude: -23.5505,
        longitude: -46.6333,
        altitude_m: 0,
      });

      // Manual coordinate edit preserves the hidden hydrated offset.
      fireEvent.change(screen.getByLabelText('Latitude (°)'), { target: { value: '-23.1' } });
      fireEvent.change(screen.getByLabelText('Longitude (°)'), { target: { value: '-46.2' } });
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      await waitFor(() => expect(api.callsTo('/api/chart')).toHaveLength(2));
      expect((api.callsTo('/api/chart')[1]?.body as ChartRequest).birth).toMatchObject({
        utc_offset_seconds: -11028,
        latitude: -23.1,
        longitude: -46.2,
      });
      expect((api.callsTo('/api/chart')[1]?.body as ChartRequest).birth).not.toHaveProperty('tz');

      // Geocode pick (which carries a time_zone) also leaves the offset untouched.
      await searchAndPick(user);
      expectNoTimezoneControls();
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      await waitFor(() => expect(api.callsTo('/api/chart')).toHaveLength(3));
      expect((api.callsTo('/api/chart')[2]?.body as ChartRequest).birth).toMatchObject({
        utc_offset_seconds: -11028,
        latitude: -23.5614,
        longitude: -46.6559,
      });
      expect((api.callsTo('/api/chart')[2]?.body as ChartRequest).birth).not.toHaveProperty('tz');
    });

    it('geocode pick after share hydration keeps the hydrated tz (no prefill/mode switching)', async () => {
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
      window.location.hash = shareHash(sharedValues);
      const user = userEvent.setup();
      await renderApp();

      await searchAndPick(user);

      expectNoTimezoneControls();
      expect(screen.getByLabelText('Latitude (°)')).toHaveValue('-23.5614');
      await user.click(screen.getByRole('button', { name: 'Compute chart' }));
      await waitFor(() => expect(api.callsTo('/api/chart')).toHaveLength(2));
      const lastBirth = (api.callsTo('/api/chart').at(-1)?.body as ChartRequest).birth;
      expect(lastBirth).toMatchObject({
        tz: 'Europe/Lisbon',
        latitude: -23.5614,
        longitude: -46.6559,
      });
    });
  });
});
