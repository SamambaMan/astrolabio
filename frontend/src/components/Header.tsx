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

/** Top bar: title, language switch (§7.6, persisted in localStorage), About/Method. */
export function Header({ onOpenAbout }: HeaderProps) {
  const { t, i18n } = useTranslation();
  const current = intlLocale(i18n.language);

  return (
    <header className="border-b border-night-700/80 bg-night-950/70 backdrop-blur">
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
