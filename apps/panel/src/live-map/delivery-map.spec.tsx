// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MapRoute } from './map-canvas.tsx';

// MapLibre needs WebGL; the canvas is replaced by the lines it would draw.
vi.mock('./map-canvas.tsx', () => ({
  MapCanvas: (props: { routes?: readonly MapRoute[] }) => (
    <p data-testid="canvas">{(props.routes ?? []).map((r) => r.points.length).join(',')}</p>
  ),
}));

import { DeliveryMap } from './delivery-map.tsx';
import { lineOf, type MapDelivery } from './model.ts';

const A = { lat: -27.47, lng: 153.02 };
const B = { lat: -27.48, lng: 153.03 };
const delivery: MapDelivery = {
  id: 'd-1',
  reference: 'ORD-1',
  status: 'ASSIGNED',
  temperature: 'ambient',
  courierId: null,
  pickup: A,
  dropoff: B,
  exception: null,
};

function show(line: Parameters<typeof DeliveryMap>[0]['line']) {
  render(
    <DeliveryMap
      baseMap={{ kind: 'style', url: 'https://tiles.example/style.json' }}
      delivery={delivery}
      trail={[]}
      label="Map"
      line={line}
      straightNote="Straight line (road routing unavailable)."
    />,
  );
}

afterEach(cleanup);

describe('DeliveryMap line (package 81)', () => {
  it('draws the road line from pickup to drop-off without a note', () => {
    show({ source: 'road', points: [A, { lat: -27.475, lng: 153.025 }, B] });
    expect(screen.getByTestId('canvas').textContent).toBe('3');
    expect(screen.queryByText(/road routing unavailable/)).toBeNull();
  });

  it('draws a straight line with the note', () => {
    show({ source: 'straight', points: [A, B] });
    expect(screen.getByTestId('canvas').textContent).toBe('2');
    expect(screen.getByText(/road routing unavailable/)).toBeTruthy();
  });

  it('draws no line without one', () => {
    show(null);
    expect(screen.getByTestId('canvas').textContent).toBe('');
  });
});

describe('lineOf', () => {
  it('reads an answer, rounding points to 4 decimals', () => {
    expect(lineOf({ source: 'road', points: [{ lat: -27.469812, lng: 153.025123 }] })).toEqual({
      source: 'road',
      points: [{ lat: -27.4698, lng: 153.0251 }],
    });
  });

  it.each([
    null,
    { source: 'google', points: [] },
    { source: 'road', points: 'x' },
    { source: 'road', points: [{ lat: 95, lng: 0 }] },
    { source: 'road', points: [{ lat: '1', lng: 0 }] },
  ])('refuses %j', (body) => {
    expect(lineOf(body)).toBeNull();
  });
});
