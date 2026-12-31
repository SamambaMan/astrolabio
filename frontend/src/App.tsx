import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiRequestError } from './api/client';
import { fetchCapabilities, fetchChart, fetchConstellations, fetchIngress } from './api/dataSource';
import type {
  BodyName,
  CapabilitiesResponse,
  ChartRequest,
  ChartResponse,
  ConstellationsResponse,
  EclipticConstellation,
  IngressResponse,
  OffsetPreference,
} from './api/types';
import { AboutModal } from './components/AboutModal';
import { BackendUnavailable } from './components/BackendUnavailable';
import { BirthInputPanel } from './components/BirthInputPanel';
import { ChartWheel } from './components/ChartWheel';
import { DataTabs } from './components/DataTabs';
import { Header } from './components/Header';
import { IngressTable } from './components/IngressTable';
import { LoadingLabel } from './components/LoadingLabel';
import { PositionsTable } from './components/PositionsTable';
import { PrintFooter, PrintHeader } from './components/PrintChrome';
import { ProvenancePanel } from './components/ProvenancePanel';
import { SkyStrip } from './components/SkyStrip';
import { cardClass } from './components/styles';
import type { TabId } from './components/tabIds';
import type { ConstellationLabelEntry } from './components/WheelTooltip';
import { applyDocumentLanguage, intlLocale } from './i18n';
import { failureMessageOrGeneric, isBackendUnavailable } from './lib/errors';
import type { UiFailure } from './lib/errors';
import { DEFAULT_BIRTH_FORM_VALUES, DEFAULT_OFFSET_PREFERENCE } from './lib/formDefaults';
import { formatYear, utcYearOfIso } from './lib/format';
import { toggleSelection } from './lib/selection';
import type { ChartSelection } from './lib/selection';
import { decodeShareHash, encodeShareHash } from './lib/share';
import { shareValuesFromChart } from './lib/shareValues';
import type { BirthFormErrors, BirthFormField, BirthFormValues } from './lib/validation';
import { validateBirthForm, withOffsetPreference } from './lib/validation';

interface ChartContext {
  request: ChartRequest;
  preference: OffsetPreference;
}

interface IngressState {
  year: number;
  ingress: IngressResponse | null;
  previous: IngressResponse | null;
  failure: UiFailure | null;
}

/**
 * Single-screen application (SPEC §7): header, birth input panel, chart wheel,
 * and the Positions / Ingresses / Provenance tabs. No routing, no state
 * library — plain hooks + props. Every data read goes through the LIVE
 * src/api/dataSource.ts (same-origin /api via src/api/client.ts).
 *
 * Degradation rules: a backend that cannot be reached (network failure, dev
 * proxy 5xx/HTML, missing route, non-JSON body) surfaces the friendly
 * "backend unavailable" panel with a retry action for reference data, charts
 * and the ingress table — never a crash or an empty wheel. Coded API errors
 * (year_out_of_range, invalid_timezone, timezone_unresolved, internal_error,
 * 422 validation) map to localized messages by `code`; the server's English
 * `detail` is never shown.
 */
