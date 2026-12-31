/**
 * Sky strip geometry — pure functions, no React, no DOM (SPEC §7.14, Q13).
 *
 * Projection (normative, SPEC §7.14-1; style mockup docs/design/sky-strip-mockup.html):
 *   - X = ecliptic longitude λ, 0–360° wrapping horizontally. The strip shows a
 *     SKY_WINDOW_DEGREES-wide window whose left edge is the pan longitude
 *     (`pan` ∈ [0, 360)). Panning changes only this λ offset — no motion, no
 *     animation; the view is a static snapshot of the birth instant.
 *   - Y = ecliptic latitude β, +40° at the top → −40° at the bottom; the
 *     midline (y = 400) is the ecliptic, "the solar plane".
 *   - Longitude offsets are computed as SIGNED relative offsets in (−180, 180]
 *     so the 0/360 seam is continuous: an object crossing the seam keeps a
 *     linear x and simply slides out/in at x = 0 / x = WIDTH, never jumping.
 *   - One SVG user unit per pixel of the mockup: 1400×800 plot (10 px/deg) with
 *     a 64-unit axis/footnote band below → viewBox 0 0 1400 864.
 *
 * Territory bands are read from the chart's real `constellation_sectors`
 * (13 unequal, year-specific sectors) — never 30° signs. On-plane stick
 * figures come from our own name-keyed rendition (`zodiacLines.ts`); off-plane
 * labels are the mockup's three dim labels (stars + name only, no figure
 * lines, §7.14-2).
 */
import type { ConstellationSector, EclipticConstellation, StarPosition } from '../api/types';
import { normalizeLongitude, resolveSectors } from '../wheel/geometry';

export const SKY_WIDTH = 1400;
export const SKY_HEIGHT = 800;
export const SKY_AXIS_HEIGHT = 64;
export const SKY_VIEWBOX_HEIGHT = SKY_HEIGHT + SKY_AXIS_HEIGHT;
export const SKY_WINDOW_DEGREES = 140;
export const SKY_LATITUDE_LIMIT = 40;
export const SKY_PIXELS_PER_DEGREE = SKY_WIDTH / SKY_WINDOW_DEGREES;
export const SKY_CENTER_Y = SKY_HEIGHT / 2;

/** Latitude axis ticks per the mockup (+30°, 0°, −30°). */
export const SKY_LATITUDE_TICKS = [30, 0, -30] as const;

/** Longitude tick spacing (mockup: every 30°). */
export const SKY_LONGITUDE_TICK_STEP = 30;

/**
 * Pointer travel (px) at or above which releasing is treated as a pan, not a
 * tap — clicks are suppressed only above this threshold (SPEC §7.14-12: 10px,
 * well below any real drag and above phone tap jitter).
 */
export const DRAG_SUPPRESS_THRESHOLD_PX = 10;

/** Invisible tap-target radius for every body disc (SPEC §7.14-12). */
export const BODY_HIT_RADIUS = 16;

// ---------------------------------------------------------------------------
// Pan / projection
// ---------------------------------------------------------------------------

/** Normalize a pan offset (the longitude at the strip's left edge) to [0, 360). */
export function normalizePan(pan: number): number {
  return normalizeLongitude(pan);
}

/**
 * Update the pan longitude for a horizontal drag of `deltaXPixels` (positive =
 * pointer moved right). Dragging right pulls earlier longitudes into view, so
 * the left-edge longitude decreases. Wraps at the 0/360 seam.
 */
export function panFromDrag(
  pan: number,
  deltaXPixels: number,
  pixelsPerDegree = SKY_PIXELS_PER_DEGREE,
): number {
  if (!Number.isFinite(deltaXPixels) || !Number.isFinite(pixelsPerDegree) || pixelsPerDegree <= 0) {
    return normalizePan(pan);
  }
  return normalizePan(pan - deltaXPixels / pixelsPerDegree);
}

/**
 * Signed angular offset of `longitude` from the strip's left edge `pan`, wrapped
 * into (−180, 180]. Negative = left of the window, > window = right of it.
 * Continuous across the 0/360 seam by construction.
 */
export function relativeLongitude(longitude: number, pan: number): number {
  const raw = normalizeLongitude(longitude) - normalizePan(pan);
  if (raw > 180) return raw - 360;
  if (raw <= -180) return raw + 360;
  return raw;
}

