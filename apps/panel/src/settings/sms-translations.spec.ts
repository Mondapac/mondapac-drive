import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { cardsOf } from './pages.ts';
import {
  MAX_TRANSLATIONS,
  blankTranslation,
  translationsFrom,
  translationsValue,
} from './sms-translations.ts';
import type { SettingLeaf } from './types.ts';
import { displayOf, valueOf } from './units.ts';

const t = createTranslator({ locale: 'en', messages }) as unknown as (
  key: string,
  values?: Record<string, string>,
) => string;
const leaf = (path: string, kind: SettingLeaf['kind'], value: unknown): SettingLeaf => ({
  path,
  kind,
  value,
  defaultValue: value,
});

const FA = {
  templates: {
    booked: 'ثبت شد {reference} {trackingUrl}',
    on_the_way: 'در راه {trackingUrl}',
    arriving: 'نزدیک است {trackingUrl}',
    delivered: 'تحویل شد {reference}',
    failed: 'تحویل نشد {reference}',
  },
  pinText: 'رمز {pin}',
  optOutText: 'لغو با STOP',
};

describe('recipient texts page (package 81)', () => {
  const leaves = [
    leaf('notifications.sms.templates.booked', 'text', 'Booked'),
    leaf('notifications.sms.templates.on_the_way', 'text', 'On the way'),
    leaf('notifications.sms.templates.arriving', 'text', 'Almost there'),
    leaf('notifications.sms.templates.delivered', 'text', 'Delivered'),
    leaf('notifications.sms.templates.failed', 'text', 'Failed'),
    leaf('notifications.sms.arriving.enabled', 'boolean', false),
    leaf('notifications.sms.arriving.radiusMetres', 'integer', 500),
    leaf('notifications.sms.translations', 'json', {}),
  ];

  it('shows the texts, then the arriving SMS with its switch, distance and text', () => {
    const cards = cardsOf('recipient-texts', leaves);
    expect(cards.map((card) => card.id)).toEqual(['sms', 'sms-arriving']);
    expect(cards[0]!.fields.map((field) => field.path)).toEqual([
      'notifications.sms.templates.booked',
      'notifications.sms.templates.on_the_way',
      'notifications.sms.templates.delivered',
      'notifications.sms.templates.failed',
    ]);
    expect(cards[1]!.fields.map((field) => [field.path, field.unit])).toEqual([
      ['notifications.sms.arriving.enabled', 'toggle'],
      ['notifications.sms.arriving.radiusMetres', 'metres'],
      ['notifications.sms.templates.arriving', 'text'],
    ]);
    for (const card of cards) expect(t(card.titleKey)).not.toContain('settings.');
    for (const field of cards[1]!.fields) {
      expect(t(field.labelKey)).not.toContain('settings.');
      expect(t(field.helpKey!)).not.toContain('settings.');
    }
    expect(t('settings.unit.metres')).toBe('m');
  });

  it('takes the distance as whole metres', () => {
    expect(displayOf('metres', 500, 'AUD')).toBe('500');
    expect(valueOf('metres', '750', 'AUD')).toBe(750);
    expect(valueOf('metres', '7.5', 'AUD')).toBeNull();
    expect(valueOf('metres', 'far', 'AUD')).toBeNull();
  });

  it('turns the translations into rows and back, unchanged', () => {
    const rows = translationsFrom({ fa: FA, 'pt-BR': { ...FA, optOutText: 'SAIR' } });
    expect(rows.map((row) => row.language)).toEqual(['fa', 'pt-BR']);
    expect(translationsValue(rows)).toEqual({ fa: FA, 'pt-BR': { ...FA, optOutText: 'SAIR' } });
    expect(translationsFrom(undefined)).toEqual([]);
    expect(translationsFrom(null)).toEqual([]);
    expect(translationsFrom(['fa'])).toEqual([]);
    expect(translationsValue([])).toEqual({});
  });

  it('refuses a language that is not a tag, a language twice, and an empty text', () => {
    const [fa] = translationsFrom({ fa: FA });
    expect(translationsValue([{ ...fa!, language: 'farsi' }])).toBeUndefined();
    expect(translationsValue([{ ...fa!, language: 'fa_IR' }])).toBeUndefined();
    expect(translationsValue([fa!, { ...fa!, language: 'FA' }])).toBeUndefined();
    expect(
      translationsValue([{ ...fa!, templates: { ...fa!.templates, arriving: ' ' } }]),
    ).toBeUndefined();
    expect(translationsValue([{ ...fa!, pinText: '' }])).toBeUndefined();
    expect(translationsValue([blankTranslation()])).toBeUndefined();
    expect(
      translationsValue(
        Array.from({ length: MAX_TRANSLATIONS + 1 }, (_, i) => ({
          ...fa!,
          language: `a${String.fromCharCode(97 + i)}`,
        })),
      ),
    ).toBeUndefined();
  });

  it('takes the running-late text as optional', () => {
    const [old] = translationsFrom({ fa: FA });
    expect(old!.templates.delayed).toBe('');
    expect(translationsValue([old!])).toEqual({ fa: FA });
    const delayed = 'دیر می‌رسد {newTime}';
    const value = translationsValue([{ ...old!, templates: { ...old!.templates, delayed } }]);
    expect(value?.['fa']?.templates.delayed).toBe(delayed);
    expect(translationsFrom(value)[0]!.templates.delayed).toBe(delayed);
  });

  it('has every message the editor shows', () => {
    for (const key of [
      'title',
      'help',
      'none',
      'language',
      'language-help',
      'pin-text',
      'opt-out-text',
      'delayed-optional',
      'remove',
      'add',
      'error',
    ]) {
      expect(t(`settings.sms-translations.${key}`)).not.toContain('settings.');
    }
    expect(t('settings.sms-translations.remove-name', { language: 'fa' })).toBe(
      'Remove language fa',
    );
  });
});
