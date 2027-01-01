import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { MOCK_DEFAULT_BIRTH, mockChart } from './api/mocks';
import { installApiFetch, jsonReply } from './test/fetchStub';

beforeEach(() => {
  installApiFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderApp(): Promise<void> {
  render(<App />);
  await screen.findByTestId('chart-wheel', {}, { timeout: 3000 });
}

describe('App ↔ sky strip integration (SPEC §7.14-5/6, 3-way selection sync)', () => {
  it('places the full-width sky strip between the wheel area and the data tabs', async () => {
    await renderApp();

    const main = screen.getByRole('main');
    const wheelSection = document.getElementById('chart-wheel');
    const skySection = document.getElementById('sky-strip');
    const tabs = screen.getByTestId('data-tabs');
    expect(wheelSection).not.toBeNull();
    expect(skySection).not.toBeNull();
    // Order: wheel/form section → sky strip → tabs.
    expect(
      (wheelSection as Element).compareDocumentPosition(skySection as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      (skySection as Element).compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Full-width: sibling of .app-layout, directly inside <main>, not nested in the 2-col grid.
    expect(skySection?.parentElement).toBe(main);
    expect(main.querySelector('.app-layout')?.contains(skySection as Node)).toBe(false);
    // Hidden in print as a whole.
    expect(skySection).toHaveAttribute('data-print', 'hide');
    expect(screen.getByTestId('sky-body-chiron')).toBeInTheDocument();
    expect(screen.getByTestId('sky-body-uranus')).toBeInTheDocument();
  });

  it('syncs one persistent selection across sky strip ↔ wheel ↔ positions table and clears on same click', async () => {
    await renderApp();

    const skyChiron = screen.getByTestId('sky-body-chiron');
    const wheelChiron = screen.getByTestId('wheel-body-chiron');
    const rowChiron = screen.getByTestId('position-row-chiron');

    // Sky click → wheel + table + sky all selected; plain name at bottom-left only.
    fireEvent.click(skyChiron);
    expect(skyChiron).toHaveAttribute('data-selected', 'true');
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    expect(screen.getByTestId('sky-selected-body-name')).toHaveTextContent('Chiron');
    expect(wheelChiron).toHaveAttribute('data-selected', 'true');
    expect(wheelChiron).toHaveAttribute('data-active', 'true');
    expect(rowChiron).toHaveAttribute('data-selected', 'true');
    expect(rowChiron).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('wheel-readout')).toHaveTextContent('Chiron');

    // Same entity again → cleared everywhere (name gone).
    fireEvent.click(skyChiron);
    expect(skyChiron).toHaveAttribute('data-selected', 'false');
    expect(screen.queryByTestId('sky-selected-body-name')).not.toBeInTheDocument();
    expect(wheelChiron).toHaveAttribute('data-selected', 'false');
    expect(rowChiron).toHaveAttribute('data-selected', 'false');
    expect(screen.getByTestId('wheel-readout').textContent).toBe('');

    // Table row click → sky + wheel.
    const rowUranus = screen.getByTestId('position-row-uranus');
    fireEvent.click(rowUranus);
    expect(rowUranus).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('sky-body-uranus')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('wheel-body-uranus')).toHaveAttribute('data-selected', 'true');

    // Wheel sector click → sky band + table rows of that TRUE constellation;
    // selected constellation renders NO label (§7.14-15).
    const wheelPisces = screen.getByTestId('wheel-sector-pisces');
    fireEvent.click(wheelPisces);
    expect(wheelPisces).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('sky-band-pisces')).toHaveAttribute('data-selected', 'true');
    expect(screen.queryByTestId('sky-selected-body-name')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    expect(screen.getByTestId('position-row-neptune')).toHaveAttribute(
      'data-constellation-selected',
      'true',
    );
    expect(rowChiron).toHaveAttribute('data-constellation-selected', 'true');
    expect(screen.getByTestId('position-row-sun')).toHaveAttribute(
      'data-constellation-selected',
      'false',
    );
    // Previous body selection is replaced, not combined.
    expect(rowUranus).toHaveAttribute('data-selected', 'false');

    // Sky band click selects a different constellation; same click clears.
    const skyGemini = screen.getByTestId('sky-band-gemini');
    fireEvent.click(skyGemini);
    expect(skyGemini).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('wheel-sector-gemini')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('sky-band-pisces')).toHaveAttribute('data-selected', 'false');
    fireEvent.click(skyGemini);
    expect(skyGemini).toHaveAttribute('data-selected', 'false');
    expect(screen.getByTestId('wheel-sector-gemini')).toHaveAttribute('data-selected', 'false');

    // Clicking a zodiac figure line selects the same constellation across sky band + wheel.
    const skyFigureAries = screen.getByTestId('sky-figure-aries');
    fireEvent.click(skyFigureAries);
    expect(skyFigureAries).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('sky-band-aries')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('wheel-sector-aries')).toHaveAttribute('data-selected', 'true');
  });

  it('keeps sky hover local (star info text only, never selection/cross-view) and clears on Esc/outside click', async () => {
    await renderApp();
    const rowSun = screen.getByTestId('position-row-sun');
    fireEvent.click(rowSun);
    expect(rowSun).toHaveAttribute('data-selected', 'true');

    // Body hover shows no box at all (§7.14-15) and never changes selection.
    const skyChiron = screen.getByTestId('sky-body-chiron');
    fireEvent.mouseEnter(skyChiron);
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    // Selection stays Sun; wheel hover/active state is untouched.
    expect(rowSun).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('wheel-body-sun')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('wheel-body-chiron')).toHaveAttribute('data-active', 'false');
    fireEvent.mouseLeave(skyChiron);

    // Star hover still gives the local plain-text info (name · magnitude), selection untouched.
    const hamal = screen.getByTestId('sky-star-617');
    fireEvent.mouseEnter(hamal);
    expect(screen.getByTestId('sky-star-info')).toHaveTextContent('Hamal · 2.00');
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    expect(rowSun).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('wheel-body-chiron')).toHaveAttribute('data-active', 'false');
    fireEvent.mouseLeave(hamal);
    expect(screen.queryByTestId('sky-star-info')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();

    // Hovering a wheel body does not leak into the sky strip.
    fireEvent.mouseEnter(screen.getByTestId('wheel-body-chiron'));
    expect(skyChiron).toHaveAttribute('data-selected', 'false');
    fireEvent.mouseLeave(screen.getByTestId('wheel-body-chiron'));

    // Esc clears.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(rowSun).toHaveAttribute('data-selected', 'false');

    // Clicking a non-selectable area (background/heading) clears.
    const skyGemini = screen.getByTestId('sky-band-gemini');
    fireEvent.click(skyGemini);
    expect(skyGemini).toHaveAttribute('data-selected', 'true');
    fireEvent.click(screen.getByRole('heading', { level: 2, name: 'The sky that night' }));
    expect(skyGemini).toHaveAttribute('data-selected', 'false');
    expect(screen.getByTestId('wheel-sector-gemini')).toHaveAttribute('data-selected', 'false');
  });

  it('closes the info panel on Esc before the selection-clear Esc handler runs (SPEC §7.14-14a)', async () => {
    await renderApp();

    // Open the info panel, then select a body (info stays open).
    const infoButton = screen.getByTestId('sky-info-button');
    fireEvent.click(infoButton);
    expect(screen.getByTestId('sky-info-panel')).toBeInTheDocument();
    const skyChiron = screen.getByTestId('sky-body-chiron');
    fireEvent.click(skyChiron);
    expect(skyChiron).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('position-row-chiron')).toHaveAttribute('data-selected', 'true');

    // First Esc: closes the panel, selection survives.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('sky-info-panel')).not.toBeInTheDocument();
    expect(infoButton).toHaveAttribute('aria-expanded', 'false');
    expect(skyChiron).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('position-row-chiron')).toHaveAttribute('data-selected', 'true');

    // Second Esc (panel already closed): falls through to selection-clear.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(skyChiron).toHaveAttribute('data-selected', 'false');
    expect(screen.getByTestId('position-row-chiron')).toHaveAttribute('data-selected', 'false');
  });

  it('renders the strip without stars when the chart response omits sky (0.5.0 tolerance)', async () => {
    installApiFetch({
      chart: () => jsonReply({ ...mockChart({ birth: MOCK_DEFAULT_BIRTH }), sky: undefined }),
    });
    await renderApp();

    expect(screen.getByTestId('sky-strip')).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^sky-star-/)).toHaveLength(0);
    expect(screen.getByTestId('sky-body-chiron')).toBeInTheDocument();
    expect(screen.getByTestId('sky-moon-footnote')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Provenance' }));
    const provSky = screen.getByTestId('prov-sky');
    expect(provSky).toHaveTextContent('Star catalog data is absent from this response');
    expect(provSky).toHaveTextContent('Moon shown from geocentric position');
  });

  it('documents star catalog provenance, albedo style and Moon footnote in Provenance', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('tab', { name: 'Provenance' }));
    const provSky = screen.getByTestId('prov-sky');
    expect(provSky).toHaveTextContent('Yale Bright Star Catalog subset');
    expect(provSky).toHaveTextContent('J2000');
    expect(provSky).toHaveTextContent('Venus 0.69');
    expect(provSky).toHaveTextContent('Moon 0.14');
    expect(provSky).toHaveTextContent(
      'Moon shown from geocentric position — may differ up to ~1° in altitude from the naked-eye view.',
    );
    // Strip star footnote is also in the DOM (on-image + Provenance).
    expect(
      within(screen.getByTestId('sky-strip')).getByTestId('sky-moon-footnote'),
    ).toHaveTextContent('Moon shown from geocentric position');
  });
});
