import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IS_MOCK_DATA } from '../api/dataSource';
import type {
  CapabilitiesResponse,
  ChartResponse,
  ConstellationsResponse,
  IngressResponse,
  Meta,
} from '../api/types';
import { intlLocale } from '../i18n';
import {
  formatInstant,
  formatNumber,
  formatSecondsValue,
  formatUtcOffset,
  formatYear,
} from '../lib/format';
import { BODY_ALBEDOS, BODY_ALBEDO_DOC_ORDER } from '../sky/bodyStyle';
import { ASPECT_ORDER } from '../wheel/aspects';

interface ProvenancePanelProps {
  chart: ChartResponse | null;
  capabilities: CapabilitiesResponse | null;
  constellations: ConstellationsResponse | null;
  /** True when the constellations reference request failed (shows unavailable copy, not a stuck spinner). */
  constellationsFailed?: boolean;
  ingress: IngressResponse | null;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
      <dt className="shrink-0 text-xs text-night-400">{label}</dt>
      <dd className="text-right text-sm text-night-100 sm:max-w-[70%]">{children}</dd>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-0.5 text-[11px] leading-snug text-night-400">{children}</p>;
}

/**
 * Provenance panel (SPEC §7 element 5, §6): accuracy doctrine made visible.
 * Shows meta.frame / meta.delta_t / meta.ephemeris_mode / meta.computed_at from
 * EVERY response (chart, capabilities, constellations reference, ingress),
 * the resolved birth (including DST flags), boundary dataset provenance and
 * an explicit demo-data notice while the data source seam serves mocks.
 */