export default function App() {
  const { t, i18n } = useTranslation();
  const language = intlLocale(i18n.language);

  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null);
  const [capabilitiesFailed, setCapabilitiesFailed] = useState(false);
  const [constellations, setConstellations] = useState<ConstellationsResponse | null>(null);
  const [constellationsFailed, setConstellationsFailed] = useState(false);
  const [referenceAttempt, setReferenceAttempt] = useState(0);

  // Shareable chart links (SPEC §7.10, Q11): parse `#c=<token>` synchronously
  // during state initialization so a pasted link fills every field BEFORE the
  // first-load compute effect below runs (→ auto-generated chart, no extra
  // clicks). Invalid / foreign / malformed tokens are silently ignored and the
  // default birth stays. The hash is intentionally left in the address bar.
  const [values, setValues] = useState<BirthFormValues>(() => {
    if (typeof window === 'undefined') return DEFAULT_BIRTH_FORM_VALUES;
    return decodeShareHash(window.location.hash) ?? DEFAULT_BIRTH_FORM_VALUES;
  });
  const [errors, setErrors] = useState<BirthFormErrors>({});
  const [computing, setComputing] = useState(false);
  const [chart, setChart] = useState<ChartResponse | null>(null);
  const [chartFailure, setChartFailure] = useState<UiFailure | null>(null);
  const [chartContext, setChartContext] = useState<ChartContext | null>(null);
  const [lastAttempt, setLastAttempt] = useState<ChartContext | null>(null);

  const [hoveredBody, setHoveredBody] = useState<BodyName | null>(null);
  // ONE selection store for three surfaces — wheel ↔ sky strip ↔ positions
  // table (SPEC §7.14-5, Q13). Hover never touches it (local preview only).
  const [selection, setSelection] = useState<ChartSelection | null>(null);

  const [activeTab, setActiveTab] = useState<TabId>('positions');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [ingressYear, setIngressYear] = useState<number | null>(null);
  const [ingressState, setIngressState] = useState<IngressState | null>(null);
  const [ingressReload, setIngressReload] = useState(0);
  const [calendarYear] = useState(() => new Date().getFullYear());

  // Document title + <html lang> stay in sync with the active language (§7.6).
  useEffect(() => {
    document.title = t('app.pageTitle');
    applyDocumentLanguage(language);
  }, [t, language]);

  // Reference data: capabilities (selector lists + year bounds) + constellations.
  // Runs on mount and when the user retries after a backend failure.
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void (async () => {
      const [capsResult, constsResult] = await Promise.allSettled([
        fetchCapabilities(controller.signal),
        fetchConstellations(controller.signal),
      ]);
      if (cancelled || controller.signal.aborted) return;
      if (capsResult.status === 'fulfilled') {
        setCapabilities(capsResult.value);
      } else {
        setCapabilitiesFailed(true);
      }
      if (constsResult.status === 'fulfilled') {
        setConstellations(constsResult.value);
        setConstellationsFailed(false);
      } else {
        setConstellationsFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [referenceAttempt]);

  const requestSeq = useRef(0);
  const chartAbortRef = useRef<AbortController | null>(null);

  // Abort any in-flight chart request when the app unmounts.
  useEffect(
    () => () => {
      chartAbortRef.current?.abort();
    },
    [],
  );

  const submitRequest = useCallback(
    async (request: ChartRequest, preference: OffsetPreference): Promise<void> => {
      const seq = requestSeq.current + 1;
      requestSeq.current = seq;
      chartAbortRef.current?.abort();
      const controller = new AbortController();
      chartAbortRef.current = controller;
      setComputing(true);
      setChartFailure(null);
      setLastAttempt({ request, preference });
      setSelection(null);
      setHoveredBody(null);
      try {
        const response = await fetchChart(
          withOffsetPreference(request, preference),
          controller.signal,
        );
        if (requestSeq.current !== seq || controller.signal.aborted) return;
        setChart(response);
        setChartContext({ request, preference });
        // Auto share-anchor (SPEC §7.14-14b): every successful chart rewrites
        // `#c=<token>` with history.replaceState so refresh re-hydrates it.
        // replaceState only (no history spam); fragment stays in the browser
        // (§7.10 privacy). Skip silently when there is nothing encodable.
        const sharedValues = shareValuesFromChart(response);
        const hash = sharedValues === null ? null : encodeShareHash(sharedValues);
        if (hash !== null) window.history.replaceState(null, '', hash);
      } catch (error) {
        if (requestSeq.current !== seq || controller.signal.aborted) return;
        setChart(null);
        setChartContext(null);
        setChartFailure(isApiRequestError(error) ? error.failure : 'generic');
      } finally {
        if (requestSeq.current === seq) {
          setComputing(false);
          if (chartAbortRef.current === controller) chartAbortRef.current = null;
        }
      }
    },
    [],
  );

  // First load: compute the default birth as soon as capabilities arrive.
  // (Deferred to a timeout so no state is set synchronously inside the effect.)
  const didInitialCompute = useRef(false);
  useEffect(() => {
    if (!capabilities || didInitialCompute.current) return;
    const result = validateBirthForm(values, {
      minYear: capabilities.supported_year_min,
      maxYear: capabilities.supported_year_max,
    });
    if (!result.request) return;
    const request = result.request;
    const timer = window.setTimeout(() => {
      if (didInitialCompute.current) return;
      didInitialCompute.current = true;
      void submitRequest(request, DEFAULT_OFFSET_PREFERENCE);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [capabilities, values, submitRequest]);

  const minYear = capabilities?.supported_year_min ?? null;
  const maxYear = capabilities?.supported_year_max ?? null;
  const chartYear = chart ? utcYearOfIso(chart.birth.utc_datetime) : null;
  const requestedIngressYear = ingressYear ?? chartYear ?? calendarYear;
  const effectiveIngressYear =
    minYear !== null && maxYear !== null
      ? Math.min(maxYear, Math.max(minYear, requestedIngressYear))
      : requestedIngressYear;

  // Ingress table: selected year + previous year (for the year-over-year delta).
  useEffect(() => {
    if (!capabilities) return;
    if (
      effectiveIngressYear < capabilities.supported_year_min ||
      effectiveIngressYear > capabilities.supported_year_max
    ) {
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const year = effectiveIngressYear;
    void (async () => {
      try {
        const [current, previous] = await Promise.all([
          fetchIngress(year, controller.signal),
          year > capabilities.supported_year_min
            ? fetchIngress(year - 1, controller.signal)
            : Promise.resolve(null),
        ]);
        if (cancelled || controller.signal.aborted) return;
        setIngressState({ year, ingress: current, previous, failure: null });
      } catch (error) {
        if (cancelled || controller.signal.aborted) return;
        setIngressState({
          year,
          ingress: null,
          previous: null,
          failure: isApiRequestError(error) ? error.failure : 'generic',
        });
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [capabilities, effectiveIngressYear, ingressReload]);

  const ingressCurrent =
    ingressState !== null && ingressState.year === effectiveIngressYear ? ingressState : null;
  const ingressLoading = capabilities !== null && ingressCurrent === null;
  const ingressResponse = ingressCurrent?.ingress ?? null;
  const ingressPrevious = ingressCurrent?.previous ?? null;
  const ingressFailure = ingressCurrent?.failure ?? null;

  const constellationIndex = useMemo(() => {
    if (!constellations) return null;
    const index = new Map<string, ConstellationLabelEntry>();
    for (const entry of constellations.constellations) {
      index.set(entry.name, { glyph: entry.glyph, abbreviation: entry.abbreviation });
    }
    return index;
  }, [constellations]);

  const handleFieldChange = useCallback(
    <K extends BirthFormField>(field: K, value: BirthFormValues[K]): void => {
      setValues((previous) => ({ ...previous, [field]: value }));
      setErrors((previous) => {
        if (previous[field] === undefined) return previous;
        const next = { ...previous };
        delete next[field];
        return next;
      });
    },
    [],
  );

  const handleGeocodePick = useCallback((latitude: number, longitude: number): void => {
    // Picking a result fills ONLY the coordinates. The geocode time_zone is
    // deliberately ignored (SPEC §7.11 v3): the zone is derived server-side at
    // chart time. Any hidden hydrated tz from a share link is left untouched —
    // it remains the user's explicit choice from the link and is still sent
    // verbatim even after a later coordinate edit.
    setValues((previous) => ({
      ...previous,
      latitude: String(latitude),
      longitude: String(longitude),
    }));
    setErrors((previous) => {
      if (previous.latitude === undefined && previous.longitude === undefined) {
        return previous;
      }
      const next = { ...previous };
      delete next.latitude;
      delete next.longitude;
      return next;
    });
  }, []);

  const handleSubmit = useCallback((): void => {
    if (!capabilities) return;
    const result = validateBirthForm(values, {
      minYear: capabilities.supported_year_min,
      maxYear: capabilities.supported_year_max,
    });
    setErrors(result.errors);
    if (!result.request) return;
    void submitRequest(result.request, DEFAULT_OFFSET_PREFERENCE);
  }, [capabilities, values, submitRequest]);

  const handleDstOverride = useCallback((): void => {
    if (!chartContext) return;
    const nextPreference: OffsetPreference =
      chartContext.preference === 'earlier' ? 'later' : 'earlier';
    void submitRequest(chartContext.request, nextPreference);
  }, [chartContext, submitRequest]);

  const handleRetryReference = useCallback((): void => {
    setCapabilitiesFailed(false);
    setConstellationsFailed(false);
    setReferenceAttempt((attempt) => attempt + 1);
  }, []);

  const handleRetryChart = useCallback((): void => {
    if (!lastAttempt) return;
    void submitRequest(lastAttempt.request, lastAttempt.preference);
  }, [lastAttempt, submitRequest]);

  const handleIngressRetry = useCallback((): void => {
    setIngressState(null);
    setIngressReload((reload) => reload + 1);
  }, []);

  const handleBodySelect = useCallback((body: BodyName): void => {
    setSelection((previous) => toggleSelection(previous, { type: 'body', id: body }));
  }, []);

  const handleConstellationSelect = useCallback((constellation: EclipticConstellation): void => {
    setSelection((previous) =>
      toggleSelection(previous, { type: 'constellation', id: constellation }),
    );
  }, []);

  // Esc or a click outside any selectable entity clears the persistent selection
  // (global listeners; selectable elements carry data-selectable="true").
  useEffect(() => {
    if (selection === null) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSelection(null);
    };
    const handleDocumentClick = (event: MouseEvent): void => {
      const target = event.target;
      if (
        target !== null &&
        typeof target === 'object' &&
        'closest' in target &&
        typeof (target as Element).closest === 'function' &&
        (target as Element).closest('[data-selectable="true"]') !== null
      ) {
        return;
      }
      setSelection(null);
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('click', handleDocumentClick);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('click', handleDocumentClick);
    };
  }, [selection]);

  const handleIngressYearChange = useCallback((year: number): void => {
    setIngressYear(year);
  }, []);

  const openAbout = useCallback((): void => setAboutOpen(true), []);
  const closeAbout = useCallback((): void => setAboutOpen(false), []);

  const selectedBody: BodyName | null = selection?.type === 'body' ? selection.id : null;
  const selectedConstellation: EclipticConstellation | null =
    selection?.type === 'constellation' ? selection.id : null;
  const activeBody = hoveredBody ?? selectedBody;
  const chartUnavailable = chartFailure !== null && isBackendUnavailable(chartFailure);
  const chartFailureText =
    chartFailure === null || chartUnavailable ? null : failureMessageOrGeneric(chartFailure, t);
  const dstBanner =
    chart && chartContext ? { birth: chart.birth, preference: chartContext.preference } : null;

  const wheelYear = chartYear ?? calendarYear;

  const tabs = {
    positions: chart ? (
      <PositionsTable
        chart={chart}
        activeBody={activeBody}
        selectedBody={selectedBody}
        selectedConstellation={selectedConstellation}
        onBodyHover={setHoveredBody}
        onBodySelect={handleBodySelect}
      />
    ) : chartUnavailable ? (
      <BackendUnavailable compact onRetry={lastAttempt ? handleRetryChart : undefined} />
    ) : chartFailureText !== null ? (
      <p
        role="alert"
        className="rounded-lg border border-rose-400/60 bg-rose-500/10 p-2 text-xs text-rose-200"
      >
        {chartFailureText}
      </p>
    ) : capabilitiesFailed ? (
      <BackendUnavailable compact onRetry={handleRetryReference} />
    ) : computing ? (
      <LoadingLabel label={t('wheel.loadingChart')} className="text-sm text-night-300" />
    ) : (
      <p className="text-sm text-night-300">{t('provenance.noChart')}</p>
    ),
    ingresses: capabilities ? (
      <IngressTable
        year={effectiveIngressYear}
        minYear={capabilities.supported_year_min}
        maxYear={capabilities.supported_year_max}
        ingress={ingressResponse}
        previous={ingressPrevious}
        loading={ingressLoading}
        failure={ingressFailure}
        constellationIndex={constellationIndex}
        onYearChange={handleIngressYearChange}
        onRetry={handleIngressRetry}
      />
    ) : capabilitiesFailed ? (
      <BackendUnavailable compact onRetry={handleRetryReference} />
    ) : (
      <LoadingLabel label={t('common.loading')} className="text-sm text-night-300" />
    ),
    provenance: (
      <ProvenancePanel
        chart={chart}
        capabilities={capabilities}
        constellations={constellations}
        constellationsFailed={constellationsFailed}
        ingress={ingressResponse}
      />
    ),
  };

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#chart-wheel"
        data-print="hide"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-gold-500 focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-night-950"
      >
        {t('app.skipToContent')}
      </a>

      <Header onOpenAbout={openAbout} />

      {/* Print-only birth-data header block at the top of page 1 (SPEC §7.8) */}
      <PrintHeader chart={chart} />

      <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-5 sm:px-6">
        <div className="app-layout grid items-start gap-5 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
          <BirthInputPanel
            values={values}
            errors={errors}
            chart={chart}
            capabilities={capabilities}
            capabilitiesFailed={capabilitiesFailed}
            computing={computing}
            onChange={handleFieldChange}
            onSubmit={handleSubmit}
            onGeocodePick={handleGeocodePick}
            onRetryReference={handleRetryReference}
            dst={dstBanner}
            onDstOverride={handleDstOverride}
          />

          <section
            id="chart-wheel"
            aria-labelledby="wheel-heading"
            aria-busy={computing}
            className={`${cardClass} p-4 sm:p-6`}
          >
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 id="wheel-heading" className="font-display text-xl text-gold-200">
                  {t('wheel.heading')}
                </h2>
                <p data-print="hide" className="text-xs text-night-300">
                  {t('wheel.hint')}
                </p>
              </div>
              {chart && (
                <span className="rounded-full border border-night-600 bg-night-950/60 px-2.5 py-1 font-mono text-[11px] text-night-200">
                  {t('wheel.frameBadge', {
                    year: formatYear(wheelYear, language),
                    frame: chart.meta.frame,
                  })}
                </span>
              )}
            </div>

            {capabilitiesFailed ? (
              <BackendUnavailable onRetry={handleRetryReference} />
            ) : chartUnavailable ? (
              <BackendUnavailable onRetry={lastAttempt ? handleRetryChart : undefined} />
            ) : (
              <>
                {chartFailureText !== null && (
                  <p
                    role="alert"
                    data-testid="chart-error"
                    className="mb-3 rounded-lg border border-rose-400/60 bg-rose-500/10 p-3 text-sm text-rose-200"
                  >
                    {chartFailureText}
                  </p>
                )}

                {chart ? (
                  <div className={computing ? 'opacity-60 transition-opacity' : undefined}>
                    <ChartWheel
                      chart={chart}
                      constellationIndex={constellationIndex}
                      activeBody={activeBody}
                      selectedBody={selectedBody}
                      selectedConstellation={selectedConstellation}
                      onBodyHover={setHoveredBody}
                      onBodySelect={handleBodySelect}
                      onConstellationSelect={handleConstellationSelect}
                    />
                  </div>
                ) : chartFailureText === null ? (
                  <div className="flex min-h-[320px] items-center justify-center rounded-xl border border-dashed border-night-600 p-8 text-center text-sm">
                    {computing ? (
                      <LoadingLabel label={t('wheel.loadingChart')} />
                    ) : capabilities === null ? (
                      <LoadingLabel label={t('common.loading')} className="text-night-300" />
                    ) : (
                      <p role="status" className="text-night-300">
                        {t('wheel.placeholder')}
                      </p>
                    )}
                  </div>
                ) : null}

                {computing && chart && (
                  <div className="mt-2 text-xs">
                    <LoadingLabel
                      label={t('wheel.loadingChart')}
                      className="text-xs text-aurora-300"
                    />
                  </div>
                )}
              </>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-night-800 pt-3 text-xs text-night-300">
              <p>{t('wheel.caption')}</p>
              <button
                type="button"
                onClick={openAbout}
                className="text-gold-300 underline decoration-dotted underline-offset-4 hover:text-gold-200"
              >
                {t('wheel.whyUnequal')}
              </button>
            </div>
          </section>
        </div>

        {/* Middle section (SPEC §7.14-6): full-width sky strip between wheel and tabs */}
        <SkyStrip
          chart={chart}
          selectedBody={selectedBody}
          selectedConstellation={selectedConstellation}
          onBodySelect={handleBodySelect}
          onConstellationSelect={handleConstellationSelect}
        />

        <DataTabs activeTab={activeTab} onTabChange={setActiveTab} panels={tabs} />
      </main>

      <footer
        data-print="hide"
        className="mx-auto w-full max-w-[1400px] px-4 pb-6 pt-2 text-center text-[11px] text-night-400 sm:px-6"
      >
        <p>{t('app.footer')}</p>
        <p className="mt-1">
          {t('app.footerIssues')}{' '}
          <a
            href="https://github.com/SamambaMan/astrolabio/issues"
            target="_blank"
            rel="noopener noreferrer"
            className="text-night-300 underline decoration-dotted underline-offset-4 hover:text-gold-200"
          >
            {t('app.footerIssuesLink')}
          </a>
          .
        </p>
        <p className="mt-1">{t('about.intro')}</p>
      </footer>

      {/* Repeating provenance footer on every printed page (SPEC §7.8) */}
      <PrintFooter chart={chart} />

      {aboutOpen && <AboutModal onClose={closeAbout} />}
    </div>
  );
}
