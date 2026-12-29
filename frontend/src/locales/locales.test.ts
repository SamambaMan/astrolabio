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

  it('provide the derived-timezone badge keys in both languages (SPEC §7.11, 1.23)', () => {
    const badgeKeys = ['input.derivedTimezone', 'input.derivedTimezoneHint'];
    for (const key of badgeKeys) {
      expect(enFlat[key], `en:${key}`).toBeTruthy();
      expect(ptFlat[key], `pt-BR:${key}`).toBeTruthy();
    }
    expect(placeholders(enFlat['input.derivedTimezone'] ?? '')).toEqual(['zone']);
    expect(placeholders(ptFlat['input.derivedTimezone'] ?? '')).toEqual(['zone']);
    expect(i18n.getFixedT('en')('input.derivedTimezone', { zone: 'America/Sao_Paulo' })).toBe(
      'Time zone derived from location: America/Sao_Paulo',
    );
    expect(i18n.getFixedT('pt-BR')('input.derivedTimezone', { zone: 'America/Sao_Paulo' })).toBe(
      'Fuso horário derivado da localização: America/Sao_Paulo',
    );
  });
});
