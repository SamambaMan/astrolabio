/**
 * ============================================================================
 * TEST FIXTURES — contract v0.3.0 (backend/openapi.yaml).
 * ============================================================================
 * Typed as the GENERATED contract schemas (`src/api/schema.ts`). Since
 * milestone 2 the shipped `src/api/dataSource.ts` talks to the LIVE API and
 * never imports this module; these fixtures are used only by unit/component
 * tests (fetch stubs serve them through the real client) and as a dev
 * reference for contract shapes. `getGeocode` is always live.
 *
 * Fixtures follow contract v0.3.0: supported years 1550–2649, instant-level
 * Chiron coverage reported as UTC years 1600–2500, ΔT = TT − UT1.
 *
 * The fixture chart is internally consistent: sectors sum to 360°, every
 * body's degree_in_constellation / house / dignities / aspects are derived
 * from its longitude, cusps, and the orb table (asserted in mocks.test.ts).
 * ============================================================================
 */
import type {
  AspectOrbs,
  BirthInput,
  BodyName,
  BodyPosition,
  CapabilitiesResponse,
  ChartRequest,
  ChartResponse,
  ConstellationInfo,
  ConstellationsResponse,
  ConstellationSector,
  Dignity,
  EclipticConstellation,
  HouseCusp,
  HouseSystem,
  IngressEntry,
  IngressResponse,
  Meta,
  ResolvedBirth,
  SkyBlock,
  StarPosition,
} from './types';
import { computeAspects } from '../wheel/aspects';
import { houseOfLongitude, offsetWithinSector, resolveSectors } from '../wheel/geometry';

export const MOCK_COMPUTED_AT = '2026-12-29T14:03:22Z';
export const MOCK_DELTA_T = 69.2;

export const MOCK_ASPECT_ORBS: AspectOrbs = {
  conjunction: 8,
  sextile: 4,
  square: 6,
  trine: 6,
  opposition: 8,
};

export const MOCK_HOUSE_SYSTEMS: readonly HouseSystem[] = [
  'placidus',
  'koch',
  'regiomontanus',
  'campanus',
  'equal',
];

export const MOCK_BODIES: readonly BodyName[] = [
  'sun',
  'moon',
  'mercury',
  'venus',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
  'true_node',
  'chiron',
];

export const MOCK_ECLIPTIC_CONSTELLATIONS: readonly EclipticConstellation[] = [
  'aries',
  'taurus',
  'gemini',
  'cancer',
  'leo',
  'virgo',
  'libra',
  'scorpius',
  'ophiuchus',
  'sagittarius',
  'capricornus',
  'aquarius',
  'pisces',
];

/** Traditional domicile / exaltation rulers over the 13 constellations (Q3: Ophiuchus = none). */
const RULERS: Record<
  EclipticConstellation,
  { domicile: BodyName | null; exaltation: BodyName | null }
> = {
  aries: { domicile: 'mars', exaltation: 'sun' },
  taurus: { domicile: 'venus', exaltation: 'moon' },
  gemini: { domicile: 'mercury', exaltation: null },
  cancer: { domicile: 'moon', exaltation: 'jupiter' },
  leo: { domicile: 'sun', exaltation: null },
  virgo: { domicile: 'mercury', exaltation: 'mercury' },
  libra: { domicile: 'venus', exaltation: 'saturn' },
  scorpius: { domicile: 'mars', exaltation: null },
  ophiuchus: { domicile: null, exaltation: null },
  sagittarius: { domicile: 'jupiter', exaltation: null },
  capricornus: { domicile: 'saturn', exaltation: 'mars' },
  aquarius: { domicile: 'saturn', exaltation: null },
  pisces: { domicile: 'jupiter', exaltation: 'venus' },
};

function mockMeta(): Meta {
  return {
    frame: 'ecliptic_of_date',
    delta_t: MOCK_DELTA_T,
    ephemeris_mode: 'de440_apparent',
    computed_at: MOCK_COMPUTED_AT,
  };
}

