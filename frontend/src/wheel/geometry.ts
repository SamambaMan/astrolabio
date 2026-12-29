/**
 * Chart wheel geometry — pure functions, no React, no DOM (SPEC §7, §10.4).
 *
 * Orientation (fixed, documented):
 *   - Ecliptic longitude 0° sits at 9 o'clock and longitude INCREASES
 *     counterclockwise (astrological wheel convention, Ascendant side left).
 *   - The outer ring holds the 13 REAL, unequal constellation sectors supplied
 *     by the backend (`constellation_sectors`, per chart year). Nothing here
 *     ever assumes 30° sectors or 12 sectors — Ophiuchus is just sector #9.
 *   - The inner ring holds the 12 house cusps (a different ring on purpose).
 *   - Body markers sit at TRUE ecliptic longitude; overlapping markers are
 *     spread deterministically while leader lines keep the true position.
 *   - Aspect lines are chords inside the aspect circle between participant
 *     longitudes.
 *
 * All coordinates are SVG user units in the 720×720 viewBox (center 360,360).
 */
import type {
  Angles,
  Aspect,
  AspectParticipant,
  AspectType,
  BodyName,
  BodyPosition,
  ConstellationSector,
  EclipticConstellation,
  HouseCusp,
} from '../api/types';

export const WHEEL_VIEWBOX = 720;
export const WHEEL_CENTER = WHEEL_VIEWBOX / 2;

/** Ring radii, outermost → innermost. */
export const WHEEL_RADII = {
  rim: 352,
  sectorOuter: 344,
  sectorInner: 290,
  sectorGlyph: 322,
  sectorAbbr: 301,
  houseOuter: 284,
  houseInner: 250,
  houseLabel: 267,
  angleLabel: 239,
  bodyTick: 245,
  body: 220,
  aspect: 162,
} as const;

/** Sectors narrower than this get the "brief crossing" annotation. */
export const NARROW_SECTOR_DEGREES = 12;

/** Minimum angular gap between neighbouring body glyphs (at the body radius ≈ 33px). */
export const MIN_BODY_SEPARATION_DEGREES = 8.5;

export interface Point {
  x: number;
  y: number;
}

export interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Normalize an ecliptic longitude to [0, 360). */
export function normalizeLongitude(longitude: number): number {
  const wrapped = ((longitude % 360) + 360) % 360;
  return Object.is(wrapped, -0) || wrapped === 360 ? 0 : wrapped;
}

/**
 * Convert ecliptic longitude + radius to SVG user coordinates.
 * λ = 0° → 9 o'clock; λ = 90° → 6 o'clock; λ = 180° → 3 o'clock; λ = 270° → 12 o'clock.
 */
export function polarPoint(longitudeDeg: number, radius: number, center = WHEEL_CENTER): Point {
  const rad = ((180 + longitudeDeg) * Math.PI) / 180;
  return {
    x: round2(center + radius * Math.cos(rad)),
    y: round2(center - radius * Math.sin(rad)),
  };
}

export function radialLine(
  longitudeDeg: number,
  innerRadius: number,
  outerRadius: number,
  center = WHEEL_CENTER,
): Line {
  const inner = polarPoint(longitudeDeg, innerRadius, center);
  const outer = polarPoint(longitudeDeg, outerRadius, center);
  return { x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y };
}

// ---------------------------------------------------------------------------
// Constellation sectors (the 13 real ecliptic constellations)
// ---------------------------------------------------------------------------

export interface ResolvedSector {
  constellation: EclipticConstellation;
  /** Position in the contract array (zodiacal order from Aries). */
  index: number;
  startLongitude: number;
  /** Contract value: null only at the supported-range edge (next boundary beyond coverage). */
  spanDegrees: number | null;
  /** Always drawable: derived from the next sector's start when `spanDegrees` is null. */
  resolvedSpan: number;
  derivedSpan: boolean;
  /** start + resolvedSpan (may exceed 360 for wrap-around sectors). */
  endLongitude: number;
  midLongitude: number;
}

/**
 * Resolve contract sectors into drawable spans. Handles the contract's
 * `span_degrees: null` range-edge case (e.g. at year 2649, v0.3.0) by deriving
 * the span from the next sector's start longitude — never by assuming 30°.
 */
