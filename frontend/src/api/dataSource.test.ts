import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserTimeZone } from '../lib/format';
import { emptyReply, installApiFetch, jsonReply, withoutChiron } from '../test/fetchStub';
import type { ApiFetchStub } from '../test/fetchStub';
import { ApiRequestError, getGeocode, isApiRequestError } from './client';
import {
  IS_MOCK_DATA,
  fetchCapabilities,
  fetchChart,
  fetchConstellations,
  fetchIngress,
} from './dataSource';
import {
  MOCK_DEFAULT_BIRTH,
  mockCapabilities,
  mockChart,
  mockConstellations,
  mockIngress,
} from './mocks';
import type { ChartRequest } from './types';

let api: ApiFetchStub;

beforeEach(() => {
  api = installApiFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function captureError(promise: Promise<unknown>): Promise<ApiRequestError> {
  try {
    await promise;
  } catch (error) {
    if (isApiRequestError(error)) return error;
    throw error;
  }
  throw new Error('expected the request to fail');
}

describe('live dataSource (contract backend/openapi.yaml v0.3.0)', () => {
  it('flags the shipped path as live: IS_MOCK_DATA is false and fixtures are test-only', () => {
    expect(IS_MOCK_DATA).toBe(false);
    // Contract v0.3.0 bounds carried by the typed fixtures used in tests
    expect(mockCapabilities().supported_year_min).toBe(1550);
    expect(mockCapabilities().supported_year_max).toBe(2649);
  });

  it('fetchCapabilities → GET /api/capabilities (Accept only, no body) and parses the typed response', async () => {
    const capabilities = await fetchCapabilities();
    expect(capabilities).toEqual(mockCapabilities());
    expect(capabilities.supported_year_max).toBe(2649);
    expect(capabilities.chiron_coverage_min_year).toBe(1600);
    expect(capabilities.chiron_coverage_max_year).toBe(2500);

    const calls = api.callsTo('/api/capabilities');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.url.search).toBe('');
    expect(calls[0]?.headers).toEqual({ accept: 'application/json' });
    expect(calls[0]?.rawBody).toBeUndefined();
  });

  it('fetchConstellations → GET /api/constellations and parses the typed response', async () => {
    const reference = await fetchConstellations();
    expect(reference).toEqual(mockConstellations());
    expect(reference.constellations).toHaveLength(13);
    expect(reference.boundary_dataset_frame).toBe('B1875');

    const call = api.callsTo('/api/constellations')[0];
    expect(call?.method).toBe('GET');
    expect(call?.url.search).toBe('');
    expect(call?.headers).toEqual({ accept: 'application/json' });
  });

  it('fetchChart → POST /api/chart with the JSON ChartRequest body and parses the ChartResponse', async () => {
    const request: ChartRequest = {
      birth: { ...MOCK_DEFAULT_BIRTH, altitude_m: 0, offset_preference: 'later' },
      house_system: 'koch',
    };
    const chart = await fetchChart(request);
    expect(chart).toEqual(mockChart(request));
    expect(chart.house_system).toBe('koch');
    expect(chart.constellation_sectors).toHaveLength(13);
    expect(chart.meta.frame).toBe('ecliptic_of_date');
    expect(chart.meta.ephemeris_mode).toBe('de440_apparent');

    const calls = api.callsTo('/api/chart');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url.search).toBe('');
    expect(calls[0]?.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
    });
    expect(calls[0]?.rawBody).toBe(JSON.stringify(request));
  });

  it('parses a chart where Chiron is omitted at the instant-level coverage bound (v0.3.0)', async () => {
    const request: ChartRequest = { birth: MOCK_DEFAULT_BIRTH, house_system: 'placidus' };
    api = installApiFetch({ chart: () => jsonReply(withoutChiron(mockChart(request))) });

    const chart = await fetchChart(request);
    expect(chart.chiron_unavailable_reason).toBe('outside_chiron_coverage');
    expect(chart.bodies).toHaveLength(11);
    expect(chart.bodies.some((body) => body.name === 'chiron')).toBe(false);
    expect(chart.dignities.some((dignity) => dignity.body === 'chiron')).toBe(false);
    expect(
      chart.aspects.some((aspect) => aspect.body_a === 'chiron' || aspect.body_b === 'chiron'),
    ).toBe(false);
    // Every remaining body still carries the full contract shape.
    for (const body of chart.bodies) {
      expect(body.house).toBeGreaterThanOrEqual(1);
      expect(body.constellation.length).toBeGreaterThan(0);
    }
  });

  it('fetchIngress → GET /api/ingress?year=&tz=<browser zone> and parses edge-year nulls', async () => {
    const ingress = await fetchIngress(2649);
    expect(ingress).toEqual(mockIngress(2649));
    expect(ingress.year).toBe(2649);
    expect(ingress.ingresses).toHaveLength(13);
    const edge = ingress.ingresses.at(-1);
    expect(edge?.duration_seconds).toBeNull();
    expect(edge?.duration_days).toBeNull();
    expect(edge?.duration_hms).toBeNull();
    expect(edge?.delta_t).toBeGreaterThan(0);

    const calls = api.callsTo('/api/ingress');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.headers).toEqual({ accept: 'application/json' });
    expect([...(calls[0]?.url.searchParams.keys() ?? [])]).toEqual(['year', 'tz']);
    expect(calls[0]?.url.searchParams.get('year')).toBe('2649');
    expect(calls[0]?.url.searchParams.get('tz')).toBe(browserTimeZone());
  });

  it('parses ingress_local when the backend renders it in the requested zone', async () => {
    const base = mockIngress(2026);
    const withLocal = {
      ...base,
      ingresses: base.ingresses.map((entry, index) => ({
        ...entry,
        ingress_local: index === 0 ? '2026-01-19T09:44:00+01:00' : null,
      })),
    };
    api = installApiFetch({ ingress: () => jsonReply(withLocal) });
    const ingress = await fetchIngress(2026);
    expect(ingress.ingresses[0]?.ingress_local).toBe('2026-01-19T09:44:00+01:00');
    expect(ingress.ingresses[1]?.ingress_local).toBeNull();
  });

  it('forwards the AbortSignal to fetch', async () => {
    const controller = new AbortController();
    await fetchCapabilities(controller.signal);
    expect(api.callsTo('/api/capabilities')[0]?.signal).toBe(controller.signal);
  });

  it('getGeocode (live typed client) forwards address + language and parses results', async () => {
    api = installApiFetch({
      geocode: () =>
        jsonReply({
          results: [
            {
              formatted_address: 'Rua Augusta, São Paulo - SP, Brazil',
              latitude: -23.5535,
              longitude: -46.6409,
              place_id: 'place-augusta',
              types: ['route'],
            },
          ],
          meta: mockCapabilities().meta,
        }),
    });
    const response = await getGeocode('Rua Augusta, São Paulo', 'pt-BR');
    expect(response.results[0]?.place_id).toBe('place-augusta');
    const call = api.callsTo('/api/geocode')[0];
    expect(call?.method).toBe('GET');
    expect(call?.headers).toEqual({ accept: 'application/json' });
    expect(call?.url.searchParams.get('address')).toBe('Rua Augusta, São Paulo');
    expect(call?.url.searchParams.get('language')).toBe('pt-BR');
  });
});