/** Default input panel values (the fixture chart is resolved from this birth). */
export const MOCK_DEFAULT_BIRTH: BirthInput = {
  datetime_local: '2026-11-01T01:30:00',
  tz: 'America/New_York',
  latitude: 40.7128,
  longitude: -74.006,
  altitude_m: 10,
};

export const MOCK_DEFAULT_HOUSE_SYSTEM: HouseSystem = 'placidus';

/** Contract v0.3.0: the vendored DE440 kernel ends 2650-01-25, so 2649 is the last full year. */
export const MOCK_SUPPORTED_YEAR_MIN = 1550;
export const MOCK_SUPPORTED_YEAR_MAX = 2649;

export function mockCapabilities(): CapabilitiesResponse {
  return {
    supported_year_min: MOCK_SUPPORTED_YEAR_MIN,
    supported_year_max: MOCK_SUPPORTED_YEAR_MAX,
    chiron_coverage_min_year: 1600,
    chiron_coverage_max_year: 2500,
    house_systems: [...MOCK_HOUSE_SYSTEMS],
    bodies: [...MOCK_BODIES],
    ecliptic_constellations: [...MOCK_ECLIPTIC_CONSTELLATIONS],
    aspect_orbs: { ...MOCK_ASPECT_ORBS },
    meta: mockMeta(),
  };
}

export function mockConstellations(): ConstellationsResponse {
  const glyphs: Record<EclipticConstellation, [string, string]> = {
    aries: ['♈', 'Ari'],
    taurus: ['♉', 'Tau'],
    gemini: ['♊', 'Gem'],
    cancer: ['♋', 'Cnc'],
    leo: ['♌', 'Leo'],
    virgo: ['♍', 'Vir'],
    libra: ['♎', 'Lib'],
    scorpius: ['♏', 'Sco'],
    ophiuchus: ['⛎', 'Oph'],
    sagittarius: ['♐', 'Sgr'],
    capricornus: ['♑', 'Cap'],
    aquarius: ['♒', 'Aqr'],
    pisces: ['♓', 'Psc'],
  };
  const constellations: ConstellationInfo[] = MOCK_ECLIPTIC_CONSTELLATIONS.map((name, order) => ({
    name,
    order,
    glyph: glyphs[name][0],
    abbreviation: glyphs[name][1],
    domicile_ruler: RULERS[name].domicile,
    exaltation_ruler: RULERS[name].exaltation,
  }));
  return {
    constellations,
    boundary_dataset_frame: 'B1875',
    boundary_dataset_source:
      'IAU 1930 Delporte boundaries via VizieR VI/49 (Bill Gray constbnd.dat, B1875 rendition)',
    meta: mockMeta(),
  };
}

/** 2026 ecliptic boundary-crossing longitudes (degrees of date) — demo fixture values. */
const FIXTURE_SECTORS: readonly ConstellationSector[] = [
  { constellation: 'aries', start_longitude: 29.1, span_degrees: 24.6 },
  { constellation: 'taurus', start_longitude: 53.7, span_degrees: 36.3 },
  { constellation: 'gemini', start_longitude: 90.0, span_degrees: 29.1 },
  { constellation: 'cancer', start_longitude: 119.1, span_degrees: 18.9 },
  { constellation: 'leo', start_longitude: 138.0, span_degrees: 37.2 },
  { constellation: 'virgo', start_longitude: 175.2, span_degrees: 42.9 },
  { constellation: 'libra', start_longitude: 218.1, span_degrees: 22.8 },
  { constellation: 'scorpius', start_longitude: 240.9, span_degrees: 6.1 },
  { constellation: 'ophiuchus', start_longitude: 247.0, span_degrees: 19.2 },
  { constellation: 'sagittarius', start_longitude: 266.2, span_degrees: 33.0 },
  { constellation: 'capricornus', start_longitude: 299.2, span_degrees: 28.4 },
  { constellation: 'aquarius', start_longitude: 327.6, span_degrees: 24.5 },
  { constellation: 'pisces', start_longitude: 352.1, span_degrees: 37.0 },
];

