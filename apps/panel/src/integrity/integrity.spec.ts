import { createTranslator } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { adminNav } from '../nav.ts';
import { relay } from '../server/bff.ts';
import type { PanelConfig } from '../server/config.ts';
import { settingsLink } from '../settings/settings-nav.ts';
import { decisionSteps } from './decide-case.tsx';
import { DECISIONS, SIGNAL_KINDS, evidenceRows, signalLabelKey, tabOf } from './types.ts';

const CASE = '0194a0b0-0000-7000-8000-000000000001';
const FLEET = '0194a0b0-0000-7000-8000-000000000002';

describe('integrity review (handoff 99)', () => {
  const t = createTranslator({ locale: 'en-AU', messages }) as unknown as {
    (key: string, values?: Record<string, unknown>): string;
    has: (key: string) => boolean;
  };

  it('names every signal, decision and evidence field in words', () => {
    for (const kind of SIGNAL_KINDS) expect(t.has(signalLabelKey(kind)), kind).toBe(true);
    expect(signalLabelKey('made-up')).toBe('integrity.signal.other');
    expect(t.has('integrity.signal.other')).toBe(true);
    for (const decision of DECISIONS) {
      expect(t.has(`integrity.decision.${decision}`)).toBe(true);
      expect(t.has(`integrity.decision-long.${decision}`)).toBe(true);
    }
  });

  it('reads the tab from the query, else the open queue', () => {
    expect(tabOf('decided')).toBe('decided');
    expect(tabOf('tuning')).toBe('tuning');
    expect(tabOf(['decided'])).toBe('open');
    expect(tabOf('<script>')).toBe('open');
    expect(tabOf(undefined)).toBe('open');
  });

  it('shows only short names and plain values of evidence', () => {
    expect(
      evidenceRows({
        kmh: 212.456,
        limitKmh: 160,
        hint: 'root-or-jailbreak',
        'bad key': 1,
        nested: { a: 1 },
        long: 'x'.repeat(81),
        flag: true,
      }),
    ).toEqual([
      { key: 'flag', value: 'yes' },
      { key: 'hint', value: 'root-or-jailbreak' },
      { key: 'kmh', value: '212.46' },
      { key: 'limitKmh', value: '160' },
    ]);
  });

  it('closes a case with a reason, suspending first and messaging after a warning', () => {
    const base = { caseId: CASE, fleetId: FLEET, reason: '  seen on map ', suspensionReason: '' };
    expect(decisionSteps({ ...base, decision: 'dismiss', messageCourier: true })).toEqual([
      {
        path: `integrity/admin/cases/${CASE}/decision`,
        body: { decision: 'dismiss', reason: 'seen on map' },
      },
    ]);
    expect(
      decisionSteps({
        ...base,
        decision: 'suspend',
        suspensionReason: 'conduct',
        messageCourier: false,
      })?.map((step) => step.path),
    ).toEqual([`fleet/admin/couriers/${FLEET}/suspend`, `integrity/admin/cases/${CASE}/decision`]);
    expect(decisionSteps({ ...base, decision: 'suspend', messageCourier: false })).toBeNull();
    expect(
      decisionSteps({ ...base, decision: 'warn', messageCourier: true })?.map((step) => step.path),
    ).toEqual([`integrity/admin/cases/${CASE}/decision`, `fleet/admin/couriers/${FLEET}/messages`]);
    expect(
      decisionSteps({ ...base, decision: 'warn', messageCourier: false })?.map((step) => step.path),
    ).toEqual([`integrity/admin/cases/${CASE}/decision`]);
    expect(
      decisionSteps({ ...base, reason: ' a ', decision: 'warn', messageCourier: false }),
    ).toBeNull();
    expect(
      decisionSteps({ ...base, reason: 'x'.repeat(501), decision: 'warn', messageCourier: false }),
    ).toBeNull();
  });

  it('opens the page from the nav and its settings from the settings map', () => {
    const item = adminNav.items.find((entry) => entry.id === 'integrity');
    expect(item?.href).toBe('/integrity');
    expect(item?.anyOf).toEqual(['integrity.case.view']);
    expect(t.has('nav.integrity')).toBe(true);
    expect(settingsLink('integrity')?.link.href).toBe('/settings/integrity');
  });

  it('relays only the decision call to the API, same-origin', async () => {
    const config: PanelConfig = {
      apiBaseUrl: 'http://api.test',
      hosts: [
        { origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'ZZ' },
      ],
      passwordMinLength: 15,
      passwordMaxLength: 128,
      marketName: 'Zedland',
      locale: 'en',
      supportEmail: 'support@example.com',
      clientAddressKey: null,
      timeZone: 'Pacific/Auckland',
    };
    const headers = {
      host: 'admin.localhost:3002',
      origin: 'http://admin.localhost:3002',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    };
    const status = async (path: string) => {
      const fetchImpl = vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response('{}', { status: 200 })),
      );
      const request = new Request(`http://admin.localhost:3002/api/${path}`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      return (await relay(config, request, path.split('/'), fetchImpl)).status;
    };
    expect(await status(`integrity/admin/cases/${CASE}/decision`)).toBe(200);
    expect(await status('integrity/admin/cases/not-a-uuid/decision')).not.toBe(200);
    expect(await status('integrity/courier/device')).not.toBe(200);
  });
});