export function ProvenancePanel({
  chart,
  capabilities,
  constellations,
  constellationsFailed = false,
  ingress,
}: ProvenancePanelProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);

  const computedAt = (iso: string): string =>
    formatInstant(iso, locale, { dateStyle: 'medium', timeStyle: 'medium' });
  const utcInstant = (iso: string): string =>
    formatInstant(iso, locale, { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'long' });
  const seconds = (value: number): string =>
    `${formatSecondsValue(value, locale, 1)} ${t('units.secondsShort')}`;
  const metaLine = (meta: Meta): string =>
    t('provenance.metaLine', {
      frame: meta.frame,
      deltaT: formatSecondsValue(meta.delta_t, locale, 1),
      ephemerisMode: meta.ephemeris_mode,
      computedAt: computedAt(meta.computed_at),
    });

  const birthFlags = chart
    ? [
        chart.birth.ambiguous ? t('provenance.flagsAmbiguous') : null,
        chart.birth.nonexistent ? t('provenance.flagsNonexistent') : null,
      ].filter((flag): flag is string => flag !== null)
    : [];
  const flagsText = birthFlags.length > 0 ? birthFlags.join(' · ') : t('provenance.flagsNone');

  const orbs = chart?.meta.aspect_orbs ?? null;
  const albedoList = BODY_ALBEDO_DOC_ORDER.map(
    (name) =>
      `${t(`bodies.${name}`)} ${formatNumber(BODY_ALBEDOS[name], locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 3,
      })}`,
  ).join(' · ');

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-display text-lg text-gold-200">{t('provenance.heading')}</h3>
        <p className="mt-1 text-xs text-night-300">{t('provenance.intro')}</p>
      </div>

      {IS_MOCK_DATA && (
        <p
          data-testid="demo-notice"
          className="rounded-lg border border-gold-500/50 bg-gold-500/10 p-2 text-xs text-gold-100"
        >
          {t('provenance.demoNotice')}
        </p>
      )}

      {/* Chart response meta */}
      <section
        aria-labelledby="prov-chart-heading"
        className="rounded-xl border border-night-700 bg-night-900/50 p-3"
      >
        <h4 id="prov-chart-heading" className="mb-2 text-sm font-semibold text-night-100">
          {t('provenance.chartHeading')}
        </h4>
        {chart === null ? (
          <p className="text-sm text-night-300">{t('provenance.noChart')}</p>
        ) : (
          <div className="space-y-3">
            <dl className="space-y-2">
              <Row label={t('provenance.frame')}>
                <span className="font-mono text-xs">{chart.meta.frame}</span>
                <Note>{t('provenance.frameNote')}</Note>
              </Row>
              <Row label={t('provenance.deltaT')}>
                <span className="font-mono">{seconds(chart.meta.delta_t)}</span>
                <Note>{t('provenance.deltaTNote')}</Note>
              </Row>
              <Row label={t('provenance.ephemerisMode')}>
                <span className="font-mono text-xs">{chart.meta.ephemeris_mode}</span>
                <Note>{t('provenance.ephemerisModeNote')}</Note>
              </Row>
              <Row label={t('provenance.computedAt')}>
                <span className="font-mono text-xs">{computedAt(chart.meta.computed_at)}</span>
              </Row>
              {orbs && (
                <Row label={t('provenance.aspectOrbs')}>
                  <span className="font-mono text-xs">
                    {ASPECT_ORDER.map(
                      (type) =>
                        `${t(`aspects.${type}`)} ${formatNumber(orbs[type], locale, {
                          maximumFractionDigits: 1,
                        })}°`,
                    ).join(' · ')}
                  </span>
                  <Note>{t('provenance.aspectOrbsNote')}</Note>
                </Row>
              )}
            </dl>

            <div className="rounded-lg border border-night-700 bg-night-950/40 p-2">
              <h5 className="mb-1 text-xs font-semibold text-night-200">
                {t('provenance.resolvedBirth')}
              </h5>
              <dl className="space-y-1.5">
                <Row label={t('provenance.resolvedLocal')}>
                  <span className="font-mono text-xs">{chart.birth.datetime_local}</span>
                </Row>
                <Row label={t('provenance.resolvedZone')}>
                  <span className="font-mono text-xs">
                    {chart.birth.tz ?? t('common.notAvailable')}
                  </span>
                </Row>
                <Row label={t('provenance.resolvedOffset')}>
                  <span className="font-mono text-xs">
                    {formatUtcOffset(chart.birth.utc_offset_seconds, locale)} ·{' '}
                    {formatNumber(chart.birth.utc_offset_seconds, locale, {
                      useGrouping: false,
                    })}{' '}
                    {t('units.secondsShort')}
                  </span>
                </Row>
                <Row label={t('provenance.resolvedUtc')}>
                  <span className="font-mono text-xs">{utcInstant(chart.birth.utc_datetime)}</span>
                </Row>
                <Row label={t('provenance.resolvedFlags')}>
                  <span className="font-mono text-xs">{flagsText}</span>
                </Row>
                <Row label={t('provenance.houseSystem')}>
                  {t(`houseSystems.${chart.house_system}`)}
                  {chart.house_system === 'equal' && (
                    <Note>{t('provenance.houseSystemConvention')}</Note>
                  )}
                </Row>
              </dl>
            </div>
          </div>
        )}
      </section>

      {/* Boundary dataset */}
      <section
        aria-labelledby="prov-boundary-heading"
        className="rounded-xl border border-night-700 bg-night-900/50 p-3"
      >
        <h4 id="prov-boundary-heading" className="mb-2 text-sm font-semibold text-night-100">
          {t('provenance.boundaryHeading')}
        </h4>
        {constellations === null ? (
          <p className="text-sm text-night-300">
            {constellationsFailed ? t('provenance.boundaryUnavailable') : t('common.loading')}
          </p>
        ) : (
          <dl className="space-y-2">
            <Row label={t('provenance.boundaryFrame')}>
              <span className="font-mono text-xs">{constellations.boundary_dataset_frame}</span>
              <Note>{t('provenance.boundaryFrameNote')}</Note>
            </Row>
            <Row label={t('provenance.boundarySource')}>
              <span className="text-xs">{constellations.boundary_dataset_source}</span>
            </Row>
          </dl>
        )}
      </section>

      {/* Sky strip: star catalog provenance + tint/albedo + Moon honesty note */}
      <section
        data-testid="prov-sky"
        aria-labelledby="prov-sky-heading"
        className="rounded-xl border border-night-700 bg-night-900/50 p-3"
      >
        <h4 id="prov-sky-heading" className="mb-2 text-sm font-semibold text-night-100">
          {t('provenance.skyHeading')}
        </h4>
        {chart?.sky ? (
          <dl className="space-y-2">
            <Row label={t('provenance.skyStars')}>
              <span className="text-xs">{chart.sky.star_catalog_source}</span>
            </Row>
            <Row label={t('provenance.skyFrame')}>
              <span className="font-mono text-xs">{chart.sky.star_catalog_frame}</span>
              <Note>{t('provenance.skyFrameNote')}</Note>
            </Row>
            <Row label={t('provenance.skyMagnitudeLimit')}>
              <span className="font-mono text-xs">
                {formatNumber(chart.sky.star_catalog_magnitude_limit, locale, {
                  maximumFractionDigits: 1,
                })}
              </span>
            </Row>
          </dl>
        ) : chart ? (
          <p className="text-xs text-night-300">{t('provenance.skyStarsUnavailable')}</p>
        ) : null}
        <dl className="mt-2 space-y-2">
          <Row label={t('provenance.skyStyle')}>
            <span className="font-mono text-[11px]">{albedoList}</span>
            <Note>{t('provenance.skyStyleNote')}</Note>
          </Row>
          <Row label={t('provenance.skyMoonPosition')}>
            <span className="text-xs">{t('sky.moonFootnote')}</span>
          </Row>
        </dl>
      </section>

      {/* Reference responses */}
      <section
        aria-labelledby="prov-reference-heading"
        className="rounded-xl border border-night-700 bg-night-900/50 p-3"
      >
        <h4 id="prov-reference-heading" className="mb-2 text-sm font-semibold text-night-100">
          {t('provenance.referenceHeading')}
        </h4>
        <p className="mb-2 text-[11px] leading-snug text-night-400">
          {t('provenance.referenceNote')}
        </p>
        <dl className="space-y-2">
          {capabilities && (
            <Row label={t('provenance.capabilitiesMeta')}>
              <span className="font-mono text-[11px]">{metaLine(capabilities.meta)}</span>
            </Row>
          )}
          {constellations && (
            <Row label={t('provenance.constellationsMeta')}>
              <span className="font-mono text-[11px]">{metaLine(constellations.meta)}</span>
            </Row>
          )}
          {ingress && (
            <Row label={t('provenance.ingressMeta')}>
              <span className="font-mono text-[11px]">
                {t('provenance.ingressMetaLine', {
                  deltaT: formatSecondsValue(ingress.meta.delta_t, locale, 1),
                  computedAt: computedAt(ingress.meta.computed_at),
                  year: formatYear(ingress.year, locale),
                })}
              </span>
              <Note>{metaLine(ingress.meta)}</Note>
            </Row>
          )}
        </dl>
      </section>

      <section
        aria-labelledby="prov-units-heading"
        className="rounded-xl border border-night-700 bg-night-900/50 p-3"
      >
        <h4 id="prov-units-heading" className="mb-1 text-sm font-semibold text-night-100">
          {t('provenance.units')}
        </h4>
        <p className="text-xs text-night-300">{t('provenance.unitsNote')}</p>
      </section>
    </div>
  );
}