/**
 * Sky-strip star fixture (contract 0.6.0, SPEC §7.14): bright stars ordered by
 * magnitude ascending (ties by catalog_id ascending), J2000 source
 * pre-rotated by the backend to ecliptic of date. Star names use the exact
 * BSC catalog spellings (Sharatan, Chort, Ras Elased Borealis) so fixtures
 * mirror production; unnamed BSC stars (Fang, HR 5944) carry a null name and
 * resolve through their catalog_id like the real API. Includes a high-latitude
 * star near the ±40° strip clip edge and named stars for the Aries / Gemini /
 * Leo / Scorpius stick figures (SPEC §7.14-2 amended) with plausible λ/β
 * inside their fixture territories.
 */
const FIXTURE_SKY_STARS: readonly StarPosition[] = [
  { catalog_id: 2491, name: 'Sirius', magnitude: -1.46, longitude: 104.08, latitude: -39.58 },
  { catalog_id: 2061, name: 'Betelgeuse', magnitude: 0.5, longitude: 88.79, latitude: 16.43 },
  { catalog_id: 1457, name: 'Aldebaran', magnitude: 0.85, longitude: 69.79, latitude: -5.47 },
  // Scorpius (fixture sector 240.9°–247.0°)
  { catalog_id: 6134, name: 'Antares', magnitude: 0.96, longitude: 243.4, latitude: -1.0 },
  // Virgo
  { catalog_id: 5056, name: 'Spica', magnitude: 0.98, longitude: 203.84, latitude: -2.06 },
  // Gemini (fixture sector 90.0°–119.1°)
  { catalog_id: 2990, name: 'Pollux', magnitude: 1.14, longitude: 114.5, latitude: 6.4 },
  // Leo (fixture sector 138.0°–175.2°)
  { catalog_id: 3982, name: 'Regulus', magnitude: 1.35, longitude: 148.0, latitude: 0.5 },
  // Scorpius
  { catalog_id: 6527, name: 'Shaula', magnitude: 1.63, longitude: 245.8, latitude: -12.0 },
  { catalog_id: 6553, name: 'Sargas', magnitude: 1.87, longitude: 244.6, latitude: -8.0 },
  // Gemini
  { catalog_id: 2421, name: 'Alhena', magnitude: 1.93, longitude: 97.0, latitude: 5.2 },
  { catalog_id: 2891, name: 'Castor', magnitude: 1.98, longitude: 113.3, latitude: 2.4 },
  // Aries (fixture sector 29.1°–53.7°)
  { catalog_id: 617, name: 'Hamal', magnitude: 2.0, longitude: 33.0, latitude: 9.9 },
  // Leo
  { catalog_id: 4534, name: 'Denebola', magnitude: 2.14, longitude: 172.5, latitude: 5.3 },
  // Scorpius
  { catalog_id: 5953, name: 'Dschubba', magnitude: 2.32, longitude: 242.3, latitude: 5.0 },
  // Leo
  { catalog_id: 4357, name: 'Zosma', magnitude: 2.56, longitude: 158.0, latitude: 10.0 },
  { catalog_id: 4057, name: 'Algieba', magnitude: 2.61, longitude: 145.5, latitude: 13.5 },
  // Scorpius
  { catalog_id: 5984, name: 'Graffias', magnitude: 2.62, longitude: 241.6, latitude: 8.0 },
  // Aries
  { catalog_id: 553, name: 'Sharatan', magnitude: 2.64, longitude: 31.6, latitude: 8.5 },
  // Scorpius
  { catalog_id: 6508, name: 'Lesath', magnitude: 2.69, longitude: 246.2, latitude: -13.0 },
  { catalog_id: 5944, name: null, magnitude: 2.89, longitude: 242.6, latitude: 1.5 },
  // Leo
  { catalog_id: 4359, name: 'Chort', magnitude: 3.34, longitude: 156.5, latitude: -3.0 },
  { catalog_id: 7001, name: null, magnitude: 3.4, longitude: 213.2, latitude: 5.1 },
  { catalog_id: 4031, name: 'Adhafera', magnitude: 3.44, longitude: 143.5, latitude: 13.0 },
  // Gemini
  { catalog_id: 2777, name: 'Wasat', magnitude: 3.53, longitude: 108.0, latitude: 11.0 },
  { catalog_id: 1879, name: 'Meissa', magnitude: 3.54, longitude: 105.0, latitude: 8.5 },
  // Leo
  {
    catalog_id: 3905,
    name: 'Ras Elased Borealis',
    magnitude: 3.88,
    longitude: 141.0,
    latitude: 12.0,
  },
  // Aries
  { catalog_id: 546, name: 'Mesarthim', magnitude: 4.75, longitude: 29.8, latitude: 7.8 },
];

