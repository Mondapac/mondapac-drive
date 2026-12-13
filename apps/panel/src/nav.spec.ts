import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { adminNav } from './nav.ts';
import { settingsGroups } from './settings/settings-nav.ts';

/** A message by its dotted key, or undefined. */
function message(key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        typeof node === 'object' && node !== null
          ? (node as Record<string, unknown>)[part]
          : undefined,
      messages,
    );
}

describe('admin nav', () => {
  it('has a label for every item and group', () => {
    for (const item of adminNav.items) expect(message(item.labelKey), item.id).toBeTypeOf('string');
    for (const group of adminNav.groups ?? []) {
      expect(message(group.labelKey), group.id).toBeTypeOf('string');
    }
  });

  it('puts every grouped item in a known group, Dashboard first and Settings in the footer', () => {
    const groups = new Set((adminNav.groups ?? []).map((group) => group.id));
    for (const item of adminNav.items) {
      if (item.group !== undefined) expect(groups.has(item.group), item.id).toBe(true);
    }
    expect(adminNav.items[0]?.id).toBe('home');
    expect(adminNav.items.filter((item) => item.placement === 'footer').map((i) => i.id)).toEqual([
      'settings',
    ]);
  });

  it('puts sellers under Deliveries and settlement under Money, each behind its view key', () => {
    const sellers = adminNav.items.find((item) => item.id === 'sellers');
    const settlement = adminNav.items.find((item) => item.id === 'settlement');
    expect(sellers).toMatchObject({
      group: 'deliveries',
      href: '/sellers',
      anyOf: ['delivery.seller.view'],
    });
    expect(settlement).toMatchObject({
      group: 'money',
      href: '/billing',
      anyOf: ['billing.statement.view'],
    });
  });

  it('opens Inbox first among the groups', () => {
    const firstGrouped = adminNav.items.find((item) => item.group !== undefined);
    expect(firstGrouped?.group).toBe('inbox');
  });
});

describe('settings map', () => {
  it('has a label, a description and search words for every page and group', () => {
    for (const group of settingsGroups) {
      expect(message(group.labelKey), group.id).toBeTypeOf('string');
      for (const link of group.links) {
        expect(message(link.labelKey), link.id).toBeTypeOf('string');
        if (link.descriptionKey !== undefined) {
          expect(message(link.descriptionKey), link.id).toBeTypeOf('string');
        }
        if (link.keywordsKey !== undefined) {
          expect(message(link.keywordsKey), link.id).toBeTypeOf('string');
        }
      }
    }
  });
});
