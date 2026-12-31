import { describe, expect, it, vi } from 'vitest';
import { createTranslator } from 'next-intl';
import messages from '../../../messages/en.json';
import { relay } from '../../server/bff.ts';
import type { PanelConfig } from '../../server/config.ts';
import { cardsOf, isSettingPage } from '../../settings/pages.ts';
import type { SettingLeaf } from '../../settings/types.ts';
import { etaMinutes, latenessOf, preselected, type RescueOptions } from './model.ts';

const ID = '0190a000-0000-7000-8000-000000000001';

describe('delay watch model', () => {
  it('words the difference to the due time', () => {
    expect(latenessOf(12)).toEqual({ key: 'late', minutes: 12 });
    expect(latenessOf(-4)).toEqual({ key: 'spare', minutes: 4 });
    expect(latenessOf(0)).toEqual({ key: 'on-time' });
    expect(latenessOf(null)).toEqual({ key: 'no-estimate' });
    expect(etaMinutes(10)).toBe(1);
    expect(etaMinutes(600)).toBe(10);
  });

  it('preselects the suggestion only when it is among the candidates', () => {
    const options = {
      candidates: [{ courierId: 'a' }],
      suggestedCourierId: 'a',
    } as unknown as RescueOptions;
    expect(preselected(options)).toBe('a');
    expect(preselected({ ...options, suggestedCourierId: 'gone' })).toBeNull();
    expect(preselected({ ...options, suggestedCourierId: null })).toBeNull();
  });
});

describe('eta-watch settings page', () => {
  const paths = [
    'state',
    'intervalSeconds',
    'atRiskMinutes',
    'atRiskPercent',
    'coldAtRiskMinutes',
    'lateGraceMinutes',
    'unassignedAssumeMinutes',
    'maxDeliveries',
    'etaSource',
    'notify.recipient',
    'notify.merchant',
    'notify.minDelayMinutes',
    'autoRescue.state',
    'autoRescue.minGainMinutes',
    'autoRescue.maxPerDelivery',
    'autoRescue.employeesOnly',
    'aiExplanation',
  ].map((path) => `dispatch.etaWatch.${path}`);
  const leaves = paths.map((path) => ({ path }) as SettingLeaf);

  it('shows every leaf once, grouped, with a label and help', () => {
    expect(isSettingPage('eta-watch')).toBe(true);
    const cards = cardsOf('eta-watch', leaves);
    expect(cards.map((card) => card.id)).toEqual([
      'eta-watch',
      'eta-watch-who',
      'eta-watch-rescue',
    ]);
    const fields = cards.flatMap((card) => card.fields);
    expect(fields.map((field) => field.path).sort()).toEqual([...paths].sort());
    const at = (key: string) =>
      key
        .split('.')
        .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], messages);
    for (const field of fields) {
      expect(at(field.labelKey)).toEqual(expect.any(String));
      expect(at(field.helpKey as string)).toEqual(expect.any(String));
      for (const choice of field.choices ?? []) {
        const id = field.labelKey.slice('settings.field.'.length);
        expect(at(`settings.choice.${id}.${choice}`)).toEqual(expect.any(String));
      }
    }
  });
});

describe('relay: delay watch and rescue', () => {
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
  const send = async (method: string, path: string, site = 'same-origin') => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const request = new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers: {
        host: 'admin.localhost:3002',
        origin: 'http://admin.localhost:3002',
        'sec-fetch-site': site,
      },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
    return (await relay(config, request, path.split('/'), fetchImpl)).status;
  };

  it('relays the three routes and refuses other shapes', async () => {
    expect(await send('GET', 'dispatch/admin/eta-watch')).toBe(200);
    expect(await send('GET', `dispatch/admin/deliveries/${ID}/rescue-options`)).toBe(200);
    expect(await send('POST', `dispatch/admin/deliveries/${ID}/rescue`)).toBe(200);
    expect(await send('POST', `dispatch/admin/deliveries/${ID}/rescue`, 'cross-site')).toBe(403);
    expect(await send('POST', 'dispatch/admin/deliveries/not-a-uuid/rescue')).toBe(404);
    expect(await send('POST', 'dispatch/admin/eta-watch')).toBe(404);
  });
});

describe('running-late SMS help', () => {
  it('shows the placeholders in braces', () => {
    const t = createTranslator({ locale: 'en', messages });
    expect(t('settings.help.sms-delayed')).toContain('{reference}, {trackingUrl} and {newTime}');
  });
});
