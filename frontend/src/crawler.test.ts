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

  it('never points at a sitemap that does not exist', () => {
    expect(robots).not.toMatch(/^Sitemap:/im);
    expect(existsSync(resolve(root, 'public/sitemap.xml'))).toBe(false);
  });

  it('uses only LF endings, ends with a newline, and stays tiny', () => {
    expect(robots).not.toMatch('\r');
    expect(robots.endsWith('\n')).toBe(true);
    expect(Buffer.byteLength(robots, 'utf8')).toBeLessThan(4 * 1024);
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