/** X in SVG user units for an ecliptic longitude at the current pan (may be off-canvas). */
export function projectX(longitude: number, pan: number): number {
  return relativeLongitude(longitude, pan) * SKY_PIXELS_PER_DEGREE;
}

export interface ProjectedSegmentX {
  x1: number;
  x2: number;
}

/**
 * Project both endpoints of a figure segment so the pair unwraps together
 * (SPEC §7.14-13b): endpoint 1 uses the signed relative offset from `pan`,
 * endpoint 2 is placed at endpoint 1 plus the segment's shortest angular delta
 * (`relativeLongitude(to, from)` ∈ (−180, 180]). A short segment can therefore
 * never have its endpoints wrapped independently to opposite canvas sides and
 * draw a false full-width line; it keeps its true angular length and is clipped
 * by the viewport clip path.
 */
export function projectSegmentX(
  fromLongitude: number,
  toLongitude: number,
  pan: number,
): ProjectedSegmentX {
  const x1 = projectX(fromLongitude, pan);
  const delta = relativeLongitude(toLongitude, fromLongitude);
  return { x1, x2: x1 + delta * SKY_PIXELS_PER_DEGREE };
}

/** True when the longitude falls inside the visible window [pan, pan + window]. */
export function isLongitudeVisible(
  longitude: number,
  pan: number,
  windowDegrees = SKY_WINDOW_DEGREES,
): boolean {
  const delta = relativeLongitude(longitude, pan);
  return delta >= 0 && delta <= windowDegrees;
}

/** Y in SVG user units for an ecliptic latitude: +40° → 0, 0° → 400, −40° → 800. */
export function projectY(latitude: number): number {
  return (SKY_LATITUDE_LIMIT - latitude) * SKY_PIXELS_PER_DEGREE;
}

/** The strip clips ecliptic latitudes outside ±40° (SPEC §7.14-1). */
export function isLatitudeVisible(latitude: number): boolean {
  return latitude >= -SKY_LATITUDE_LIMIT && latitude <= SKY_LATITUDE_LIMIT;
}

// ---------------------------------------------------------------------------
// Constellation territory bands + dividers
// ---------------------------------------------------------------------------

export interface BandGeometry {
  constellation: EclipticConstellation;
  /** Left edge (user units) of the visible slice of this territory. */
  x: number;
  width: number;
  labelX: number;
  /** Mockup rule: label only when the whole band is in view and wider than 40 px. */
  labelVisible: boolean;
}

/**
 * Visible slices of the 13 gold territory bands. Sectors come from the chart's
 * real `constellation_sectors`; a sector that straddles the pan seam is clipped
 * to the window. (The widest real sector is < 50°, far below the 140° window,
 * so each sector contributes at most one visible slice.)
 */
export function buildBands(
  sectors: readonly ConstellationSector[],
  pan: number,
  windowDegrees = SKY_WINDOW_DEGREES,
): BandGeometry[] {
  const anchoredPan = normalizePan(pan);
  const resolved = resolveSectors(sectors);
  const bands: BandGeometry[] = [];
  const EPS = 1e-9;
  for (const sector of resolved) {
    if (!(sector.resolvedSpan > 0)) continue;
    for (const turn of [-1, 0, 1]) {
      const startRel = sector.startLongitude + 360 * turn - anchoredPan;
      const endRel = startRel + sector.resolvedSpan;
      const clipStart = Math.max(0, startRel);
      const clipEnd = Math.min(windowDegrees, endRel);
      if (clipEnd - clipStart <= EPS) continue;
      const x = clipStart * SKY_PIXELS_PER_DEGREE;
      const width = (clipEnd - clipStart) * SKY_PIXELS_PER_DEGREE;
      const labelVisible = startRel >= -EPS && endRel <= windowDegrees + EPS && width > 40;
      bands.push({
        constellation: sector.constellation,
        x,
        width,
        labelX: x + width / 2,
        labelVisible,
      });
    }
  }
  return bands;
}

export interface DividerGeometry {
  /** The sector whose start boundary this divider marks. */
  constellation: EclipticConstellation;
  x: number;
}

