/**
 * ============================================================================
 * DATA SOURCE SEAM — MILESTONE 2: LIVE API (contract backend/openapi.yaml).
 * ============================================================================
 * Every chart/reference read used by the UI goes through this module, which is
 * a thin pass-through to the typed same-origin client (`src/api/client.ts`):
 *
 *   fetchCapabilities()   → GET  /api/capabilities
 *   fetchConstellations() → GET  /api/constellations
 *   fetchChart(request)   → POST /api/chart
 *   fetchIngress(year)    → GET  /api/ingress?year=…&tz=<browser zone>
 *
 * Vite proxies /api to the backend in dev and FastAPI serves dist/ same-origin
 * in production (SPEC §10.4) — zero CORS. AbortSignals flow through so
 * superseded or unmounted requests are cancelled.
 *
 * `src/api/mocks.ts` holds contract-typed fixtures for TESTS ONLY; nothing in
 * the shipped path imports it. `IS_MOCK_DATA` stays as `false` so the
 * Provenance panel's demo-data branch is hidden for live responses (the
 * component branch itself is retained for tests that mock this flag).
 * ============================================================================
 */
import type {
  CapabilitiesResponse,
  ChartRequest,
  ChartResponse,
  ConstellationsResponse,
  IngressResponse,
} from './types';
import { getCapabilities, getConstellations, getIngress, postChart } from './client';
import { browserTimeZone } from '../lib/format';

/** False in the shipped path: every response comes from the live backend. */
export const IS_MOCK_DATA = false;

export function fetchCapabilities(signal?: AbortSignal): Promise<CapabilitiesResponse> {
  return getCapabilities(signal);
}

export function fetchConstellations(signal?: AbortSignal): Promise<ConstellationsResponse> {
  return getConstellations(signal);
}

export function fetchChart(request: ChartRequest, signal?: AbortSignal): Promise<ChartResponse> {
  return postChart(request, signal);
}

export function fetchIngress(year: number, signal?: AbortSignal): Promise<IngressResponse> {
  // Pass the browser zone so the backend renders ingress_local in it; the
  // ingress table formats the same zone via Intl on the client (contract §7.6).
  return getIngress(year, browserTimeZone(), signal);
}