function fixtureSky(): SkyBlock {
  return {
    stars: FIXTURE_SKY_STARS.map((star) => ({ ...star })),
    star_catalog_frame: 'J2000',
    star_catalog_source:
      'Yale Bright Star Catalog subset (magnitude <= 5.0), vendored CSV, J2000 positions precessed to the birth epoch',
    star_catalog_magnitude_limit: 5.0,
  };
}

const FIXTURE_ANGLES = { asc: 135.0, mc: 46.5 } as const;

const FIXTURE_CUSPS: readonly { house: number; cusp_longitude: number }[] = [
  { house: 1, cusp_longitude: 135.0 },
  { house: 2, cusp_longitude: 162.0 },
  { house: 3, cusp_longitude: 191.0 },
  { house: 4, cusp_longitude: 225.0 },
  { house: 5, cusp_longitude: 252.0 },
  { house: 6, cusp_longitude: 283.0 },
  { house: 7, cusp_longitude: 315.0 },
  { house: 8, cusp_longitude: 342.0 },
  { house: 9, cusp_longitude: 9.0 },
  { house: 10, cusp_longitude: 46.5 },
  { house: 11, cusp_longitude: 73.0 },
  { house: 12, cusp_longitude: 102.5 },
];

interface FixtureBody {
  name: BodyName;
  longitude: number;
  latitude: number;
  speed: number;
  /** TRUE IAU constellation (Q1) — differs from the wheel sector only for the Moon (demo). */
  constellation: BodyPosition['constellation'];
  retrograde: boolean;
}

const FIXTURE_BODY_SEED: readonly FixtureBody[] = [
  {
    name: 'sun',
    longitude: 219.3,
    latitude: 0.0,
    speed: 1.01,
    constellation: 'libra',
    retrograde: false,
  },
  {
    name: 'moon',
    longitude: 250.5,
    latitude: 4.9,
    speed: 13.2,
    constellation: 'serpens',
    retrograde: false,
  },
  {
    name: 'mercury',
    longitude: 232.0,
    latitude: -2.0,
    speed: -1.2,
    constellation: 'libra',
    retrograde: true,
  },
  {
    name: 'venus',
    longitude: 205.0,
    latitude: -1.3,
    speed: 1.21,
    constellation: 'virgo',
    retrograde: false,
  },
  {
    name: 'mars',
    longitude: 339.3,
    latitude: -1.4,
    speed: 0.61,
    constellation: 'aquarius',
    retrograde: false,
  },
  {
    name: 'jupiter',
    longitude: 159.3,
    latitude: 1.1,
    speed: -0.09,
    constellation: 'leo',
    retrograde: true,
  },
  {
    name: 'saturn',
    longitude: 310.1,
    latitude: -1.6,
    speed: 0.11,
    constellation: 'capricornus',
    retrograde: false,
  },
  {
    name: 'uranus',
    longitude: 54.0,
    latitude: -0.3,
    speed: 0.05,
    constellation: 'taurus',
    retrograde: false,
  },
  {
    name: 'neptune',
    longitude: 0.9,
    latitude: -1.1,
    speed: 0.02,
    constellation: 'pisces',
    retrograde: false,
  },
  {
    name: 'pluto',
    longitude: 304.2,
    latitude: -2.2,
    speed: 0.03,
    constellation: 'capricornus',
    retrograde: false,
  },
  {
    name: 'true_node',
    longitude: 236.4,
    latitude: 0.0,
    speed: -0.052,
    constellation: 'libra',
    retrograde: true,
  },
  {
    name: 'chiron',
    longitude: 22.4,
    latitude: 2.4,
    speed: 0.03,
    constellation: 'pisces',
    retrograde: false,
  },
];

