import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import i18n from '../i18n';
import en from './en.json';
import ptBR from './pt-BR.json';

type LocaleTree = { [key: string]: string | LocaleTree };

function flatten(tree: LocaleTree, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else Object.assign(out, flatten(value, path));
  }
  return out;
}

function placeholders(message: string): string[] {
  return [...message.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((match) => match[1] ?? '').sort();
}

const enFlat = flatten(en as LocaleTree);
const ptFlat = flatten(ptBR as LocaleTree);

describe('locale files (en source, pt-BR parity)', () => {
  it('have exactly the same key set', () => {
    const enKeys = Object.keys(enFlat).sort();
    const ptKeys = Object.keys(ptFlat).sort();
    expect(ptKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(300);
  });

  it('contain no empty strings', () => {
    for (const [key, value] of Object.entries(enFlat)) {
      expect(value.trim(), `en:${key}`).not.toBe('');
    }
    for (const [key, value] of Object.entries(ptFlat)) {
      expect(value.trim(), `pt-BR:${key}`).not.toBe('');
    }
  });

  it('use identical interpolation placeholders in both languages', () => {
    for (const key of Object.keys(enFlat)) {
      const enValue = enFlat[key] ?? '';
      const ptValue = ptFlat[key] ?? '';
      expect(placeholders(ptValue), key).toEqual(placeholders(enValue));
    }
  });

  it('interpolates every locale key with dummy values and leaves no raw {{placeholders}} (BUG #1 class guard)', () => {
    const locales: ReadonlyArray<readonly [string, Record<string, string>]> = [
      ['en', enFlat],
      ['pt-BR', ptFlat],
    ];
    for (const [language, flat] of locales) {
      const t = i18n.getFixedT(language);
      for (const [key, message] of Object.entries(flat)) {
        const vars = placeholders(message);
        const options: Record<string, string> = {};
        for (const name of vars) options[name] = 'DUMMY';
        const rendered = t(key, options);
        // Missing keys return the key itself; malformed braces survive interpolation.
        expect(rendered, `${language}:${key}`).not.toContain('{{');
        expect(rendered, `${language}:${key}`).not.toContain('}}');
        // Every declared placeholder must actually be substituted by i18next.
        if (vars.length > 0) expect(rendered, `${language}:${key}`).toContain('DUMMY');
      }
    }
  });

  it('localize every enum identifier the UI looks up', () => {
    const hasAll = (prefix: string, values: readonly string[]) => {
      for (const value of values) {
        expect(enFlat[`${prefix}.${value}`], `en:${prefix}.${value}`).toBeTruthy();
        expect(ptFlat[`${prefix}.${value}`], `pt-BR:${prefix}.${value}`).toBeTruthy();
      }
    };
    hasAll('bodies', [
      'sun',
      'moon',
      'mercury',
      'venus',
      'mars',
      'jupiter',
      'saturn',
      'uranus',
      'neptune',
      'pluto',
      'true_node',
      'chiron',
    ]);
    hasAll('houseSystems', ['placidus', 'koch', 'regiomontanus', 'campanus', 'equal']);
    hasAll('aspects', ['conjunction', 'sextile', 'square', 'trine', 'opposition']);
    hasAll('tabs', ['positions', 'ingresses', 'provenance']);
    hasAll('dst', ['earlier', 'later']);
    hasAll('chironReason', ['outside_chiron_coverage']);
    hasAll('errors', [
      'generic',
      'network',
      'validation',
      'unknown',
      'year_out_of_range',
      'invalid_timezone',
      'timezone_unresolved',
      'upstream_unavailable',
      'internal_error',
    ]);
    // The 13 ecliptic constellations + the off-ecliptic true-constellation case used by the demo chart
    hasAll('constellations', [
      'aries',
      'taurus',
      'gemini',
      'cancer',
      'leo',
      'virgo',
      'libra',
      'scorpius',
      'ophiuchus',
      'sagittarius',
      'capricornus',
      'aquarius',
      'pisces',
      'serpens',
    ]);
    expect(Object.keys(en.constellations)).toHaveLength(88);
    expect(Object.keys(ptBR.constellations)).toHaveLength(88);
  });

  it('provide the print entry point and print header/footer keys in both languages (SPEC §7.8)', () => {
    const printKeys = [
      'nav.print',
      'print.birthTime',
      'print.birthPlace',
      'print.birthUtc',
      'print.birthHouses',
      'print.footerBrand',
      'print.footerMeta',
    ];
    for (const key of printKeys) {
      expect(enFlat[key], `en:${key}`).toBeTruthy();
      expect(ptFlat[key], `pt-BR:${key}`).toBeTruthy();
    }
    expect(enFlat['nav.print']).toBe('Print / Save as PDF');
    expect(ptFlat['nav.print']).toBe('Imprimir / Salvar em PDF');
    // Footer brand line required by §7.8
    expect(enFlat['print.footerBrand']).toContain('Astrolabio');
    expect(ptFlat['print.footerBrand']).toContain('Astrolabio');
  });

  it('provide the share-link keys in both languages (SPEC §7.10)', () => {
    const shareKeys = [
      'input.share.button',
      'input.share.copied',
      'input.share.shared',
      'input.share.privacy',
      'input.share.manualLabel',
      'input.share.manualHint',
      'input.share.unavailable',
    ];
    for (const key of shareKeys) {
      expect(enFlat[key], `en:${key}`).toBeTruthy();
      expect(ptFlat[key], `pt-BR:${key}`).toBeTruthy();
    }
    expect(enFlat['input.share.privacy']).toBe(
      'Anyone with this link can see these birth details.',
    );
    expect(ptFlat['input.share.privacy']).toBe(
      'Qualquer pessoa com este link pode ver estes dados de nascimento.',
    );
  });

  it('provide the footer feedback copy in both languages (SPEC §7.1 element 7)', () => {
    for (const key of ['app.footerIssues', 'app.footerIssuesLink']) {
      expect(enFlat[key], `en:${key}`).toBeTruthy();
      expect(ptFlat[key], `pt-BR:${key}`).toBeTruthy();
    }
    expect(enFlat['app.footerIssues']).toBe(
      'Mercury retrograde is not an excuse. Found a bug or have a suggestion?',
    );
    expect(enFlat['app.footerIssuesLink']).toBe('Open an issue');
    expect(ptFlat['app.footerIssues']).toBe(
      'Mercúrio retrógrado não é desculpa. Achou um bug ou tem uma sugestão?',
    );
    expect(ptFlat['app.footerIssuesLink']).toBe('Abra uma issue');
    // Real translation, not copies of the English source.
    expect(ptFlat['app.footerIssues']).not.toBe(enFlat['app.footerIssues']);
    expect(ptFlat['app.footerIssuesLink']).not.toBe(enFlat['app.footerIssuesLink']);
  });

  it('provide the sky strip keys, exact approved Moon footnote and tooltips in both languages (SPEC §7.14)', () => {
    const skyKeys = [
      'sky.heading',
      'sky.hint',
      'sky.placeholder',
      'sky.ariaLabel',
      'sky.eclipticLabel',
      'sky.longitudeAxis',
      'sky.moonFootnote',
      'sky.bodyAria',
      'sky.bandAria',
      'sky.infoButton',
      'sky.info1',
      'sky.info2',
      'sky.info3',
      'sky.info4',
      'sky.info5',
      'sky.tooltip.hr',
      'sky.tooltip.magnitude',
      'sky.tooltip.starTitle',
      'sky.tooltip.constellation',
      'sky.tooltip.degree',
      'provenance.skyHeading',
      'provenance.skyStars',
      'provenance.skyStarsUnavailable',
      'provenance.skyFrame',
      'provenance.skyFrameNote',
      'provenance.skyMagnitudeLimit',
      'provenance.skyStyle',
      'provenance.skyStyleNote',
      'provenance.skyMoonPosition',
    ];
    for (const key of skyKeys) {
      expect(enFlat[key], `en:${key}`).toBeTruthy();
      expect(ptFlat[key], `pt-BR:${key}`).toBeTruthy();
    }
    expect(enFlat['sky.moonFootnote']).toBe(
      'Moon shown from geocentric position — may differ up to ~1° in altitude from the naked-eye view.',
    );
    expect(ptFlat['sky.moonFootnote']).toBeTruthy();
    expect(ptFlat['sky.moonFootnote']).not.toBe(enFlat['sky.moonFootnote']);
    expect(enFlat['sky.eclipticLabel']).toBe('ECLIPTIC · THE SOLAR PLANE');
    expect(ptFlat['sky.eclipticLabel']).not.toBe(enFlat['sky.eclipticLabel']);
  });

  it('provide the sky info-panel bullets in both languages (SPEC §7.14-14a)', () => {
    expect(enFlat['sky.info1']).toBe(
      'The dashed gold line is the ecliptic — the plane of our solar system. Sun, Moon and planets never leave it (±7°).',
    );
    expect(enFlat['sky.info2']).toBe(
      'The gold bands are the 13 IAU constellations the plane crosses — the real zodiac: unequal, not the 12 equal signs.',
    );
    expect(enFlat['sky.info3']).toBe(
      '"Mars in Gemini" means Mars is physically standing in front of that territory at the moment of birth.',
    );
    expect(enFlat['sky.info4']).toBe(
      'Stars: only the constellation figures are shown — a bigger dot means a brighter star.',
    );
    expect(enFlat['sky.info5']).toBe(
      'Click a planet, band or line — the wheel and the positions table highlight it too.',
    );
    for (let i = 1; i <= 5; i += 1) {
      expect(ptFlat[`sky.info${i}`], `pt-BR:sky.info${i}`).toBeTruthy();
      expect(ptFlat[`sky.info${i}`]).not.toBe(enFlat[`sky.info${i}`]);
    }
  });

  it('provide the timezone_unresolved error message in both languages (SPEC §7.11 v3, contract 0.5.0)', () => {
    for (const key of ['errors.timezone_unresolved', 'errors.invalid_timezone']) {
      expect(enFlat[key], `en:${key}`).toBeTruthy();
      expect(ptFlat[key], `pt-BR:${key}`).toBeTruthy();
    }
    expect(enFlat['errors.timezone_unresolved']).toMatch(/no time zone/i);
    expect(ptFlat['errors.timezone_unresolved']).toMatch(/fuso horário/i);
    // Real translation, not a copy of the English source.
    expect(ptFlat['errors.timezone_unresolved']).not.toBe(enFlat['errors.timezone_unresolved']);
    expect(i18n.getFixedT('pt-BR')('errors.timezone_unresolved')).toContain(
      'Estas coordenadas não têm fuso horário',
    );
  });

  it('no longer ships timezone input/badge copy in either language (SPEC §7.11 v3)', () => {
    const removed = [
      'input.tzModeLabel',
      'input.tzModeIana',
      'input.tzModeOffset',
      'input.tzLabel',
      'input.tzPlaceholder',
      'input.tzHint',
      'input.derivedTimezone',
      'input.derivedTimezoneHint',
      'input.offsetLabel',
      'input.offsetHint',
      'input.errors.tzRequired',
      'input.errors.tzInvalid',
      'input.errors.offsetRequired',
      'input.errors.offsetInvalid',
      'input.errors.offsetRange',
    ];
    for (const key of removed) {
      expect(enFlat[key], `en:${key}`).toBeUndefined();
      expect(ptFlat[key], `pt-BR:${key}`).toBeUndefined();
    }

    // Usage-orphan guard: parity alone does not catch a removed key still
    // referenced by t()/i18n.t() in src (which would render the raw key).
    const srcRoot = join(import.meta.dirname, '..');
    const files: string[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          files.push(path);
        }
      }
    };
    walk(srcRoot);
    for (const path of files) {
      const source = readFileSync(path, 'utf8');
      for (const key of removed) {
        expect(source, `removed key ${key} referenced in ${path}`).not.toContain(key);
      }
    }
  });
});
