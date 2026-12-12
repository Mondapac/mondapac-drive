import { describe, expect, it, vi } from 'vitest';

const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
);
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('not-found');
  }),
);
vi.mock('next/navigation', () => ({ redirect, notFound }));

import FleetPage from './page.tsx';
import FleetCourierPage from './couriers/[courierId]/page.tsx';

const ID = '0190a000-0000-7000-8000-000000000009';

describe('old fleet pages', () => {
  it('sends /fleet to the roster, mapping the tab', async () => {
    await expect(FleetPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'redirect:/couriers?tab=applicants',
    );
    await expect(
      FleetPage({ searchParams: Promise.resolve({ show: 'expiring' }) }),
    ).rejects.toThrow('redirect:/couriers?tab=documents');
  });

  it('sends a fleet courier to the courier profile, and a bad id to not found', async () => {
    await expect(FleetCourierPage({ params: Promise.resolve({ courierId: ID }) })).rejects.toThrow(
      `redirect:/couriers/${ID}`,
    );
    await expect(
      FleetCourierPage({ params: Promise.resolve({ courierId: 'nope' }) }),
    ).rejects.toThrow('not-found');
  });
});
