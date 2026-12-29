/**
 * TEST-ONLY fetch stub for the live data path (contract backend/openapi.yaml).
 *
 * Installs a `globalThis.fetch` mock that routes same-origin `/api/*` requests
 * to the contract-typed fixtures in `src/api/mocks.ts` (or to per-test
 * responders), records every request so tests can assert paths, methods,
 * headers, query params and JSON bodies, and reproduces the response shapes
 * the real adapter produces (JSON success / coded error / non-JSON proxy
 * failure / thrown network error).
 */
import { vi } from 'vitest';
import type { ChartRequest, ChartResponse } from '../api/types';
import { mockCapabilities, mockChart, mockConstellations, mockIngress } from '../api/mocks';

export interface StubCall {
  url: URL;
  path: string;
  method: string;
  headers: Record<string, string>;
  signal: AbortSignal | null | undefined;
  rawBody: string | undefined;
  body: unknown;
}

export interface StubReply {
  status: number;
  body?: unknown;
}

/** JSON reply (ok for 2xx, error body otherwise). */
export function jsonReply(body: unknown, status = 200): StubReply {
  return { status, body };
}

/** Reply without a parseable JSON body (dev-proxy 5xx/HTML page, truncated body, …). */
export function emptyReply(status = 500): StubReply {
  return { status };
}

export type StubResponder = (call: StubCall) => StubReply | Promise<StubReply>;

export interface ApiStubRoutes {
  capabilities?: StubResponder;
  constellations?: StubResponder;
  chart?: StubResponder;
  ingress?: StubResponder;
  geocode?: StubResponder;
}

export interface ApiFetchStub {
  fetch: ReturnType<typeof vi.fn>;
  calls: StubCall[];
  callsTo: (path: string) => StubCall[];
}

function defaultRoutes(): Required<ApiStubRoutes> {
  return {
    capabilities: () => jsonReply(mockCapabilities()),
    constellations: () => jsonReply(mockConstellations()),
    chart: (call) => jsonReply(mockChart(call.body as ChartRequest)),
    ingress: (call) => jsonReply(mockIngress(Number(call.url.searchParams.get('year')))),
    geocode: () => jsonReply({ results: [], meta: mockCapabilities().meta }),
  };
}

function normalizeHeaders(init?: RequestInit): Record<string, string> {
  const headers: Record<string, string> = {};
  const raw = init?.headers;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === 'string') headers[key.toLowerCase()] = value;
    }
  }
  return headers;
}

export function installApiFetch(routes: ApiStubRoutes = {}): ApiFetchStub {
  const handlers = { ...defaultRoutes(), ...routes };
  const calls: StubCall[] = [];

  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const rawBody = typeof init?.body === 'string' ? init.body : undefined;
      const call: StubCall = {
        url,
        path: url.pathname,
        method,
        headers: normalizeHeaders(init),
        signal: init?.signal,
        rawBody,
        body: rawBody === undefined ? undefined : JSON.parse(rawBody),
      };
      calls.push(call);

      let responder: StubResponder | undefined;
      if (url.pathname === '/api/capabilities' && method === 'GET') {
        responder = handlers.capabilities;
      } else if (url.pathname === '/api/constellations' && method === 'GET') {
        responder = handlers.constellations;
      } else if (url.pathname === '/api/chart' && method === 'POST') {
        responder = handlers.chart;
      } else if (url.pathname === '/api/ingress' && method === 'GET') {
        responder = handlers.ingress;
      } else if (url.pathname === '/api/geocode' && method === 'GET') {
        responder = handlers.geocode;
      }

      if (!responder) {
        return {
          ok: false,
          status: 404,
          json: async () => {
            throw new SyntaxError('Unexpected end of JSON input');
          },
        } as unknown as Response;
      }

      // A thrown error here rejects fetch() itself (network failure simulation).
      const reply = await responder(call);
      return {
        ok: reply.status >= 200 && reply.status < 300,
        status: reply.status,
        json: async () => {
          if (reply.body === undefined) throw new SyntaxError('Unexpected end of JSON input');
          return reply.body;
        },
      } as unknown as Response;
    },
  );

  vi.stubGlobal('fetch', fetchMock);
  return {
    fetch: fetchMock,
    calls,
    callsTo: (path) => calls.filter((call) => call.path === path),
  };
}

/**
 * Contract-faithful "Chiron out of coverage" variant (v0.3.0, instant-level
 * bound): 11 bodies, no Chiron dignity/aspect, chiron_unavailable_reason set.
 */
export function withoutChiron(chart: ChartResponse): ChartResponse {
  return {
    ...chart,
    bodies: chart.bodies.filter((body) => body.name !== 'chiron'),
    dignities: chart.dignities.filter((dignity) => dignity.body !== 'chiron'),
    aspects: chart.aspects.filter(
      (aspect) => aspect.body_a !== 'chiron' && aspect.body_b !== 'chiron',
    ),
    chiron_unavailable_reason: 'outside_chiron_coverage',
  };
}
