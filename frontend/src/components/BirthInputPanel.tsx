import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  CapabilitiesResponse,
  HouseSystem,
  OffsetPreference,
  ResolvedBirth,
} from '../api/types';
import { intlLocale } from '../i18n';
import { formatYear } from '../lib/format';
import {
  SHARE_DEFAULT_LIMITS,
  SHARE_HASH_PREFIX,
  buildShareUrl,
  encodeShareToken,
} from '../lib/share';
import type { BirthFormErrors, BirthFormField, BirthFormValues } from '../lib/validation';
import { BackendUnavailable } from './BackendUnavailable';
import { DstBanner } from './DstBanner';
import { GeocodeSearch } from './GeocodeSearch';
import {
  cardClass,
  errorClass,
  hintClass,
  inputClass,
  inputErrorClass,
  labelClass,
} from './styles';

/** A few representative zone identifiers for the datalist; free text stays allowed. */
const TZ_SUGGESTIONS = [
  'UTC',
  'America/Sao_Paulo',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Lisbon',
  'Europe/Paris',
  'Asia/Tokyo',
] as const;

type ShareStatus = 'idle' | 'shared' | 'copied' | 'manual';

interface BirthInputPanelProps {
  values: BirthFormValues;
  errors: BirthFormErrors;
  /**
   * Derived IANA zone from a geocode pick (SPEC §7.11, amended 2026-12-29).
   * Non-null in IANA mode replaces the editable tz input with a read-only
   * badge (no override affordance anywhere); null shows the input.
   */
  derivedTz: string | null;
  capabilities: CapabilitiesResponse | null;
  capabilitiesFailed: boolean;
  computing: boolean;
  onChange: <K extends BirthFormField>(field: K, value: BirthFormValues[K]) => void;
  onSubmit: () => void;
  onGeocodePick: (latitude: number, longitude: number, timeZone: string | null) => void;
  /** Retries the capabilities/constellations load after a backend failure. */
  onRetryReference: () => void;
  dst: { birth: ResolvedBirth; preference: OffsetPreference } | null;
  onDstOverride: () => void;
}