export function resolveSectors(sectors: readonly ConstellationSector[]): ResolvedSector[] {
  const count = sectors.length;
  return sectors.map((sector, index) => {
    const start = normalizeLongitude(sector.start_longitude);
    let resolvedSpan: number;
    let derivedSpan = false;
    if (sector.span_degrees !== null && sector.span_degrees !== undefined) {
      resolvedSpan = sector.span_degrees;
    } else {
      derivedSpan = true;
      const next = sectors[(index + 1) % count];
      if (next && next !== sector) {
        let delta = normalizeLongitude(next.start_longitude) - start;
        if (delta <= 0) delta += 360;
        resolvedSpan = delta;
      } else {
        resolvedSpan = 0;
      }
    }
    return {
      constellation: sector.constellation,
      index,
      startLongitude: start,
      spanDegrees: sector.span_degrees ?? null,
      resolvedSpan,
      derivedSpan,
      endLongitude: start + resolvedSpan,
      midLongitude: start + resolvedSpan / 2,
    };
  });
}

/** Sector containing an ecliptic longitude's projection (start inclusive, end exclusive). */
export function sectorAt(
  sectors: readonly ResolvedSector[],
  longitude: number,
): ResolvedSector | null {
  const lon = normalizeLongitude(longitude);
  // EPS keeps a longitude exactly on a shared boundary in the sector that
  // STARTS there, despite binary rounding in start_longitude + span_degrees.
  const EPS = 1e-9;
  for (const sector of sectors) {
    let delta = lon - sector.startLongitude;
    if (delta < 0) delta += 360;
    if (delta < sector.resolvedSpan - EPS) return sector;
  }
  return null;
}

/** Wheel sector constellation at a longitude — NOT the body's true constellation (§3.3). */
export function sectorConstellationAt(
  sectors: readonly ResolvedSector[],
  longitude: number,
): EclipticConstellation | null {
  return sectorAt(sectors, longitude)?.constellation ?? null;
}

/** Offset in degrees from the start of the sector containing `longitude`. */
export function offsetWithinSector(
  sectors: readonly ResolvedSector[],
  longitude: number,
): number | null {
  const sector = sectorAt(sectors, longitude);
  if (!sector) return null;
  let delta = normalizeLongitude(longitude) - sector.startLongitude;
  if (delta < 0) delta += 360;
  return delta;
}

/**
 * SVG path for an annular sector from `startLongitude` to `endLongitude`
 * (increasing longitude = counterclockwise on screen ⇒ sweep-flag 0 outward,
 * 1 on the inner return arc).
 */
export function annularSectorPath(
  startLongitude: number,
  endLongitude: number,
  outerRadius: number,
  innerRadius: number,
  center = WHEEL_CENTER,
): string {
  const span = endLongitude - startLongitude;
  if (!(span > 0)) return '';
  if (span >= 359.999) {
    return `${annularSectorPath(startLongitude, startLongitude + 180, outerRadius, innerRadius, center)} ${annularSectorPath(startLongitude + 180, startLongitude + 360, outerRadius, innerRadius, center)}`;
  }
  const largeArc = span > 180 ? 1 : 0;
  const o1 = polarPoint(startLongitude, outerRadius, center);
  const o2 = polarPoint(endLongitude, outerRadius, center);
  const i2 = polarPoint(endLongitude, innerRadius, center);
  const i1 = polarPoint(startLongitude, innerRadius, center);
  return [
    `M ${o1.x} ${o1.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 0 ${o2.x} ${o2.y}`,
    `L ${i2.x} ${i2.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 1 ${i1.x} ${i1.y}`,
    'Z',
  ].join(' ');
}

export interface SectorGeometry extends ResolvedSector {
  outerPath: string;
  separator: Line;
  glyphPoint: Point;
  abbrPoint: Point;
  narrow: boolean;
}

export function buildSectorGeometry(
  sectors: readonly ConstellationSector[],
  center = WHEEL_CENTER,
): SectorGeometry[] {
  return resolveSectors(sectors).map((sector) => ({
    ...sector,
    outerPath: annularSectorPath(
      sector.startLongitude,
      sector.endLongitude,
      WHEEL_RADII.sectorOuter,
      WHEEL_RADII.sectorInner,
      center,
    ),
    separator: radialLine(
      sector.startLongitude,
      WHEEL_RADII.sectorInner,
      WHEEL_RADII.sectorOuter,
      center,
    ),
    glyphPoint: polarPoint(sector.midLongitude, WHEEL_RADII.sectorGlyph, center),
    abbrPoint: polarPoint(sector.midLongitude, WHEEL_RADII.sectorAbbr, center),
    narrow: sector.resolvedSpan < NARROW_SECTOR_DEGREES,
  }));
}

// ---------------------------------------------------------------------------
// Houses (12 cusps, system-dependent — deliberately a separate ring)
// ---------------------------------------------------------------------------

