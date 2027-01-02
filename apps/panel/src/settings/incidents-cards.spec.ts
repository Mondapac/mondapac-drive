import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { cardsOf } from './pages.ts';
import type { SettingLeaf } from './types.ts';

// Settings > Incidents (package 92): the leaves the API lists become cards the generic form
// edits: who may report, the money limits, then one card per type with its switch and due time.
const TYPES = ['damaged', 'late', 'safety'];
const leaves: SettingLeaf[] = [
  ...TYPES.flatMap((type) => [
    {
      path: `incidents.types.${type}.enabled`,
      kind: 'boolean' as const,
      value: true,
      defaultValue: true,
    },
    {
      path: `incidents.types.${type}.slaHours`,
      kind: 'integer' as const,
      value: 24,
      defaultValue: 24,
    },
  ]),
  ...['courier', 'merchant', 'tracking'].map((source) => ({
    path: `incidents.sources.${source}`,
    kind: 'boolean' as const,
    value: true,
    defaultValue: true,
  })),
  ...[
    'incidents.credit.maxAmount',
    'incidents.credit.approvalThreshold',
    'incidents.courierAdjustment.maxAmount',
  ].map((path) => ({ path, kind: 'integer' as const, value: 1000, defaultValue: 1000 })),
];

describe('Settings > Incidents', () => {
  const t = createTranslator({ locale: 'en-AU', messages }) as unknown as {
    (key: string): string;
    has: (key: string) => boolean;
  };

  it('lays out sources, money and one card per type', () => {
    const cards = cardsOf('incidents', leaves);
    expect(cards.map((card) => card.id)).toEqual([
      'incident-sources',
      'incident-money',
      'incident-type-damaged',
      'incident-type-late',
      'incident-type-safety',
    ]);
    expect(cards[1]!.fields.map((field) => field.unit)).toEqual(['money', 'money', 'money']);
    expect(cards[2]!.fields.map((field) => field.unit)).toEqual(['toggle', 'hours']);
  });

  it('names every card and field', () => {
    for (const card of cardsOf('incidents', leaves)) {
      expect(t.has(card.titleKey), card.titleKey).toBe(true);
      for (const field of card.fields) {
        expect(t.has(field.labelKey), field.labelKey).toBe(true);
        expect(t.has(field.helpKey!), field.helpKey).toBe(true);
      }
    }
    expect(t.has('settings.unit.hours')).toBe(true);
  });
});
