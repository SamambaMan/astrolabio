import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeocodeSearch } from './GeocodeSearch';

const META = {
  frame: 'ecliptic_of_date',
  delta_t: 69.2,
  ephemeris_mode: 'de440_apparent',
  computed_at: '2026-12-29T14:03:22Z',
};

function stubResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('GeocodeSearch (live typed client, GET /api/geocode)', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('searches, lists results, and fills coordinates on pick', async () => {
    fetchMock.mockResolvedValueOnce(
      stubResponse({
        results: [
          {
            formatted_address: 'Av. Paulista, São Paulo - SP, Brazil',
            latitude: -23.5614,
            longitude: -46.6559,
            place_id: 'place-1',
            types: ['street_address'],
          },
        ],
        meta: META,
      }),
    );
    const onPick = vi.fn();
    render(<GeocodeSearch onPick={onPick} />);

    const input = screen.getByLabelText('Address search (optional)');
    fireEvent.change(input, { target: { value: 'Av. Paulista, Sao Paulo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(screen.getByRole('button', { name: 'Searching…' })).toBeDisabled();
    const option = await screen.findByRole('button', { name: /Av\. Paulista, São Paulo/ });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      '/api/geocode?address=Av.+Paulista%2C+Sao+Paulo&language=en',
    );

    fireEvent.click(option);
    expect(onPick).toHaveBeenCalledWith(-23.5614, -46.6559);
    expect(screen.getByText(/Coordinates filled from: Av\. Paulista/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Geocoder results' })).not.toBeInTheDocument();
  });

  it('ignores time_zone in the picked result and forwards only coordinates (SPEC §7.11 v3)', async () => {
    fetchMock.mockResolvedValueOnce(
      stubResponse({
        results: [
          {
            formatted_address: 'Av. Paulista, São Paulo - SP, Brazil',
            latitude: -23.5614,
            longitude: -46.6559,
            place_id: 'place-1',
            types: ['street_address'],
            time_zone: 'America/Sao_Paulo',
          },
        ],
        meta: META,
      }),
    );
    const onPick = vi.fn();
    render(<GeocodeSearch onPick={onPick} />);

    fireEvent.change(screen.getByLabelText('Address search (optional)'), {
      target: { value: 'Av. Paulista' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const option = await screen.findByRole('button', { name: /Av\. Paulista/ });
    fireEvent.click(option);
    expect(onPick).toHaveBeenCalledWith(-23.5614, -46.6559);
    expect(onPick).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );

    fetchMock.mockResolvedValueOnce(
      stubResponse({
        results: [
          {
            formatted_address: 'Pacific Ocean',
            latitude: 0,
            longitude: -140,
            place_id: 'place-2',
            types: ['natural_feature'],
            time_zone: null,
          },
        ],
        meta: META,
      }),
    );
    fireEvent.change(screen.getByLabelText('Address search (optional)'), {
      target: { value: 'Pacific Ocean' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const ocean = await screen.findByRole('button', { name: /Pacific Ocean/ });
    fireEvent.click(ocean);
    expect(onPick).toHaveBeenLastCalledWith(0, -140);
  });

  it('treats an empty results array as a no-match state (manual entry still possible)', async () => {
    fetchMock.mockResolvedValueOnce(stubResponse({ results: [], meta: META }));
    const onPick = vi.fn();
    render(<GeocodeSearch onPick={onPick} />);

    fireEvent.change(screen.getByLabelText('Address search (optional)'), {
      target: { value: 'Rua Inexistente 123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(
      await screen.findByText('No matches. Enter latitude and longitude manually.'),
    ).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('falls back to manual entry with a clear message on 502 upstream_unavailable', async () => {
    fetchMock.mockResolvedValueOnce(
      stubResponse({ code: 'upstream_unavailable', detail: 'geocoder unavailable' }, 502),
    );
    render(<GeocodeSearch onPick={vi.fn()} />);

    const input = screen.getByLabelText('Address search (optional)');
    fireEvent.change(input, { target: { value: 'Rua X' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Address search is unavailable right now. Enter latitude and longitude manually.',
    );
    // The message must never surface the raw server detail
    expect(screen.queryByText(/geocoder unavailable/)).not.toBeInTheDocument();
  });

  it('shows a generic search error on network failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<GeocodeSearch onPick={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Address search (optional)'), {
      target: { value: 'Rua Y' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Address search failed. Enter latitude and longitude manually.',
    );
  });

  it('does not call the geocoder for an empty query', () => {
    render(<GeocodeSearch onPick={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Search' });
    expect(button).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText('Address search (optional)'), { key: 'Enter' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