function buildFixtureHouses(sectors: readonly ConstellationSector[]): HouseCusp[] {
  const resolved = resolveSectors(sectors);
  return FIXTURE_CUSPS.map(({ house, cusp_longitude }) => {
    const sector = resolved.find((item) => {
      let delta = cusp_longitude - item.startLongitude;
      if (delta < 0) delta += 360;
      return delta < item.resolvedSpan;
    });
    const constellation: HouseCusp['constellation'] = sector?.constellation ?? 'aries';
    return {
      house,
      cusp_longitude,
      constellation,
      ruler: RULERS[constellation].domicile,
    };
  });
}

function buildFixtureChart(): ChartResponse {
  const sectors = FIXTURE_SECTORS.map((sector) => ({ ...sector }));
  const houses = buildFixtureHouses(sectors);
  const bodies: BodyPosition[] = FIXTURE_BODY_SEED.map((seed) => ({
    name: seed.name,
    longitude: seed.longitude,
    latitude: seed.latitude,
    speed: seed.speed,
    constellation: seed.constellation,
    degree_in_constellation:
      Math.round((offsetWithinSector(resolveSectors(sectors), seed.longitude) ?? 0) * 100) / 100,
    retrograde: seed.retrograde,
    house: houseOfLongitude(houses, seed.longitude),
  }));
  const dignities: Dignity[] = bodies.map((body) => {
    const ecliptic = RULERS[body.constellation as EclipticConstellation];
    const domicile = ecliptic?.domicile ?? null;
    const exaltation = ecliptic?.exaltation ?? null;
    return {
      body: body.name,
      constellation: body.constellation,
      domicile_ruler: domicile,
      exaltation_ruler: exaltation,
      in_domicile: domicile !== null && body.name === domicile,
      in_exaltation: exaltation !== null && body.name === exaltation,
    };
  });
  const angles = { asc: FIXTURE_ANGLES.asc, mc: FIXTURE_ANGLES.mc };
  const aspects = computeAspects(bodies, angles, MOCK_ASPECT_ORBS);
  return {
    birth: resolveMockBirth(MOCK_DEFAULT_BIRTH),
    house_system: MOCK_DEFAULT_HOUSE_SYSTEM,
    bodies,
    chiron_unavailable_reason: null,
    angles,
    houses,
    aspects,
    dignities,
    constellation_sectors: sectors,
    sky: fixtureSky(),
    meta: { ...mockMeta(), aspect_orbs: { ...MOCK_ASPECT_ORBS } },
  };
}

function clampOffsetSeconds(seconds: number): number {
  return Math.min(50400, Math.max(-43200, Math.round(seconds)));
}

function isWallClock(naive: string, target: string): boolean {
  return naive.slice(0, 16) === target;
}

/** Zone offset at a wall-clock time via Intl (mock resolution; no DST-flag detection). */
function zoneOffsetSeconds(tz: string | null, naive: string): number {
  if (!tz) return 0;
  const approx = Date.parse(`${naive}Z`);
  if (!Number.isFinite(approx)) return 0;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = formatter.formatToParts(new Date(approx));
    const get = (type: Intl.DateTimeFormatPartTypes): number =>
      Number(parts.find((part) => part.type === type)?.value ?? NaN);
    const asIfUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    );
    if (!Number.isFinite(asIfUtc)) return 0;
    return clampOffsetSeconds((asIfUtc - approx) / 1000);
  } catch {
    return 0;
  }
}

