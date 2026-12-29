import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Print / PDF export stylesheet guards (SPEC §7.8, Q9).
 *
 * Visual verification of the printed page is manual (Chrome Cmd+P preview,
 * owner-verified); these tests lock the structural CSS rules that the print
 * layout depends on so they cannot disappear silently.
 */
// Vitest runs from the frontend package root (vite root), where src/index.css lives.
const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

function blockAfter(source: string, startPattern: RegExp, label: string): string {
  const match = startPattern.exec(source);
  if (!match) throw new Error(`CSS block not found: ${label}`);
  const open = source.indexOf('{', match.index);
  if (open === -1) throw new Error(`CSS block has no body: ${label}`);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, index);
    }
  }
  throw new Error(`Unbalanced CSS block: ${label}`);
}

const pageBlock = blockAfter(css, /@page\s*\{/, '@page');
const printBlock = blockAfter(css, /@media print\s*\{/, '@media print');

describe('print stylesheet (SPEC §7.8)', () => {
  it('declares A4 page geometry with 12 mm margins', () => {
    expect(pageBlock).toMatch(/size:\s*A4\s*;/);
    expect(pageBlock).toMatch(/margin:\s*12mm\s*;/);
  });

  it('flips the dark observatory palette to a light print theme inside @media print', () => {
    expect(printBlock).toMatch(/--color-night-950:\s*#ffffff/);
    expect(printBlock).toMatch(/--color-night-100:\s*#111827/);
    expect(printBlock).toMatch(/--color-gold-200:\s*#78350f/);
    expect(printBlock).toMatch(/background:\s*#ffffff\s*!important/);
    expect(printBlock).toMatch(/color:\s*#111827\s*!important/);
    expect(printBlock).toMatch(/background-image:\s*none\s*!important/);
    expect(printBlock).toMatch(/print-color-adjust:\s*exact/);
  });

  it('defines the print-safe wheel palette: dark ink, muted gold/cyan, hairline strokes on white', () => {
    // Backdrop + aspect circle on white
    expect(printBlock).toMatch(
      /\[data-testid=['"]wheel-backdrop['"]\]\s*\{[^}]*fill:\s*#ffffff\s*!important/s,
    );
    // Aspect lines: one print color per aspect type + hairline weight
    for (const type of ['conjunction', 'sextile', 'square', 'trine', 'opposition']) {
      expect(printBlock).toMatch(
        new RegExp(
          `\\[data-aspect=['"]${type}['"]\\]\\s*\\{[^}]*stroke:\\s*#[0-9a-f]{6}\\s*!important`,
          'i',
        ),
      );
    }
    expect(printBlock).toMatch(
      /\[data-testid=['"]aspect-lines['"]\] line\s*\{[^}]*stroke-width:\s*0?\.\d+px\s*!important/s,
    );
    // Body glyphs print as dark ink, not the dark-theme pastel inline fills
    expect(printBlock).toMatch(
      /\[data-testid=['"]bodies['"]\] > g > text\s*\{[^}]*fill:\s*#111827\s*!important/s,
    );
    // Uniform print styling for all 13 sectors (Ophiuchus included, owner
    // ruling BUG #2): one generic rule resets every sector path — including a
    // screen-selected cyan one — to white with a dark hairline outline, an
    // alternating off-white fill by index parity, dark label text, and NO
    // sector-specific rule anywhere in the print stylesheet.
    expect(printBlock).toMatch(
      /\[data-testid=['"]constellation-ring['"]\] > g > path\s*\{[^}]*fill:\s*#ffffff\s*!important[^}]*stroke:\s*#1f2937\s*!important/s,
    );
    expect(printBlock).toMatch(
      /\[data-testid=['"]constellation-ring['"]\] > g:nth-child\(even\) > path\s*\{[^}]*fill:\s*#f8fafc\s*!important/s,
    );
    expect(printBlock).toMatch(
      /\[data-testid=['"]constellation-ring['"]\] > g > text\s*\{[^}]*fill:\s*#111827\s*!important/s,
    );
    expect(printBlock).not.toMatch(/ophiuchus/i);
    expect(printBlock).not.toMatch(/wheel-sector-/);
  });

  it('hides interactive chrome and forces every panel visible except the ingress panel', () => {
    expect(printBlock).toMatch(
      /\[data-print=['"]hide['"]\][^{]*\{[^}]*display:\s*none\s*!important/s,
    );
    expect(printBlock).toMatch(
      /button,\s*input,\s*select,\s*textarea\s*\{[^}]*display:\s*none\s*!important/s,
    );
    expect(printBlock).toMatch(/\[role=['"]tablist['"]\][^{]*\{[^}]*display:\s*none\s*!important/s);
    // Forced-visible panels override the HTML `hidden` attribute on inactive tabs
    expect(printBlock).toMatch(/\[role=['"]tabpanel['"]\]\s*\{[^}]*display:\s*block\s*!important/s);
    // Ingress panel is excluded from print (Q9)
    expect(printBlock).toMatch(
      /\[role=['"]tabpanel['"]\]\[data-print=['"]exclude['"]\]\s*\{[^}]*display:\s*none\s*!important/s,
    );
    // Print-only blocks (birth header, footer) are shown by the print stylesheet
    expect(printBlock).toMatch(
      /\[data-print=['"]print-only['"]\]\s*\{[^}]*display:\s*block\s*!important/s,
    );
  });

  it('sizes the wheel in mm and enforces the page-break rules', () => {
    expect(printBlock).toMatch(
      /svg\[data-testid=['"]chart-wheel['"]\][^{]*\{[^}]*width:\s*\d+(\.\d+)?mm/s,
    );
    expect(printBlock).toMatch(/#chart-wheel\s*\{[^}]*break-inside:\s*avoid/s);
    expect(printBlock).toMatch(
      /svg\[data-testid=['"]chart-wheel['"]\][^{]*\{[^}]*break-inside:\s*avoid/s,
    );
    // break-before: page before the positions table (and the provenance panel
    // starts on its own page, compacted so it clears the fixed footer)
    expect(printBlock).toMatch(/#tab-panel-positions\s*\{[^}]*break-before:\s*page/s);
    expect(printBlock).toMatch(/#tab-panel-provenance\s*\{[^}]*break-before:\s*page/s);
    // break-inside: avoid on table rows
    expect(printBlock).toMatch(/tr\s*\{[^}]*break-inside:\s*avoid/s);
    expect(printBlock).toMatch(/thead\s*\{[^}]*display:\s*table-header-group/s);
  });

  it('fixes the provenance footer so it repeats on every printed page', () => {
    expect(printBlock).toMatch(/\[data-testid=['"]print-footer['"]\]\s*\{[^}]*position:\s*fixed/s);
    expect(printBlock).toMatch(/\[data-testid=['"]print-footer['"]\]\s*\{[^}]*bottom:\s*0/s);
    expect(printBlock).toMatch(
      /\[data-testid=['"]print-header['"]\]\s*\{[^}]*display:\s*block\s*!important/s,
    );
  });
});
