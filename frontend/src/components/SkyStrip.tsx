import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import type {
  BodyName,
  BodyPosition,
  ChartResponse,
  ConstellationSector,
  EclipticConstellation,
  StarPosition,
} from '../api/types';
import { intlLocale } from '../i18n';
import {
  formatDecimal,
  formatDegreeInSector,
  formatNumber,
  formatSignedDecimal,
  formatWallClock,
  formatYear,
  utcYearOfIso,
} from '../lib/format';
import {
  BODY_ALBEDOS,
  BODY_DISC_RADIUS,
  BODY_TINTS,
  SUN_CORE_RADIUS,
  bodyGlowRadius,
} from '../sky/bodyStyle';
import {
  BODY_HIT_RADIUS,
  DRAG_SUPPRESS_THRESHOLD_PX,
  SKY_HEIGHT,
  SKY_LATITUDE_TICKS,
  SKY_VIEWBOX_HEIGHT,
  SKY_WIDTH,
  SKY_WINDOW_DEGREES,
  buildBands,
  buildDividers,
  buildLongitudeTicks,
  buildOffPlaneLabels,
  isLatitudeVisible,
  isLongitudeVisible,
  panFromDrag,
  projectSegmentX,
  projectX,
  projectY,
  selectVisibleStars,
  starGlowRadius,
  starRadius,
} from '../sky/geometry';
import {
  FIGURE_HIT_STROKE_WIDTH,
  FIGURE_LINE_COLOR,
  FIGURE_LINE_WIDTH,
  collectFigureEndpointStars,
  resolveZodiacFigures,
  warnUnresolvedFigures,
} from '../sky/zodiacLines';
import { resolveSectors } from '../wheel/geometry';

const EMPTY_SECTORS: readonly ConstellationSector[] = [];
const EMPTY_BODIES: readonly BodyPosition[] = [];
const EMPTY_STARS: readonly StarPosition[] = [];

const BAND_REST_FILL = 'rgba(232,184,75,0.055)';
const BAND_HOVER_FILL = 'rgba(232,184,75,0.10)';
const BAND_SELECTED_FILL = 'rgba(232,184,75,0.16)';
const GOLD = '#e8b84b';
const AURORA_RING = '#8ee9f2';

/** Inline "how to read this" bullets (SPEC §7.14-14a) — i18n keys sky.info1..5. */
const INFO_BULLETS = ['info1', 'info2', 'info3', 'info4', 'info5'] as const;

type SkyHoverTarget =
  | { kind: 'star'; catalogId: number }
  | { kind: 'body'; name: BodyName }
  | { kind: 'constellation'; constellation: EclipticConstellation };

interface DragState {
  pointerId: number;
  lastX: number;
  movedPixels: number;
}

interface SkyStripProps {
  chart: ChartResponse | null;
  /** Persistent selection shared with the wheel and the positions table (§7.14-5). */
  selectedBody: BodyName | null;
  selectedConstellation: EclipticConstellation | null;
  onBodySelect: (body: BodyName) => void;
  onConstellationSelect: (constellation: EclipticConstellation) => void;
}

function isActivationKey(event: KeyboardEvent): boolean {
  return event.key === 'Enter' || event.key === ' ';
}

/**
 * Sky strip — "the sky that night" (SPEC §7.14, DECIDED Q13).
 *
 * Hand-authored static SVG projected from the chart response alone:
 * X = ecliptic longitude λ (0–360°, horizontal drag-pan with wrap), Y =
 * ecliptic latitude β (±40°, clipped). The dashed gold centerline IS the
 * solar system's plane. Gold territory bands come from the chart's real
 * `constellation_sectors` (13, unequal); on-plane zodiac stick figures are our
 * own name-keyed rendition (`sky/zodiacLines.ts`, §7.14-2 amended); off-plane
 * regions show stars + a dim name only (no figure lines, §7.14-2). Star
 * positions/sizes/glow and body tints/albedo-glow follow
 * docs/design/sky-strip-mockup.html exactly.
 *
 * Touch: bodies carry an invisible r16 hit circle and a release only counts as
 * a pan at ≥10px pointer travel (§7.14-12), so phone tap jitter cannot swallow
 * body clicks. Figures carry a wide transparent hit stroke for the same reason.
 *
 * Static snapshot: no animation, no timers, no requestAnimationFrame loops.
 * Manual pointer-drag pan only (touch included). Hover is a local tooltip
 * preview only; click drives the shared 3-way selection store. Missing
 * `chart.sky` (pre-0.6.0 response) is tolerated — the strip renders without
 * stars. Hidden in print (`data-print="hide"`).
 */
