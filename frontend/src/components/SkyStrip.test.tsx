import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChartResponse } from '../api/types';
import { MOCK_DEFAULT_BIRTH, mockChart } from '../api/mocks';
import { SkyStrip } from './SkyStrip';

const chart = mockChart({ birth: MOCK_DEFAULT_BIRTH });

function renderStrip(overrides: Partial<Parameters<typeof SkyStrip>[0]> = {}) {
  const handlers = {
    onBodySelect: vi.fn(),
    onConstellationSelect: vi.fn(),
  };
  const result = render(
    <SkyStrip
      chart={chart}
      selectedBody={null}
      selectedConstellation={null}
      onBodySelect={handlers.onBodySelect}
      onConstellationSelect={handlers.onConstellationSelect}
      {...overrides}
    />,
  );
  return { ...result, ...handlers };
}

describe('SkyStrip (SPEC §7.14, Q13)', () => {
  it('renders the ecliptic centerline, gold territory bands, off-plane labels and footnote', () => {
    renderStrip();

    // Whole strip is hidden in print; heading/hint present.
    expect(screen.getByTestId('sky-strip-section')).toHaveAttribute('data-print', 'hide');
    expect(
      screen.getByRole('heading', { level: 2, name: 'The sky that night' }),
    ).toBeInTheDocument();

    // Ecliptic centerline = the solar plane.
    const ecliptic = screen.getByTestId('sky-ecliptic');
    expect(ecliptic).toHaveAttribute('y1', '400');
    expect(ecliptic).toHaveAttribute('y2', '400');
    expect(ecliptic).toHaveAttribute('stroke-dasharray', '10 8');
    expect(screen.getByText('ECLIPTIC · THE SOLAR PLANE')).toBeInTheDocument();

    // Gold bands from the chart's real sectors; labels are uppercase i18n names.
    const aries = screen.getByTestId('sky-band-aries');
    expect(within(aries).getByText('ARIES')).toBeInTheDocument();
    expect(within(screen.getByTestId('sky-band-taurus')).getByText('TAURUS')).toBeInTheDocument();
    expect(within(screen.getByTestId('sky-band-gemini')).getByText('GEMINI')).toBeInTheDocument();
    expect(within(screen.getByTestId('sky-band-cancer')).getByText('CANCER')).toBeInTheDocument();
    // Pisces straddles the pan seam at pan=0 → partial slice, no label yet.
    expect(
      within(screen.getByTestId('sky-band-pisces')).queryByText('PISCES'),
    ).not.toBeInTheDocument();

    // Off-plane labels: stars + dim name only, no figure lines.
    expect(screen.getByTestId('sky-offplane-orion')).toHaveTextContent('ORION');
    expect(screen.getByTestId('sky-offplane-canis_minor')).toHaveTextContent('CANIS MINOR');
    expect(screen.queryByTestId('sky-offplane-hydra')).not.toBeInTheDocument();
    expect(document.querySelector('[data-testid="sky-figures"]')).toBeNull();

    // Axis labels.
    const longitudeAxis = screen.getByTestId('sky-axis-longitude');
    expect(within(longitudeAxis).getByText('ECLIPTIC LONGITUDE →')).toBeInTheDocument();
    expect(within(longitudeAxis).getByText('0°')).toBeInTheDocument();
    expect(within(longitudeAxis).getByText('30°')).toBeInTheDocument();
    const latitudeAxis = screen.getByTestId('sky-axis-latitude');
    expect(within(latitudeAxis).getByText('+30°')).toBeInTheDocument();
    expect(within(latitudeAxis).getByText('0°')).toBeInTheDocument();
    expect(within(latitudeAxis).getByText('−30°')).toBeInTheDocument();

    // Approved Moon footnote, exact copy (SPEC §7.14-8).
    expect(screen.getByTestId('sky-moon-footnote')).toHaveTextContent(
      'Moon shown from geocentric position — may differ up to ~1° in altitude from the naked-eye view.',
    );
  });

  it('draws stars with magnitude radius/glow and hover tooltip (name or HR fallback + magnitude)', () => {
    renderStrip();

    // Fixture stars in the 0–140° window: Sirius, Betelgeuse, Aldebaran.
    const sirius = screen.getByTestId('sky-star-2491');
    const siriusCircles = sirius.querySelectorAll('circle');
    expect(siriusCircles).toHaveLength(2);
    expect(Number(siriusCircles[0]?.getAttribute('r'))).toBeCloseTo(13.538 * 1.7 + 4, 3);
    expect(Number(siriusCircles[1]?.getAttribute('r'))).toBeCloseTo(13.538, 3);
    expect(sirius).toHaveTextContent('Sirius · mag -1.46');
    // Stars outside the latitude/longitude window are not rendered.
    expect(screen.queryByTestId('sky-star-5056')).not.toBeInTheDocument();

    fireEvent.mouseEnter(sirius);
    const tooltip = screen.getByTestId('sky-tooltip-star');
    expect(tooltip).toHaveTextContent('Sirius');
    expect(tooltip).toHaveTextContent('Magnitude');
    expect(tooltip.textContent).toContain('1.46');
    fireEvent.mouseLeave(sirius);
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();

    // A null name falls back to the HR catalog id.
    const unnamedChart: ChartResponse = {
      ...chart,
      sky: {
        ...(chart.sky as NonNullable<ChartResponse['sky']>),
        stars: [{ catalog_id: 4242, name: null, magnitude: 2.5, longitude: 20, latitude: 0 }],
      },
    };
    renderStrip({ chart: unnamedChart });
    const unnamed = screen.getByTestId('sky-star-4242');
    fireEvent.mouseEnter(unnamed);
    expect(screen.getByTestId('sky-tooltip-star')).toHaveTextContent('HR 4242');
    expect(screen.getByTestId('sky-tooltip-star')).toHaveTextContent('2.50');
  });

  it('draws bodies with curated tints, albedo glow, Moon fixed glow and hover tooltips', () => {
    renderStrip();

    // In the 0–140° window: Neptune (0.9°), Chiron (22.4°), Uranus (54°).
    const chiron = screen.getByTestId('sky-body-chiron');
    expect(chiron).toHaveAttribute('data-albedo', '0.06');
    const uranus = screen.getByTestId('sky-body-uranus');
    expect(uranus).toHaveAttribute('data-glow', '9.70'); // 7 + 0.30 · 9
    const neptune = screen.getByTestId('sky-body-neptune');
    expect(neptune).toHaveAttribute('data-glow', '9.61'); // 7 + 0.29 · 9
    expect(within(neptune).getByText('Neptune')).toHaveAttribute('fill', '#7aa8ff');
    expect(screen.queryByTestId('sky-body-sun')).not.toBeInTheDocument();

    // Tooltip: name + true constellation + degree in constellation.
    fireEvent.mouseEnter(chiron);
    const tooltip = screen.getByTestId('sky-tooltip-body');
    expect(tooltip).toHaveTextContent('Chiron');
    expect(tooltip).toHaveTextContent('Pisces');
    expect(tooltip).toHaveTextContent('30°18′');
    fireEvent.mouseLeave(chiron);
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
  });

  it('shows the Moon with its fixed 16px glow and the Sun with the special golden gradient', () => {
    // Bring Sun and Moon into the initial 0–140° window.
    const sunMoonChart: ChartResponse = {
      ...chart,
      bodies: chart.bodies.map((body) =>
        body.name === 'sun'
          ? { ...body, longitude: 60, latitude: 0 }
          : body.name === 'moon'
            ? { ...body, longitude: 50, latitude: 4.9 }
            : body,
      ),
    };
    renderStrip({ chart: sunMoonChart });

    const moon = screen.getByTestId('sky-body-moon');
    expect(moon).toHaveAttribute('data-glow', '16.00');
    expect(moon.querySelector('circle')?.getAttribute('fill')).toBe('url(#sky-halo-moon)');
    expect(within(moon).getByText('Moon')).toHaveAttribute('fill', '#e2e8f0');

    const sun = screen.getByTestId('sky-body-sun');
    expect(sun).toHaveAttribute('data-glow', '34.00');
    const sunCircles = sun.querySelectorAll('circle');
    expect(sunCircles[0]?.getAttribute('fill')).toBe('url(#sky-sun-glow)');
    expect(sunCircles[0]?.getAttribute('r')).toBe('34');
    expect(sunCircles[1]?.getAttribute('r')).toBe('11');
    expect(within(sun).getByText('Sun')).toHaveAttribute('fill', '#e8b84b');
  });

  it('wraps horizontal drag-pan around 0/360 (touch/pointer drag)', () => {
    renderStrip();
    const svg = screen.getByTestId('sky-strip');
    expect(svg).toHaveAttribute('data-pan', '0.00');

    // jsdom rect width is 0 → component falls back to the 1400-unit width (10 px/deg).
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 200 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 100 }); // drag left 100px → pan +10°
    fireEvent.pointerUp(svg, { pointerId: 1, clientX: 100 });
    expect(svg).toHaveAttribute('data-pan', '10.00');

    fireEvent.pointerDown(svg, { pointerId: 2, button: 0, clientX: 100 });
    fireEvent.pointerMove(svg, { pointerId: 2, clientX: 200 }); // drag right 100px → pan 0°
    fireEvent.pointerUp(svg, { pointerId: 2, clientX: 200 });
    expect(svg).toHaveAttribute('data-pan', '0.00');

    fireEvent.pointerDown(svg, { pointerId: 3, button: 0, clientX: 100 });
    fireEvent.pointerMove(svg, { pointerId: 3, clientX: 200 }); // and 100px more → wraps to 350°
    fireEvent.pointerUp(svg, { pointerId: 3, clientX: 200 });
    expect(svg).toHaveAttribute('data-pan', '350.00');
    // Dragging is not a click: selection callbacks must not fire.
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
  });

  it('wires persistent selection highlights and click/keyboard callbacks to the shared store', () => {
    const { onBodySelect, onConstellationSelect } = renderStrip();

    fireEvent.click(screen.getByTestId('sky-body-chiron'));
    expect(onBodySelect).toHaveBeenCalledWith('chiron');
    fireEvent.click(screen.getByTestId('sky-band-aries'));
    expect(onConstellationSelect).toHaveBeenCalledWith('aries');
    fireEvent.keyDown(screen.getByTestId('sky-body-uranus'), { key: 'Enter' });
    expect(onBodySelect).toHaveBeenCalledWith('uranus');
    fireEvent.keyDown(screen.getByTestId('sky-band-gemini'), { key: ' ' });
    expect(onConstellationSelect).toHaveBeenCalledWith('gemini');

    // Tooltip on band hover shows territory name + span/start.
    fireEvent.mouseEnter(screen.getByTestId('sky-band-aries'));
    expect(screen.getByTestId('sky-tooltip-constellation')).toHaveTextContent('Aries');
    expect(screen.getByTestId('sky-tooltip-constellation')).toHaveTextContent('24.6°');
    fireEvent.mouseLeave(screen.getByTestId('sky-band-aries'));
  });

  it('reflects selected body/constellation props as highlighted DOM state', () => {
    renderStrip({ selectedBody: 'chiron', selectedConstellation: 'pisces' });
    expect(screen.getByTestId('sky-body-chiron')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('sky-body-uranus')).toHaveAttribute('data-selected', 'false');
    expect(screen.getByTestId('sky-band-pisces')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('sky-band-aries')).toHaveAttribute('data-selected', 'false');
  });

  it('tolerates a missing sky block (contract 0.5.0 response): renders without stars', () => {
    const noSkyChart: ChartResponse = { ...chart, sky: undefined };
    renderStrip({ chart: noSkyChart });

    expect(screen.getByTestId('sky-stars').children).toHaveLength(0);
    expect(screen.queryAllByTestId(/^sky-star-/)).toHaveLength(0);
    // Bands, bodies, axis and footnote still render.
    expect(screen.getByTestId('sky-band-aries')).toBeInTheDocument();
    expect(screen.getByTestId('sky-body-chiron')).toBeInTheDocument();
    expect(screen.getByTestId('sky-moon-footnote')).toBeInTheDocument();
  });

  it('renders the placeholder section before a chart exists', () => {
    renderStrip({ chart: null });
    expect(
      screen.getByRole('heading', { level: 2, name: 'The sky that night' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The sky strip appears here once a chart is computed.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('sky-strip')).not.toBeInTheDocument();
  });
});
