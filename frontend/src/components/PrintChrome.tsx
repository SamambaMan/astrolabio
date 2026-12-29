import { useTranslation } from 'react-i18next';
import type { ChartResponse } from '../api/types';
import { intlLocale } from '../i18n';
import {
  formatInstant,
  formatSecondsValue,
  formatSignedDecimal,
  formatUtcOffset,
  formatWallClock,
} from '../lib/format';

interface PrintChromeProps {
  chart: ChartResponse | null;
}

/**
 * Print-only birth-data header block (SPEC §7.8): hidden on screen via the
 * `hidden` attribute, shown at the top of page 1 by the print stylesheet.
 * Prints in the active UI language (Intl formatting included).
 */
export function PrintHeader({ chart }: PrintChromeProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);

  let zoneLabel = '';
  let utcLabel = '';
  if (chart) {
    const offsetLabel = formatUtcOffset(chart.birth.utc_offset_seconds, locale);
    zoneLabel = chart.birth.tz ? `${chart.birth.tz} (${offsetLabel})` : offsetLabel;
    utcLabel = formatInstant(chart.birth.utc_datetime, locale, {
      timeZone: 'UTC',
      dateStyle: 'medium',
      timeStyle: 'long',
    });
  }

  return (
    // Inline display:none hides it on screen without the `hidden` attribute,
    // whose Tailwind preflight rule is !important in @layer base and would beat
    // the unlayered print rule that reveals this block.
    <div data-testid="print-header" data-print="print-only" style={{ display: 'none' }}>
      <p className="print-brand font-display">{t('app.title')}</p>
      <p className="print-tagline">{t('app.tagline')}</p>
      {chart && (
        <div className="print-birth">
          <p data-testid="print-birth-time">
            {t('print.birthTime', {
              time: formatWallClock(chart.birth.datetime_local, locale),
              zone: zoneLabel,
            })}
          </p>
          <p data-testid="print-birth-place">
            {t('print.birthPlace', {
              lat: formatSignedDecimal(chart.birth.latitude, locale, 4),
              lon: formatSignedDecimal(chart.birth.longitude, locale, 4),
            })}
          </p>
          <p data-testid="print-birth-utc">{t('print.birthUtc', { utc: utcLabel })}</p>
          <p data-testid="print-birth-houses">
            {t('print.birthHouses', { house: t(`houseSystems.${chart.house_system}`) })}
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Repeating provenance footer (SPEC §7.8): `position: fixed` in print so Chrome
 * repeats it on every printed page — brand line + frame, ΔT (TT − UT1),
 * ephemeris mode and computed_at from the chart response meta.
 */
export function PrintFooter({ chart }: PrintChromeProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);

  return (
    <div data-testid="print-footer" data-print="print-only" style={{ display: 'none' }}>
      <p className="print-footer-brand">{t('print.footerBrand')}</p>
      {chart && (
        <p className="print-footer-meta" data-testid="print-footer-meta">
          {t('print.footerMeta', {
            frame: chart.meta.frame,
            deltaT: formatSecondsValue(chart.meta.delta_t, locale, 1),
            ephemerisMode: chart.meta.ephemeris_mode,
            computedAt: formatInstant(chart.meta.computed_at, locale, {
              dateStyle: 'medium',
              timeStyle: 'medium',
            }),
          })}
        </p>
      )}
    </div>
  );
}
