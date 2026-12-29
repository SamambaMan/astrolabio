/**
 * Typed API client for the Astrolabio contract (backend/openapi.yaml v0.2.0).
 * All URLs are same-origin relative paths: Vite proxies /api in dev, FastAPI
 * serves the built SPA + API in production (SPEC §10.4) — zero CORS.
 */
import type {
  ApiErrorCode,
  ApiErrorResponse,
  CapabilitiesResponse,
  ChartRequest,
  ChartResponse,
  ConstellationsResponse,
  GeocodeResponse,
  HealthResponse,
  HouseSystem,
  IngressResponse,
  ValidationErrorDetail,
  ValidationErrorResponse,
} from './types';

/**
 * Normalized failure for every client call.
 * - `api`: 400/500/502 coded error (ApiErrorResponse) — branch on `code`.
 * - `validation`: 422 schema failure (ValidationErrorResponse).
 * - `network`: fetch itself failed (offline / backend not running).
 * - `unknown`: unexpected status or unparseable body.
 */
export type ApiFailure =
  | {
      kind: 'api';
      status: number;
      code: ApiErrorCode;
      detail: string;
      supportedYearMin?: number;
      supportedYearMax?: number;
    }
  | { kind: 'validation'; status: 422; issues: ValidationErrorDetail[] }
  | { kind: 'network'; message: string }
  | { kind: 'unknown'; status: number };

export class ApiRequestError extends Error {
  readonly failure: ApiFailure;

  constructor(failure: ApiFailure) {
    super(describeFailureForLog(failure));
    this.name = 'ApiRequestError';
    this.failure = failure;
  }
}

export function isApiRequestError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError;
}

function describeFailureForLog(failure: ApiFailure): string {
  switch (failure.kind) {
    case 'api':
      return `API error ${failure.status} (${failure.code}): ${failure.detail}`;
    case 'validation':
      return `Validation error (422): ${failure.issues.length} issue(s)`;
    case 'network':
      return `Network error: ${failure.message}`;
    case 'unknown':
      return `Unexpected API response (${failure.status})`;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function toFailure(response: Response): Promise<ApiFailure> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Non-JSON error body — fall through to unknown.
  }
  if (response.status === 422 && isRecord(body) && Array.isArray(body.detail)) {
    const parsed = body as unknown as ValidationErrorResponse;
    return { kind: 'validation', status: 422, issues: parsed.detail };
  }
  if (isRecord(body) && typeof body.code === 'string' && typeof body.detail === 'string') {
    const parsed = body as unknown as ApiErrorResponse;
    return {
      kind: 'api',
      status: response.status,
      code: parsed.code,
      detail: parsed.detail,
      ...(typeof parsed.supported_year_min === 'number'
        ? { supportedYearMin: parsed.supported_year_min }
        : {}),
      ...(typeof parsed.supported_year_max === 'number'
        ? { supportedYearMax: parsed.supported_year_max }
        : {}),
    };
  }
  return { kind: 'unknown', status: response.status };
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    throw new ApiRequestError({
      kind: 'network',
      message: error instanceof Error ? error.message : 'network failure',
    });
  }
  if (!response.ok) {
    throw new ApiRequestError(await toFailure(response));
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiRequestError({ kind: 'unknown', status: response.status });
  }
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export function getHealthz(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/healthz', { signal });
}

export function getCapabilities(signal?: AbortSignal): Promise<CapabilitiesResponse> {
  return requestJson<CapabilitiesResponse>('/api/capabilities', { signal });
}

export function getConstellations(signal?: AbortSignal): Promise<ConstellationsResponse> {
  return requestJson<ConstellationsResponse>('/api/constellations', { signal });
}

export function postChart(request: ChartRequest, signal?: AbortSignal): Promise<ChartResponse> {
  return requestJson<ChartResponse>('/api/chart', {
    method: 'POST',
    body: JSON.stringify(request),
    signal,
  });
}

export function getIngress(
  year: number,
  tz?: string,
  signal?: AbortSignal,
): Promise<IngressResponse> {
  return requestJson<IngressResponse>(`/api/ingress${buildQuery({ year, tz })}`, { signal });
}

/**
 * Address → coordinates via the backend proxy (SPEC Q8). Zero matches is a
 * 200 with an empty `results` array; a 502 `upstream_unavailable` rejects with
 * ApiRequestError so the UI can fall back to manual lat/lon entry.
 */
export function getGeocode(
  address: string,
  language?: string,
  signal?: AbortSignal,
): Promise<GeocodeResponse> {
  return requestJson<GeocodeResponse>(`/api/geocode${buildQuery({ address, language })}`, {
    signal,
  });
}

/** Exhaustive helper so callers stay aligned with the HouseSystem enum. */
export const HOUSE_SYSTEM_ORDER: readonly HouseSystem[] = [
  'placidus',
  'koch',
  'regiomontanus',
  'campanus',
  'equal',
];
