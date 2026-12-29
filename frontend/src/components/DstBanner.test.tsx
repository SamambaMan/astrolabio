import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ResolvedBirth } from '../api/types';
import { DstBanner } from './DstBanner';

function resolved(overrides: Partial<ResolvedBirth>): ResolvedBirth {
  return {
    datetime_local: '2026-11-01T01:30:00',
    tz: 'America/New_York',
    utc_offset_seconds: -14400,
    utc_datetime: '2026-11-01T05:30:00Z',
    latitude: 40.7128,
    longitude: -74.006,
    altitude_m: 0,
    ambiguous: false,
    nonexistent: false,
    ...overrides,
  };
}

describe('DstBanner (SPEC Q7)', () => {
  it('renders nothing for an ordinary unambiguous time', () => {
    const { container } = render(
      <DstBanner birth={resolved({})} preference="earlier" busy={false} onOverride={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('explains the DST fall-back fold and offers the later-offset override', () => {
    const onOverride = vi.fn();
    render(
      <DstBanner
        birth={resolved({ ambiguous: true })}
        preference="earlier"
        busy={false}
        onOverride={onOverride}
      />,
    );
    const banner = screen.getByTestId('dst-banner');
    expect(banner).toHaveTextContent('Ambiguous local time (DST fall-back)');
    expect(banner).toHaveTextContent(/occurs twice in America\/New_York/);
    expect(banner).toHaveTextContent(/earlier offset \(UTC−04:00\)/);
    expect(banner).toHaveTextContent('5:30:00');
    fireEvent.click(screen.getByRole('button', { name: 'Use the later offset' }));
    expect(onOverride).toHaveBeenCalledTimes(1);
  });

  it('explains the DST spring-forward gap and flips the override direction once later is applied', () => {
    render(
      <DstBanner
        birth={resolved({
          datetime_local: '2026-03-08T02:30:00',
          utc_offset_seconds: -18000,
          utc_datetime: '2026-03-08T07:30:00Z',
          nonexistent: true,
        })}
        preference="later"
        busy={false}
        onOverride={vi.fn()}
      />,
    );
    const banner = screen.getByTestId('dst-banner');
    expect(banner).toHaveTextContent('Nonexistent local time (DST spring-forward)');
    expect(banner).toHaveTextContent(/does not exist in America\/New_York/);
    expect(banner).toHaveTextContent(/later offset \(UTC−05:00\)/);
    expect(screen.getByRole('button', { name: 'Use the earlier offset' })).toBeInTheDocument();
  });

  it('disables the override while a recomputation is in flight', () => {
    render(
      <DstBanner
        birth={resolved({ ambiguous: true })}
        preference="earlier"
        busy
        onOverride={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Use the later offset' })).toBeDisabled();
  });
});
