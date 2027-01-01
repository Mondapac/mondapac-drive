import { Temporal } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import { DeliveryDomainError } from './errors';
import {
  ageOn,
  checkVerification,
  requirementFor,
  verificationMissing,
  type VerificationSettings,
  type VerificationSubmission,
} from './verification';

const TODAY = Temporal.PlainDate.from('2027-01-10');

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof DeliveryDomainError) return error.code;
    throw error;
  }
  return undefined;
}

/** A birth date that makes the recipient exactly `years` old today. */
const bornYearsAgo = (years: number) => TODAY.subtract({ years }).toString();

describe('ageOn', () => {
  it('counts whole years, the birthday itself included', () => {
    expect(ageOn(Temporal.PlainDate.from('2009-01-10'), TODAY)).toBe(18);
    expect(ageOn(Temporal.PlainDate.from('2009-01-11'), TODAY)).toBe(17);
    expect(
      ageOn(Temporal.PlainDate.from('2008-02-29'), Temporal.PlainDate.from('2026-02-28')),
    ).toBe(17);
  });
});

describe.each([[AU], [ZZ]])('ID and age check in %s', (marketId) => {
  const settings = markets.get(marketId).verification as VerificationSettings;
  const [ageCategory, ageRule] = Object.entries(settings.categories).find(
    ([, rule]) => rule.minimumAge !== null,
  )!;
  const minimumAge = ageRule.minimumAge!;
  const idOnly = Object.entries(settings.categories).find(
    ([, rule]) => rule.minimumAge === null,
  )![0];

  it('works out the requirement from the categories; refuses an unknown one', () => {
    expect(requirementFor(settings, [ageCategory, idOnly, ageCategory])).toEqual({
      categories: [ageCategory, idOnly].sort(),
      idRequired: true,
      minimumAge,
    });
    expect(requirementFor(settings, [idOnly])).toEqual({
      categories: [idOnly],
      idRequired: true,
      minimumAge: null,
    });
    expect(requirementFor(settings, [])).toBeUndefined();
    expect(requirementFor(settings, undefined)).toBeUndefined();
    expect(requirementFor({ ...settings, mode: 'off' }, [ageCategory])).toBeUndefined();
    expect(codeOf(() => requirementFor(settings, ['no-such-thing']))).toBe(
      'verification.category-unknown',
    );
  });

  const requirement = requirementFor(settings, [ageCategory])!;
  const pass: VerificationSubmission = {
    outcome: 'passed',
    method: 'id-scan',
    documentType: 'driver-licence',
    dateOfBirth: bornYearsAgo(minimumAge),
    documentLast4: 'ab12',
    documentExpiry: '2030-05-01',
  };

  it('passes an adult with a valid ID and keeps only the result', () => {
    const result = checkVerification(
      { ...settings, keepLast4AndExpiry: true },
      requirement,
      pass,
      TODAY,
    );
    expect(result).toEqual({
      outcome: 'passed',
      method: 'id-scan',
      documentType: 'driver-licence',
      ageConfirmed: true,
      documentLast4: 'AB12',
      documentExpiry: '2030-05-01',
      refusalReason: null,
      imageId: null,
    });
    expect(JSON.stringify(result)).not.toContain(pass.dateOfBirth!);
    const lean = checkVerification(
      { ...settings, keepLast4AndExpiry: false },
      requirement,
      pass,
      TODAY,
    );
    expect(lean.documentLast4).toBeNull();
    expect(lean.documentExpiry).toBeNull();
  });

  it('refuses a pass that does not meet the rule', () => {
    const underage = {
      ...pass,
      dateOfBirth: TODAY.subtract({ years: minimumAge }).add({ days: 1 }).toString(),
    };
    expect(codeOf(() => checkVerification(settings, requirement, underage, TODAY))).toBe(
      'verification.underage',
    );
    expect(
      codeOf(() =>
        checkVerification(settings, requirement, { ...pass, documentExpiry: '2027-01-09' }, TODAY),
      ),
    ).toBe('verification.id-expired');
    expect(
      codeOf(() =>
        checkVerification(settings, requirement, { ...pass, dateOfBirth: undefined }, TODAY),
      ),
    ).toBe('verification.birth-date-required');
    expect(
      codeOf(() =>
        checkVerification(settings, requirement, { ...pass, documentType: undefined }, TODAY),
      ),
    ).toBe('verification.document-required');
    expect(
      codeOf(() =>
        checkVerification(settings, requirement, { ...pass, documentExpiry: undefined }, TODAY),
      ),
    ).toBe('verification.expiry-required');
    expect(
      codeOf(() =>
        checkVerification(settings, requirement, { ...pass, dateOfBirth: '2027-02-30' }, TODAY),
      ),
    ).toBe('verification.invalid-date');
    expect(
      codeOf(() =>
        checkVerification(settings, requirement, { ...pass, documentLast4: '12' }, TODAY),
      ),
    ).toBe('verification.invalid-last4');
    expect(
      codeOf(() =>
        checkVerification({ ...settings, methods: ['visual'] }, requirement, pass, TODAY),
      ),
    ).toBe('verification.method-off');
  });

  it('takes an ID photo only where the Market keeps them', () => {
    const withImage = { ...pass, imageId: 'img-1' as never };
    expect(codeOf(() => checkVerification(settings, requirement, withImage, TODAY))).toBe(
      'verification.image-off',
    );
    expect(
      checkVerification({ ...settings, storeIdImages: true }, requirement, withImage, TODAY)
        .imageId,
    ).toBe('img-1');
  });

  it('records a refusal with its reason', () => {
    const refused = checkVerification(
      settings,
      requirement,
      { outcome: 'refused', method: 'visual', refusalReason: 'no-id' },
      TODAY,
    );
    expect(refused).toMatchObject({
      outcome: 'refused',
      refusalReason: 'no-id',
      ageConfirmed: null,
    });
    expect(
      codeOf(() =>
        checkVerification(settings, requirement, { outcome: 'refused', method: 'visual' }, TODAY),
      ),
    ).toBe('verification.reason-required');
  });

  it('holds the hand-over until the attempt has a passed check', () => {
    expect(verificationMissing(requirement, false)?.code).toBe('verification.required');
    expect(verificationMissing(requirement, true)).toBeUndefined();
    expect(verificationMissing(undefined, false)).toBeUndefined();
  });
});