/** Left column: birth data form (SPEC §7 element 1). All copy via i18n keys. */
export function BirthInputPanel({
  values,
  errors,
  derivedTz,
  capabilities,
  capabilitiesFailed,
  computing,
  onChange,
  onSubmit,
  onGeocodePick,
  onRetryReference,
  dst,
  onDstOverride,
}: BirthInputPanelProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);

  const [shareStatus, setShareStatus] = useState<ShareStatus>('idle');
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const shareTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    },
    [],
  );

  const shareLimits = useMemo(
    () => ({
      minYear: capabilities?.supported_year_min ?? SHARE_DEFAULT_LIMITS.minYear,
      maxYear: capabilities?.supported_year_max ?? SHARE_DEFAULT_LIMITS.maxYear,
    }),
    [capabilities],
  );
  // Token of the CURRENT form state (all fields incl. house system + tz mode);
  // null while the form is incomplete/invalid → share button disabled.
  const shareToken = useMemo(() => encodeShareToken(values, shareLimits), [values, shareLimits]);

  const scheduleShareReset = (): void => {
    if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    shareTimerRef.current = window.setTimeout(() => {
      shareTimerRef.current = null;
      setShareStatus('idle');
    }, 3500);
  };

  const copyToClipboard = async (url: string): Promise<boolean> => {
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(url);
        return true;
      }
    } catch {
      // Permission denied / insecure context → fall through to the manual fallback.
    }
    return false;
  };

  /**
   * Share the chart link (SPEC §7.10): build URL from current form state, sync
   * location.hash via history.replaceState (manual address-bar copy works),
   * then navigator.share (mobile) → clipboard.writeText → revealed read-only
   * input fallback.
   */
  const handleShare = async (): Promise<void> => {
    if (shareToken === null) return;
    const url = buildShareUrl(window.location.origin, window.location.pathname, shareToken);
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${SHARE_HASH_PREFIX}${shareToken}`,
    );
    setShareUrl(url);

    const shareNavigator = navigator as Navigator & {
      share?: (data: { url: string }) => Promise<void>;
    };
    if (typeof shareNavigator.share === 'function') {
      try {
        await shareNavigator.share({ url });
        setShareStatus('shared');
        scheduleShareReset();
        return;
      } catch (error) {
        // Dismissing the native share sheet is not an error to recover from.
        if (typeof error === 'object' && error !== null && 'name' in error) {
          if ((error as { name?: string }).name === 'AbortError') return;
        }
      }
    }
    const copied = await copyToClipboard(url);
    if (copied) {
      setShareStatus('copied');
      scheduleShareReset();
      return;
    }
    setShareStatus('manual');
  };

  const minYear = capabilities?.supported_year_min ?? null;
  const maxYear = capabilities?.supported_year_max ?? null;
  const yearLabel = (value: number | null): string =>
    value === null ? '' : formatYear(value, locale);

  const id = (field: string): string => `birth-${field}`;
  const errorId = (field: string): string => `${id(field)}-error`;
  const hintId = (field: string): string => `${id(field)}-hint`;
  const describedBy = (field: string, extra: string[] = []): string | undefined => {
    const ids = [...extra, errors[field as BirthFormField] ? errorId(field) : null].filter(
      (item): item is string => item !== null,
    );
    return ids.length > 0 ? ids.join(' ') : undefined;
  };
  const renderError = (field: BirthFormField) => {
    const key = errors[field];
    if (!key) return null;
    // `input.errors.yearRange` interpolates the capabilities bounds; every other
    // validation error key has no placeholders and simply ignores these extras.
    return (
      <p id={errorId(field)} role="alert" className={errorClass}>
        {t(key, {
          min: minYear === null ? '…' : yearLabel(minYear),
          max: maxYear === null ? '…' : yearLabel(maxYear),
        })}
      </p>
    );
  };
  const fieldClass = (field: BirthFormField): string =>
    errors[field] ? inputErrorClass : inputClass;

  return (
    <section
      aria-labelledby="birth-heading"
      data-print="hide"
      className={`${cardClass} p-4 sm:p-5`}
    >
      <h2 id="birth-heading" className="font-display text-xl text-gold-200">
        {t('input.heading')}
      </h2>
      <p className="mt-1 text-xs text-night-300">{t('input.subheading')}</p>

      {capabilitiesFailed && (
        <div className="mt-3">
          <BackendUnavailable compact onRetry={onRetryReference} />
        </div>
      )}

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
        className="mt-4 space-y-4"
      >
        {/* Date & wall-clock time */}
        <div className="space-y-1">
          <label htmlFor={id('datetimeLocal')} className={labelClass}>
            {t('input.datetimeLabel')}
          </label>
          <input
            id={id('datetimeLocal')}
            type="datetime-local"
            step={1}
            value={values.datetimeLocal}
            onChange={(event) => onChange('datetimeLocal', event.target.value)}
            aria-invalid={Boolean(errors.datetimeLocal)}
            aria-describedby={describedBy('datetimeLocal', [hintId('datetimeLocal')])}
            className={fieldClass('datetimeLocal')}
          />
          <p id={hintId('datetimeLocal')} className={hintClass}>
            {t('input.datetimeHint', {
              min: minYear === null ? '…' : yearLabel(minYear),
              max: maxYear === null ? '…' : yearLabel(maxYear),
            })}
          </p>
          {renderError('datetimeLocal')}
        </div>

        {/* Time-zone input mode: IANA zone XOR fixed offset (contract §6.1-2) */}
        <fieldset className="space-y-2">
          <legend className={labelClass}>{t('input.tzModeLabel')}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {(['iana', 'offset'] as const).map((mode) => (
              <label key={mode} className="flex cursor-pointer items-center gap-2 text-night-100">
                <input
                  type="radio"
                  name="tz-mode"
                  value={mode}
                  checked={values.tzMode === mode}
                  onChange={() => onChange('tzMode', mode)}
                  className="accent-gold-500"
                />
                {t(mode === 'iana' ? 'input.tzModeIana' : 'input.tzModeOffset')}
              </label>
            ))}
          </div>
        </fieldset>

        {values.tzMode === 'iana' ? (
          derivedTz !== null ? (
            // Geocode-derived zone (SPEC §7.11, amended 2026-12-29): read-only
            // badge in the tz slot — deliberately NO edit/override affordance.
            <div className="space-y-1">
              <p className={labelClass}>{t('input.tzLabel')}</p>
              <p
                data-testid="derived-timezone-badge"
                role="note"
                aria-label={t('input.derivedTimezone', { zone: derivedTz })}
                className="w-full rounded-lg border border-night-700 bg-night-900/80 px-3 py-2 font-mono text-sm text-night-100"
              >
                {derivedTz}
              </p>
              <p className={hintClass}>{t('input.derivedTimezoneHint')}</p>
            </div>
          ) : (
            <div className="space-y-1">
              <label htmlFor={id('tz')} className={labelClass}>
                {t('input.tzLabel')}
              </label>
              <input
                id={id('tz')}
                type="text"
                list="tz-suggestions"
                autoComplete="off"
                spellCheck={false}
                value={values.tz}
                onChange={(event) => onChange('tz', event.target.value)}
                placeholder={t('input.tzPlaceholder')}
                aria-invalid={Boolean(errors.tz)}
                aria-describedby={describedBy('tz', [hintId('tz')])}
                className={fieldClass('tz')}
              />
              <datalist id="tz-suggestions">
                {TZ_SUGGESTIONS.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
              <p id={hintId('tz')} className={hintClass}>
                {t('input.tzHint')}
              </p>
              {renderError('tz')}
            </div>
          )
        ) : (
          <div className="space-y-1">
            <label htmlFor={id('offsetSeconds')} className={labelClass}>
              {t('input.offsetLabel')}
            </label>
            <input
              id={id('offsetSeconds')}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={values.offsetSeconds}
              onChange={(event) => onChange('offsetSeconds', event.target.value)}
              aria-invalid={Boolean(errors.offsetSeconds)}
              aria-describedby={describedBy('offsetSeconds', [hintId('offsetSeconds')])}
              className={`${fieldClass('offsetSeconds')} font-mono`}
            />
            <p id={hintId('offsetSeconds')} className={hintClass}>
              {t('input.offsetHint')}
            </p>
            {renderError('offsetSeconds')}
          </div>
        )}

        {/* Coordinates — manual entry always available */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor={id('latitude')} className={labelClass}>
              {t('input.latLabel')}
            </label>
            <input
              id={id('latitude')}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={values.latitude}
              onChange={(event) => onChange('latitude', event.target.value)}
              aria-invalid={Boolean(errors.latitude)}
              aria-describedby={describedBy('latitude')}
              className={`${fieldClass('latitude')} font-mono`}
            />
            {renderError('latitude')}
          </div>
          <div className="space-y-1">
            <label htmlFor={id('longitude')} className={labelClass}>
              {t('input.lonLabel')}
            </label>
            <input
              id={id('longitude')}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={values.longitude}
              onChange={(event) => onChange('longitude', event.target.value)}
              aria-invalid={Boolean(errors.longitude)}
              aria-describedby={describedBy('longitude')}
              className={`${fieldClass('longitude')} font-mono`}
            />
            {renderError('longitude')}
          </div>
        </div>
        <p className={hintClass}>{t('input.coordsHint')}</p>

        <GeocodeSearch onPick={onGeocodePick} />

        {/* House system — options always come from /api/capabilities */}
        <div className="space-y-1">
          <label htmlFor={id('houseSystem')} className={labelClass}>
            {t('input.houseSystemLabel')}
          </label>
          <select
            id={id('houseSystem')}
            value={values.houseSystem}
            disabled={!capabilities}
            onChange={(event) => onChange('houseSystem', event.target.value as HouseSystem)}
            aria-describedby={hintId('houseSystem')}
            className={inputClass}
          >
            {(capabilities?.house_systems ?? []).map((system) => (
              <option key={system} value={system}>
                {t(`houseSystems.${system}`)}
              </option>
            ))}
          </select>
          <p id={hintId('houseSystem')} className={hintClass}>
            {t('input.houseSystemHint')}
          </p>
          {values.houseSystem === 'equal' && (
            <p className="rounded-lg border border-gold-500/40 bg-gold-500/10 p-2 text-xs text-gold-200">
              {t('input.equalConventionNote')}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={computing || !capabilities}
          aria-busy={computing}
          className="w-full rounded-xl bg-gold-500 px-4 py-2.5 text-sm font-semibold text-night-950 transition-colors hover:bg-gold-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {computing ? t('input.computing') : t('input.compute')}
        </button>

        {/* Shareable chart link (SPEC §7.10): built from the current form state */}
        <div className="space-y-1.5">
          <button
            type="button"
            data-testid="share-button"
            onClick={() => {
              void handleShare();
            }}
            disabled={shareToken === null}
            aria-describedby="share-privacy"
            title={t('input.share.privacy')}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-aurora-500/60 bg-aurora-500/10 px-4 py-2 text-sm font-medium text-aurora-200 transition-colors hover:border-aurora-400 hover:bg-aurora-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6.8 9.2a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1" />
              <path d="M9.2 6.8a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l-1 1" />
            </svg>
            {t('input.share.button')}
          </button>

          {shareStatus === 'manual' && shareUrl !== null && (
            <>
              <input
                type="text"
                readOnly
                autoFocus
                value={shareUrl}
                data-testid="share-url-input"
                aria-label={t('input.share.manualLabel')}
                onFocus={(event) => event.currentTarget.select()}
                onClick={(event) => event.currentTarget.select()}
                className={`${inputClass} font-mono text-xs`}
              />
              <p role="status" className={hintClass}>
                {t('input.share.manualHint')}
              </p>
            </>
          )}

          {(shareStatus === 'copied' || shareStatus === 'shared') && (
            <p role="status" data-testid="share-feedback" className="text-xs text-aurora-300">
              {shareStatus === 'copied' ? t('input.share.copied') : t('input.share.shared')}
            </p>
          )}

          {shareToken === null && <p className={hintClass}>{t('input.share.unavailable')}</p>}

          <p id="share-privacy" className={hintClass}>
            {t('input.share.privacy')}
          </p>
        </div>

        {dst && (dst.birth.ambiguous || dst.birth.nonexistent) && (
          <DstBanner
            birth={dst.birth}
            preference={dst.preference}
            busy={computing}
            onOverride={onDstOverride}
          />
        )}
      </form>
    </section>
  );
}