/** Dashed gold dividers at each visible territory start boundary. */
export function buildDividers(
  sectors: readonly ConstellationSector[],
  pan: number,
  windowDegrees = SKY_WINDOW_DEGREES,
): DividerGeometry[] {
  const anchoredPan = normalizePan(pan);
  const resolved = resolveSectors(sectors);
  const dividers: DividerGeometry[] = [];
  const EPS = 1e-9;
  for (const sector of resolved) {
    for (const turn of [-1, 0, 1]) {
      const rel = sector.startLongitude + 360 * turn - anchoredPan;
      if (rel > EPS && rel < windowDegrees - EPS) {
        dividers.push({
          constellation: sector.constellation,
          x: rel * SKY_PIXELS_PER_DEGREE,
        });
      }
    }
  }
  return dividers.sort((a, b) => a.x - b.x);
}

// ---------------------------------------------------------------------------
// Axis ticks
// ---------------------------------------------------------------------------

export interface LongitudeTick {
  /** Normalized longitude in [0, 360) used for the label. */
  longitude: number;
  x: number;
}

/**
 * Longitude axis ticks every 30° in the visible window. Labels wrap to [0, 360)
 * so the 0/360 seam reads as 330°, 0°, 30° … across the pan.
 */
export function buildLongitudeTicks(
  pan: number,
  stepDegrees = SKY_LONGITUDE_TICK_STEP,
  windowDegrees = SKY_WINDOW_DEGREES,
): LongitudeTick[] {
  if (!(stepDegrees > 0) || !(windowDegrees > 0)) return [];
  const anchoredPan = normalizePan(pan);
  const EPS = 1e-9;
  let first = Math.ceil((anchoredPan - EPS) / stepDegrees) * stepDegrees;
  if (first === 0) first = 0; // avoid -0 from the epsilon subtraction
  const ticks: LongitudeTick[] = [];
  const last = anchoredPan + windowDegrees;
  for (let tick = first; tick <= last + EPS; tick += stepDegrees) {
    if (tick < anchoredPan - EPS) continue;
    const x = (tick - anchoredPan) * SKY_PIXELS_PER_DEGREE;
    ticks.push({
      longitude: normalizeLongitude(tick),
      x: x === 0 ? 0 : x,
    });
  }
  return ticks;
}

// ---------------------------------------------------------------------------
// Off-plane labels (stars + dim name only — no off-plane figure lines, SPEC §7.14-2)
// ---------------------------------------------------------------------------

export type OffPlaneConstellation = 'orion' | 'canis_minor' | 'hydra';

export interface OffPlaneLabel {
  constellation: OffPlaneConstellation;
  longitude: number;
  latitude: number;
  /** Slate opacity per the mockup. */
  opacity: number;
}

/** Positions/colors exactly as in docs/design/sky-strip-mockup.html. */
export const OFF_PLANE_LABELS: readonly OffPlaneLabel[] = [
  { constellation: 'orion', longitude: 86, latitude: 33, opacity: 0.55 },
  { constellation: 'canis_minor', longitude: 114.8, latitude: 22, opacity: 0.45 },
  { constellation: 'hydra', longitude: 150, latitude: -26, opacity: 0.4 },
];

export interface OffPlaneLabelGeometry extends OffPlaneLabel {
  x: number;
  y: number;
}

export function buildOffPlaneLabels(pan: number): OffPlaneLabelGeometry[] {
  return OFF_PLANE_LABELS.filter(
    (entry) => isLongitudeVisible(entry.longitude, pan) && isLatitudeVisible(entry.latitude),
  ).map((entry) => ({
    ...entry,
    x: projectX(entry.longitude, pan),
    y: projectY(entry.latitude),
  }));
}

// ---------------------------------------------------------------------------
// Stars
// ---------------------------------------------------------------------------

/**
 * Star radius by magnitude (mockup-final): `(6.5 − mag) · 1.55 + 1.2`, with a
 * 1.6 floor for safety (contract magnitudes are ≤ 5.0, so the formula yields
 * ≥ 3.5 px for every catalog star).
 */
export function starRadius(magnitude: number): number {
  return Math.max(1.6, (6.5 - magnitude) * 1.55 + 1.2);
}

/** Star glow radius (halved per owner, mockup-final): `r · 1.7 + 4`. */
export function starGlowRadius(radius: number): number {
  return radius * 1.7 + 4;
}

/** Stars visible in the current window, clipped to β ±40° (contract stars are unfiltered). */
export function selectVisibleStars(
  stars: readonly StarPosition[],
  pan: number,
  windowDegrees = SKY_WINDOW_DEGREES,
): StarPosition[] {
  return stars.filter(
    (star) =>
      isLatitudeVisible(star.latitude) && isLongitudeVisible(star.longitude, pan, windowDegrees),
  );
}