describe('client error normalization through the live dataSource', () => {
  it('400 coded API error → kind api with code, status, detail and year bounds', async () => {
    api = installApiFetch({
      chart: () =>
        jsonReply(
          {
            code: 'year_out_of_range',
            detail: 'Year out of supported range 1550-2649',
            supported_year_min: 1550,
            supported_year_max: 2649,
          },
          400,
        ),
    });
    const error = await captureError(fetchChart({ birth: MOCK_DEFAULT_BIRTH }));
    expect(error.failure).toEqual({
      kind: 'api',
      status: 400,
      code: 'year_out_of_range',
      detail: 'Year out of supported range 1550-2649',
      supportedYearMin: 1550,
      supportedYearMax: 2649,
    });
  });

  it('422 FastAPI validation body → kind validation with issues', async () => {
    const issues = [
      {
        loc: ['body', 'birth', 'latitude'],
        msg: 'Input should be less than or equal to 90',
        type: 'less_than_equal',
        input: 91,
      },
    ];
    api = installApiFetch({ chart: () => jsonReply({ detail: issues }, 422) });
    const error = await captureError(fetchChart({ birth: MOCK_DEFAULT_BIRTH }));
    expect(error.failure).toEqual({ kind: 'validation', status: 422, issues });
  });

  it('502 with a non-JSON body (proxy/HTML) → kind unknown, flagged backend-unavailable', async () => {
    api = installApiFetch({ ingress: () => emptyReply(502) });
    const error = await captureError(fetchIngress(2026));
    expect(error.failure).toEqual({ kind: 'unknown', status: 502 });
  });

  it('fetch rejection (server down) → kind network', async () => {
    api = installApiFetch({
      capabilities: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const error = await captureError(fetchCapabilities());
    expect(error.failure.kind).toBe('network');
    if (error.failure.kind === 'network') {
      expect(error.failure.message).toBe('Failed to fetch');
    }
  });

  it('200 with an unparseable body → kind unknown', async () => {
    api = installApiFetch({ constellations: () => emptyReply(200) });
    const error = await captureError(fetchConstellations());
    expect(error.failure).toEqual({ kind: 'unknown', status: 200 });
  });
});
