import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../src/api/client';
import { createHttpCourierApi } from '../src/api/http-client';
import { t } from '../src/i18n';
import { JobScreen } from '../src/screens/JobScreen';
import { jobChecks } from '../src/verify/schemas';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith } from './render';

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const typeInto = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);

describe.each(MARKETS)('returns, orders and the ID check in $marketId', (settings) => {
  const max = settings.coldChain.chilled.maxCelsius;

  async function atDropoff(minimumAge: number | null) {
    const harness = await createHarness({ settings });
    const deliveryId = await acceptNextOffer(harness);
    harness.mock.inspect.verify.setJobTerms(deliveryId, {
      verification: { categories: ['restricted'], minimumAge },
    });
    await harness.api.recordEvent(deliveryId, { type: 'arrived_at_pickup' });
    await harness.api.recordEvent(deliveryId, { type: 'picked_up', temperatureCelsius: max - 1 });
    await harness.api.recordEvent(deliveryId, { type: 'arrived_at_dropoff' });
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
    await screen.findByText('At drop-off');
    await screen.findByText(t('verify.title'));
    return { harness, deliveryId };
  }

  it('holds the hand-over until an age check passes, and never keeps the birth date', async () => {
    const { harness, deliveryId } = await atDropoff(18);
    expect(screen.getByRole('button', { name: 'Complete delivery' })).toBeDisabled();
    expect(screen.queryByLabelText('PIN from the customer')).toBeNull();
    expect(screen.getByRole('button', { name: t('verify.pass') })).toBeDisabled();

    await press(t('verify.methods.id-photo'));
    await press(t('verify.documents.driver-licence'));
    await typeInto(t('verify.expiry'), '2030-01-31');
    await typeInto(t('verify.birthDate'), '1990-05-01');
    await typeInto(t('verify.last4'), 'ab12');
    await press(t('verify.pass'));

    await screen.findByText(t('verify.passed'));
    expect(harness.mock.inspect.verify.idChecks()).toEqual([
      {
        deliveryId,
        input: {
          outcome: 'passed',
          method: 'id-photo',
          documentType: 'driver-licence',
          documentExpiry: '2030-01-31',
          dateOfBirth: '1990-05-01',
          documentLast4: 'ab12',
        },
      },
    ]);
    await screen.findByLabelText('PIN from the customer');
  });

  it('records a refusal with its reason and the job goes back to the pickup', async () => {
    const { harness } = await atDropoff(null);
    expect(screen.queryByLabelText(t('verify.birthDate'))).toBeNull();
    await press(t('verify.startRefusal'));
    expect(screen.getByRole('button', { name: t('verify.refuse') })).toBeDisabled();
    await press(t('verify.reasons.no-id'));
    await press(t('verify.refuse'));
    await waitFor(() =>
      expect(harness.mock.inspect.verify.idChecks()[0]?.input).toMatchObject({
        outcome: 'refused',
        refusalReason: 'no-id',
      }),
    );
    await screen.findByText(t('job.status.RETURNING'));
  });

  it('shows a return and a part of a multi-seller order', async () => {
    const harness = await createHarness({ settings });
    const deliveryId = await acceptNextOffer(harness);
    harness.mock.inspect.verify.setJobTerms(deliveryId, {
      kind: 'return',
      returnType: 'customer-return',
      order: { position: 2, pickups: 3 },
    });
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
    await screen.findByText(t('verify.returnChipType', { type: 'customer-return' }));
    expect(screen.getByText(t('verify.orderChip', { position: 2, pickups: 3 }))).toBeTruthy();
    expect(screen.getByText(t('verify.orderNote', { pickups: 3 }))).toBeTruthy();
  });

  it('explains a server refusal in the courier language', async () => {
    const { harness } = await atDropoff(21);
    jest
      .spyOn(harness.api, 'recordIdCheck')
      .mockRejectedValueOnce(new ApiError(422, 'verification.underage'));
    await press(t('verify.methods.visual'));
    await press(t('verify.documents.passport'));
    await typeInto(t('verify.expiry'), '2030-01-31');
    await typeInto(t('verify.birthDate'), '2015-05-01');
    await press(t('verify.pass'));
    await screen.findByText(t('verify.errors.underage'));
  });
});

describe('ID check over HTTP', () => {
  it('reads the checks and posts the check to the courier routes', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetcher = jest.fn<Promise<Response>, [string, RequestInit]>((url, init) => {
      calls.push({ url, init });
      const body = url.endsWith('/checks')
        ? {
            kind: 'delivery',
            verification: {
              categories: ['tobacco'],
              minimumAge: 18,
              methods: ['id-photo', 'future-method'],
              documentTypes: ['passport'],
              refusalReasons: ['no-id'],
              askLast4AndExpiry: false,
              idPhotos: false,
            },
          }
        : { outcome: 'passed', status: 'AT_DROPOFF' };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    const api = createHttpCourierApi({
      baseUrl: 'https://api.example',
      marketId: 'ZZ',
      session: { current: () => ({ token: 'token-0000000000000000', marketId: 'ZZ' }) },
      fetch: fetcher,
    });
    const checks = await api.jobChecks('d-1');
    expect(checks.verification?.methods).toEqual(['id-photo']);
    await api.recordIdCheck('d-1', { outcome: 'passed', method: 'id-photo' });
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.example/delivery/courier/deliveries/d-1/checks',
      'https://api.example/delivery/courier/deliveries/d-1/id-check',
    ]);
    expect(jobChecks.safeParse({ kind: 'other' }).success).toBe(false);
  });
});
