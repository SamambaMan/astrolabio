/**
 * Shared chart selection store (SPEC §7.14-5, Q13): ONE selection entity
 * shared by the wheel, the sky strip and the positions table.
 *
 * Entity = body | constellation. Click selects persistently and clicking the
 * same entity again clears it; hover never touches this state (local tooltip
 * preview only). Pure functions — no React, no DOM.
 */
import type { BodyName, EclipticConstellation } from '../api/types';

export type ChartSelection =
  { type: 'body'; id: BodyName } | { type: 'constellation'; id: EclipticConstellation };

export function sameSelection(a: ChartSelection | null, b: ChartSelection | null): boolean {
  if (a === null || b === null) return a === b;
  return a.type === b.type && a.id === b.id;
}

/** Click behavior: select `next`, or clear when it is already selected. */
export function toggleSelection(
  current: ChartSelection | null,
  next: ChartSelection,
): ChartSelection | null {
  return sameSelection(current, next) ? null : next;
}

export function bodySelection(id: BodyName): ChartSelection {
  return { type: 'body', id };
}

export function constellationSelection(id: EclipticConstellation): ChartSelection {
  return { type: 'constellation', id };
}