export interface HouseGeometry {
  house: number;
  cuspLongitude: number;
  constellation: HouseCusp['constellation'];
  ruler: HouseCusp['ruler'];
  startLongitude: number;
  /** next cusp longitude (may exceed 360 for house 12). */
  endLongitude: number;
  midLongitude: number;
  spanDegrees: number;
  /** Cusp divider across the house ring. */
  cuspLine: Line;
  /** Annular sector between this cusp and the next, inside the house ring. */
  sectorPath: string;
  labelPoint: Point;
  isAscendant: boolean;
  isMidheaven: boolean;
  angleLabelPoint: Point | null;
  angleLabel: 'asc' | 'mc' | null;
}

function sortHouses(houses: readonly HouseCusp[]): HouseCusp[] {
  return [...houses].sort((a, b) => a.house - b.house);
}

export function buildHouseGeometry(
  houses: readonly HouseCusp[],
  center = WHEEL_CENTER,
): HouseGeometry[] {
  const sorted = sortHouses(houses);
  const count = sorted.length;
  return sorted.map((cusp, index) => {
    const next = sorted[(index + 1) % count] ?? cusp;
    const start = normalizeLongitude(cusp.cusp_longitude);
    const nextStart = normalizeLongitude(next.cusp_longitude);
    let span = nextStart - start;
    if (span <= 0) span += 360;
    const end = start + span;
    const mid = start + span / 2;
    const isAscendant = cusp.house === 1 || index === 0;
    const isMidheaven = cusp.house === 10;
    return {
      house: cusp.house,
      cuspLongitude: start,
      constellation: cusp.constellation,
      ruler: cusp.ruler,
      startLongitude: start,
      endLongitude: end,
      midLongitude: mid,
      spanDegrees: span,
      cuspLine: radialLine(start, WHEEL_RADII.houseInner, WHEEL_RADII.houseOuter, center),
      sectorPath: annularSectorPath(
        start,
        end,
        WHEEL_RADII.houseOuter,
        WHEEL_RADII.houseInner,
        center,
      ),
      labelPoint: polarPoint(mid, WHEEL_RADII.houseLabel, center),
      isAscendant,
      isMidheaven,
      angleLabelPoint:
        isAscendant || isMidheaven ? polarPoint(start, WHEEL_RADII.angleLabel, center) : null,
      angleLabel: isAscendant ? 'asc' : isMidheaven ? 'mc' : null,
    };
  });
}

/** House number (1..12) containing an ecliptic longitude, given the 12 cusps. */
export function houseOfLongitude(houses: readonly HouseCusp[], longitude: number): number {
  const sorted = sortHouses(houses);
  const count = sorted.length;
  if (count === 0) return 0;
  const lon = normalizeLongitude(longitude);
  for (let i = 0; i < count; i += 1) {
    const current = sorted[i];
    const next = sorted[(i + 1) % count];
    if (!current || !next) continue;
    const start = normalizeLongitude(current.cusp_longitude);
    const end = normalizeLongitude(next.cusp_longitude);
    const inside = start < end ? lon >= start && lon < end : lon >= start || lon < end;
    if (inside) return current.house;
  }
  return sorted[count - 1]?.house ?? 0;
}

// ---------------------------------------------------------------------------
// Body markers (true longitude + deterministic de-overlap)
// ---------------------------------------------------------------------------

export interface BodyMarkerInput {
  name: BodyName;
  longitude: number;
}

export interface BodyMarkerLayout {
  name: BodyName;
  /** Normalized TRUE ecliptic longitude (what the positions table reports). */
  trueLongitude: number;
  /** Glyph placement longitude; shifted only to avoid glyph overlap; may exceed 360. */
  markerLongitude: number;
  /** markerLongitude − unwrapped true longitude, degrees (≥ 0). */
  displacementDegrees: number;
  displaced: boolean;
  /** Glyph center on the body ring. */
  marker: Point;
  /** Anchor at the true longitude on the inner edge of the house ring. */
  anchor: Point;
  /** Leader line from anchor to glyph center when displaced, else null. */
  leader: Line | null;
}

/**
 * Lay out body glyphs around the body ring without overlaps.
 *
 * Algorithm (pure, deterministic): sort by longitude; try every rotation of
 * the circular order, push each marker forward to keep at least
 * `minSeparationDegrees` from its predecessor, reject rotations that collide
 * across the 0°/360° seam, and pick the valid rotation with the least total
 * displacement. If n × minSep > 360° the constraint is impossible; a single
 * forward pass is used. Output preserves the INPUT order.
 */
