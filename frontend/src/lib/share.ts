/**
 * Shareable chart link codec (SPEC §7.10, decision Q11) — payload v1.
 *
 * Pure, dependency-free (BigInt + DataView + TextEncoder/TextDecoder).
 * URL form: `https://astrolabio.samamba.dev/#c=<base64url-token>`.
 *
 * Bit layout (little-endian bit stream: bit 0 is the least-significant bit of
 * byte 0; multi-bit integers are packed LSB-first; int32 fields are two's
 * complement, little-endian):
 *
 *   fixed header — 14 bytes (112 bits, 4 padding bits at the end):
 *     bits   0.. 3  version          4b   must be 1
 *     bit        4  tz_mode          1b   0 = IANA tz name tail, 1 = utc_offset tail
 *     bits   5..23  days_since_1550  19b   days since 1550-01-01 (proleptic Gregorian)
 *     bits  24..34  minute_of_day    11b   0..1439
 *     bits  35..40  second            6b   0..59
 *     bits  41..72  lat_µdeg         32b   signed int32, latitude × 1e6
 *     bits  73..104 lon_µdeg         32b   signed int32, longitude × 1e6
 *     bits 105..107 house_system      3b   index into SHARE_HOUSE_SYSTEMS (v1 wire order)
 *     bits 108..111 padding           4b   zero on encode, ignored on decode
 *
 *   tail:
 *     tz_mode = 0 → IANA zone name, UTF-8 bytes (1..64 bytes) → 14 + N bytes
 *     tz_mode = 1 → utc_offset_seconds, signed int32 little-endian (4 bytes) → 18 bytes
 *
 *   token = base64url (A-Z a-z 0-9 - _) of header + tail, unpadded.
 *
 * Validation mirrors the birth form (SPEC §7.10): year within the supported
 * range, lat ±90, lon ±180, house system ∈ the 5 known v1 systems, non-empty
 * valid IANA zone or offset within [-43200, 50400]. Any malformed, foreign,
 * truncated or out-of-range token decodes to `null` — never throws.
 *
 * Year-range note: the supported range is a contract capability (1550–2649 in
 * contract v0.3.0 / SPEC §6.1-1). Hydration happens synchronously before
 * /api/capabilities arrives, so the codec validates against this envelope by
 * default (and accepts live limits when the caller has them); the form's
 * validateBirthForm() re-checks against live capabilities before computing.
 */
import type { HouseSystem } from '../api/types';
import type { BirthFormValues } from './validation';
import {
  OFFSET_MAX_SECONDS,
  OFFSET_MIN_SECONDS,
  isValidIanaZone,
  parseDecimal,
  validateDateTimeLocal,
} from './validation';

export const SHARE_VERSION = 1;
export const SHARE_HASH_PREFIX = '#c=';
export const SHARE_MIN_YEAR = 1550;
export const SHARE_MAX_YEAR = 2649;
/** Fixed bit-packed header size in bytes (14). */
export const SHARE_HEADER_BYTES = 14;
/** Fixed-offset payload size in bytes (14-byte header + 4-byte int32 tail). */
export const SHARE_OFFSET_BYTES = 18;
export const SHARE_MAX_TZ_BYTES = 64;

const MAX_TOKEN_LENGTH = 512;
const DAY_MS = 86_400_000;
const EPOCH_MS = Date.UTC(SHARE_MIN_YEAR, 0, 1); // 1550-01-01T00:00:00Z (proleptic Gregorian)
const DAYS_MAX = (1 << 19) - 1; // 524287
const LAT_MICRO_MAX = 90_000_000;
const LON_MICRO_MAX = 180_000_000;
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Wire order of HouseSystem codes in payload v1 — DO NOT REORDER. */
export const SHARE_HOUSE_SYSTEMS: readonly HouseSystem[] = [
  'placidus',
  'koch',
  'regiomontanus',
  'campanus',
  'equal',
];

export interface ShareYearLimits {
  minYear: number;
  maxYear: number;
}

