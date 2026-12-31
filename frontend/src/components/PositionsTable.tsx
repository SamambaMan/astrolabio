import { useMemo } from 'react';
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { BodyName, ChartResponse, EclipticConstellation } from '../api/types';
import { intlLocale } from '../i18n';
import {
  formatDegreeInSector,
  formatDms,
  formatInstant,
  formatNumber,
  formatSignedDecimal,
} from '../lib/format';
import {
  houseOfLongitude,
  offsetWithinSector,
  resolveSectors,
  sectorConstellationAt,
} from '../wheel/geometry';
import { BODY_COLORS, BODY_GLYPHS } from '../wheel/symbols';

interface PositionsTableProps {
  chart: ChartResponse;
  activeBody: BodyName | null;
  selectedBody: BodyName | null;
  /** Persistent constellation selection shared with the wheel and sky strip (§7.14-5). */
  selectedConstellation: EclipticConstellation | null;
  onBodyHover: (body: BodyName | null) => void;
  onBodySelect: (body: BodyName) => void;
}

/**
 * Positions table (SPEC §7 element 3) — also the accessible text equivalent of
 * the wheel. `constellation` is always the body's TRUE IAU constellation; when
 * the wheel sector at λ differs, a `≠ wheel sector (…)` chip makes the §3.3
 * projection caveat explicit. Rows are focusable and link with the wheel.
 */
