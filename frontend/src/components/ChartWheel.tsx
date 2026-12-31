import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { BodyName, BodyPosition, ChartResponse, EclipticConstellation } from '../api/types';
import { intlLocale } from '../i18n';
import { formatDecimal, formatNumber, formatWallClock } from '../lib/format';
import { ASPECT_ORDER } from '../wheel/aspects';
import {
  WHEEL_CENTER,
  WHEEL_RADII,
  WHEEL_VIEWBOX,
  buildAspectLines,
  buildHouseGeometry,
  buildSectorGeometry,
  layoutBodyMarkers,
} from '../wheel/geometry';
import type { SectorGeometry } from '../wheel/geometry';
import {
  ASPECT_COLORS,
  BODY_COLORS,
  BODY_GLYPHS,
  constellationAbbreviation,
  constellationGlyph,
  textGlyph,
} from '../wheel/symbols';
import { WheelTooltip } from './WheelTooltip';
import type { ConstellationLabelEntry, WheelTarget } from './WheelTooltip';

interface ChartWheelProps {
  chart: ChartResponse;
  constellationIndex: ReadonlyMap<string, ConstellationLabelEntry> | null;
  /** Effective highlight (hovered row/body takes precedence over the selected body). */
  activeBody: BodyName | null;
  selectedBody: BodyName | null;
  /** Persistent constellation selection shared with the sky strip and positions table (§7.14-5). */
  selectedConstellation: EclipticConstellation | null;
  onBodyHover: (body: BodyName | null) => void;
  onBodySelect: (body: BodyName) => void;
  onConstellationSelect: (constellation: EclipticConstellation) => void;
}

function isActivationKey(event: KeyboardEvent<SVGGElement>): boolean {
  return event.key === 'Enter' || event.key === ' ';
}

type SectorVisualState = 'selected' | 'active' | 'plain';

/**
 * Static Tailwind fill/stroke strings for a constellation sector (scanned at
 * build time).
 *
 * Visual language (BUG #2, owner ruling 2026-12-29):
 * - every sector — Ophiuchus included — uses the same resting style (alternating
 *   night fills by index parity, slate hairline); no sector is special-cased;
 * - selection (pinned sector) and transient hover/focus feedback use the CYAN
 *   interaction accent — selected = stronger fill + thick ring, hover/focus =
 *   lighter fill + thinner ring. Selection is the only extra visual state.
 */
function sectorToneClass(state: SectorVisualState, focused: boolean, index: number): string {
  if (state === 'selected') {
    return focused
      ? 'fill-aurora-500/35 stroke-aurora-200'
      : 'fill-aurora-500/30 stroke-aurora-300';
  }
  if (state === 'active') {
    return focused
      ? 'fill-aurora-500/20 stroke-aurora-200'
      : 'fill-aurora-500/15 stroke-aurora-300';
  }
  return index % 2 === 0
    ? 'fill-night-800/80 stroke-night-600'
    : 'fill-night-850/70 stroke-night-600';
}

/**
 * Hand-authored SVG chart wheel (SPEC §7 element 2). Geometry comes from the
 * pure modules in src/wheel/ — this component only draws it:
 * - outer ring: 13 unequal constellation sectors (Ophiuchus present + labelled
 *   like the other 12 — no special styling, owner decision BUG #2);
 * - inner ring: 12 house cusps (a deliberately separate ring);
 * - bodies at true λ with Rx markers, leader lines for de-overlapped glyphs;
 * - aspect lines in the centre;
 * - hover/focus tooltips, keyboard-focusable bodies and sectors, row ↔ wheel
 *   linking through the activeBody prop / onBodyHover callback.
 */
