/**
 * Locale-aware formatting helpers — all numbers/dates go through Intl.*
 * (SPEC §7.6). Pure functions, unit-tested without a DOM.
 */

export function formatNumber(
  value: number,
  locale: string,
  options: Intl.NumberFormatOptions = {},
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

export function formatDecimal(value: number, locale: string, fractionDigits = 2): string {
  return formatNumber(value, locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

/** "219.30°" (en) / "219,30°" (pt-BR). */
export function formatDegrees(value: number, locale: string, fractionDigits = 1): string {
  return `${formatDecimal(value, locale, fractionDigits)}°`;
}

/** Signed decimal with a real minus sign: "+1.01" / "−1.20" / "0.00". */
export function formatSignedDecimal(value: number, locale: string, fractionDigits = 2): string {
  const magnitude = formatDecimal(Math.abs(value), locale, fractionDigits);
  if (value > 0) return `+${magnitude}`;
  if (value < 0) return `−${magnitude}`;
  return magnitude;
}

function formatIntegerPadded(value: number, locale: string, digits: number): string {
  return formatNumber(value, locale, {
    minimumIntegerDigits: digits,
    useGrouping: false,
    maximumFractionDigits: 0,
  });
}

/**
 * Absolute ecliptic longitude as degrees°minutes′seconds″.
 * Rounds to the nearest arcsecond and wraps to [0, 360).
 */
export function formatDms(degrees: number, locale: string): string {
  const normalized = ((degrees % 360) + 360) % 360;
  const totalArcSeconds = Math.round(normalized * 3600) % (360 * 3600);
  const d = Math.floor(totalArcSeconds / 3600);
  const m = Math.floor((totalArcSeconds % 3600) / 60);
  const s = totalArcSeconds % 60;
  return `${formatNumber(d, locale, { useGrouping: false })}°${formatIntegerPadded(m, locale, 2)}′${formatIntegerPadded(s, locale, 2)}″`;
}

/** Degree within a constellation sector: "29°48′" (nearest arcminute). */
export function formatDegreeInSector(degrees: number, locale: string): string {
  const totalMinutes = Math.max(0, Math.round(degrees * 60));
  const d = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${formatNumber(d, locale, { useGrouping: false })}°${formatIntegerPadded(m, locale, 2)}′`;
}

/** Year as a plain integer without grouping ("2026", never "2,026"). */
export function formatYear(year: number, locale: string): string {
  return formatNumber(year, locale, { useGrouping: false, maximumFractionDigits: 0 });
}

export interface InstantFormatOptions {
  timeZone?: string;
  dateStyle?: 'full' | 'long' | 'medium' | 'short';
  timeStyle?: 'full' | 'long' | 'medium' | 'short';
}

/** Format an ISO instant for display; falls back to the raw string if unparseable. */
export function formatInstant(
  iso: string,
  locale: string,
  options: InstantFormatOptions = {},
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const { timeZone, dateStyle = 'medium', timeStyle = 'short' } = options;
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle,
      timeStyle,
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return iso;
  }
}

/**
 * Format a naive wall-clock string (no offset, e.g. "2026-11-01T01:30:00") for
 * display in the user's locale. Treated as UTC for formatting only so the
 * digits are never shifted by the browser's zone.
 */
export function formatWallClock(naive: string, locale: string): string {
  const date = new Date(`${naive}Z`);
  if (Number.isNaN(date.getTime())) return naive;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return naive;
  }
}

/** UTC calendar year of an ISO instant, or null when unparseable. */
export function utcYearOfIso(iso: string): number | null {
  const date = new Date(iso);
  const year = date.getUTCFullYear();
  return Number.isFinite(year) ? year : null;
}

/** The browser's resolved IANA time zone (used for wall-clock display). */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** "−04:00" / "+05:30" / "−03:03:48" (sub-minute historical offsets kept). */
export function formatOffsetSuffix(offsetSeconds: number, locale: string): string {
  const sign = offsetSeconds < 0 ? '−' : '+';
  const abs = Math.abs(Math.round(offsetSeconds));
  const hours = Math.floor(abs / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  const seconds = abs % 60;
  const base = `${sign}${formatIntegerPadded(hours, locale, 2)}:${formatIntegerPadded(minutes, locale, 2)}`;
  if (seconds === 0) return base;
  return `${base}:${formatIntegerPadded(seconds, locale, 2)}`;
}

/** "UTC−04:00" / "UTC+05:30" / "UTC−03:03:48". */
export function formatUtcOffset(offsetSeconds: number, locale: string): string {
  return `UTC${formatOffsetSuffix(offsetSeconds, locale)}`;
}

export interface ShortDurationUnits {
  hours: string;
  minutes: string;
  seconds: string;
}

/**
 * Signed compact duration delta, e.g. "+12m 30s" / "−1h 04m 05s" (en) using
 * localized unit labels. Demonstrates year-over-year duration variation.
 */
export function formatSignedDuration(
  seconds: number,
  locale: string,
  units: ShortDurationUnits,
): string {
  const sign = seconds < 0 ? '−' : seconds > 0 ? '+' : '±';
  const abs = Math.abs(Math.round(seconds));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  const n = (value: number): string =>
    formatNumber(value, locale, { useGrouping: false, maximumFractionDigits: 0 });
  const pad = (value: number): string =>
    formatNumber(value, locale, {
      useGrouping: false,
      minimumIntegerDigits: 2,
      maximumFractionDigits: 0,
    });
  const parts: string[] = [];
  if (h > 0) parts.push(`${n(h)}${units.hours}`);
  if (h > 0) parts.push(`${pad(m)}${units.minutes}`);
  else if (m > 0) parts.push(`${n(m)}${units.minutes}`);
  parts.push(`${h > 0 ? pad(s) : n(s)}${units.seconds}`);
  return `${sign}${parts.join(' ')}`;
}

/** "30.41 d" (en) / "30,41 d" (pt-BR). */
export function formatDurationDays(days: number, locale: string, daysSuffix: string): string {
  return `${formatDecimal(days, locale, 2)} ${daysSuffix}`;
}

/** Plain decimal for ΔT etc. */
export function formatSecondsValue(seconds: number, locale: string, fractionDigits = 1): string {
  return formatDecimal(seconds, locale, fractionDigits);
}
