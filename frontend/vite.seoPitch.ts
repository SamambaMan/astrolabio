import type { Plugin } from 'vite';
import en from './src/locales/en.json' with { type: 'json' };

export const SEO_PITCH_PLACEHOLDER = '<!--seo-pitch-->';

/** Escape text for safe inclusion in static HTML (SPEC §7.13). */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Static pitch markup built from the same en.json keys the UI renders. */
export function seoPitchMarkup(): string {
  return `<h1>${escapeHtml(en.about.title)}</h1>\n      <p>${escapeHtml(en.about.intro)}</p>`;
}

/** Replace the placeholder in index.html; leave HTML untouched if absent. */
export function injectSeoPitch(html: string): string {
  if (!html.includes(SEO_PITCH_PLACEHOLDER)) return html;
  return html.replace(SEO_PITCH_PLACEHOLDER, () => seoPitchMarkup());
}

/**
 * Build-time static landing copy (SPEC §7.13): injects `about.title` (h1) and
 * `about.intro` (p) from src/locales/en.json — the same source the UI renders —
 * into the `<!--seo-pitch-->` placeholder inside #root. Runs in dev and prod
 * via transformIndexHtml so dev/prod stay symmetric (SPEC §10.4).
 */
export function seoPitchPlugin(): Plugin {
  return {
    name: 'astrolabio-seo-pitch',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => injectSeoPitch(html),
    },
  };
}
