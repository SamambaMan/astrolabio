import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

const DEVIATION_ROWS = ['zodiac', 'ophiuchus', 'boundaries', 'dates', 'wholeSign'] as const;
const KEEP_ITEMS = ['houses', 'aspects', 'dignities'] as const;
const DOCTRINE_ITEMS = ['ephemeris', 'frames', 'time', 'precision', 'verification'] as const;
const WHEEL_PARAGRAPHS = ['sectors', 'small', 'caveat', 'houses'] as const;

interface AboutModalProps {
  onClose: () => void;
}

/**
 * About/Method modal (SPEC §7 element 6), seeded from the §1.1 deviation table
 * and the accuracy doctrine. role="dialog" + aria-modal, Escape/backdrop close,
 * focus moved into the dialog and restored to the trigger on close, Tab trap.
 */
export function AboutModal({ onClose }: AboutModalProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    dialog?.focus();

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === dialog)
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [onClose]);

  return (
    <div
      data-testid="about-backdrop"
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-night-950/80 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        tabIndex={-1}
        data-testid="about-dialog"
        className="my-6 w-full max-w-3xl rounded-2xl border border-night-600 bg-night-900 p-5 shadow-2xl sm:p-7"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="about-title" className="font-display text-2xl text-gold-200">
            {t('about.title')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="shrink-0 rounded-full border border-night-600 px-2.5 py-1 text-sm text-night-200 hover:border-gold-400 hover:text-gold-200"
          >
            ×
          </button>
        </div>

        <div className="mt-4 space-y-6 text-sm leading-relaxed text-night-200">
          <p>{t('about.intro')}</p>

          <section aria-labelledby="about-deviations-heading">
            <h3 id="about-deviations-heading" className="mb-2 font-display text-lg text-gold-200">
              {t('about.deviations.heading')}
            </h3>
            <div className="overflow-x-auto rounded-xl border border-night-700">
              <table className="w-full min-w-[560px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-night-600 text-xs text-night-300">
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('about.deviations.convention')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium text-gold-200">
                      {t('about.deviations.astrolabio')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {DEVIATION_ROWS.map((row) => (
                    <tr key={row} className="border-b border-night-800 align-top">
                      <td className="px-3 py-2 text-night-300">
                        {t(`about.deviations.${row}.convention`)}
                      </td>
                      <td className="px-3 py-2 text-night-100">
                        {t(`about.deviations.${row}.astrolabio`)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="about-keeps-heading">
            <h3 id="about-keeps-heading" className="mb-1 font-display text-lg text-gold-200">
              {t('about.keeps.heading')}
            </h3>
            <p className="mb-2 text-night-300">{t('about.keeps.intro')}</p>
            <ul className="list-disc space-y-1 pl-5">
              {KEEP_ITEMS.map((item) => (
                <li key={item}>{t(`about.keeps.${item}`)}</li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="about-doctrine-heading">
            <h3 id="about-doctrine-heading" className="mb-2 font-display text-lg text-gold-200">
              {t('about.doctrine.heading')}
            </h3>
            <ul className="list-disc space-y-1 pl-5">
              {DOCTRINE_ITEMS.map((item) => (
                <li key={item}>{t(`about.doctrine.${item}`)}</li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="about-wheel-heading">
            <h3 id="about-wheel-heading" className="mb-2 font-display text-lg text-gold-200">
              {t('about.wheel.heading')}
            </h3>
            <div className="space-y-2">
              {WHEEL_PARAGRAPHS.map((item) => (
                <p key={item}>{t(`about.wheel.${item}`)}</p>
              ))}
            </div>
          </section>

          <section aria-labelledby="about-provenance-heading">
            <h3 id="about-provenance-heading" className="mb-2 font-display text-lg text-gold-200">
              {t('about.provenance.heading')}
            </h3>
            <p>{t('about.provenance.body')}</p>
          </section>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-gold-500 px-4 py-2 text-sm font-semibold text-night-950 hover:bg-gold-400"
          >
            {t('about.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
