import { describe, expect, it } from 'vitest';
import type { HouseSystem } from '../api/types';
import type { BirthFormValues } from './validation';
import {
  SHARE_DEFAULT_LIMITS,
  SHARE_HASH_PREFIX,
  SHARE_HEADER_BYTES,
  SHARE_HOUSE_SYSTEMS,
  SHARE_OFFSET_BYTES,
  SHARE_VERSION,
  buildShareUrl,
  decodeShareHash,
  decodeShareToken,
  encodeShareHash,
  encodeShareToken,
  extractShareToken,
} from './share';

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// ---------------------------------------------------------------------------
// Independent reference helpers written directly from SPEC §7.10 (do not call
// the implementation under test) — used to verify the wire format.
// ---------------------------------------------------------------------------

function encodeB64Url(bytes: readonly number[]): string {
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

function decodeB64Url(token: string): number[] {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of token) {
    const value = B64_ALPHABET.indexOf(char);
    if (value < 0) throw new Error(`bad char ${char}`);
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  return bytes;
}

interface RawPayload {
  version?: number;
  tzMode: 0 | 1;
  days: number;
  minuteOfDay: number;
  second: number;
  latMicro: number;
  lonMicro: number;
  houseCode: number;
  tz?: string;
  tzBytes?: number[];
  offset?: number;
  offsetBytes?: number[];
  extraBytes?: number[];
}

/** Pack a payload-v1 token per SPEC §7.10: version(4) tz_mode(1) days(19) minute(11) second(6) lat(32) lon(32) house(3) + tail. */
function packSpecToken(p: RawPayload): string {
  let bits = 0n;
  let pos = 0n;
  const push = (value: bigint, width: bigint): void => {
    bits |= (value & ((1n << width) - 1n)) << pos;
    pos += width;
  };
  push(BigInt(p.version ?? 1), 4n);
  push(BigInt(p.tzMode), 1n);
  push(BigInt(p.days), 19n);
  push(BigInt(p.minuteOfDay), 11n);
  push(BigInt(p.second), 6n);
  push(BigInt(p.latMicro >>> 0), 32n);
  push(BigInt(p.lonMicro >>> 0), 32n);
  push(BigInt(p.houseCode), 3n);
  const bytes: number[] = [];
  for (let i = 0; i < 14; i += 1) bytes.push(Number((bits >> BigInt(8 * i)) & 0xffn));
  if (p.tzMode === 1) {
    if (p.offsetBytes) bytes.push(...p.offsetBytes);
    else {
      const offset = p.offset ?? 0;
      bytes.push(offset & 0xff, (offset >> 8) & 0xff, (offset >> 16) & 0xff, (offset >> 24) & 0xff);
    }
  } else if (p.tzBytes) {
    bytes.push(...p.tzBytes);
  } else {
    for (const byte of new TextEncoder().encode(p.tz ?? '')) bytes.push(byte);
  }
  if (p.extraBytes) bytes.push(...p.extraBytes);
  return encodeB64Url(bytes);
}

function daysSince1550(year: number, month: number, day: number): number {
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(1550, 0, 1)) / 86_400_000);
}

function iana(overrides: Partial<BirthFormValues> = {}): BirthFormValues {
  return {
    datetimeLocal: '2026-11-01T01:30:00',
    tzMode: 'iana',
    tz: 'America/New_York',
    offsetSeconds: '0',
    latitude: '40.7128',
    longitude: '-74.006',
    houseSystem: 'placidus',
    ...overrides,
  };
}

function fixed(overrides: Partial<BirthFormValues> = {}): BirthFormValues {
  return {
    datetimeLocal: '1900-01-01T12:00:00',
    tzMode: 'offset',
    tz: '',
    offsetSeconds: '-11028',
    latitude: '38.7223',
    longitude: '-9.1393',
    houseSystem: 'placidus',
    ...overrides,
  };
}

