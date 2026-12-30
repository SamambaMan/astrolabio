import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { injectSeoPitch, seoPitchPlugin, SEO_PITCH_PLACEHOLDER } from '../vite.seoPitch';
import en from './locales/en.json';

/**
 * Static landing copy (SPEC §7.13): the HTML shell must carry the pitch from
 * src/locales/en.json — the same source the UI renders — via the committed
 * Vite transformIndexHtml plugin (dev + prod symmetric).
 */
const root = process.cwd();
const indexHtml = readFileSync(resolve(root, 'index.html'), 'utf8');

type HtmlTransformHook = (html: string, ctx: never) => unknown;

function transformViaPlugin(html: string): string {
  const hook = seoPitchPlugin().transformIndexHtml;
  const handler = (typeof hook === 'function' ? hook : hook?.handler) as
    HtmlTransformHook | undefined;
  if (!handler) throw new Error('seoPitchPlugin has no transformIndexHtml handler');
  const result = handler(html, {} as never);
  if (typeof result !== 'string') throw new Error('unexpected non-string transform result');
  return result;
}

describe('static landing copy (SPEC §7.13)', () => {
  it('index.html carries the seo-pitch placeholder inside #root', () => {
    expect(indexHtml).toMatch(/<div id="root">\s*<!--seo-pitch-->\s*<\/div>/);
  });

  it('plugin injects about.title and about.intro from en.json', () => {
    const fixture = '<div id="root"><!--seo-pitch--></div>';
    const html = transformViaPlugin(fixture);

    expect(html).not.toContain(SEO_PITCH_PLACEHOLDER);
    // HTML escaping is applied: about.title contains a literal "&".
    expect(html).toContain('&amp;');

    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('#root h1')?.textContent).toBe(en.about.title);
    expect(doc.querySelector('#root p')?.textContent).toBe(en.about.intro);
  });

  it('leaves HTML without the placeholder unchanged', () => {
    const fixture = '<div id="root"></div>';
    expect(transformViaPlugin(fixture)).toBe(fixture);
    expect(injectSeoPitch(fixture)).toBe(fixture);
  });
});
