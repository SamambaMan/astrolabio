import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getGeocode, isApiRequestError } from '../api/client';
import type { GeocodeResult } from '../api/types';
import { intlLocale } from '../i18n';
import { formatDecimal } from '../lib/format';
import { inputClass } from './styles';

type SearchStatus = 'idle' | 'searching' | 'done' | 'empty' | 'errorUnavailable' | 'errorGeneric';

interface GeocodeSearchProps {
  /**
   * Fills latitude/longitude in the birth form (manual entry always stays
   * possible). `timeZone` is the backend-derived IANA zone from the geocode
   * result (SPEC §7.11), or null when absent/unresolved — the form hides the
   * tz input behind a read-only badge on a non-null value, and shows the
   * editable input when there is no derived zone.
   */
  onPick: (latitude: number, longitude: number, timeZone: string | null) => void;
}

/**
 * Address → coordinates via the LIVE typed client (`GET /api/geocode`, Q8).
 * Unlike chart/ingress reads this is never mocked: empty results, 502
 * upstream_unavailable and network failures are real from milestone 1 and all
 * fall back to manual lat/lon entry.
 */
export function GeocodeSearch({ onPick }: GeocodeSearchProps) {
  const { t, i18n } = useTranslation();
  const language = intlLocale(i18n.language);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const search = async (): Promise<void> => {
    const address = query.trim();
    if (!address) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setStatus('searching');
    setResults([]);
    setSelectedAddress(null);
    try {
      const response = await getGeocode(address, language, controller.signal);
      if (requestIdRef.current !== requestId) return;
      if (response.results.length === 0) {
        setStatus('empty');
      } else {
        setResults(response.results);
        setStatus('done');
      }
    } catch (error) {
      if (requestIdRef.current !== requestId || controller.signal.aborted) return;
      if (
        isApiRequestError(error) &&
        error.failure.kind === 'api' &&
        error.failure.code === 'upstream_unavailable'
      ) {
        setStatus('errorUnavailable');
      } else {
        setStatus('errorGeneric');
      }
    }
  };

  const pick = (result: GeocodeResult): void => {
    // Absent ≡ null (schema tolerates absence; contract has the key optional
    // and nullable — treat both as "no zone": the tz input stays visible).
    onPick(result.latitude, result.longitude, result.time_zone ?? null);
    setSelectedAddress(result.formatted_address);
    setResults([]);
    setStatus('idle');
  };

  return (
    <div className="space-y-2">
      <label htmlFor="geocode-address" className="block text-sm font-medium text-night-100">
        {t('input.geocode.label')}
      </label>
      <div className="flex gap-2">
        <input
          id="geocode-address"
          type="text"
          value={query}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void search();
            }
          }}
          placeholder={t('input.geocode.placeholder')}
          className={inputClass}
        />
        <button
          type="button"
          onClick={() => void search()}
          disabled={status === 'searching' || query.trim() === ''}
          className="shrink-0 rounded-lg border border-aurora-500/60 bg-aurora-500/10 px-3 py-2 text-xs font-medium text-aurora-200 hover:border-aurora-400 hover:bg-aurora-500/20 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {status === 'searching' ? t('input.geocode.searching') : t('input.geocode.button')}
        </button>
      </div>

      {status === 'done' && (
        <div className="space-y-1">
          <p className="text-xs text-night-300">{t('input.geocode.pickHint')}</p>
          <ul
            aria-label={t('input.geocode.resultsHeading')}
            className="max-h-44 space-y-1 overflow-y-auto"
          >
            {results.map((result) => (
              <li key={result.place_id}>
                <button
                  type="button"
                  onClick={() => pick(result)}
                  className="w-full rounded-lg border border-night-600 bg-night-900 px-3 py-2 text-left text-xs hover:border-gold-400"
                >
                  <span className="block text-night-100">{result.formatted_address}</span>
                  <span className="block font-mono text-[11px] text-night-300">
                    {formatDecimal(result.latitude, language, 4)}°,{' '}
                    {formatDecimal(result.longitude, language, 4)}°
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {status === 'empty' && (
        <p role="status" className="text-xs text-gold-200">
          {t('input.geocode.noResults')}
        </p>
      )}
      {status === 'errorUnavailable' && (
        <p role="alert" className="text-xs text-rose-300">
          {t('input.geocode.errorUnavailable')}
        </p>
      )}
      {status === 'errorGeneric' && (
        <p role="alert" className="text-xs text-rose-300">
          {t('input.geocode.errorGeneric')}
        </p>
      )}
      {selectedAddress && (
        <p role="status" className="text-xs text-aurora-300">
          {t('input.geocode.selected', { address: selectedAddress })}
        </p>
      )}

      <p className="text-[11px] text-night-400">{t('input.geocode.note')}</p>
    </div>
  );
}
