import { createDeliveryBody } from './delivery.schemas';

// The booking body's recipient language (package 81): an optional BCP 47 tag on the drop-off,
// stored in canonical case; anything else is a 400 before the booking runs.

const stop = {
  address: '1 Example Street',
  postcode: '4000',
  point: { lat: -27.47, lng: 153.02 },
  contactName: 'Recipient',
  contactPhone: '+61400111222',
};

const booking = (dropoff: Record<string, unknown> = {}, pickup: Record<string, unknown> = {}) => ({
  externalReference: 'ORD-1',
  pickup: { ...stop, ...pickup },
  dropoff: { ...stop, ...dropoff },
  parcel: { weightGrams: 1000, volumeLitres: 5, temperature: 'ambient' },
  mode: 'on_demand',
});

describe('the booking body', () => {
  it('books without a language, as before', () => {
    const parsed = createDeliveryBody.safeParse(booking());
    expect(parsed.success).toBe(true);
    expect(parsed.data?.dropoff).not.toHaveProperty('language');
  });

  it.each([
    ['fa', 'fa'],
    ['FA-ir', 'fa-IR'],
    ['pt-BR', 'pt-BR'],
    ['zh-hant', 'zh-Hant'],
  ])('takes the drop-off language %s as %s', (language, tag) => {
    const parsed = createDeliveryBody.safeParse(booking({ language }));
    expect(parsed.success).toBe(true);
    expect(parsed.data?.dropoff.language).toBe(tag);
  });

  it.each(['english', 'en_US', 'en-US-u-ca-gregory', '', 'x'.repeat(13), 42, null])(
    'refuses the drop-off language %j',
    (language) => {
      expect(createDeliveryBody.safeParse(booking({ language })).success).toBe(false);
    },
  );

  it('refuses a language on the pickup: it is the recipient’s', () => {
    expect(createDeliveryBody.safeParse(booking({}, { language: 'fa' })).success).toBe(false);
  });
});