export function shiftNaiveToUtcIso(naive: string, offsetSeconds: number): string {
  const wallAsUtc = Date.parse(`${naive}Z`);
  if (!Number.isFinite(wallAsUtc)) return `${naive}Z`;
  // UTC = wall clock − UTC offset (an offset of −04:00 means UTC is 4 h ahead).
  return new Date(wallAsUtc - offsetSeconds * 1000).toISOString().replace(/\.000Z$/, 'Z');
}

/**
 * Tiny test-only stand-in for the backend's coordinate→zone resolver (SPEC
 * §7.11 v3): the frontend transmits no tz for fresh entries, so the mock chart
 * derives a zone from lat/lon to keep the default New York DST fixture honest.
 */
function deriveMockZone(latitude: number, longitude: number): string | null {
  if (Math.abs(latitude - 40.7128) <= 1 && Math.abs(longitude + 74.006) <= 1) {
    return 'America/New_York';
  }
  if (Math.abs(latitude + 23.5505) <= 1 && Math.abs(longitude + 46.6333) <= 1) {
    return 'America/Sao_Paulo';
  }
  if (Math.abs(latitude - 38.7223) <= 1 && Math.abs(longitude + 9.1393) <= 1) {
    return 'Europe/Lisbon';
  }
  return null;
}

/**
 * Mock birth resolution (SPEC §3.6 / Q7): resolves to the earlier offset by
 * default; `America/New_York` 2026-11-01T01:30 (fall-back fold → ambiguous)
 * and 2026-03-08T02:30 (spring-forward gap → nonexistent) are special-cased so
 * the DST banner + one-click override can be exercised end-to-end. When the
 * request carries neither tz nor utc_offset_seconds (contract 0.5.0), the
 * zone is derived from the coordinates.
 */
export function resolveMockBirth(input: BirthInput): ResolvedBirth {
  const naive = input.datetime_local;
  const hasOffset = input.utc_offset_seconds !== null && input.utc_offset_seconds !== undefined;
  let tz = input.tz ?? null;
  if (!hasOffset && tz === null) {
    tz = deriveMockZone(input.latitude, input.longitude);
  }
  const preference = input.offset_preference ?? 'earlier';
  let offsetSeconds: number;
  let ambiguous = false;
  let nonexistent = false;

  if (input.utc_offset_seconds !== null && input.utc_offset_seconds !== undefined) {
    offsetSeconds = clampOffsetSeconds(input.utc_offset_seconds);
  } else if (tz === 'America/New_York' && isWallClock(naive, '2026-11-01T01:30')) {
    ambiguous = true;
    // EDT (UTC−4) is the earlier instant; EST (UTC−5) is the later one.
    offsetSeconds = preference === 'later' ? -18000 : -14400;
  } else if (tz === 'America/New_York' && isWallClock(naive, '2026-03-08T02:30')) {
    nonexistent = true;
    // Gap: earlier UTC offset = EST (−5), later = EDT (−4).
    offsetSeconds = preference === 'later' ? -14400 : -18000;
  } else {
    offsetSeconds = zoneOffsetSeconds(tz, naive);
  }

  return {
    datetime_local: naive,
    tz,
    utc_offset_seconds: offsetSeconds,
    utc_datetime: shiftNaiveToUtcIso(naive, offsetSeconds),
    latitude: input.latitude,
    longitude: input.longitude,
    altitude_m: input.altitude_m ?? 0,
    ambiguous,
    nonexistent,
  };
}

/**
 * Mock POST /api/chart: echoes the request's resolved birth and house system
 * over the fixed demo chart. Cusps/bodies are NOT recomputed for a different
 * house system in milestone 1 (mock limitation) — milestone 2 calls the API.
 */
export function mockChart(request: ChartRequest): ChartResponse {
  const base = buildFixtureChart();
  return {
    ...base,
    birth: resolveMockBirth(request.birth),
    house_system: request.house_system ?? MOCK_DEFAULT_HOUSE_SYSTEM,
  };
}

// ---------------------------------------------------------------------------
// Ingress fixture
// ---------------------------------------------------------------------------