describe('share token wire format (SPEC §7.10 payload v1)', () => {
  it('packs the 14-byte little-endian header at the exact documented bit offsets', () => {
    const token = encodeShareToken(
      iana({
        datetimeLocal: '2026-01-01T12:34:56',
        tz: 'UTC',
        latitude: '1',
        longitude: '-2',
        houseSystem: 'koch',
      }),
    );
    expect(token).not.toBeNull();
    // Unpadded base64url alphabet only
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token).not.toContain('=');

    const bytes = decodeB64Url(token as string);
    expect(bytes).toHaveLength(SHARE_HEADER_BYTES + 3); // 14-byte header + 'UTC'
    expect(SHARE_HEADER_BYTES).toBe(14);

    let bits = 0n;
    for (let i = SHARE_HEADER_BYTES - 1; i >= 0; i -= 1)
      bits = (bits << 8n) | BigInt(bytes[i] ?? 0);
    const take = (offset: number, width: number): bigint =>
      (bits >> BigInt(offset)) & ((1n << BigInt(width)) - 1n);
    const signed = (raw: bigint): number => Number(raw >= 0x80000000n ? raw - 0x100000000n : raw);

    expect(SHARE_VERSION).toBe(1);
    expect(Number(take(0, 4))).toBe(1); // version
    expect(Number(take(4, 1))).toBe(0); // tz_mode = 0 (IANA name tail)
    expect(Number(take(5, 19))).toBe(daysSince1550(2026, 1, 1)); // days_since_1550
    expect(Number(take(24, 11))).toBe(12 * 60 + 34); // minute_of_day
    expect(Number(take(35, 6))).toBe(56); // second
    expect(signed(take(41, 32))).toBe(1_000_000); // lat µdeg
    expect(signed(take(73, 32))).toBe(-2_000_000); // lon µdeg
    expect(Number(take(105, 3))).toBe(1); // house_system: koch = index 1
    expect(Number(take(108, 4))).toBe(0); // padding bits are zero
    expect([...bytes.slice(14)]).toEqual([0x55, 0x54, 0x43]); // UTF-8 'UTC'
  });

  it('packs the fixed-offset tail as a little-endian int32 → 18 fixed bytes total', () => {
    const token = encodeShareToken(
      fixed({
        datetimeLocal: '2026-06-15T12:34:56',
        offsetSeconds: '-11028',
        latitude: '-23.55',
        longitude: '-46.6333',
        houseSystem: 'equal',
      }),
    );
    expect(token).not.toBeNull();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    const bytes = decodeB64Url(token as string);
    expect(bytes).toHaveLength(SHARE_OFFSET_BYTES);
    expect(SHARE_OFFSET_BYTES).toBe(18);

    let bits = 0n;
    for (let i = SHARE_HEADER_BYTES - 1; i >= 0; i -= 1)
      bits = (bits << 8n) | BigInt(bytes[i] ?? 0);
    const take = (offset: number, width: number): bigint =>
      (bits >> BigInt(offset)) & ((1n << BigInt(width)) - 1n);
    expect(Number(take(4, 1))).toBe(1); // tz_mode = 1 (fixed offset tail)
    expect(Number(take(24, 11))).toBe(12 * 60 + 34);
    expect(Number(take(35, 6))).toBe(56);
    expect(Number(take(105, 3))).toBe(4); // equal = index 4
    // DataView int32 little-endian tail
    const tail = new DataView(Uint8Array.from(bytes.slice(14)).buffer).getInt32(0, true);
    expect(tail).toBe(-11028);
    expect(SHARE_HOUSE_SYSTEMS).toEqual(['placidus', 'koch', 'regiomontanus', 'campanus', 'equal']);
  });
});

