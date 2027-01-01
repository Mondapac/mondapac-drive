import { safetySchema } from './safety-config';

// The night outside-light reminder goes to every recipient's SMS at night: words only, so no
// setting can turn it into a phishing link or a call-back number (package 91, review M3).
describe('safety settings: the night reminder text', () => {
  const text = (value: string) => safetySchema.safeParse({ nightDrop: { text: value } }).success;

  it.each([
    'Please turn on an outside light for your courier.',
    'Bitte schalte das Licht ein, danke!',
    'لطفاً چراغ بیرون را روشن کنید.',
  ])('accepts %s', (value) => {
    expect(text(value)).toBe(true);
  });

  it.each([
    'Pay at bit.ly/x',
    'Visit evil.com now',
    'Call 0400 123 456',
    'Call 1800-555-012',
    'Mail help@example',
    'Light on \u202Eplease',
    'https://x',
  ])('refuses %s', (value) => {
    expect(text(value)).toBe(false);
  });
});
