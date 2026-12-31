/**
 * Open Graph card render root (SPEC §7.9, Q10) — dev-time only.
 *
 * Loaded by og.html and screenshotted by scripts/generate-og.mjs at 1200x630.
 * The wheel is the REAL `ChartWheel` component fed with the deterministic demo
 * chart fixture (`src/api/mocks.ts`) — never a redrawn replica (no-drift rule).
 * Crawler metadata/art is English-only by design (Q10), so this page does not
 * contribute any strings to the app locale files and is not part of the app
 * bundle (`main.tsx` never imports it; Vite builds index.html only).
 */
import { createRoot } from 'react-dom/client';
import './index.css';
import './og.css';
import { MOCK_DEFAULT_BIRTH, mockChart, mockConstellations } from './api/mocks';
import { ChartWheel } from './components/ChartWheel';
import i18n from './i18n';
import type { ConstellationLabelEntry } from './components/WheelTooltip';

const demoChart = mockChart({ birth: MOCK_DEFAULT_BIRTH, house_system: 'placidus' });

const constellationIndex = new Map<string, ConstellationLabelEntry>();
for (const entry of mockConstellations().constellations) {
  constellationIndex.set(entry.name, { glyph: entry.glyph, abbreviation: entry.abbreviation });
}

const noop = (): void => {};

export function OgCard() {
  return (
    <div className="og-canvas">
      <div className="og-brand">
        <p className="og-kicker">
          <span aria-hidden="true">✦</span>
          The real sky, not the convention
        </p>
        <h1 className="og-title">Astrolabio</h1>
        <p className="og-tagline">
          Astronomically accurate natal charts over the 13 real IAU constellations.
        </p>
        <div className="og-rule" />
        <p className="og-url">astrolabio.samamba.dev</p>
      </div>
      <div className="og-wheel">
        <ChartWheel
          chart={demoChart}
          constellationIndex={constellationIndex}
          activeBody={null}
          selectedBody={null}
          selectedConstellation={null}
          onBodyHover={noop}
          onBodySelect={noop}
          onConstellationSelect={noop}
        />
      </div>
    </div>
  );
}

async function boot(): Promise<void> {
  // Force English so visible wheel text (Asc/MC/℞) is deterministic on any locale.
  await i18n.changeLanguage('en');
  const container = document.getElementById('og-root');
  if (!container) throw new Error('og-root container not found');
  createRoot(container).render(<OgCard />);
  // Two frames let layout + paint settle before the capture script proceeds.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      (window as Window & { __OG_READY__?: boolean }).__OG_READY__ = true;
    });
  });
}

void boot();