const INGRESS_BASE_2026: readonly { constellation: EclipticConstellation; utc: string }[] = [
  { constellation: 'capricornus', utc: '2026-01-19T08:42:00Z' },
  { constellation: 'aquarius', utc: '2026-02-16T03:15:00Z' },
  { constellation: 'pisces', utc: '2026-03-12T09:08:00Z' },
  { constellation: 'aries', utc: '2026-04-19T01:27:00Z' },
  { constellation: 'taurus', utc: '2026-05-14T14:52:00Z' },
  { constellation: 'gemini', utc: '2026-06-21T10:36:00Z' },
  { constellation: 'cancer', utc: '2026-07-21T21:04:00Z' },
  { constellation: 'leo', utc: '2026-08-10T13:19:00Z' },
  { constellation: 'virgo', utc: '2026-09-17T02:41:00Z' },
  { constellation: 'libra', utc: '2026-10-31T05:12:00Z' },
  { constellation: 'scorpius', utc: '2026-11-23T18:47:00Z' },
  { constellation: 'ophiuchus', utc: '2026-11-29T11:05:00Z' },
  { constellation: 'sagittarius', utc: '2026-12-18T06:31:00Z' },
];

/** Capricornus of 2027 closes the Sagittarius 2026 duration. */
const INGRESS_CLOSING_2027_INDEX = 0;

interface InstantParts {
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function baseParts(index: number): InstantParts | null {
  const base = INGRESS_BASE_2026[index];
  if (!base) return null;
  const date = new Date(base.utc);
  return {
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
  };
}

/**
 * Deterministic mock ingress instant (ms) for a cycle index at a calendar year.
 * Global drift ≈ sidereal-vs-tropical year difference (+1224 s/yr) plus a
 * small per-constellation wobble so consecutive years differ by minutes.
 */
function ingressInstantMs(index: number, calendarYear: number): number {
  const parts = baseParts(index);
  if (!parts) return NaN;
  const base = Date.UTC(
    calendarYear,
    parts.month,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const driftSeconds = (calendarYear - 2026) * 1224;
  const wobbleSeconds = Math.round(300 * Math.sin(calendarYear * 1.31 + index * 2.17));
  return base + (driftSeconds + wobbleSeconds) * 1000;
}

function formatDurationHms(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${days}d ${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
}

function mockDeltaT(year: number): number {
  const t = year - 2026;
  return Math.round((69.2 + 0.4 * t + 0.0009 * t * t) * 10) / 10;
}

function isoFromMs(ms: number): string {
  return new Date(ms).toISOString().replace(/\.000Z$/, 'Z');
}

export function mockIngress(requestedYear: number): IngressResponse {
  const year = Math.min(
    MOCK_SUPPORTED_YEAR_MAX,
    Math.max(MOCK_SUPPORTED_YEAR_MIN, Math.trunc(requestedYear)),
  );
  const entries: IngressEntry[] = [];
  for (let index = 0; index < INGRESS_BASE_2026.length; index += 1) {
    const base = INGRESS_BASE_2026[index];
    if (!base) continue;
    const startMs = ingressInstantMs(index, year);
    const nextMs =
      index + 1 < INGRESS_BASE_2026.length
        ? ingressInstantMs(index + 1, year)
        : ingressInstantMs(INGRESS_CLOSING_2027_INDEX, year + 1);
    const nextYear = new Date(nextMs).getUTCFullYear();
    const withinRange = nextYear >= MOCK_SUPPORTED_YEAR_MIN && nextYear <= MOCK_SUPPORTED_YEAR_MAX;
    const durationMs = nextMs - startMs;
    entries.push({
      constellation: base.constellation,
      ingress_utc: isoFromMs(startMs),
      ingress_local: null,
      delta_t: mockDeltaT(year),
      duration_seconds: withinRange ? Math.round(durationMs / 1000) : null,
      duration_days: withinRange ? Math.round((durationMs / 86400000) * 1000) / 1000 : null,
      duration_hms: withinRange ? formatDurationHms(durationMs / 1000) : null,
    });
  }
  return {
    year,
    ingresses: entries,
    meta: mockMeta(),
  };
}