export function PositionsTable({
  chart,
  activeBody,
  selectedBody,
  selectedConstellation,
  onBodyHover,
  onBodySelect,
}: PositionsTableProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);

  const resolvedSectors = useMemo(
    () => resolveSectors(chart.constellation_sectors),
    [chart.constellation_sectors],
  );
  const dignityByBody = useMemo(
    () => new Map(chart.dignities.map((dignity) => [dignity.body, dignity])),
    [chart.dignities],
  );

  const labelFor = (name: string): string => t(`constellations.${name}`, { defaultValue: name });
  const angleName = (key: 'asc' | 'mc'): string =>
    t(key === 'asc' ? 'positions.ascendant' : 'positions.midheaven');

  const handleRowKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, body: BodyName): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onBodySelect(body);
    }
  };

  const resolvedUtc = formatInstant(chart.birth.utc_datetime, locale, {
    timeZone: 'UTC',
    dateStyle: 'medium',
    timeStyle: 'long',
  });

  const angleRows = (['asc', 'mc'] as const).map((key) => {
    const longitude = chart.angles[key];
    return {
      key,
      longitude,
      constellation: sectorConstellationAt(resolvedSectors, longitude),
      degree: offsetWithinSector(resolvedSectors, longitude),
      house: houseOfLongitude(chart.houses, longitude),
    };
  });

  return (
    <div className="space-y-3">
      <p className="rounded-lg border border-night-600 bg-night-900/60 p-2 text-xs text-night-300">
        {t('positions.caveat')}
      </p>

      <div className="overflow-x-auto rounded-xl border border-night-700">
        <table className="w-full min-w-[900px] border-collapse text-left text-sm">
          <caption className="px-3 pb-1 pt-3 text-left text-xs text-night-300">
            {t('positions.caption', {
              utc: resolvedUtc,
              houseSystem: t(`houseSystems.${chart.house_system}`),
            })}
          </caption>
          <thead>
            <tr className="border-b border-night-600 text-xs text-night-300">
              <th scope="col" className="px-3 py-2 font-medium">
                {t('positions.columns.body')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('positions.columns.longitude')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('positions.columns.constellation')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('positions.columns.degree')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('positions.columns.latitude')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('positions.columns.speed')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('positions.columns.motion')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('positions.columns.house')}
              </th>
            </tr>
          </thead>
          <tbody>
            {chart.bodies.map((body) => {
              const isActive = activeBody === body.name;
              const isSelected = selectedBody === body.name;
              const dignity = dignityByBody.get(body.name);
              const trueName = labelFor(body.constellation);
              const sectorConstellation = sectorConstellationAt(resolvedSectors, body.longitude);
              const sectorName =
                sectorConstellation === null ? null : labelFor(sectorConstellation);
              const differs =
                sectorConstellation !== null && sectorConstellation !== body.constellation;
              const inSelectedConstellation =
                selectedConstellation !== null && body.constellation === selectedConstellation;
              const rowTone = isActive
                ? isSelected
                  ? 'bg-gold-500/20'
                  : 'bg-gold-500/10'
                : inSelectedConstellation
                  ? 'bg-gold-500/15'
                  : 'hover:bg-night-800/60';
              return (
                <tr
                  key={body.name}
                  data-testid={`position-row-${body.name}`}
                  data-active={isActive ? 'true' : 'false'}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-constellation-selected={inSelectedConstellation ? 'true' : 'false'}
                  data-selectable="true"
                  tabIndex={0}
                  onMouseEnter={() => onBodyHover(body.name)}
                  onMouseLeave={() => onBodyHover(null)}
                  onFocus={() => onBodyHover(body.name)}
                  onBlur={() => onBodyHover(null)}
                  onClick={() => onBodySelect(body.name)}
                  onKeyDown={(event) => handleRowKeyDown(event, body.name)}
                  className={`cursor-pointer border-b border-night-800/70 transition-colors ${rowTone}`}
                >
                  <th scope="row" className="px-3 py-2 font-medium text-night-100">
                    <span
                      aria-hidden="true"
                      className="mr-1.5 text-base"
                      style={{ color: BODY_COLORS[body.name] }}
                    >
                      {BODY_GLYPHS[body.name]}
                    </span>
                    {t(`bodies.${body.name}`)}
                    {dignity?.in_domicile && (
                      <span className="ml-1.5 rounded-full border border-gold-500/50 bg-gold-500/10 px-1.5 py-0.5 text-[10px] font-normal text-gold-200">
                        {t('positions.inDomicile')}
                      </span>
                    )}
                    {dignity?.in_exaltation && (
                      <span className="ml-1.5 rounded-full border border-aurora-500/50 bg-aurora-500/10 px-1.5 py-0.5 text-[10px] font-normal text-aurora-200">
                        {t('positions.inExaltation')}
                      </span>
                    )}
                  </th>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {formatDms(body.longitude, locale)}
                  </td>
                  <td className="px-3 py-2">
                    <span className="block">{trueName}</span>
                    {differs && sectorName && (
                      <span
                        className="mt-0.5 inline-block rounded border border-gold-500/40 bg-gold-500/10 px-1.5 py-0.5 text-[10px] text-gold-200"
                        title={t('positions.sectorDiffersHint', {
                          sector: sectorName,
                          true: trueName,
                          latitude: formatSignedDecimal(body.latitude, locale, 1),
                        })}
                      >
                        {t('positions.sectorDiffers', { sector: sectorName })}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {formatDegreeInSector(body.degree_in_constellation, locale)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {formatSignedDecimal(body.latitude, locale, 2)}°
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {formatSignedDecimal(body.speed, locale, 2)} {t('units.degreesPerDay')}
                  </td>
                  <td className="px-3 py-2">
                    {body.retrograde ? (
                      <span className="rounded border border-gold-500/50 bg-gold-500/10 px-1.5 py-0.5 text-[11px] text-gold-200">
                        {t('positions.retrograde')}
                      </span>
                    ) : (
                      <span className="text-night-300">{t('positions.direct')}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {formatNumber(body.house, locale, { useGrouping: false })}
                  </td>
                </tr>
              );
            })}

            {/* Angles: ecliptic points too — true constellation equals the ecliptic sector */}
            {angleRows.map((angle) => (
              <tr
                key={angle.key}
                data-testid={`position-row-${angle.key}`}
                className="border-b border-night-800/70 text-night-300"
              >
                <th scope="row" className="px-3 py-2 font-normal italic">
                  {t('positions.angleLabel', { angle: angleName(angle.key) })}
                </th>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {formatDms(angle.longitude, locale)}
                </td>
                <td className="px-3 py-2">
                  {angle.constellation === null
                    ? t('common.notAvailable')
                    : labelFor(angle.constellation)}
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {angle.degree === null
                    ? t('common.notAvailable')
                    : formatDegreeInSector(angle.degree, locale)}
                </td>
                <td className="px-3 py-2 text-right text-night-400">{t('common.notAvailable')}</td>
                <td className="px-3 py-2 text-right text-night-400">{t('common.notAvailable')}</td>
                <td className="px-3 py-2 text-night-400">{t('common.notAvailable')}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {formatNumber(angle.house, locale, { useGrouping: false })}
                </td>
              </tr>
            ))}

            {chart.chiron_unavailable_reason !== null && (
              <tr data-testid="chiron-unavailable-row">
                <td
                  colSpan={8}
                  className="px-3 py-2 text-xs text-gold-200"
                  title={t(`chironReason.${chart.chiron_unavailable_reason}`)}
                >
                  {t('positions.chironUnavailable')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p data-print="hide" className="text-xs text-night-400">
        {t('positions.selectHint')}
      </p>
    </div>
  );
}
