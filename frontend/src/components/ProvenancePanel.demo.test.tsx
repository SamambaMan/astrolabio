import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  MOCK_DEFAULT_BIRTH,
  mockCapabilities,
  mockChart,
  mockConstellations,
  mockIngress,
} from '../api/mocks';
import { ProvenancePanel } from './ProvenancePanel';

// This file exercises the retained demo-data branch of ProvenancePanel by
// mocking the data-source flag to true. In the shipped path the real module
// exports IS_MOCK_DATA = false and App tests assert the notice is absent.
vi.mock('../api/dataSource', () => ({ IS_MOCK_DATA: true }));

const chart = mockChart({ birth: MOCK_DEFAULT_BIRTH });

describe('ProvenancePanel (demo-data branch, IS_MOCK_DATA = true)', () => {
  it('shows the demo-data notice when the flag is on and states the ΔT basis', () => {
    render(
      <ProvenancePanel
        chart={chart}
        capabilities={mockCapabilities()}
        constellations={mockConstellations()}
        ingress={mockIngress(2026)}
      />,
    );
    const notice = screen.getByTestId('demo-notice');
    expect(notice).toHaveTextContent('Demo data');
    expect(notice).toHaveTextContent('milestone 1');
    expect(screen.getByText('ΔT (TT − UT1)')).toBeInTheDocument();
    expect(screen.getByText('69.2 s')).toBeInTheDocument();
    expect(screen.getByText('ecliptic_of_date')).toBeInTheDocument();
    expect(screen.getByText('de440_apparent')).toBeInTheDocument();
  });

  it('shows the unavailable copy (not a stuck spinner) when the constellations reference failed', () => {
    render(
      <ProvenancePanel
        chart={chart}
        capabilities={mockCapabilities()}
        constellations={null}
        constellationsFailed
        ingress={null}
      />,
    );
    expect(
      screen.getByText('Boundary dataset metadata unavailable — the reference request failed.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('renders the no-chart state while still reporting reference metadata', () => {
    render(
      <ProvenancePanel
        chart={null}
        capabilities={mockCapabilities()}
        constellations={mockConstellations()}
        ingress={null}
      />,
    );
    expect(screen.getByText('No chart computed yet.')).toBeInTheDocument();
    expect(screen.getByText('Capabilities document')).toBeInTheDocument();
    expect(screen.getByText('Constellations reference')).toBeInTheDocument();
    expect(screen.queryByText('Ingress table')).not.toBeInTheDocument();
  });
});