export function layoutBodyMarkers(
  bodies: readonly BodyMarkerInput[],
  minSeparationDegrees = MIN_BODY_SEPARATION_DEGREES,
  center = WHEEL_CENTER,
): BodyMarkerLayout[] {
  const count = bodies.length;
  if (count === 0) return [];
  const items = bodies.map((body, index) => ({
    name: body.name,
    trueLongitude: normalizeLongitude(body.longitude),
    index,
  }));
  const sorted = [...items].sort((a, b) => a.trueLongitude - b.trueLongitude || a.index - b.index);
  const feasible = count * minSeparationDegrees <= 360;
  const rotations = feasible ? count : 1;

  let best: { positions: Map<number, { marker: number; base: number }>; cost: number } | null =
    null;

  for (let r = 0; r < rotations; r += 1) {
    const sequence: typeof sorted = [];
    for (let k = 0; k < count; k += 1) {
      const item = sorted[(r + k) % count];
      if (item) sequence.push(item);
    }
    const first = sequence[0];
    if (!first) continue;

    const base: number[] = [];
    let previousBase = first.trueLongitude;
    for (let k = 0; k < count; k += 1) {
      const item = sequence[k];
      if (!item) continue;
      let value = item.trueLongitude;
      if (k > 0) {
        while (value < previousBase - 1e-9) value += 360;
      }
      base.push(value);
      previousBase = value;
    }

    const markers: number[] = [];
    for (let k = 0; k < count; k += 1) {
      const currentBase = base[k] ?? 0;
      if (k === 0) {
        markers.push(currentBase);
      } else {
        markers.push(Math.max(currentBase, (markers[k - 1] ?? 0) + minSeparationDegrees));
      }
    }

    const firstMarker = markers[0] ?? 0;
    const lastMarker = markers[count - 1] ?? 0;
    const wrapGap = firstMarker + 360 - lastMarker;
    if (feasible && count > 1 && wrapGap < minSeparationDegrees - 1e-9) continue;

    let cost = 0;
    const positions = new Map<number, { marker: number; base: number }>();
    for (let k = 0; k < count; k += 1) {
      const item = sequence[k];
      if (!item) continue;
      const marker = markers[k] ?? 0;
      const baseValue = base[k] ?? 0;
      cost += marker - baseValue;
      positions.set(item.index, { marker, base: baseValue });
    }
    if (best === null || cost < best.cost - 1e-9) {
      best = { positions, cost };
    }
  }

  return items.map((item, index) => {
    const placed = best?.positions.get(index) ?? {
      marker: item.trueLongitude,
      base: item.trueLongitude,
    };
    const displacement = Math.max(0, placed.marker - placed.base);
    const displaced = displacement > 1e-9;
    const marker = polarPoint(placed.marker, WHEEL_RADII.body, center);
    const anchor = polarPoint(item.trueLongitude, WHEEL_RADII.bodyTick, center);
    return {
      name: item.name,
      trueLongitude: item.trueLongitude,
      markerLongitude: placed.marker,
      displacementDegrees: round2(displacement),
      displaced,
      marker,
      anchor,
      leader: displaced ? { x1: anchor.x, y1: anchor.y, x2: marker.x, y2: marker.y } : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Aspect lines (chords inside the aspect circle)
// ---------------------------------------------------------------------------

export interface AspectLine {
  /** Index into chart.aspects. */
  index: number;
  type: AspectType;
  a: AspectParticipant;
  b: AspectParticipant;
  aLongitude: number;
  bLongitude: number;
  from: Point;
  to: Point;
  /** False for degenerate chords (essentially zero-length conjunction). */
  drawable: boolean;
}

export function participantLongitudeMap(
  bodies: readonly Pick<BodyPosition, 'name' | 'longitude'>[],
  angles: Angles,
): Map<AspectParticipant, number> {
  const map = new Map<AspectParticipant, number>();
  for (const body of bodies) map.set(body.name, body.longitude);
  map.set('asc', angles.asc);
  map.set('mc', angles.mc);
  return map;
}

export function buildAspectLines(
  aspects: readonly Aspect[],
  bodies: readonly Pick<BodyPosition, 'name' | 'longitude'>[],
  angles: Angles,
  center = WHEEL_CENTER,
): AspectLine[] {
  const longitudes = participantLongitudeMap(bodies, angles);
  const lines: AspectLine[] = [];
  aspects.forEach((aspect, index) => {
    const aLongitude = longitudes.get(aspect.body_a);
    const bLongitude = longitudes.get(aspect.body_b);
    if (aLongitude === undefined || bLongitude === undefined) return;
    const from = polarPoint(aLongitude, WHEEL_RADII.aspect, center);
    const to = polarPoint(bLongitude, WHEEL_RADII.aspect, center);
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    lines.push({
      index,
      type: aspect.type,
      a: aspect.body_a,
      b: aspect.body_b,
      aLongitude,
      bLongitude,
      from,
      to,
      drawable: length >= 1,
    });
  });
  return lines;
}
