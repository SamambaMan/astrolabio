import { useTranslation } from 'react-i18next';
import type { OffsetPreference, ResolvedBirth } from '../api/types';
import { intlLocale } from '../i18n';
import { formatInstant, formatOffsetSuffix, formatUtcOffset, formatWallClock } from '../lib/format';

interface DstBannerProps {
  birth: ResolvedBirth;
  /** Offset preference the displayed chart was resolved with. */
  preference: OffsetPreference;
  busy: boolean;
  onOverride: () => void;
}

/**
 * DST-ambiguity warning banner (SPEC §3.6 Q7, §7): shows why the wall-clock
 * time is ambiguous/nonexistent, which offset was applied, and offers the
 * one-click override to the other offset. Renders nothing for ordinary times.
 */
export function DstBanner({ birth, preference, busy, onOverride }: DstBannerProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);

  if (!birth.ambiguous && !birth.nonexistent) return null;

  const isAmbiguous = birth.ambiguous;
  const time = formatWallClock(birth.datetime_local, locale);
  const zone = birth.tz ?? formatUtcOffset(birth.utc_offset_seconds, locale);
  const offset = formatOffsetSuffix(birth.utc_offset_seconds, locale);
  const resolvedUtc = formatInstant(birth.utc_datetime, locale, {
    timeZone: 'UTC',
    dateStyle: 'medium',
    timeStyle: 'long',
  });
  const canOverride = birth.tz !== null;

  return (
    <div
      role="status"
      data-testid="dst-banner"
      className="space-y-2 rounded-xl border border-gold-500/60 bg-gold-500/10 p-3 text-xs text-gold-100"
    >
      <p className="font-display text-sm text-gold-200">
        {t(isAmbiguous ? 'dst.ambiguousTitle' : 'dst.nonexistentTitle')}
      </p>
      <p className="leading-relaxed">
        {t(isAmbiguous ? 'dst.ambiguousBody' : 'dst.nonexistentBody', {
          time,
          tz: zone,
          preference: t(`dst.${preference}`),
          offset,
        })}
      </p>
      <p className="font-mono text-[11px] text-gold-200/90">
        {t('dst.resolvedUtc', { utc: resolvedUtc })}
      </p>
      {canOverride && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={onOverride}
            disabled={busy}
            className="rounded-lg border border-gold-400 bg-gold-500/20 px-3 py-1.5 text-xs font-semibold text-gold-100 hover:bg-gold-500/30 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {preference === 'earlier' ? t('dst.overrideToLater') : t('dst.overrideToEarlier')}
          </button>
          <span className="text-[11px] text-gold-200/80">{t('dst.overrideHint')}</span>
        </div>
      )}
    </div>
  );
}