export function SkyStrip({
  chart,
  selectedBody,
  selectedConstellation,
  onBodySelect,
  onConstellationSelect,
}: SkyStripProps) {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);

  const [pan, setPan] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState<SkyHoverTarget | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  const sectors = chart?.constellation_sectors ?? EMPTY_SECTORS;
  const bodies = chart?.bodies ?? EMPTY_BODIES;
  const stars = chart?.sky?.stars ?? EMPTY_STARS;

  const resolvedSectors = useMemo(() => resolveSectors(sectors), [sectors]);
  const bands = useMemo(() => buildBands(sectors, pan), [sectors, pan]);
  const dividers = useMemo(() => buildDividers(sectors, pan), [sectors, pan]);
  const ticks = useMemo(() => buildLongitudeTicks(pan), [pan]);
  const offPlaneLabels = useMemo(() => buildOffPlaneLabels(pan), [pan]);
  const visibleBodies = useMemo(
    () =>
      bodies.filter(
        (body) => isLatitudeVisible(body.latitude) && isLongitudeVisible(body.longitude, pan),
      ),
    [bodies, pan],
  );
  const figureResolution = useMemo(() => resolveZodiacFigures(stars), [stars]);
  const figures = figureResolution.figures;
  // Density (§7.14-13a): only figure-endpoint stars — the field-star carpet is
  // dropped. Derived from the resolver's output, not re-resolved.
  const figureStars = useMemo(() => collectFigureEndpointStars(figures), [figures]);
  const visibleStars = useMemo(() => selectVisibleStars(figureStars, pan), [figureStars, pan]);

  useEffect(() => {
    if (!chart || stars.length === 0) return;
    warnUnresolvedFigures(figureResolution.unresolved, import.meta.env.DEV);
  }, [chart, stars.length, figureResolution.unresolved]);

  // Esc closes the inline info panel first (SPEC §7.14-14a). Captured on
  // window so the global selection-clear Esc handler in App falls through
  // only when the panel is already closed.
  useEffect(() => {
    if (!infoOpen) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setInfoOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [infoOpen]);

  const labelForConstellation = (name: string): string =>
    t(`constellations.${name}`, { defaultValue: name });
  const labelForBody = (name: BodyName): string => t(`bodies.${name}`);

  // ---- local hover preview (never touches the shared selection) -----------
  const enterBody = (name: BodyName): void => setHovered({ kind: 'body', name });
  const leaveBody = (name: BodyName): void =>
    setHovered((current) => (current?.kind === 'body' && current.name === name ? null : current));
  const enterConstellation = (constellation: EclipticConstellation): void =>
    setHovered({ kind: 'constellation', constellation });
  const leaveConstellation = (constellation: EclipticConstellation): void =>
    setHovered((current) =>
      current?.kind === 'constellation' && current.constellation === constellation ? null : current,
    );
  const enterStar = (catalogId: number): void => setHovered({ kind: 'star', catalogId });
  const leaveStar = (catalogId: number): void =>
    setHovered((current) =>
      current?.kind === 'star' && current.catalogId === catalogId ? null : current,
    );

  // ---- manual horizontal drag-pan (touch + mouse, wraps at 0/360) ---------
  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (event.button !== undefined && event.button !== 0) return;
    dragRef.current = { pointerId: event.pointerId, lastX: event.clientX, movedPixels: 0 };
    suppressClickRef.current = false;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // jsdom / older browsers may not implement pointer capture.
    }
    setDragging(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.lastX;
    if (dx === 0) return;
    drag.lastX = event.clientX;
    drag.movedPixels += Math.abs(dx);
    const rect = event.currentTarget.getBoundingClientRect();
    const renderedWidth = rect.width > 0 ? rect.width : SKY_WIDTH;
    const pixelsPerDegree = renderedWidth / SKY_WINDOW_DEGREES;
    setPan((current) => panFromDrag(current, dx, pixelsPerDegree));
  };

  const endDrag = (event: ReactPointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.movedPixels >= DRAG_SUPPRESS_THRESHOLD_PX) suppressClickRef.current = true;
    dragRef.current = null;
    setDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore unimplemented pointer capture in tests.
    }
  };

  const handleClickCapture = (event: ReactMouseEvent<SVGSVGElement>): void => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  // ---- tooltip content ----------------------------------------------------
  const renderTooltip = () => {
    if (!hovered) return null;
    if (hovered.kind === 'star') {
      const star = stars.find((item) => item.catalog_id === hovered.catalogId);
      if (!star) return null;
      const displayName =
        star.name ??
        t('sky.tooltip.hr', { id: formatNumber(star.catalog_id, locale, { useGrouping: false }) });
      return (
        <div
          data-testid="sky-tooltip"
          data-print="hide"
          className="pointer-events-none absolute left-2 top-2 z-10 w-60 max-w-[85%] rounded-lg border border-night-600 bg-night-950/95 p-3 text-xs shadow-xl"
        >
          <div data-testid="sky-tooltip-star">
            <p className="text-sm font-semibold text-night-100">{displayName}</p>
            <p className="mt-1 text-night-300">
              {t('sky.tooltip.magnitude', {
                magnitude: formatDecimal(star.magnitude, locale, 2),
              })}
            </p>
          </div>
        </div>
      );
    }
    if (hovered.kind === 'body') {
      const body = bodies.find((item) => item.name === hovered.name);
      if (!body) return null;
      return (
        <div
          data-testid="sky-tooltip"
          data-print="hide"
          className="pointer-events-none absolute left-2 top-2 z-10 w-64 max-w-[85%] rounded-lg border border-night-600 bg-night-950/95 p-3 text-xs shadow-xl"
        >
          <div data-testid="sky-tooltip-body">
            <p
              className="mb-1 flex items-center gap-2 text-sm font-semibold"
              style={{ color: BODY_TINTS[body.name] }}
            >
              {labelForBody(body.name)}
            </p>
            <dl className="space-y-1">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="shrink-0 text-night-400">{t('sky.tooltip.constellation')}</dt>
                <dd className="text-right text-night-100">
                  {labelForConstellation(body.constellation)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="shrink-0 text-night-400">{t('sky.tooltip.degree')}</dt>
                <dd className="text-right font-mono text-night-100">
                  {formatDegreeInSector(body.degree_in_constellation, locale)}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      );
    }
    const sector = resolvedSectors.find((item) => item.constellation === hovered.constellation);
    if (!sector) return null;
    const year = chart ? (utcYearOfIso(chart.birth.utc_datetime) ?? 0) : 0;
    return (
      <div
        data-testid="sky-tooltip"
        data-print="hide"
        className="pointer-events-none absolute left-2 top-2 z-10 w-64 max-w-[85%] rounded-lg border border-night-600 bg-night-950/95 p-3 text-xs shadow-xl"
      >
        <div data-testid="sky-tooltip-constellation">
          <p className="mb-1 text-sm font-semibold text-gold-200">
            {labelForConstellation(sector.constellation)}
          </p>
          <dl className="space-y-1">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-night-400">
                {t('wheel.tooltip.sectorSpan', { year: formatYear(year, locale) })}
              </dt>
              <dd className="text-right font-mono text-night-100">
                {formatDecimal(sector.resolvedSpan, locale, 1)}°
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-night-400">{t('wheel.tooltip.sectorStart')}</dt>
              <dd className="text-right font-mono text-night-100">
                {formatDecimal(sector.startLongitude, locale, 1)}°
              </dd>
            </div>
          </dl>
        </div>
      </div>
    );
  };

  const heading = (
    <div data-print="hide" className="mb-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="sky-heading" className="font-display text-xl text-gold-200">
            {t('sky.heading')}
          </h2>
          <p className="text-xs text-night-300">{t('sky.hint')}</p>
        </div>
        <button
          type="button"
          data-testid="sky-info-button"
          data-print="hide"
          aria-expanded={infoOpen}
          aria-controls="sky-info-panel"
          aria-label={t('sky.infoButton')}
          title={t('sky.infoButton')}
          onClick={() => setInfoOpen((open) => !open)}
          className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-night-600 bg-night-950/60 text-sm leading-none text-night-200 transition-colors hover:border-gold-400 hover:text-gold-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400"
        >
          <span aria-hidden="true">ⓘ</span>
        </button>
      </div>
      {infoOpen && (
        <div
          id="sky-info-panel"
          data-testid="sky-info-panel"
          data-print="hide"
          role="region"
          aria-label={t('sky.infoButton')}
          className="mt-3 rounded-xl border border-night-600 bg-night-950/70 p-3 text-xs leading-relaxed text-night-200"
        >
          <ul className="list-disc space-y-1 pl-5">
            {INFO_BULLETS.map((item) => (
              <li key={item}>{t(`sky.${item}`)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  if (!chart) {
    return (
      <section
        id="sky-strip"
        aria-labelledby="sky-heading"
        data-print="hide"
        className="mt-5 rounded-2xl border border-night-700 bg-night-900/70 p-4 shadow-2xl shadow-night-950/60 sm:p-6"
      >
        {heading}
        <p className="flex min-h-[120px] items-center justify-center rounded-xl border border-dashed border-night-600 p-6 text-sm text-night-300">
          {t('sky.placeholder')}
        </p>
      </section>
    );
  }

  const stripAria = t('sky.ariaLabel', {
    date: formatWallClock(chart.birth.datetime_local, locale),
    bodies: formatNumber(chart.bodies.length, locale, { useGrouping: false }),
  });

  return (
    <section
      id="sky-strip"
      aria-labelledby="sky-heading"
      data-print="hide"
      data-testid="sky-strip-section"
      className="mt-5 rounded-2xl border border-night-700 bg-night-900/70 p-4 shadow-2xl shadow-night-950/60 sm:p-6"
    >
      {heading}
      <div className="relative overflow-hidden rounded-xl border border-night-600 bg-night-850">
        <svg
          viewBox={`0 0 ${SKY_WIDTH} ${SKY_VIEWBOX_HEIGHT}`}
          role="group"
          aria-label={stripAria}
          data-testid="sky-strip"
          data-pan={formatDecimal(pan, 'en', 2)}
          data-dragging={dragging ? 'true' : 'false'}
          className={`block h-auto w-full select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
          style={{ touchAction: 'pan-y' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onClickCapture={handleClickCapture}
        >
          <defs>
            <radialGradient id="sky-sun-glow">
              <stop offset="0%" stopColor="#fff7e0" />
              <stop offset="30%" stopColor="#e8b84b" />
              <stop offset="70%" stopColor="rgba(232,184,75,0.35)" />
              <stop offset="100%" stopColor="rgba(232,184,75,0)" />
            </radialGradient>
            <radialGradient id="sky-star-halo">
              <stop offset="0%" stopColor="#dbeafe" stopOpacity={0.9} />
              <stop offset="45%" stopColor="#bfdbfe" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#93c5fd" stopOpacity={0} />
            </radialGradient>
            {bodies
              .filter((body) => body.name !== 'sun')
              .map((body) => (
                <radialGradient key={body.name} id={`sky-halo-${body.name}`}>
                  <stop offset="0%" stopColor={BODY_TINTS[body.name]} stopOpacity={0.95} />
                  <stop offset="40%" stopColor={BODY_TINTS[body.name]} stopOpacity={0.4} />
                  <stop offset="100%" stopColor={BODY_TINTS[body.name]} stopOpacity={0} />
                </radialGradient>
              ))}
            <filter id="sky-soft" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="4" />
            </filter>
            <clipPath id="sky-plot-clip">
              <rect x={0} y={0} width={SKY_WIDTH} height={SKY_HEIGHT} />
            </clipPath>
          </defs>

          {/* Night sky plot background */}
          <rect x={0} y={0} width={SKY_WIDTH} height={SKY_VIEWBOX_HEIGHT} fill="#04070f" />

          <g clipPath="url(#sky-plot-clip)">
            {/* Gold territory bands — the 13 real ecliptic constellations */}
            <g data-testid="sky-bands">
              {bands.map((band) => {
                const selected = selectedConstellation === band.constellation;
                const isHovered =
                  hovered?.kind === 'constellation' && hovered.constellation === band.constellation;
                const name = labelForConstellation(band.constellation);
                const sector = resolvedSectors.find(
                  (item) => item.constellation === band.constellation,
                );
                const span = sector ? formatDecimal(sector.resolvedSpan, locale, 1) : '0.0';
                const start = sector ? formatDecimal(sector.startLongitude, locale, 1) : '0.0';
                const aria = t('sky.bandAria', {
                  constellation: name,
                  span,
                  start,
                });
                return (
                  <g
                    key={band.constellation}
                    data-testid={`sky-band-${band.constellation}`}
                    data-selected={selected ? 'true' : 'false'}
                    data-selectable="true"
                    tabIndex={0}
                    role="button"
                    aria-pressed={selected}
                    aria-label={aria}
                    className="wheel-focusable cursor-pointer"
                    onMouseEnter={() => enterConstellation(band.constellation)}
                    onMouseLeave={() => leaveConstellation(band.constellation)}
                    onFocus={() => enterConstellation(band.constellation)}
                    onBlur={() => leaveConstellation(band.constellation)}
                    onClick={() => onConstellationSelect(band.constellation)}
                    onKeyDown={(event) => {
                      if (isActivationKey(event)) {
                        event.preventDefault();
                        onConstellationSelect(band.constellation);
                      }
                    }}
                  >
                    <rect
                      x={band.x}
                      y={0}
                      width={band.width}
                      height={SKY_HEIGHT}
                      fill={
                        selected ? BAND_SELECTED_FILL : isHovered ? BAND_HOVER_FILL : BAND_REST_FILL
                      }
                      stroke={selected ? 'rgba(232,184,75,0.85)' : 'none'}
                      strokeWidth={selected ? 1.5 : 0}
                    />
                    {band.labelVisible && (
                      <text
                        x={band.labelX}
                        y={34}
                        fill={GOLD}
                        textAnchor="middle"
                        fontSize={15}
                        letterSpacing="0.35em"
                        fontWeight={600}
                        opacity={selected ? 1 : 0.85}
                      >
                        {name.toUpperCase()}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Dashed territory dividers */}
            <g aria-hidden="true" data-testid="sky-dividers">
              {dividers.map((divider) => (
                <line
                  key={divider.constellation}
                  x1={divider.x}
                  y1={0}
                  x2={divider.x}
                  y2={SKY_HEIGHT}
                  stroke="rgba(232,184,75,0.35)"
                  strokeWidth={1}
                  strokeDasharray="2 6"
                />
              ))}
            </g>

            {/* Off-plane labels — stars + dim name only, no figure lines */}
            <g aria-hidden="true" data-testid="sky-offplane-labels">
              {offPlaneLabels.map((label) => (
                <text
                  key={label.constellation}
                  data-testid={`sky-offplane-${label.constellation}`}
                  x={label.x}
                  y={label.y}
                  fill="rgb(148,163,184)"
                  fillOpacity={label.opacity}
                  textAnchor="middle"
                  fontSize={11.5}
                  letterSpacing="0.25em"
                >
                  {labelForConstellation(label.constellation).toUpperCase()}
                </text>
              ))}
            </g>

            {/* The ecliptic — the solar system's plane, edge-on */}
            <line
              data-testid="sky-ecliptic"
              x1={0}
              y1={projectY(0)}
              x2={SKY_WIDTH}
              y2={projectY(0)}
              stroke={GOLD}
              strokeWidth={1.2}
              strokeDasharray="10 8"
              opacity={0.55}
            />
            <text
              x={SKY_WIDTH - 12}
              y={projectY(0) - 10}
              fill={GOLD}
              textAnchor="end"
              fontSize={12}
              letterSpacing="0.2em"
              opacity={0.8}
            >
              {t('sky.eclipticLabel')}
            </text>

            {/* Zodiac stick figures — our own name-keyed rendition, above bands,
                below bodies; off-plane figures stay excluded (SPEC §7.14-2) */}
            <g data-testid="sky-figures">
              {figures
                .filter((figure) => figure.segments.length > 0)
                .map((figure) => {
                  const selected = selectedConstellation === figure.constellation;
                  const name = labelForConstellation(figure.constellation);
                  return (
                    <g
                      key={figure.constellation}
                      data-testid={`sky-figure-${figure.constellation}`}
                      data-selected={selected ? 'true' : 'false'}
                      data-selectable="true"
                      tabIndex={0}
                      role="button"
                      aria-pressed={selected}
                      aria-label={name}
                      className="wheel-focusable cursor-pointer"
                      onMouseEnter={() => enterConstellation(figure.constellation)}
                      onMouseLeave={() => leaveConstellation(figure.constellation)}
                      onFocus={() => enterConstellation(figure.constellation)}
                      onBlur={() => leaveConstellation(figure.constellation)}
                      onClick={() => onConstellationSelect(figure.constellation)}
                      onKeyDown={(event) => {
                        if (isActivationKey(event)) {
                          event.preventDefault();
                          onConstellationSelect(figure.constellation);
                        }
                      }}
                    >
                      {figure.segments.map((segment, index) => {
                        const { x1, x2 } = projectSegmentX(
                          segment.from.longitude,
                          segment.to.longitude,
                          pan,
                        );
                        const y1 = projectY(segment.from.latitude);
                        const y2 = projectY(segment.to.latitude);
                        return (
                          <g key={`${segment.from.catalog_id}-${segment.to.catalog_id}-${index}`}>
                            <line
                              x1={x1}
                              y1={y1}
                              x2={x2}
                              y2={y2}
                              stroke={FIGURE_LINE_COLOR}
                              strokeWidth={FIGURE_LINE_WIDTH}
                              strokeLinecap="round"
                              strokeOpacity={selected ? 1 : 0.85}
                            />
                            <line
                              aria-hidden="true"
                              data-hit="true"
                              x1={x1}
                              y1={y1}
                              x2={x2}
                              y2={y2}
                              stroke="transparent"
                              strokeWidth={FIGURE_HIT_STROKE_WIDTH}
                              strokeLinecap="round"
                            />
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
            </g>

            {/* Stars — radius by magnitude, halved glow formula (mockup-final) */}
            <g data-testid="sky-stars">
              {visibleStars.map((star) => {
                const x = projectX(star.longitude, pan);
                const y = projectY(star.latitude);
                const r = starRadius(star.magnitude);
                const glow = starGlowRadius(r);
                const displayName =
                  star.name ??
                  t('sky.tooltip.hr', {
                    id: formatNumber(star.catalog_id, locale, { useGrouping: false }),
                  });
                const title = t('sky.tooltip.starTitle', {
                  name: displayName,
                  magnitude: formatDecimal(star.magnitude, locale, 2),
                });
                return (
                  <g
                    key={star.catalog_id}
                    data-testid={`sky-star-${star.catalog_id}`}
                    onMouseEnter={() => enterStar(star.catalog_id)}
                    onMouseLeave={() => leaveStar(star.catalog_id)}
                  >
                    <circle
                      cx={x}
                      cy={y}
                      r={glow}
                      fill="url(#sky-star-halo)"
                      filter="url(#sky-soft)"
                    />
                    <circle cx={x} cy={y} r={r} fill="#f8fafc" />
                    <title>{title}</title>
                  </g>
                );
              })}
            </g>

            {/* Bodies — tinted disc + albedo-scaled glow; Sun golden special */}
            <g data-testid="sky-bodies">
              {visibleBodies.map((body) => {
                const x = projectX(body.longitude, pan);
                const y = projectY(body.latitude);
                const tint = BODY_TINTS[body.name];
                const selected = selectedBody === body.name;
                const isSun = body.name === 'sun';
                const glow = bodyGlowRadius(body.name);
                const aria = t('sky.bodyAria', {
                  body: labelForBody(body.name),
                  longitude: formatDecimal(body.longitude, locale, 2),
                  constellation: labelForConstellation(body.constellation),
                  degree: formatDegreeInSector(body.degree_in_constellation, locale),
                });
                return (
                  <g
                    key={body.name}
                    data-testid={`sky-body-${body.name}`}
                    data-selected={selected ? 'true' : 'false'}
                    data-selectable="true"
                    data-albedo={formatDecimal(BODY_ALBEDOS[body.name], 'en', 2)}
                    data-glow={formatDecimal(glow, 'en', 2)}
                    tabIndex={0}
                    role="button"
                    aria-pressed={selected}
                    aria-label={aria}
                    className="wheel-focusable cursor-pointer"
                    onMouseEnter={() => enterBody(body.name)}
                    onMouseLeave={() => leaveBody(body.name)}
                    onFocus={() => enterBody(body.name)}
                    onBlur={() => leaveBody(body.name)}
                    onClick={() => onBodySelect(body.name)}
                    onKeyDown={(event) => {
                      if (isActivationKey(event)) {
                        event.preventDefault();
                        onBodySelect(body.name);
                      }
                    }}
                  >
                    {/* Invisible tap target (r16) — first child, Sun and planets both (SPEC §7.14-12) */}
                    <circle
                      data-testid={`sky-body-hit-${body.name}`}
                      cx={x}
                      cy={y}
                      r={BODY_HIT_RADIUS}
                      fill="transparent"
                    />
                    {selected && (
                      <circle
                        data-print="hide"
                        cx={x}
                        cy={y}
                        r={isSun ? 24 : 20}
                        fill="none"
                        stroke={AURORA_RING}
                        strokeWidth={2}
                      />
                    )}
                    {isSun ? (
                      <>
                        <circle
                          cx={x}
                          cy={y}
                          r={glow}
                          fill="url(#sky-sun-glow)"
                          filter="url(#sky-soft)"
                        />
                        <circle cx={x} cy={y} r={SUN_CORE_RADIUS} fill="#fff7e0" />
                      </>
                    ) : (
                      <>
                        <circle
                          cx={x}
                          cy={y}
                          r={glow}
                          fill={`url(#sky-halo-${body.name})`}
                          filter="url(#sky-soft)"
                        />
                        <circle cx={x} cy={y} r={BODY_DISC_RADIUS} fill={tint} />
                        <circle cx={x - 1.5} cy={y - 1.5} r={2.4} fill="#ffffff" opacity={0.85} />
                      </>
                    )}
                    <text
                      x={x}
                      y={y + 34}
                      fill={tint}
                      textAnchor="middle"
                      fontSize={13}
                      fontWeight={600}
                    >
                      {labelForBody(body.name)}
                    </text>
                  </g>
                );
              })}
            </g>
          </g>

          {/* Longitude axis ticks + axis label */}
          <g aria-hidden="true" data-testid="sky-axis-longitude">
            {ticks.map((tick) => (
              <text
                key={tick.longitude}
                x={tick.x}
                y={SKY_HEIGHT + 22}
                fill="#475569"
                textAnchor="middle"
                fontSize={11}
              >
                {`${formatNumber(tick.longitude, locale, { useGrouping: false, maximumFractionDigits: 0 })}°`}
              </text>
            ))}
            <text
              x={SKY_WIDTH / 2}
              y={SKY_HEIGHT + 46}
              fill="#475569"
              textAnchor="middle"
              fontSize={11}
              letterSpacing="0.15em"
            >
              {t('sky.longitudeAxis')}
            </text>
          </g>

          {/* Latitude axis labels (±30°, 0°) */}
          <g aria-hidden="true" data-testid="sky-axis-latitude">
            {SKY_LATITUDE_TICKS.map((latitude) => (
              <text key={latitude} x={8} y={projectY(latitude) - 6} fill="#475569" fontSize={11}>
                {`${latitude === 0 ? '0' : formatSignedDecimal(latitude, locale, 0)}°`}
              </text>
            ))}
          </g>

          {/* On-image Moon honesty footnote (SPEC §7.14-8, exact approved copy) */}
          <text
            data-testid="sky-moon-footnote"
            x={12}
            y={SKY_HEIGHT - 12}
            fill="#64748b"
            fontSize={11}
            fontStyle="italic"
          >
            {t('sky.moonFootnote')}
          </text>
        </svg>

        {renderTooltip()}
      </div>
    </section>
  );
}