describe('share token round-trip (encode → decode)', () => {
  const cases: ReadonlyArray<{ name: string; values: BirthFormValues; expected: BirthFormValues }> =
    [
      {
        name: 'IANA zone, default-style chart, Placidus',
        values: iana(),
        expected: iana(),
      },
      {
        name: 'IANA zone, second precision, edge year 1550-01-01T00:00:00, lat +90, lon +180, Equal',
        values: iana({
          datetimeLocal: '1550-01-01T00:00:00',
          tz: 'UTC',
          latitude: '90',
          longitude: '180',
          houseSystem: 'equal',
        }),
        expected: iana({
          datetimeLocal: '1550-01-01T00:00:00',
          tz: 'UTC',
          latitude: '90',
          longitude: '180',
          houseSystem: 'equal',
        }),
      },
      {
        name: 'IANA zone, edge year 2649-12-31T23:59:59, lat −90, lon −180, Koch',
        values: iana({
          datetimeLocal: '2649-12-31T23:59:59',
          tz: 'Europe/Lisbon',
          latitude: '-90',
          longitude: '-180',
          houseSystem: 'koch',
        }),
        expected: iana({
          datetimeLocal: '2649-12-31T23:59:59',
          tz: 'Europe/Lisbon',
          latitude: '-90',
          longitude: '-180',
          houseSystem: 'koch',
        }),
      },
      {
        name: 'southern/western coordinates, Regiomontanus, seconds 00',
        values: iana({
          datetimeLocal: '1900-06-15T12:00:00',
          tz: 'America/Sao_Paulo',
          latitude: '-23.5505',
          longitude: '-46.6333',
          houseSystem: 'regiomontanus',
        }),
        expected: iana({
          datetimeLocal: '1900-06-15T12:00:00',
          tz: 'America/Sao_Paulo',
          latitude: '-23.5505',
          longitude: '-46.6333',
          houseSystem: 'regiomontanus',
        }),
      },
      {
        name: 'µ-degree coordinates with 6 decimals, Campanus, 12:34:56',
        values: iana({
          datetimeLocal: '2026-03-15T12:34:56',
          tz: 'Asia/Tokyo',
          latitude: '12.345678',
          longitude: '-98.765432',
          houseSystem: 'campanus',
        }),
        expected: iana({
          datetimeLocal: '2026-03-15T12:34:56',
          tz: 'Asia/Tokyo',
          latitude: '12.345678',
          longitude: '-98.765432',
          houseSystem: 'campanus',
        }),
      },
      {
        name: 'fixed offset mode, negative sub-minute LMT offset (−11028 s)',
        values: fixed(),
        expected: fixed(),
      },
      {
        name: 'fixed offset mode, negative boundary −43200 s, leap day 2000-02-29',
        values: fixed({
          datetimeLocal: '2000-02-29T00:00:00',
          offsetSeconds: '-43200',
          latitude: '-33.8688',
          longitude: '151.2093',
          houseSystem: 'equal',
        }),
        expected: fixed({
          datetimeLocal: '2000-02-29T00:00:00',
          offsetSeconds: '-43200',
          latitude: '-33.8688',
          longitude: '151.2093',
          houseSystem: 'equal',
        }),
      },
      {
        name: 'fixed offset mode, positive boundary +50400 s, zero coords, seconds 59',
        values: fixed({
          datetimeLocal: '2026-12-31T23:59:59',
          offsetSeconds: '50400',
          latitude: '0',
          longitude: '0',
          houseSystem: 'campanus',
        }),
        expected: fixed({
          datetimeLocal: '2026-12-31T23:59:59',
          offsetSeconds: '50400',
          latitude: '0',
          longitude: '0',
          houseSystem: 'campanus',
        }),
      },
    ];

  it.each(cases)('$name', ({ values, expected }) => {
    const token = encodeShareToken(values);
    expect(token).not.toBeNull();
    const decoded = decodeShareToken(token as string);
    expect(decoded).toEqual(expected);
    // Re-encoding the decoded form values yields the exact same token (stable).
    expect(encodeShareToken(decoded as BirthFormValues)).toBe(token);
  });

  it('round-trips all five house systems', () => {
    const systems: HouseSystem[] = ['placidus', 'koch', 'regiomontanus', 'campanus', 'equal'];
    const seen = new Set<string>();
    for (const houseSystem of systems) {
      const token = encodeShareToken(iana({ houseSystem }));
      expect(token).not.toBeNull();
      const decoded = decodeShareToken(token as string);
      expect(decoded?.houseSystem).toBe(houseSystem);
      seen.add(token as string);
    }
    expect(seen.size).toBe(5); // the 3-bit house code actually varies
  });

  it('preserves instant precision (seconds) across a day and a year edge', () => {
    const token = encodeShareToken(iana({ datetimeLocal: '2026-06-15T23:59:59', tz: 'UTC' }));
    expect(decodeShareToken(token as string)?.datetimeLocal).toBe('2026-06-15T23:59:59');
    const next = encodeShareToken(iana({ datetimeLocal: '2026-06-16T00:00:00', tz: 'UTC' }));
    expect(decodeShareToken(next as string)?.datetimeLocal).toBe('2026-06-16T00:00:00');
    expect(next).not.toBe(token);
  });

  it('accepts whole-degree and trailing-zero coordinate strings canonically', () => {
    const token = encodeShareToken(iana({ latitude: '-23.500000', longitude: '45.000000' }));
    const decoded = decodeShareToken(token as string);
    expect(decoded?.latitude).toBe('-23.5');
    expect(decoded?.longitude).toBe('45');
  });
});

