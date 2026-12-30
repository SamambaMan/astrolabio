import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Crawler / AI-agent access guards (SPEC §7.12).
 *
 * robots.txt and llms.txt are static English-only crawler metadata in
 * public/ (same i18n parity exemption as the OG tags, §7.9). They ride the
 * existing serve_spa route with Cache-Control: no-cache; Cloudflare's zone
 * Browser Cache TTL may override that at the edge — first-deploy verification
 * (purge + confirm origin copy wins over the edge default) is a runbook step,
 * not testable here.
 */
const root = process.cwd();
const robots = readFileSync(resolve(root, 'public/robots.txt'), 'utf8');
const llms = readFileSync(resolve(root, 'public/llms.txt'), 'utf8');

describe('robots.txt (SPEC §7.12)', () => {
  it('wildcard-allows every crawler and declares zero Disallow rules', () => {
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Allow: \/$/m);
    expect(robots).not.toMatch(/^Disallow:/im);
  });

  it('explicitly allows the major AI crawler tokens, Google-Extended first', () => {
    // Google-Extended is the Gemini/Vertex fetch token from the 2026-12-30
    // incident (root cause was Cloudflare AI-scraper blocking, not robots.txt)
    for (const token of [
      'Google-Extended',
      'GPTBot',
      'ChatGPT-User',
      'ClaudeBot',
      'PerplexityBot',
      'Applebot-Extended',
      'CCBot',
      'Bytespider',
    ]) {
      const group = new RegExp(`^User-agent: ${token}$`, 'm');
      expect(robots, `missing User-agent group: ${token}`).toMatch(group);
    }
    // every group (wildcard included) is followed by an Allow
    const groups = robots.split(/^User-agent: /m).slice(1);
    for (const group of groups) {
      expect(group, `group without Allow: ${group.split('\n')[0]}`).toMatch(
        /^[\w*-]+\r?\nAllow: \//,
      );
    }
  });

  it('declares the sitemap that now exists (SPEC §7.13)', () => {
    expect(robots).toMatch(/^Sitemap: https:\/\/astrolabio\.samamba\.dev\/sitemap\.xml$/m);
    expect(existsSync(resolve(root, 'public/sitemap.xml'))).toBe(true);
  });

  it('uses only LF endings, ends with a newline, and stays tiny', () => {
    expect(robots).not.toMatch('\r');
    expect(robots.endsWith('\n')).toBe(true);
    expect(Buffer.byteLength(robots, 'utf8')).toBeLessThan(4 * 1024);
  });
});

describe('sitemap.xml (SPEC §7.13)', () => {
  const sitemapPath = resolve(root, 'public/sitemap.xml');
  const sitemap = existsSync(sitemapPath) ? readFileSync(sitemapPath, 'utf8') : '';

  it('exists, is well-formed XML, and lists only the single public screen', () => {
    expect(existsSync(sitemapPath)).toBe(true);
    const doc = new DOMParser().parseFromString(sitemap, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.documentElement.tagName).toBe('urlset');
    expect(doc.documentElement.namespaceURI).toBe('http://www.sitemaps.org/schemas/sitemap/0.9');
    const urls = [...doc.getElementsByTagName('url')];
    expect(urls).toHaveLength(1);
    const locs = [...doc.getElementsByTagName('loc')];
    expect(locs).toHaveLength(1);
    expect(locs[0]?.textContent).toBe('https://astrolabio.samamba.dev/');
  });

  it('has no <lastmod> (no per-build churn for a URL that never changes)', () => {
    expect(sitemap).not.toMatch(/<lastmod\b/i);
    const doc = new DOMParser().parseFromString(sitemap, 'application/xml');
    expect(doc.getElementsByTagName('lastmod')).toHaveLength(0);
  });

  it('uses only LF endings, ends with a newline, and stays tiny', () => {
    expect(sitemap).not.toMatch('\r');
    expect(sitemap.endsWith('\n')).toBe(true);
    expect(Buffer.byteLength(sitemap, 'utf8')).toBeLessThan(2 * 1024);
  });
});

describe('Google site verification (SPEC §7.13-5)', () => {
  it('declares the google-site-verification meta tag in index.html', () => {
    // The token proves site control to Google; it is public by design (both
    // the file and meta methods publish a readable proof — §7.13-5). It
    // grants Search Console dashboard access only, never site access.
    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    const match = /<meta\s+name="google-site-verification"\s+content="([^"]+)"/.exec(html);
    expect(match, 'verification meta tag missing from index.html').toBeTruthy();
    expect(match?.[1]).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    // must be in <head>, not body
    expect(html.indexOf('google-site-verification')).toBeLessThan(html.indexOf('<body'));
  });

  it('is documented as the Search Console verification method in SPEC §7.13-5', () => {
    const spec = readFileSync(resolve(root, '..', 'docs', 'SPEC.md'), 'utf8');
    expect(spec).toContain('HTML `<meta>` tag');
    expect(spec).toContain('public by design');
  });
});

describe('llms.txt (SPEC §7.12)', () => {
  it('follows the llmstxt.org shape: H1, blockquote summary, sections', () => {
    expect(llms.startsWith('# Astrolabio\n')).toBe(true);
    expect(llms).toMatch(/^> .+/m);
    expect(llms).toMatch(/^## API$/m);
    expect(llms).toMatch(/^## Optional sections$/m);
  });

  it('points agents at the machine-readable API surface', () => {
    expect(llms).toContain('https://astrolabio.samamba.dev/openapi.json');
    expect(llms).toContain('https://astrolabio.samamba.dev/docs');
    expect(llms).toContain('POST /api/chart');
    expect(llms).toContain('GET /api/capabilities');
  });

  it('links only absolute https URLs (agents do not resolve relative paths)', () => {
    const links = [...llms.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1] ?? '');
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link, `non-absolute link: ${link}`).toMatch(/^https:\/\//);
    }
    // no localhost / placeholder leaks
    expect(llms).not.toMatch(/localhost|127\.0\.0\.1|example\.com/);
  });

  it('uses only LF endings, ends with a newline, and stays tiny', () => {
    expect(llms).not.toMatch('\r');
    expect(llms.endsWith('\n')).toBe(true);
    expect(Buffer.byteLength(llms, 'utf8')).toBeLessThan(8 * 1024);
  });
});
