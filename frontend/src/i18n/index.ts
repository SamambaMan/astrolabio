/**
 * i18n setup (SPEC §7.6): react-i18next with JSON resource files.
 * - `src/locales/en.json` is the source language; `pt-BR.json` mirrors it
 *   (key parity is enforced by `src/locales/locales.test.ts`).
 * - Language choice persists in localStorage (`astrolabio.lang`).
 * - Adding a language = one new JSON file registered here; no component changes.
 */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../locales/en.json';
import ptBR from '../locales/pt-BR.json';

export const SUPPORTED_LANGUAGES = ['en', 'pt-BR'] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];
export const LANGUAGE_STORAGE_KEY = 'astrolabio.lang';

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

/** Map any BCP 47-ish tag (e.g. "pt", "pt-PT", "en-GB") onto a supported language. */
export function matchSupportedLanguage(tag: string | null | undefined): SupportedLanguage | null {
  if (!tag) return null;
  if (isSupportedLanguage(tag)) return tag;
  const lower = tag.toLowerCase();
  if (lower === 'pt' || lower.startsWith('pt-')) return 'pt-BR';
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  return null;
}

function readStoredLanguage(): SupportedLanguage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return matchSupportedLanguage(localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function persistLanguage(language: SupportedLanguage): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    }
  } catch {
    // Storage can be unavailable (private mode); language still switches in memory.
  }
}

export function detectInitialLanguage(): SupportedLanguage {
  const stored = readStoredLanguage();
  if (stored) return stored;
  try {
    if (typeof navigator !== 'undefined') {
      const candidates = navigator.languages ?? [navigator.language];
      for (const candidate of candidates) {
        const matched = matchSupportedLanguage(candidate);
        if (matched) return matched;
      }
    }
  } catch {
    // ignore and fall back to English
  }
  return 'en';
}

export function applyDocumentLanguage(language: string): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language;
  }
}

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    resources: {
      en: { translation: en },
      'pt-BR': { translation: ptBR },
    },
    lng: detectInitialLanguage(),
    fallbackLng: 'en',
    supportedLngs: [...SUPPORTED_LANGUAGES],
    initAsync: false,
    interpolation: { escapeValue: false },
    returnNull: false,
  });
}

/** Switch language, persist the choice and keep <html lang> in sync. */
export function changeLanguage(language: SupportedLanguage): Promise<unknown> {
  persistLanguage(language);
  applyDocumentLanguage(language);
  return i18n.changeLanguage(language);
}

/** Locale string for Intl formatters from an i18n language value. */
export function intlLocale(language: string | undefined): SupportedLanguage {
  return matchSupportedLanguage(language) ?? 'en';
}

export default i18n;
