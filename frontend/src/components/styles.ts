/**
 * Shared Tailwind class strings for the dark observatory chrome (SPEC §7).
 * Layout/theme only — no user-facing text lives here.
 */
// cardClass removed (SPEC §7.15): sections are borderless — headings +
// vertical rhythm separate them; content spans the full main gutter.

export const inputClass =
  'w-full rounded-lg border border-night-600 bg-night-950/70 px-3 py-2 text-sm text-night-100 placeholder:text-night-400 focus:border-gold-400 disabled:opacity-50';

export const inputErrorClass =
  'w-full rounded-lg border border-rose-400/80 bg-night-950/70 px-3 py-2 text-sm text-night-100 placeholder:text-night-400 focus:border-rose-300';

export const labelClass = 'block text-sm font-medium text-night-100';

export const hintClass = 'text-xs text-night-400';

export const errorClass = 'text-xs text-rose-300';