describe('share token validation — malformed / foreign / out-of-range → null (never throws)', () => {
  const validRaw = (over: Partial<RawPayload> = {}): string =>
    packSpecToken({
      tzMode: 0,
      days: daysSince1550(2026, 11, 1),
      minuteOfDay: 1 * 60 + 30,
      second: 0,
      latMicro: 40_712_800,
      lonMicro: -74_006_000,
      houseCode: 0,
      tz: 'America/New_York',
      ...over,
    });

  it('accepts the independently packed reference token', () => {
    expect(decodeShareToken(validRaw())).toEqual(iana());
  });

  it.each([
    ['wrong version 0', validRaw({ version: 0 })],
    ['wrong version 2', validRaw({ version: 2 })],
    ['wrong version 15', validRaw({ version: 15 })],
    ['empty string', ''],
    ['single base64url char', 'A'],
    ['length ≡ 1 (mod 4)', 'AAAAA'],
    ['padded base64 (trailing =)', `${validRaw()}=`],
    ['standard base64 + char', `+${validRaw().slice(1)}`],
    ['standard base64 / char', `/${validRaw().slice(1)}`],
    ['illegal char *', `${validRaw().slice(0, 5)}*${validRaw().slice(6)}`],
    ['whitespace inside', `${validRaw().slice(0, 5)} ${validRaw().slice(5)}`],
    ['leading whitespace', ` ${validRaw()}`],
    ['truncated to < 14 bytes', encodeB64Url([1, 2, 3, 4, 5])],
    ['truncated token string (invalid tail)', validRaw().slice(0, -4)],
    ['non-canonical trailing bits (AB)', 'AB'],
    [
      'header only, IANA tail missing',
      packSpecToken({
        tzMode: 0,
        days: 0,
        minuteOfDay: 0,
        second: 0,
        latMicro: 0,
        lonMicro: 0,
        houseCode: 0,
        tz: '',
      }),
    ],
    [
      'empty IANA tail via empty tzBytes',
      packSpecToken({
        tzMode: 0,
        days: 0,
        minuteOfDay: 0,
        second: 0,
        latMicro: 0,
        lonMicro: 0,
        houseCode: 0,
        tzBytes: [],
      }),
    ],
    [
      'invalid UTF-8 tz tail',
      packSpecToken({
        tzMode: 0,
        days: 0,
        minuteOfDay: 0,
        second: 0,
        latMicro: 0,
        lonMicro: 0,
        houseCode: 0,
        tzBytes: [0xff, 0xfe],
      }),
    ],
    ['unknown IANA zone', validRaw({ tz: 'Mars/Olympus_Mons' })],
    ['IANA tail over 64 bytes', validRaw({ tz: `America/${'X'.repeat(60)}` })],
    ['offset mode tail too short (3 bytes)', validRaw({ tzMode: 1, offsetBytes: [0, 0, 0] })],
    ['offset mode tail too long (5 bytes)', validRaw({ tzMode: 1, offsetBytes: [0, 0, 0, 0, 0] })],
    ['offset below −43200', validRaw({ tzMode: 1, offset: -43201 })],
    ['offset above 50400', validRaw({ tzMode: 1, offset: 50401 })],
    ['latitude > +90°', validRaw({ latMicro: 90_000_001 })],
    ['latitude < −90°', validRaw({ latMicro: -90_000_001 })],
    ['longitude > +180°', validRaw({ lonMicro: 180_000_001 })],
    ['longitude < −180°', validRaw({ lonMicro: -180_000_001 })],
    ['minute_of_day = 1440 (24:00)', validRaw({ minuteOfDay: 1440 })],
    ['minute_of_day = 2047', validRaw({ minuteOfDay: 2047 })],
    ['second = 60', validRaw({ second: 60 })],
    ['second = 63', validRaw({ second: 63 })],
    ['house code 5 (unknown)', validRaw({ houseCode: 5 })],
    ['house code 7 (unknown)', validRaw({ houseCode: 7 })],
    ['year 2650 (beyond 2649)', validRaw({ days: daysSince1550(2650, 1, 1) })],
    ['days 19-bit max (year ~2985)', validRaw({ days: 524287 })],
  ])('rejects %s', (_label, token) => {
    expect(() => decodeShareToken(token)).not.toThrow();
    expect(decodeShareToken(token)).toBeNull();
  });

  it('accepts fixed-offset boundary values −43200 and +50400', () => {
    expect(decodeShareToken(validRaw({ tzMode: 1, offset: -43200 }))?.offsetSeconds).toBe('-43200');
    expect(decodeShareToken(validRaw({ tzMode: 1, offset: 50400 }))?.offsetSeconds).toBe('50400');
    expect(decodeShareToken(validRaw({ tzMode: 1, offset: 0 }))?.offsetSeconds).toBe('0');
  });

  it('honors caller-provided year limits (live capabilities) on decode', () => {
    const token = validRaw({ days: daysSince1550(2026, 1, 1) }) as string;
    expect(decodeShareToken(token)).not.toBeNull();
    expect(decodeShareToken(token, { minYear: 2000, maxYear: 2030 })).not.toBeNull();
    expect(decodeShareToken(token, { minYear: 2031, maxYear: 2040 })).toBeNull();
    expect(decodeShareToken(token, { minYear: 1990, maxYear: 2000 })).toBeNull();
  });

  it('returns null (never throws) for non-string-ish/garbage inputs', () => {
    expect(decodeShareToken('___')).toBeNull();
    expect(decodeShareToken('----')).toBeNull();
    expect(decodeShareToken('!!!!')).toBeNull();
    expect(decodeShareToken('x'.repeat(600))).toBeNull();
  });
});

