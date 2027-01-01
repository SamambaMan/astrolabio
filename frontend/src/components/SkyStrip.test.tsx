import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChartResponse } from '../api/types';
import { MOCK_DEFAULT_BIRTH, mockChart } from '../api/mocks';
import { changeLanguage } from '../i18n';
import ptBR from '../locales/pt-BR.json';
import en from '../locales/en.json';
import {
  BODY_HIT_RADIUS,
  DRAG_SUPPRESS_THRESHOLD_PX,
  SKY_HEIGHT,
  SKY_PIXELS_PER_DEGREE,
} from '../sky/geometry';
import { BODY_TINTS } from '../sky/bodyStyle';
import { FIGURE_HIT_STROKE_WIDTH, FIGURE_LINE_COLOR, FIGURE_LINE_WIDTH } from '../sky/zodiacLines';
import type { BodyName, EclipticConstellation } from '../api/types';
import { SkyStrip } from './SkyStrip';

const chart = mockChart({ birth: MOCK_DEFAULT_BIRTH });

let warnCalls: unknown[][] = [];

beforeEach(() => {
  warnCalls = [];
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warnCalls.push(args);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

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
    expect(screen.queryByTestId('sky-figure-orion')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sky-figure-hydra')).not.toBeInTheDocument();
    // On-plane zodiac figures render (SPEC §7.14-2 amended).
    expect(screen.getByTestId('sky-figures')).toBeInTheDocument();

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

  it('draws only figure-endpoint stars with magnitude radius/glow and hover info (name or HR fallback)', () => {
    renderStrip();

    // Hamal is an Aries figure endpoint inside the 0–140° window.
    const hamal = screen.getByTestId('sky-star-617');
    const hamalCircles = hamal.querySelectorAll('circle');
    expect(hamalCircles).toHaveLength(2);
    const expectedRadius = (6.5 - 2.0) * 1.55 + 1.2;
    expect(Number(hamalCircles[0]?.getAttribute('r'))).toBeCloseTo(expectedRadius * 1.7 + 4, 3);
    expect(Number(hamalCircles[1]?.getAttribute('r'))).toBeCloseTo(expectedRadius, 3);
    expect(hamal).toHaveTextContent('Hamal · mag 2.00');
    // Figure endpoint outside the longitude window is not rendered.
    expect(screen.queryByTestId('sky-star-5056')).not.toBeInTheDocument();

    fireEvent.mouseEnter(hamal);
    const starInfo = screen.getByTestId('sky-star-info');
    // Plain SVG text at the bottom-left corner, never a box (SPEC §7.14-15).
    expect(starInfo.tagName.toLowerCase()).toBe('text');
    expect(starInfo).toHaveAttribute('data-print', 'hide');
    expect(starInfo).toHaveTextContent('Hamal · 2.00');
    expect(starInfo).toHaveAttribute('x', '12');
    expect(starInfo).toHaveAttribute('y', String(SKY_HEIGHT - 34));
    expect(starInfo).toHaveAttribute('fill', '#f8fafc');
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    fireEvent.mouseLeave(hamal);
    expect(screen.queryByTestId('sky-star-info')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();

    // A null-named star that is a figure endpoint falls back to the HR catalog id.
    // Taurus segment Aldebaran → Prima Hyadum (unnamed HR 1346).
    const unnamedChart: ChartResponse = {
      ...chart,
      sky: {
        ...(chart.sky as NonNullable<ChartResponse['sky']>),
        stars: [
          {
            catalog_id: 1457,
            name: 'Aldebaran',
            magnitude: 0.85,
            longitude: 69.79,
            latitude: -5.47,
          },
          { catalog_id: 1346, name: null, magnitude: 2.5, longitude: 20, latitude: 0 },
        ],
      },
    };
    renderStrip({ chart: unnamedChart });
    const unnamed = screen.getByTestId('sky-star-1346');
    fireEvent.mouseEnter(unnamed);
    expect(screen.getByTestId('sky-star-info')).toHaveTextContent('HR 1346 · 2.50');
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
  });

  it('drops field stars not used by any resolved figure segment (SPEC §7.14-13a)', () => {
    renderStrip();

    // Sirius, Betelgeuse, Aldebaran and unnamed HR 7001 all sit inside the
    // visible window, but none is an endpoint of a resolved figure segment.
    for (const id of [2491, 2061, 1457, 7001]) {
      expect(screen.queryByTestId(`sky-star-${id}`)).not.toBeInTheDocument();
    }
    const renderedStarIds = Array.from(
      screen.getByTestId('sky-stars').querySelectorAll('[data-testid^="sky-star-"]'),
    ).map((node) => Number(node.getAttribute('data-testid')?.replace('sky-star-', '')));
    expect(renderedStarIds.length).toBeGreaterThan(0);
    for (const id of renderedStarIds) {
      expect([
        617, 553, 546, 2990, 2891, 2421, 2777, 1879, 3982, 4057, 4357, 4534, 4359, 3905,
      ]).toContain(id);
    }
  });

  it('draws bodies with curated tints and albedo glow, with no hover tooltip box (SPEC §7.14-15)', () => {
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

    // Hover on a body shows no tooltip box at all (tap = hover on touch, §7.14-15).
    fireEvent.mouseEnter(chiron);
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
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
    // First circle is the invisible r16 tap target; the glow follows it.
    const moonCircles = Array.from(moon.querySelectorAll('circle'));
    expect(moonCircles[1]?.getAttribute('fill')).toBe('url(#sky-halo-moon)');
    expect(within(moon).getByText('Moon')).toHaveAttribute('fill', '#e2e8f0');

    const sun = screen.getByTestId('sky-body-sun');
    expect(sun).toHaveAttribute('data-glow', '34.00');
    const sunCircles = Array.from(sun.querySelectorAll('circle'));
    expect(sunCircles[1]?.getAttribute('fill')).toBe('url(#sky-sun-glow)');
    expect(sunCircles[1]?.getAttribute('r')).toBe('34');
    expect(sunCircles[2]?.getAttribute('r')).toBe('11');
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

  it('keeps a short figure segment at its true length when the pan puts its endpoints across the ±180° wrap (SPEC §7.14-13b)', () => {
    renderStrip();
    const svg = screen.getByTestId('sky-strip');
    // Aries segment Mesarthim (λ 29.8) → Sharatan (λ 31.6): true 1.8° = 18 px.
    // pan = 210.8 puts Mesarthim at relative +179° and Sharatan at −179.2°:
    // independent endpoint wrapping flings them to opposite canvas sides.
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 0 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: -2108 });
    fireEvent.pointerUp(svg, { pointerId: 1, clientX: -2108 });
    expect(svg).toHaveAttribute('data-pan', '210.80');

    const aries = screen.getByTestId('sky-figure-aries');
    const visible = Array.from(aries.querySelectorAll('line')).filter(
      (line) => line.getAttribute('data-hit') !== 'true',
    );
    const hit = Array.from(aries.querySelectorAll('line')).filter(
      (line) => line.getAttribute('data-hit') === 'true',
    );
    const trueSpanPx = 1.8 * SKY_PIXELS_PER_DEGREE;
    for (const line of [visible[0], hit[0]]) {
      const x1 = Number(line?.getAttribute('x1'));
      const x2 = Number(line?.getAttribute('x2'));
      const renderedSpanPx = Math.abs(x2 - x1);
      expect(renderedSpanPx).toBeLessThanOrEqual(trueSpanPx + 1);
    }
  });

  it('places the figure group inside the viewport clip path (SPEC §7.14-13b)', () => {
    renderStrip();
    const figures = screen.getByTestId('sky-figures');
    expect(figures.closest('[clip-path="url(#sky-plot-clip)"]')).not.toBeNull();
    const hits = screen.getByTestId('sky-figure-aries').querySelectorAll('line[data-hit="true"]');
    for (const line of Array.from(hits)) {
      expect(line.closest('[clip-path="url(#sky-plot-clip)"]')).not.toBeNull();
    }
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

    // Band hover shows nothing — selection highlight is the feedback (§7.14-15).
    fireEvent.mouseEnter(screen.getByTestId('sky-band-aries'));
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    fireEvent.mouseLeave(screen.getByTestId('sky-band-aries'));
  });

  it('shows a selected body as plain text at the bottom-left, above the footnote, with no box (SPEC §7.14-15)', () => {
    renderStrip({ selectedBody: 'chiron' });

    const name = screen.getByTestId('sky-selected-body-name');
    // Plain SVG text, not a boxed HTML overlay.
    expect(name.tagName.toLowerCase()).toBe('text');
    expect(name).toHaveTextContent('Chiron');
    expect(name).toHaveAttribute('fill', BODY_TINTS.chiron);
    expect(name).toHaveAttribute('data-print', 'hide');
    expect(name).toHaveAttribute('x', '12');
    expect(name.getAttribute('text-anchor')).toBeNull(); // left-anchored (SVG default start)

    // Sits one clear line ABOVE the Moon footnote, no overlap.
    const footnote = screen.getByTestId('sky-moon-footnote');
    const nameY = Number(name.getAttribute('y'));
    const footnoteY = Number(footnote.getAttribute('y'));
    expect(nameY).toBeLessThan(footnoteY);
    expect(footnoteY - nameY).toBeGreaterThanOrEqual(20);

    // No tooltip box of any kind, and exactly one name element.
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^sky-selected-body-name$/)).toHaveLength(1);
  });

  it('shows star hover info as plain text stacked above the selected body name (SPEC §7.14-15)', () => {
    renderStrip({ selectedBody: 'chiron' });

    const hamal = screen.getByTestId('sky-star-617');
    fireEvent.mouseEnter(hamal);

    const starInfo = screen.getByTestId('sky-star-info');
    const bodyName = screen.getByTestId('sky-selected-body-name');
    const footnote = screen.getByTestId('sky-moon-footnote');
    expect(starInfo.tagName.toLowerCase()).toBe('text');
    expect(starInfo).toHaveTextContent('Hamal · 2.00');
    expect(bodyName).toHaveTextContent('Chiron');

    // Bottom-left stack, top to bottom: star info (-52) → body name (-34) → footnote (-12).
    expect(starInfo).toHaveAttribute('y', String(SKY_HEIGHT - 52));
    expect(bodyName).toHaveAttribute('y', String(SKY_HEIGHT - 34));
    expect(footnote).toHaveAttribute('y', String(SKY_HEIGHT - 12));
    expect(Number(starInfo.getAttribute('y'))).toBeLessThan(Number(bodyName.getAttribute('y')));
    expect(Number(bodyName.getAttribute('y'))).toBeLessThan(Number(footnote.getAttribute('y')));

    // No box of any kind, and leaving the star restores the body-only label.
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    fireEvent.mouseLeave(hamal);
    expect(screen.queryByTestId('sky-star-info')).not.toBeInTheDocument();
    expect(screen.getByTestId('sky-selected-body-name')).toHaveTextContent('Chiron');
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
  });

  it('shows no selection label for a selected constellation (SPEC §7.14-15)', () => {
    renderStrip({ selectedConstellation: 'aries' });

    expect(screen.getByTestId('sky-band-aries')).toHaveAttribute('data-selected', 'true');
    expect(screen.queryByTestId('sky-selected-body-name')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
  });

  it('on tap/click, a body shows only its plain name and a constellation shows nothing (SPEC §7.14-15)', () => {
    function Harness() {
      const [body, setBody] = useState<BodyName | null>(null);
      const [constellation, setConstellation] = useState<EclipticConstellation | null>(null);
      return (
        <SkyStrip
          chart={chart}
          selectedBody={body}
          selectedConstellation={constellation}
          onBodySelect={(name) => {
            setConstellation(null);
            setBody(name);
          }}
          onConstellationSelect={(name) => {
            setBody(null);
            setConstellation(name);
          }}
        />
      );
    }
    render(<Harness />);

    // Touch tap fires mouseenter then click — no tooltip box may appear.
    const chiron = screen.getByTestId('sky-body-chiron');
    fireEvent.mouseEnter(chiron);
    fireEvent.click(chiron);
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    expect(screen.getByTestId('sky-body-chiron')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('sky-selected-body-name')).toHaveTextContent('Chiron');
    expect(screen.getByTestId('sky-selected-body-name')).toHaveAttribute('fill', BODY_TINTS.chiron);

    // Selecting a constellation drops the body name and adds no label of its own.
    const aries = screen.getByTestId('sky-band-aries');
    fireEvent.mouseEnter(aries);
    fireEvent.click(aries);
    expect(screen.getByTestId('sky-band-aries')).toHaveAttribute('data-selected', 'true');
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sky-selected-body-name')).not.toBeInTheDocument();

    // Star hover info still works alongside selection — plain text, no box.
    const hamal = screen.getByTestId('sky-star-617');
    fireEvent.mouseEnter(hamal);
    expect(screen.getByTestId('sky-star-info')).toHaveTextContent('Hamal · 2.00');
    expect(screen.getByTestId('sky-star-info')).toHaveAttribute('y', String(SKY_HEIGHT - 34));
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    fireEvent.mouseLeave(hamal);
    expect(screen.queryByTestId('sky-star-info')).not.toBeInTheDocument();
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

  it('gives every body an invisible r16 hit circle as its first child (Sun and planets)', () => {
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
    const { onBodySelect } = renderStrip({ chart: sunMoonChart });

    expect(BODY_HIT_RADIUS).toBe(16);
    for (const name of ['sun', 'moon', 'chiron', 'uranus', 'neptune']) {
      const body = screen.getByTestId(`sky-body-${name}`);
      const hit = screen.getByTestId(`sky-body-hit-${name}`);
      expect(body.firstElementChild).toBe(hit);
      expect(hit).toHaveAttribute('r', '16');
      expect(hit).toHaveAttribute('fill', 'transparent');
      expect(hit.getAttribute('pointer-events')).not.toBe('none');
    }
    // Hit circles never add a selection surface of their own — clicks bubble to the group.
    fireEvent.click(screen.getByTestId('sky-body-hit-chiron'));
    expect(onBodySelect).toHaveBeenCalledWith('chiron');
  });

  it('draws on-plane zodiac stick figures from named stars (variant-A cyan style), clickable and tappable', () => {
    const { onConstellationSelect } = renderStrip();

    // Fixture stars resolve Aries, Gemini, Leo and Scorpius; figures without
    // fixture stars are absent rather than guessed.
    for (const key of ['aries', 'gemini', 'leo', 'scorpius']) {
      expect(screen.getByTestId(`sky-figure-${key}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('sky-figure-taurus')).not.toBeInTheDocument();

    const aries = screen.getByTestId('sky-figure-aries');
    expect(aries).toHaveAttribute('data-selectable', 'true');
    expect(aries).toHaveAttribute('aria-label', 'Aries');
    const lines = Array.from(aries.querySelectorAll('line'));
    expect(lines).toHaveLength(4); // 2 segments × (visible line + hit line)
    const visible = lines.filter((line) => line.getAttribute('data-hit') !== 'true');
    const hits = lines.filter((line) => line.getAttribute('data-hit') === 'true');
    expect(visible).toHaveLength(2);
    expect(hits).toHaveLength(2);
    for (const line of visible) {
      expect(line).toHaveAttribute('stroke', FIGURE_LINE_COLOR);
      expect(line).toHaveAttribute('stroke-width', String(FIGURE_LINE_WIDTH));
      expect(line).toHaveAttribute('stroke-linecap', 'round');
    }
    for (const line of hits) {
      expect(line).toHaveAttribute('stroke', 'transparent');
      expect(line).toHaveAttribute('stroke-width', String(FIGURE_HIT_STROKE_WIDTH));
    }
    // First Aries segment: Mesarthim (λ 29.8, β 7.8) → Sharatan (BSC spelling of Sheratan; λ 31.6, β 8.5).
    expect(Number(visible[0]?.getAttribute('x1'))).toBeCloseTo(298, 5);
    expect(Number(visible[0]?.getAttribute('y1'))).toBeCloseTo(322, 5);
    expect(Number(visible[0]?.getAttribute('x2'))).toBeCloseTo(316, 5);
    expect(Number(visible[0]?.getAttribute('y2'))).toBeCloseTo(315, 5);

    // Figure lines join the shared constellation selection (click + keyboard).
    fireEvent.click(aries);
    expect(onConstellationSelect).toHaveBeenCalledWith('aries');
    fireEvent.keyDown(aries, { key: 'Enter' });
    expect(onConstellationSelect).toHaveBeenCalledTimes(2);
    expect(onConstellationSelect).toHaveBeenLastCalledWith('aries');

    // Figure hover gives no tooltip box (§7.14-15) — selection is the feedback.
    fireEvent.mouseEnter(aries);
    expect(screen.queryByTestId('sky-tooltip')).not.toBeInTheDocument();
    fireEvent.mouseLeave(aries);
  });

  it('lays out figures above gold bands and below bodies', () => {
    renderStrip();
    const bands = screen.getByTestId('sky-bands');
    const figures = screen.getByTestId('sky-figures');
    const bodies = screen.getByTestId('sky-bodies');
    expect(bands.compareDocumentPosition(figures) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(figures.compareDocumentPosition(bodies) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('drops segments with unresolved star names without throwing and warns in dev', () => {
    const stars = chart.sky?.stars ?? [];
    const withoutSheratan: ChartResponse = {
      ...chart,
      sky: {
        ...(chart.sky as NonNullable<ChartResponse['sky']>),
        stars: stars.filter((star) => star.name !== 'Sharatan'),
      },
    };
    expect(() => renderStrip({ chart: withoutSheratan })).not.toThrow();
    // All Aries segments involved Sheratan → the Aries figure has no lines and no group.
    expect(screen.queryByTestId('sky-figure-aries')).not.toBeInTheDocument();
    expect(screen.getByTestId('sky-figure-gemini')).toBeInTheDocument();
    expect(screen.getByTestId('sky-figure-leo')).toBeInTheDocument();
    const warning = warnCalls
      .map((args) => String(args[0]))
      .find((message) => message.includes('Sheratan') && message.includes('aries'));
    expect(warning).toBeTruthy();
  });

  it('keeps taps clickable below the 10px drag threshold and suppresses clicks at/above it', () => {
    const { onBodySelect, onConstellationSelect } = renderStrip();
    const svg = screen.getByTestId('sky-strip');
    expect(DRAG_SUPPRESS_THRESHOLD_PX).toBe(10);

    // 9px of pointer travel (old threshold swallowed ≥4px): still a tap, pan still moves.
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 200 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 191 });
    fireEvent.pointerUp(svg, { pointerId: 1, clientX: 191 });
    expect(svg).toHaveAttribute('data-pan', '0.90');
    fireEvent.click(screen.getByTestId('sky-body-chiron'));
    expect(onBodySelect).toHaveBeenCalledWith('chiron');
    fireEvent.click(screen.getByTestId('sky-band-aries'));
    expect(onConstellationSelect).toHaveBeenCalledWith('aries');

    // Exactly 10px: treated as a pan and the follow-up click is suppressed for both bodies and bands.
    fireEvent.pointerDown(svg, { pointerId: 2, button: 0, clientX: 200 });
    fireEvent.pointerMove(svg, { pointerId: 2, clientX: 190 });
    fireEvent.pointerUp(svg, { pointerId: 2, clientX: 190 });
    expect(svg).toHaveAttribute('data-pan', '1.90');
    const bodyCalls = onBodySelect.mock.calls.length;
    fireEvent.click(screen.getByTestId('sky-body-chiron'));
    expect(onBodySelect).toHaveBeenCalledTimes(bodyCalls);

    // The next independent tap works again.
    fireEvent.pointerDown(svg, { pointerId: 3, button: 0, clientX: 200 });
    fireEvent.pointerUp(svg, { pointerId: 3, clientX: 200 });
    fireEvent.click(screen.getByTestId('sky-body-chiron'));
    expect(onBodySelect).toHaveBeenCalledTimes(bodyCalls + 1);
  });

  it('reflects selected constellation props on figure lines', () => {
    renderStrip({ selectedConstellation: 'gemini' });
    expect(screen.getByTestId('sky-figure-gemini')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('sky-figure-aries')).toHaveAttribute('data-selected', 'false');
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

  describe('info panel (SPEC §7.14-14a)', () => {
    const EXPECTED_EN = [
      'The dashed gold line is the ecliptic — the plane of our solar system. Sun, Moon and planets never leave it (±7°).',
      'The gold bands are the 13 IAU constellations the plane crosses — the real zodiac: unequal, not the 12 equal signs.',
      '"Mars in Gemini" means Mars is physically standing in front of that territory at the moment of birth.',
      'Stars: only the constellation figures are shown — a bigger dot means a brighter star.',
      'Click a planet, band or line — the wheel and the positions table highlight it too.',
    ];
    const EXPECTED_PT = [
      'A linha dourada tracejada é a eclíptica — o plano do nosso sistema solar. Sol, Lua e planetas nunca saem dela (±7°).',
      'As faixas douradas são as 13 constelações da IAU que o plano atravessa — o zodíaco real: desiguais, não os 12 signos iguais.',
      '"Marte em Gêmeos" significa que Marte está fisicamente diante daquele território no momento do nascimento.',
      'Estrelas: apenas as figuras das constelações são mostradas — um ponto maior indica uma estrela mais brilhante.',
      'Clique em um planeta, faixa ou linha — a roda e a tabela de posições também o destacam.',
    ];

    it('toggles an inline panel from the header info button with aria-expanded/aria-controls', () => {
      renderStrip();
      const button = screen.getByTestId('sky-info-button');
      const section = screen.getByTestId('sky-strip-section');

      // Button sits in the header next to the heading, is print-hidden and collapsed initially.
      const heading = screen.getByRole('heading', { level: 2, name: 'The sky that night' });
      expect(button.parentElement?.contains(heading)).toBe(true);
      expect(button).toHaveAttribute('data-print', 'hide');
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(button).toHaveAttribute('aria-controls', 'sky-info-panel');
      expect(button).toHaveAccessibleName('How to read the sky strip');
      expect(screen.queryByTestId('sky-info-panel')).not.toBeInTheDocument();

      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      const panel = screen.getByTestId('sky-info-panel');
      expect(panel).toHaveAttribute('id', 'sky-info-panel');
      expect(panel).toHaveAttribute('data-print', 'hide');
      // Inline inside the strip section, directly under the header (not a modal/dialog).
      expect(section.contains(panel)).toBe(true);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      const items = within(panel).getAllByRole('listitem');
      expect(items).toHaveLength(5);
      expect(items.map((item) => item.textContent)).toEqual(EXPECTED_EN);
      expect(
        EXPECTED_EN.map((_, index) => en.sky[`info${index + 1}` as keyof typeof en.sky]),
      ).toEqual(EXPECTED_EN);

      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByTestId('sky-info-panel')).not.toBeInTheDocument();
    });

    it('renders the approved pt-BR bullets and button label', async () => {
      renderStrip();
      fireEvent.click(screen.getByTestId('sky-info-button'));
      await changeLanguage('pt-BR');

      await waitFor(() =>
        expect(screen.getByTestId('sky-info-button')).toHaveAccessibleName(ptBR.sky.infoButton),
      );
      const panel = screen.getByTestId('sky-info-panel');
      const items = within(panel).getAllByRole('listitem');
      expect(items.map((item) => item.textContent)).toEqual(EXPECTED_PT);
      expect(
        EXPECTED_PT.map((_, index) => ptBR.sky[`info${index + 1}` as keyof typeof ptBR.sky]),
      ).toEqual(EXPECTED_PT);
      expect(screen.getByTestId('sky-info-button')).toHaveAccessibleName('Como ler a faixa do céu');
    });

    it('closes the panel on Escape without affecting anything else', () => {
      renderStrip();
      fireEvent.click(screen.getByTestId('sky-info-button'));
      expect(screen.getByTestId('sky-info-panel')).toBeInTheDocument();

      fireEvent.keyDown(document, { key: 'Enter' });
      expect(screen.getByTestId('sky-info-panel')).toBeInTheDocument();

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('sky-info-panel')).not.toBeInTheDocument();
      expect(screen.getByTestId('sky-info-button')).toHaveAttribute('aria-expanded', 'false');
    });
  });
});