export const SHARE_DEFAULT_LIMITS: ShareYearLimits = {
  minYear: SHARE_MIN_YEAR,
  maxYear: SHARE_MAX_YEAR,
};

// ---------------------------------------------------------------------------
// base64url (unpadded, strict alphabet, canonical trailing bits)
// ---------------------------------------------------------------------------

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += B64_ALPHABET.charAt(b0 >> 2);
    out += B64_ALPHABET.charAt(((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4));
    if (b1 !== undefined) out += B64_ALPHABET.charAt(((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6));
    if (b2 !== undefined) out += B64_ALPHABET.charAt(b2 & 0x3f);
  }
  return out;
}

function base64UrlToBytes(token: string): Uint8Array | null {
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) return null;
  if (token.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    let value: number;
    if (code >= 65 && code <= 90)
      value = code - 65; // A-Z
    else if (code >= 97 && code <= 122)
      value = code - 71; // a-z
    else if (code >= 48 && code <= 57)
      value = code + 4; // 0-9
    else if (code === 45)
      value = 62; // '-'
    else if (code === 95)
      value = 63; // '_'
    else return null; // padding '=', '+', '/', whitespace, anything else
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  // Unpadded base64url must leave zero leftover bits (canonical encoding).
  if (buffer !== 0) return null;
  return Uint8Array.from(bytes);
}

// ---------------------------------------------------------------------------
// Fixed 14-byte header bit-packing (little-endian bit stream)
// ---------------------------------------------------------------------------

interface HeaderFields {
  version: number;
  tzMode: 0 | 1;
  daysSince1550: number;
  minuteOfDay: number;
  second: number;
  latMicro: number;
  lonMicro: number;
  houseCode: number;
}

function toInt32(raw: bigint): number {
  return Number(raw >= 0x80000000n ? raw - 0x100000000n : raw);
}

function packHeader(fields: HeaderFields): Uint8Array {
  let bits = 0n;
  let pos = 0n;
  const push = (value: bigint, width: bigint): void => {
    const mask = (1n << width) - 1n;
    bits |= (value & mask) << pos;
    pos += width;
  };
  push(BigInt(fields.version), 4n);
  push(BigInt(fields.tzMode), 1n);
  push(BigInt(fields.daysSince1550), 19n);
  push(BigInt(fields.minuteOfDay), 11n);
  push(BigInt(fields.second), 6n);
  push(BigInt(fields.latMicro >>> 0), 32n);
  push(BigInt(fields.lonMicro >>> 0), 32n);
  push(BigInt(fields.houseCode), 3n);
  // 4 padding bits remain 0 → 112 bits total
  const header = new Uint8Array(SHARE_HEADER_BYTES);
  for (let i = 0; i < SHARE_HEADER_BYTES; i += 1) {
    header[i] = Number((bits >> BigInt(8 * i)) & 0xffn);
  }
  return header;
}

function unpackHeader(header: Uint8Array): HeaderFields {
  let bits = 0n;
  for (let i = SHARE_HEADER_BYTES - 1; i >= 0; i -= 1) {
    bits = (bits << 8n) | BigInt(header[i] ?? 0);
  }
  const take = (offset: number, width: number): bigint =>
    (bits >> BigInt(offset)) & ((1n << BigInt(width)) - 1n);
  return {
    version: Number(take(0, 4)),
    tzMode: take(4, 1) === 1n ? 1 : 0,
    daysSince1550: Number(take(5, 19)),
    minuteOfDay: Number(take(24, 11)),
    second: Number(take(35, 6)),
    latMicro: toInt32(take(41, 32)),
    lonMicro: toInt32(take(73, 32)),
    houseCode: Number(take(105, 3)),
  };
}

// ---------------------------------------------------------------------------
// Value conversion helpers
// ---------------------------------------------------------------------------

