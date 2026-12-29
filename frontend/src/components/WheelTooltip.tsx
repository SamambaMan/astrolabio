import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BodyName, ChartResponse, EclipticConstellation } from '../api/types';
import { intlLocale } from '../i18n';
import {
  formatDecimal,
  formatDegreeInSector,
  formatNumber,
  formatSignedDecimal,
  formatYear,
  utcYearOfIso,
} from '../lib/format';
import { sectorAt } from '../wheel/geometry';
import type { SectorGeometry } from '../wheel/geometry';
import { BODY_COLORS, BODY_GLYPHS, constellationGlyph, textGlyph } from '../wheel/symbols';

export type WheelTarget =
  { kind: 'body'; name: BodyName } | { kind: 'sector'; constellation: EclipticConstellation };

export interface ConstellationLabelEntry {
  glyph: string;
  abbreviation: string;
}

interface WheelTooltipProps {
  target: WheelTarget;
  chart: ChartResponse;
  sectors: readonly SectorGeometry[];
  constellationIndex: ReadonlyMap<string, ConstellationLabelEntry> | null;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-night-400">{label}</dt>
      <dd className="text-right text-night-100">{children}</dd>
    </div>
  );
}

/**
 * Hover/focus details for a wheel body or sector (SPEC §7). The body tooltip
 * always names the TRUE IAU constellation and, when it differs from the wheel
 * sector at that longitude, shows the §3.3 projection caveat.
 */
export function WheelTooltip({ target, chart, sectors, constellationIndex }: WheelTooltipProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);
  const labelFor = (name: string): string => t(`constellations.${name}`, { defaultValue: name });

  if (target.kind === 'body') {
    const body = chart.bodies.find((item) => item.name === target.name);
    if (!body) return null;
    const sector = sectorAt(sectors, body.longitude);
    const trueName = labelFor(body.constellation);
    const sectorName = sector ? labelFor(sector.constellation) : null;
    const differs = sector !== null && sector.constellation !== body.constellation;

    return (
      <div data-testid="wheel-tooltip-body">
        <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-gold-200">
          <span aria-hidden="true" className="text-base" style={{ color: BODY_COLORS[body.name] }}>
            {BODY_GLYPHS[body.name]}
          </span>
          {t(`bodies.${body.name}`)}
          {body.retrograde && (
            <span className="rounded border border-gold-500/50 px-1 text-[10px] font-normal text-gold-200">
              {t('wheel.retrograde')}
            </span>
          )}
        </p>
        <dl className="space-y-1">
          <Row label={t('wheel.tooltip.longitude')}>
            {formatDecimal(body.longitude, locale, 2)}°
          </Row>
          <Row label={t('wheel.tooltip.trueConstellation')}>{trueName}</Row>
          <Row label={t('wheel.tooltip.wheelSector')}>{sectorName ?? t('common.notAvailable')}</Row>
          <Row label={t('wheel.tooltip.degree')}>
            {formatDegreeInSector(body.degree_in_constellation, locale)}
          </Row>
          <Row label={t('wheel.tooltip.latitude')}>
            {formatSignedDecimal(body.latitude, locale, 2)}°
          </Row>
          <Row label={t('wheel.tooltip.speed')}>
            {formatSignedDecimal(body.speed, locale, 2)} {t('units.degreesPerDay')}
          </Row>
          <Row label={t('wheel.tooltip.house')}>
            {formatNumber(body.house, locale, { useGrouping: false })}
          </Row>
        </dl>
        {differs && sectorName && (
          <p className="mt-2 rounded-md border border-gold-500/40 bg-gold-500/10 p-2 text-[11px] leading-snug text-gold-100">
            {t('wheel.tooltip.caveat', { true: trueName, sector: sectorName })}
          </p>
        )}
      </div>
    );
  }

  const sector = sectors.find((item) => item.constellation === target.constellation);
  if (!sector) return null;
  const name = labelFor(sector.constellation);
  const year = utcYearOfIso(chart.birth.utc_datetime) ?? 0;
  const span =
    sector.spanDegrees !== null
      ? `${formatDecimal(sector.spanDegrees, locale, 1)}°`
      : t('common.notAvailable');

  return (
    <div data-testid="wheel-tooltip-sector">
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-gold-200">
        <span aria-hidden="true" className="text-base">
          {textGlyph(constellationGlyph(sector.constellation, constellationIndex ?? undefined))}
        </span>
        {name}
      </p>
      <dl className="space-y-1">
        <Row label={t('wheel.tooltip.sectorSpan', { year: formatYear(year, locale) })}>{span}</Row>
        <Row label={t('wheel.tooltip.sectorStart')}>
          {formatDecimal(sector.startLongitude, locale, 1)}°
        </Row>
      </dl>
      <p className="mt-2 text-[11px] leading-snug text-night-300">
        {t('wheel.tooltip.sectorHint', { year: formatYear(year, locale) })}
      </p>
      {sector.narrow && (
        <p className="mt-1 text-[11px] leading-snug text-aurora-200">
          {t('wheel.tooltip.sectorNarrowHint')}
        </p>
      )}
      {sector.derivedSpan && (
        <p className="mt-1 text-[11px] leading-snug text-gold-200">
          {t('wheel.tooltip.sectorDerived')}
        </p>
      )}
    </div>
  );
}