describe('encodeShareToken rejects invalid form values (mirrors the birth form)', () => {
  it.each([
    ['empty datetime', iana({ datetimeLocal: '' })],
    ['invalid calendar date', iana({ datetimeLocal: '2026-02-30T10:00:00' })],
    ['malformed datetime', iana({ datetimeLocal: '2026-03-15 14:30' })],
    ['year 1549 (below supported range)', iana({ datetimeLocal: '1549-12-31T23:59:59' })],
    ['year 2650 (above supported range)', iana({ datetimeLocal: '2650-01-01T00:00:00' })],
    ['empty IANA zone', iana({ tz: '' })],
    ['unknown IANA zone', iana({ tz: 'Not/AZone' })],
    ['latitude > 90', iana({ latitude: '90.000001' })],
    ['latitude < −90', iana({ latitude: '-91' })],
    ['latitude non-numeric', iana({ latitude: 'north' })],
    ['longitude > 180', iana({ longitude: '180.000001' })],
    ['longitude < −180', iana({ longitude: '-181' })],
    ['empty offset', fixed({ offsetSeconds: '' })],
    ['non-integer offset', fixed({ offsetSeconds: '1.5' })],
    ['offset below −43200', fixed({ offsetSeconds: '-43201' })],
    ['offset above 50400', fixed({ offsetSeconds: '50401' })],
    ['unknown house system', iana({ houseSystem: 'whole_sign' as HouseSystem })],
  ])('%s → null', (_label, values) => {
    expect(() => encodeShareToken(values)).not.toThrow();
    expect(encodeShareToken(values)).toBeNull();
  });

  it('uses caller limits (live capabilities) when provided', () => {
    expect(encodeShareToken(iana(), { minYear: 2000, maxYear: 2030 })).not.toBeNull();
    expect(encodeShareToken(iana(), { minYear: 2031, maxYear: 2040 })).toBeNull();
    expect(SHARE_DEFAULT_LIMITS).toEqual({ minYear: 1550, maxYear: 2649 });
  });
});

describe('share URL / hash helpers', () => {
  const token = encodeShareToken(iana()) as string;

  it('builds origin + pathname + #c=<token>', () => {
    expect(buildShareUrl('https://astrolabio.samamba.dev', '/', token)).toBe(
      `https://astrolabio.samamba.dev/#c=${token}`,
    );
    expect(buildShareUrl('http://localhost:3000', '/map', token)).toBe(
      `http://localhost:3000/map#c=${token}`,
    );
  });

  it('encodes/decodes full hashes and extracts tokens strictly from #c=', () => {
    const hash = encodeShareHash(iana());
    expect(hash).toBe(`${SHARE_HASH_PREFIX}${token}`);
    expect(extractShareToken(hash as string)).toBe(token);
    expect(decodeShareHash(hash as string)).toEqual(iana());
    expect(extractShareToken('#section')).toBeNull();
    expect(extractShareToken('#c=')).toBeNull();
    expect(extractShareToken('#x=' + token)).toBeNull();
    expect(decodeShareHash('#c=not-valid')).toBeNull();
    expect(decodeShareHash('#c=' + token + '=')).toBeNull();
    expect(decodeShareHash('')).toBeNull();
  });

  it('returns null from encodeShareHash when the form is invalid', () => {
    expect(encodeShareHash(iana({ tz: '' }))).toBeNull();
  });
});