export function ChartWheel({
  chart,
  constellationIndex,
  activeBody,
  selectedBody,
  selectedConstellation,
  onBodyHover,
  onBodySelect,
  onConstellationSelect,
}: ChartWheelProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);

  const [hoverTarget, setHoverTarget] = useState<WheelTarget | null>(null);
  const [focusTarget, setFocusTarget] = useState<WheelTarget | null>(null);
  // Selection lives in App (shared with sky strip + table, SPEC §7.14-5).
  const pinnedSector = selectedConstellation;

  const sectors = useMemo(
    () => buildSectorGeometry(chart.constellation_sectors),
    [chart.constellation_sectors],
  );
  const houses = useMemo(() => buildHouseGeometry(chart.houses), [chart.houses]);
  const markers = useMemo(
    () =>
      layoutBodyMarkers(
        chart.bodies.map((body) => ({ name: body.name, longitude: body.longitude })),
      ),
    [chart.bodies],
  );
  const aspectLines = useMemo(
    () => buildAspectLines(chart.aspects, chart.bodies, chart.angles),
    [chart.aspects, chart.bodies, chart.angles],
  );
  const markerByName = useMemo(
    () => new Map(markers.map((marker) => [marker.name, marker])),
    [markers],
  );

  const tooltipTarget: WheelTarget | null =
    hoverTarget ??
    focusTarget ??
    (pinnedSector ? { kind: 'sector', constellation: pinnedSector } : null);

  const highlightedSector: EclipticConstellation | null =
    hoverTarget?.kind === 'sector'
      ? hoverTarget.constellation
      : focusTarget?.kind === 'sector'
        ? focusTarget.constellation
        : pinnedSector;

  const focusedBody = focusTarget?.kind === 'body' ? focusTarget.name : null;
  const focusedSector = focusTarget?.kind === 'sector' ? focusTarget.constellation : null;
  const activeBodyData: BodyPosition | null =
    activeBody === null ? null : (chart.bodies.find((body) => body.name === activeBody) ?? null);

  const sectorLabel = (sector: SectorGeometry): string => {
    const name = t(`constellations.${sector.constellation}`, {
      defaultValue: sector.constellation,
    });
    const start = formatDecimal(sector.startLongitude, locale, 1);
    if (sector.spanDegrees === null) {
      return t('wheel.sectorAriaNoSpan', { constellation: name, start });
    }
    return t('wheel.sectorAria', {
      constellation: name,
      span: formatDecimal(sector.spanDegrees, locale, 1),
      start,
    });
  };

  const bodyAria = (body: BodyPosition): string => {
    const params = {
      body: t(`bodies.${body.name}`),
      longitude: formatDecimal(body.longitude, locale, 2),
      constellation: t(`constellations.${body.constellation}`, {
        defaultValue: body.constellation,
      }),
      house: formatNumber(body.house, locale, { useGrouping: false }),
    };
    return body.retrograde ? t('wheel.bodyAriaRetrograde', params) : t('wheel.bodyAria', params);
  };

  const enterBody = (name: BodyName): void => {
    setHoverTarget({ kind: 'body', name });
    onBodyHover(name);
  };
  const leaveBody = (name: BodyName): void => {
    setHoverTarget((current) =>
      current?.kind === 'body' && current.name === name ? null : current,
    );
    onBodyHover(focusedBody === name ? name : null);
  };
  const focusBody = (name: BodyName): void => {
    setFocusTarget({ kind: 'body', name });
    onBodyHover(name);
  };
  const blurBody = (name: BodyName): void => {
    setFocusTarget((current) =>
      current?.kind === 'body' && current.name === name ? null : current,
    );
    onBodyHover(hoverTarget?.kind === 'body' ? hoverTarget.name : null);
  };

  const enterSector = (constellation: EclipticConstellation): void => {
    setHoverTarget({ kind: 'sector', constellation });
  };
  const leaveSector = (constellation: EclipticConstellation): void => {
    setHoverTarget((current) =>
      current?.kind === 'sector' && current.constellation === constellation ? null : current,
    );
  };
  const focusSector = (constellation: EclipticConstellation): void => {
    setFocusTarget({ kind: 'sector', constellation });
  };
  const blurSector = (constellation: EclipticConstellation): void => {
    setFocusTarget((current) =>
      current?.kind === 'sector' && current.constellation === constellation ? null : current,
    );
  };
  const togglePinnedSector = (constellation: EclipticConstellation): void => {
    onConstellationSelect(constellation);
  };

  const wheelAria = t('wheel.ariaLabel', {
    date: formatWallClock(chart.birth.datetime_local, locale),
    bodies: formatNumber(chart.bodies.length, locale, { useGrouping: false }),
  });

  return (
    <div className="space-y-3">
      <div className="relative">
        <svg
          viewBox={`0 0 ${WHEEL_VIEWBOX} ${WHEEL_VIEWBOX}`}
          role="group"
          aria-label={wheelAria}
          data-testid="chart-wheel"
          className="mx-auto h-auto w-full max-w-[760px] select-none"
        >
          <defs>
            <radialGradient id="wheel-disc" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#0d1628" />
              <stop offset="70%" stopColor="#070c18" />
              <stop offset="100%" stopColor="#04070f" />
            </radialGradient>
          </defs>

          {/* Backdrop */}
          <circle
            data-testid="wheel-backdrop"
            cx={WHEEL_CENTER}
            cy={WHEEL_CENTER}
            r={WHEEL_RADII.rim}
            fill="url(#wheel-disc)"
            className="stroke-night-600"
            strokeWidth={1.5}
          />

          {/* Aspect lines (centre) */}
          <g aria-hidden="true" data-testid="aspect-lines">
            {aspectLines.map((line) => {
              if (!line.drawable) return null;
              const emphasized =
                activeBody !== null && (line.a === activeBody || line.b === activeBody);
              const dimmed = activeBody !== null && !emphasized;
              return (
                <line
                  key={line.index}
                  data-aspect={line.type}
                  x1={line.from.x}
                  y1={line.from.y}
                  x2={line.to.x}
                  y2={line.to.y}
                  stroke={ASPECT_COLORS[line.type]}
                  strokeWidth={emphasized ? 2.4 : 1.5}
                  strokeOpacity={dimmed ? 0.16 : emphasized ? 0.95 : 0.68}
                  strokeLinecap="round"
                />
              );
            })}
          </g>
          <circle
            aria-hidden="true"
            data-testid="aspect-circle"
            cx={WHEEL_CENTER}
            cy={WHEEL_CENTER}
            r={WHEEL_RADII.aspect}
            fill="none"
            className="stroke-night-700"
            strokeWidth={1}
            strokeDasharray="2 5"
          />

          {/* House ring — horizon geometry, deliberately a separate ring (aria-hidden: decorative) */}
          <g aria-hidden="true" data-testid="house-ring">
            {houses.map((house) => (
              <g key={house.house}>
                <path
                  d={house.sectorPath}
                  className={house.house % 2 === 1 ? 'fill-night-700/35' : 'fill-night-700/15'}
                />
                <line
                  x1={house.cuspLine.x1}
                  y1={house.cuspLine.y1}
                  x2={house.cuspLine.x2}
                  y2={house.cuspLine.y2}
                  className={
                    house.isAscendant
                      ? 'stroke-gold-300'
                      : house.isMidheaven
                        ? 'stroke-aurora-300'
                        : 'stroke-night-500'
                  }
                  strokeWidth={house.isAscendant || house.isMidheaven ? 1.6 : 1}
                />
                <text
                  x={house.labelPoint.x}
                  y={house.labelPoint.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={10}
                  className="fill-night-300"
                >
                  {formatNumber(house.house, locale, { useGrouping: false })}
                </text>
                {house.angleLabel && house.angleLabelPoint && (
                  <text
                    x={house.angleLabelPoint.x}
                    y={house.angleLabelPoint.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={9}
                    fontWeight={700}
                    className={house.angleLabel === 'asc' ? 'fill-gold-300' : 'fill-aurora-300'}
                  >
                    {house.angleLabel === 'asc' ? t('wheel.asc') : t('wheel.mc')}
                  </text>
                )}
              </g>
            ))}
          </g>

          {/* Outer ring: the 13 unequal constellation sectors for the chart's year */}
          <g data-testid="constellation-ring">
            {sectors.map((sector) => {
              const highlighted = highlightedSector === sector.constellation;
              const focused = focusedSector === sector.constellation;
              const pinned = pinnedSector === sector.constellation;
              const sectorState: SectorVisualState = pinned
                ? 'selected'
                : highlighted
                  ? 'active'
                  : 'plain';
              const glyph = constellationGlyph(
                sector.constellation,
                constellationIndex ?? undefined,
              );
              const abbr = constellationAbbreviation(
                sector.constellation,
                constellationIndex ?? undefined,
              );
              const strokeWidth = pinned ? (focused ? 3.5 : 3) : highlighted ? 2.4 : 1;
              return (
                <g
                  key={sector.constellation}
                  data-testid={`wheel-sector-${sector.constellation}`}
                  data-selected={pinned ? 'true' : 'false'}
                  data-active={highlighted ? 'true' : 'false'}
                  data-selectable="true"
                  tabIndex={0}
                  role="button"
                  aria-pressed={pinned}
                  aria-label={sectorLabel(sector)}
                  className="wheel-focusable cursor-pointer"
                  onMouseEnter={() => enterSector(sector.constellation)}
                  onMouseLeave={() => leaveSector(sector.constellation)}
                  onFocus={() => focusSector(sector.constellation)}
                  onBlur={() => blurSector(sector.constellation)}
                  onClick={() => togglePinnedSector(sector.constellation)}
                  onKeyDown={(event) => {
                    if (isActivationKey(event)) {
                      event.preventDefault();
                      togglePinnedSector(sector.constellation);
                    }
                  }}
                >
                  <path
                    d={sector.outerPath}
                    data-sector-path={sectorState}
                    className={sectorToneClass(sectorState, focused, sector.index)}
                    strokeWidth={strokeWidth}
                  />
                  <text
                    x={sector.glyphPoint.x}
                    y={sector.glyphPoint.y - 4}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={sector.narrow ? 13 : 17}
                    className="fill-night-100"
                  >
                    {textGlyph(glyph)}
                  </text>
                  <text
                    x={sector.glyphPoint.x}
                    y={sector.glyphPoint.y + 11}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={sector.narrow ? 8 : 9}
                    className="fill-night-300"
                  >
                    {abbr}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Crisp sector boundary separators (geometry.separator) */}
          <g aria-hidden="true" data-testid="sector-separators">
            {sectors.map((sector) => (
              <line
                key={sector.constellation}
                x1={sector.separator.x1}
                y1={sector.separator.y1}
                x2={sector.separator.x2}
                y2={sector.separator.y2}
                className="stroke-night-500"
                strokeWidth={1}
              />
            ))}
          </g>

          {/* Bodies at true λ */}
          <g data-testid="bodies">
            {chart.bodies.map((body) => {
              const marker = markerByName.get(body.name);
              if (!marker) return null;
              const isActive = activeBody === body.name;
              const isSelected = selectedBody === body.name;
              const dimmed = activeBody !== null && !isActive;
              const isFocused = focusedBody === body.name;
              const color = BODY_COLORS[body.name];
              return (
                <g
                  key={body.name}
                  data-testid={`wheel-body-${body.name}`}
                  data-active={isActive ? 'true' : 'false'}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-selectable="true"
                  tabIndex={0}
                  role="button"
                  aria-pressed={isSelected}
                  aria-label={bodyAria(body)}
                  className="wheel-focusable cursor-pointer"
                  opacity={dimmed ? 0.4 : 1}
                  onMouseEnter={() => enterBody(body.name)}
                  onMouseLeave={() => leaveBody(body.name)}
                  onFocus={() => focusBody(body.name)}
                  onBlur={() => blurBody(body.name)}
                  onClick={() => onBodySelect(body.name)}
                  onKeyDown={(event) => {
                    if (isActivationKey(event)) {
                      event.preventDefault();
                      onBodySelect(body.name);
                    }
                  }}
                >
                  {/* True-position anchor on the inner edge of the house ring */}
                  <circle cx={marker.anchor.x} cy={marker.anchor.y} r={2} fill={color} />
                  {marker.leader && (
                    <line
                      x1={marker.leader.x1}
                      y1={marker.leader.y1}
                      x2={marker.leader.x2}
                      y2={marker.leader.y2}
                      className="stroke-night-400"
                      strokeWidth={0.8}
                      strokeDasharray="2 2"
                    />
                  )}
                  {isFocused && (
                    <circle
                      data-print="hide"
                      cx={marker.marker.x}
                      cy={marker.marker.y}
                      r={16}
                      fill="none"
                      className="stroke-gold-200"
                      strokeWidth={1.6}
                    />
                  )}
                  {isActive && (
                    <circle
                      data-print="hide"
                      cx={marker.marker.x}
                      cy={marker.marker.y}
                      r={19}
                      className="fill-gold-400/15 stroke-gold-400"
                      strokeWidth={1.5}
                    />
                  )}
                  <text
                    x={marker.marker.x}
                    y={marker.marker.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={22}
                    fill={color}
                  >
                    {BODY_GLYPHS[body.name]}
                  </text>
                  {body.retrograde && (
                    <text
                      x={marker.marker.x + 12}
                      y={marker.marker.y - 10}
                      textAnchor="middle"
                      fontSize={10}
                      fontWeight={600}
                      className="fill-gold-300"
                    >
                      {t('wheel.rx')}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {tooltipTarget && (
          <div
            data-testid="wheel-tooltip"
            data-print="hide"
            className="pointer-events-none absolute left-2 top-2 z-10 w-72 max-w-[85%] rounded-lg border border-night-600 bg-night-950/95 p-3 text-xs shadow-xl"
          >
            <WheelTooltip
              target={tooltipTarget}
              chart={chart}
              sectors={sectors}
              constellationIndex={constellationIndex}
            />
          </div>
        )}
      </div>

      {/* Active readout — the selected/hovered body, announced politely */}
      <p
        aria-live="polite"
        data-testid="wheel-readout"
        data-print="hide"
        className="min-h-[1.25rem] text-center text-xs text-gold-200"
      >
        {activeBodyData &&
          t('wheel.activeReadout', {
            body: t(`bodies.${activeBodyData.name}`),
            longitude: formatDecimal(activeBodyData.longitude, locale, 2),
            constellation: t(`constellations.${activeBodyData.constellation}`, {
              defaultValue: activeBodyData.constellation,
            }),
            house: formatNumber(activeBodyData.house, locale, { useGrouping: false }),
          })}
      </p>

      {/* Aspect legend */}
      <div data-testid="wheel-legend" className="space-y-1">
        <p className="text-xs font-medium text-night-300">{t('wheel.aspectLegend')}</p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-night-200">
          {ASPECT_ORDER.map((type) => (
            <li key={type} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                data-aspect-swatch={type}
                className="inline-block h-[3px] w-5 rounded-full"
                style={{ backgroundColor: ASPECT_COLORS[type] }}
              />
              {t(`aspects.${type}`)}
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-night-400">{t('wheel.conjunctionNote')}</p>
      </div>
    </div>
  );
}
