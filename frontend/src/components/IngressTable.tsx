import { useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { IngressEntry, IngressResponse } from '../api/types';
import { intlLocale } from '../i18n';
import { failureMessageOrGeneric, isBackendUnavailable } from '../lib/errors';
import type { UiFailure } from '../lib/errors';
import {
  browserTimeZone,
  formatDurationDays,
  formatInstant,
  formatSecondsValue,
  formatSignedDuration,
  formatYear,
} from '../lib/format';
import { constellationGlyph, textGlyph } from '../wheel/symbols';
import { BackendUnavailable } from './BackendUnavailable';
import { LoadingLabel } from './LoadingLabel';
import type { ConstellationLabelEntry } from './WheelTooltip';
import { inputClass } from './styles';

interface IngressTableProps {
  year: number;
  minYear: number;
  maxYear: number;
  ingress: IngressResponse | null;
  /** Previous calendar year's table (null when year === minYear or it failed to load). */
  previous: IngressResponse | null;
  loading: boolean;
  failure: UiFailure | null;
  constellationIndex: ReadonlyMap<string, ConstellationLabelEntry> | null;
  onYearChange: (year: number) => void;
  /** Re-fetches the current year after a failed request. */
  onRetry: () => void;
}

interface YearDraft {
  forYear: number;
  text: string;
  showError: boolean;
}

function parseYear(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/**
 * Ingress/duration table (SPEC §7 element 4): 13 Sun ingresses for a selected
 * year plus the duration delta against the previous year, demonstrating that
 * durations are not constant year to year. Year bounds come from capabilities.
 */
export function IngressTable({
  year,
  minYear,
  maxYear,
  ingress,
  previous,
  loading,
  failure,
  constellationIndex,
  onYearChange,
  onRetry,
}: IngressTableProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);
  const zone = browserTimeZone();

  // Draft year text is keyed to the year it was typed for; when the year prop
  // changes via prev/next the draft automatically becomes stale and is ignored.
  const [draft, setDraft] = useState<YearDraft | null>(null);
  const activeDraft = draft !== null && draft.forYear === year ? draft : null;
  const draftText = activeDraft?.text ?? String(year);
  const invalid = activeDraft !== null && activeDraft.showError;

  const commit = (): void => {
    if (!activeDraft) return;
    const parsed = parseYear(activeDraft.text);
    if (parsed !== null && parsed >= minYear && parsed <= maxYear) {
      setDraft(null);
      if (parsed !== year) onYearChange(parsed);
    } else {
      setDraft({ ...activeDraft, showError: true });
    }
  };

  const shift = (delta: number): void => {
    setDraft(null);
    const next = Math.min(maxYear, Math.max(minYear, year + delta));
    if (next !== year) onYearChange(next);
  };

  const labelFor = (name: string): string => t(`constellations.${name}`, { defaultValue: name });
  const previousByConstellation = new Map(
    (previous?.ingresses ?? []).map((entry) => [entry.constellation, entry]),
  );

  // Prefer the backend-rendered ingress_local (same browser zone we requested);
  // when the backend omits it, format ingress_utc in the browser zone via Intl.
  const localInstant = (entry: IngressEntry): string =>
    formatInstant(entry.ingress_local ?? entry.ingress_utc, locale, {
      timeZone: zone,
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  const utcInstant = (iso: string): string =>
    `${formatInstant(iso, locale, { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} ${t('ingress.utcLabel')}`;

  const deltaCell = (entry: IngressEntry): ReactNode => {
    const previousEntry = previousByConstellation.get(entry.constellation);
    const previousSeconds = previousEntry?.duration_seconds ?? null;
    if (entry.duration_seconds === null || previousSeconds === null) {
      return <span className="text-night-400">{t('ingress.deltaUnavailable')}</span>;
    }
    const difference = entry.duration_seconds - previousSeconds;
    const text = formatSignedDuration(difference, locale, {
      hours: t('units.hoursShort'),
      minutes: t('units.minutesShort'),
      seconds: t('units.secondsShort'),
    });
    const tone =
      difference > 0 ? 'text-gold-300' : difference < 0 ? 'text-aurora-300' : 'text-night-300';
    return <span className={`font-mono ${tone}`}>{text}</span>;
  };

  return (
    <div className="space-y-3">
      {/* Year picker */}
      <div className="flex flex-wrap items-end gap-3">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            commit();
          }}
          className="flex items-end gap-2"
        >
          <div className="space-y-1">
            <label htmlFor="ingress-year" className="block text-xs font-medium text-night-200">
              {t('ingress.yearLabel')}
            </label>
            <input
              id="ingress-year"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={draftText}
              onChange={(event) =>
                setDraft({
                  forYear: year,
                  text: event.target.value,
                  showError: activeDraft?.showError ?? false,
                })
              }
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setDraft(null);
              }}
              aria-invalid={invalid}
              aria-describedby={
                invalid ? 'ingress-year-hint ingress-year-error' : 'ingress-year-hint'
              }
              className={`${inputClass} w-24 text-center font-mono`}
            />
          </div>
          <button
            type="button"
            onClick={() => shift(-1)}
            disabled={year <= minYear}
            aria-label={t('ingress.prevYear')}
            title={t('ingress.prevYear')}
            className="rounded-lg border border-night-600 px-3 py-2 text-sm text-night-100 hover:border-gold-400 hover:text-gold-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ←
          </button>
          <button
            type="button"
            onClick={() => shift(1)}
            disabled={year >= maxYear}
            aria-label={t('ingress.nextYear')}
            title={t('ingress.nextYear')}
            className="rounded-lg border border-night-600 px-3 py-2 text-sm text-night-100 hover:border-gold-400 hover:text-gold-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            →
          </button>
        </form>
        <p id="ingress-year-hint" className="pb-1 text-[11px] text-night-400">
          {t('ingress.yearRangeHint', {
            min: formatYear(minYear, locale),
            max: formatYear(maxYear, locale),
          })}
        </p>
      </div>
      {invalid && (
        <p id="ingress-year-error" role="alert" className="text-xs text-rose-300">
          {t('ingress.yearInvalid', {
            min: formatYear(minYear, locale),
            max: formatYear(maxYear, locale),
          })}
        </p>
      )}

      <p className="text-sm text-gold-200">
        {t('ingress.caption', { year: formatYear(year, locale) })}
      </p>

      {loading && <LoadingLabel label={t('ingress.loading')} className="text-sm text-night-300" />}

      {!loading && failure && isBackendUnavailable(failure) && (
        <BackendUnavailable compact onRetry={onRetry} />
      )}

      {!loading && failure && !isBackendUnavailable(failure) && (
        <p
          role="alert"
          className="rounded-lg border border-rose-400/60 bg-rose-500/10 p-2 text-xs text-rose-200"
        >
          {t('ingress.error', { year: formatYear(year, locale) })}{' '}
          {failureMessageOrGeneric(failure, t)}
        </p>
      )}

      {!loading && !failure && ingress && (
        <div className="overflow-x-auto rounded-xl border border-night-700">
          <table className="w-full min-w-[860px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-night-600 text-xs text-night-300">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('ingress.columns.constellation')}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('ingress.columns.instant', { zone })}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('ingress.columns.instantUtc')}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('ingress.columns.duration')}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('ingress.columns.delta', { year: formatYear(year - 1, locale) })}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t('ingress.columns.deltaT')}
                </th>
              </tr>
            </thead>
            <tbody>
              {ingress.ingresses.map((entry) => (
                <tr
                  key={entry.constellation}
                  data-testid={`ingress-row-${entry.constellation}`}
                  className="border-b border-night-800/70 hover:bg-night-800/50"
                >
                  <th scope="row" className="px-3 py-2 font-medium text-night-100">
                    <span aria-hidden="true" className="mr-1.5 text-base text-gold-200">
                      {textGlyph(
                        constellationGlyph(entry.constellation, constellationIndex ?? undefined),
                      )}
                    </span>
                    {labelFor(entry.constellation)}
                  </th>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">
                    {localInstant(entry)}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums text-night-300">
                    {utcInstant(entry.ingress_utc)}
                  </td>
                  <td className="px-3 py-2">
                    <span className="block font-mono text-xs tabular-nums">
                      {entry.duration_hms ?? t('ingress.unavailable')}
                    </span>
                    {entry.duration_days !== null && (
                      <span className="block text-[11px] text-night-400">
                        {formatDurationDays(entry.duration_days, locale, t('units.daysShort'))}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">{deltaCell(entry)}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                    {formatSecondsValue(entry.delta_t, locale, 1)} {t('units.secondsShort')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-night-300">
        {year > minYear
          ? t('ingress.compareNote', { year: formatYear(year - 1, locale) })
          : t('ingress.compareNoteMinYear', { min: formatYear(minYear, locale) })}
      </p>
      <p className="text-[11px] text-night-400">{t('ingress.footer')}</p>
    </div>
  );
}
