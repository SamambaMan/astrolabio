import { useTranslation } from 'react-i18next';
import { changeLanguage, intlLocale } from '../i18n';
import type { SupportedLanguage } from '../i18n';

const LANGUAGES: readonly { code: SupportedLanguage; labelKey: string }[] = [
  { code: 'en', labelKey: 'nav.languageEn' },
  { code: 'pt-BR', labelKey: 'nav.languagePtBr' },
];

interface HeaderProps {
  onOpenAbout: () => void;
}

/**
 * Top bar: title, language switch (§7.6, persisted in localStorage),
 * Print / Save as PDF (§7.8, browser print) and About/Method. Hidden in print.
 */
export function Header({ onOpenAbout }: HeaderProps) {
  const { t, i18n } = useTranslation();
  const current = intlLocale(i18n.language);

  return (
    <header
      data-print="hide"
      className="border-b border-night-700/80 bg-night-950/70 backdrop-blur"
    >
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-baseline gap-3">
          <span aria-hidden="true" className="text-lg text-gold-400">
            ✦
          </span>
          <div>
            <h1 className="font-display text-2xl leading-none tracking-wide text-gold-200">
              {t('app.title')}
            </h1>
            <p className="mt-1 text-xs text-night-300">{t('app.tagline')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div
            role="group"
            aria-label={t('nav.language')}
            className="flex items-center rounded-full border border-night-600 bg-night-900 p-0.5 text-xs"
          >
            {LANGUAGES.map(({ code, labelKey }) => {
              const active = current === code;
              return (
                <button
                  key={code}
                  type="button"
                  lang={code}
                  aria-pressed={active}
                  onClick={() => void changeLanguage(code)}
                  className={
                    active
                      ? 'rounded-full bg-gold-500/90 px-2.5 py-1 font-semibold text-night-950'
                      : 'rounded-full px-2.5 py-1 text-night-200 hover:text-gold-200'
                  }
                >
                  {t(labelKey)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="print-button"
            onClick={() => {
              if (typeof window.print === 'function') window.print();
            }}
            className="rounded-full border border-night-500 px-3 py-1.5 text-xs font-medium text-night-100 hover:border-gold-400 hover:text-gold-200"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className="mr-1.5 inline-block h-3.5 w-3.5 align-[-2px]"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4.5 6V2.5h7V6" />
              <rect x="2" y="6" width="12" height="5.5" rx="1" />
              <path d="M4.5 9.5h7v4h-7z" />
            </svg>
            {t('nav.print')}
          </button>

          <button
            type="button"
            onClick={onOpenAbout}
            aria-haspopup="dialog"
            className="rounded-full border border-night-500 px-3 py-1.5 text-xs font-medium text-night-100 hover:border-gold-400 hover:text-gold-200"
          >
            {t('nav.about')}
          </button>
        </div>
      </div>
    </header>
  );
}