function formatWallClock(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): string {
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0');
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`;
}

function microDegreesToDecimal(micro: number): string {
  if (micro === 0) return '0';
  const sign = micro < 0 ? '-' : '';
  const abs = Math.abs(micro);
  const whole = Math.floor(abs / 1_000_000);
  const fraction = abs % 1_000_000;
  if (fraction === 0) return `${sign}${whole}`;
  const fractionText = String(fraction).padStart(6, '0').replace(/0+$/, '');
  return `${sign}${whole}.${fractionText}`;
}

function int32ToTail(value: number): Uint8Array {
  const tail = new Uint8Array(4);
  new DataView(tail.buffer).setInt32(0, value, true); // little-endian
  return tail;
}

// ---------------------------------------------------------------------------
// Public codec API
// ---------------------------------------------------------------------------

/**
 * Encode the current birth-form values into a payload-v1 token.
 * Returns `null` when the form values are incomplete or invalid (the caller
 * should not offer sharing in that state). Never throws.
 */
export function encodeShareToken(
  values: BirthFormValues,
  limits: ShareYearLimits = SHARE_DEFAULT_LIMITS,
): string | null {
  try {
    const wall = validateDateTimeLocal(values.datetimeLocal, limits);
    if (wall.key !== null || wall.normalized === null) return null;
    // Seconds precision: take the first 19 chars (YYYY-MM-DDTHH:MM:SS); any
    // sub-second fraction the browser allowed is truncated.
    const normalized = wall.normalized.slice(0, 19);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(normalized)) return null;
    const year = Number(normalized.slice(0, 4));
    const month = Number(normalized.slice(5, 7));
    const day = Number(normalized.slice(8, 10));
    const hour = Number(normalized.slice(11, 13));
    const minute = Number(normalized.slice(14, 16));
    const second = Number(normalized.slice(17, 19));
    if (hour > 23 || minute > 59 || second > 59) return null;

    const daysSince1550 = Math.round((Date.UTC(year, month - 1, day) - EPOCH_MS) / DAY_MS);
    if (!Number.isInteger(daysSince1550) || daysSince1550 < 0 || daysSince1550 > DAYS_MAX) {
      return null;
    }
    const minuteOfDay = hour * 60 + minute;

    const latitude = parseDecimal(values.latitude);
    const longitude = parseDecimal(values.longitude);
    if (latitude === null || longitude === null) return null;
    // Same bounds as the form (checked before rounding to µ-degrees).
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
    const latMicro = Math.round(latitude * 1_000_000);
    const lonMicro = Math.round(longitude * 1_000_000);
    if (Math.abs(latMicro) > LAT_MICRO_MAX || Math.abs(lonMicro) > LON_MICRO_MAX) return null;

    const houseCode = SHARE_HOUSE_SYSTEMS.indexOf(values.houseSystem);
    if (houseCode < 0) return null;

    let tzMode: 0 | 1;
    let tail: Uint8Array;
    if (values.tzMode === 'iana') {
      const tz = values.tz.trim();
      if (!tz || !isValidIanaZone(tz)) return null;
      tail = new TextEncoder().encode(tz);
      if (tail.length === 0 || tail.length > SHARE_MAX_TZ_BYTES) return null;
      tzMode = 0;
    } else {
      const raw = values.offsetSeconds.trim();
      if (!/^[+-]?\d+$/.test(raw)) return null;
      const offset = Number(raw);
      if (!Number.isInteger(offset) || offset < OFFSET_MIN_SECONDS || offset > OFFSET_MAX_SECONDS) {
        return null;
      }
      tail = int32ToTail(offset);
      tzMode = 1;
    }

    const header = packHeader({
      version: SHARE_VERSION,
      tzMode,
      daysSince1550,
      minuteOfDay,
      second,
      latMicro,
      lonMicro,
      houseCode,
    });
    const bytes = new Uint8Array(header.length + tail.length);
    bytes.set(header, 0);
    bytes.set(tail, header.length);
    return bytesToBase64Url(bytes);
  } catch {
    return null;
  }
}

/**
 * Decode + validate a payload-v1 token into birth-form values (canonical
 * strings, ready to hydrate the form). Returns `null` for anything invalid,
 * foreign, truncated or out of range — never throws.
 */
export function decodeShareToken(
  token: string,
  limits: ShareYearLimits = SHARE_DEFAULT_LIMITS,
): BirthFormValues | null {
  try {
    const bytes = base64UrlToBytes(token);
    if (bytes === null || bytes.length < SHARE_HEADER_BYTES) return null;

    const fields = unpackHeader(bytes.subarray(0, SHARE_HEADER_BYTES));
    if (fields.version !== SHARE_VERSION) return null;
    if (fields.minuteOfDay > 1439 || fields.second > 59) return null;
    if (Math.abs(fields.latMicro) > LAT_MICRO_MAX) return null;
    if (Math.abs(fields.lonMicro) > LON_MICRO_MAX) return null;
    const houseSystem = SHARE_HOUSE_SYSTEMS[fields.houseCode];
    if (houseSystem === undefined) return null;
    if (fields.daysSince1550 > DAYS_MAX) return null;

    const date = new Date(EPOCH_MS + fields.daysSince1550 * DAY_MS);
    if (Number.isNaN(date.getTime())) return null;
    const year = date.getUTCFullYear();
    if (year < limits.minYear || year > limits.maxYear) return null;
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const hour = Math.floor(fields.minuteOfDay / 60);
    const minute = fields.minuteOfDay % 60;
    const datetimeLocal = formatWallClock(year, month, day, hour, minute, fields.second);

    const tail = bytes.subarray(SHARE_HEADER_BYTES);
    let tz = '';
    let offsetSeconds = '0';
    if (fields.tzMode === 0) {
      if (tail.length === 0 || tail.length > SHARE_MAX_TZ_BYTES) return null;
      let decoded: string;
      try {
        decoded = new TextDecoder('utf-8', { fatal: true }).decode(tail);
      } catch {
        return null;
      }
      if (!decoded || !isValidIanaZone(decoded)) return null;
      tz = decoded;
    } else {
      if (tail.length !== 4) return null;
      const view = new DataView(bytes.buffer, bytes.byteOffset + SHARE_HEADER_BYTES, 4);
      const offset = view.getInt32(0, true); // little-endian
      if (offset < OFFSET_MIN_SECONDS || offset > OFFSET_MAX_SECONDS) return null;
      offsetSeconds = String(offset);
    }

    return {
      datetimeLocal,
      tzMode: fields.tzMode === 0 ? 'iana' : 'offset',
      tz,
      offsetSeconds,
      latitude: microDegreesToDecimal(fields.latMicro),
      longitude: microDegreesToDecimal(fields.lonMicro),
      houseSystem,
    };
  } catch {
    return null;
  }
}

/** `origin + pathname + '#c=' + token` — the shareable URL form (SPEC §7.10). */
export function buildShareUrl(origin: string, pathname: string, token: string): string {
  return `${origin}${pathname}${SHARE_HASH_PREFIX}${token}`;
}

/** `'#c=<token>'` for the current values, or `null` when they are invalid. */
export function encodeShareHash(
  values: BirthFormValues,
  limits: ShareYearLimits = SHARE_DEFAULT_LIMITS,
): string | null {
  const token = encodeShareToken(values, limits);
  return token === null ? null : `${SHARE_HASH_PREFIX}${token}`;
}

/** Extract the raw token from a `#c=<token>` hash; `null` for any other hash. */
export function extractShareToken(hash: string): string | null {
  if (!hash.startsWith(SHARE_HASH_PREFIX)) return null;
  const token = hash.slice(SHARE_HASH_PREFIX.length);
  return token.length > 0 ? token : null;
}

/** Decode a full location hash (`#c=<token>`); `null` for anything invalid. */
export function decodeShareHash(
  hash: string,
  limits: ShareYearLimits = SHARE_DEFAULT_LIMITS,
): BirthFormValues | null {
  const token = extractShareToken(hash);
  return token === null ? null : decodeShareToken(token, limits);
}
