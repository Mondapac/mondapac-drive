import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../src/api/client';
import { createHttpCourierApi } from '../src/api/http-client';
import type { CourierSession } from '../src/api/schemas';
import { DeliveryPayScreen } from '../src/earnings/DeliveryPayScreen';
import { StatementsScreen } from '../src/earnings/StatementsScreen';
import { EarningsScreen } from '../src/screens/EarningsScreen';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith, type Harness } from './render';

// Handoff 97: cash out now, statements and a delivery's pay, on AU and the synthetic ZZ.

const session: CourierSession = { token: 'token-0123456789abcdef', marketId: 'ZZ' };

function http(body: unknown, status = 200, raw = false) {
  const fetch = jest.fn<Promise<Response>, [string, RequestInit]>(() =>
    Promise.resolve(new Response(raw ? (body as string) : JSON.stringify(body), { status })),
  );
  const api = createHttpCourierApi({
    baseUrl: 'https://api.example.test/',
    session: { current: () => session },
    marketId: 'ZZ',
    fetch,
  });
  return { api, fetch };
}

const yen = (amount: number) => ({ amount: String(amount), currency: 'JPY' });

describe('payouts HTTP routes of handoff 97', () => {
  it('posts a cash-out with its amount and tap key, and parses the answer', async () => {
    const payout = {
      id: 'p-1',
      gross: yen(1000),
      fee: yen(30),
      net: yen(970),
      status: 'paid',
      requestedAt: '2036-03-05T01:00:00Z',
      updatedAt: '2036-03-05T01:00:01Z',
    };
    const { api, fetch } = http({ recorded: true, payout });
    const answer = await api.requestInstant(yen(1000), 'cash-key-0001');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.example.test/payouts/courier/me/instant');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ amount: yen(1000), key: 'cash-key-0001' });
    expect(answer.payout.net.amount).toBe('970');
  });

  it('asks for a statement as JSON or CSV, and a delivery pay with an encoded id', async () => {
    const { api, fetch } = http('line,amount\r\n', 200, true);
    await expect(api.statementCsv('year')).resolves.toBe('line,amount\r\n');
    expect(fetch.mock.calls[0]![0]).toBe(
      'https://api.example.test/payouts/courier/me/statements?period=year&format=csv',
    );
    const failing = http({ code: 'payouts.delivery-not-found' }, 404);
    await expect(failing.api.deliveryPay('d-1')).rejects.toEqual(
      new ApiError(404, 'payouts.delivery-not-found'),
    );
    expect(failing.fetch.mock.calls[0]![0]).toBe(
      'https://api.example.test/payouts/courier/me/deliveries/d-1/pay',
    );
    await expect(failing.api.deliveryPay('a/b')).rejects.toEqual(new ApiError(400, 'id.invalid'));
  });

  it('refuses a statement answer with a float amount', async () => {
    const { api } = http({ period: { kind: 'week' }, totals: { gross: yen(1.5) } });
    await expect(api.statement('week')).rejects.toEqual(new ApiError(200, 'response.invalid'));
  });
});

async function deliverOne(harness: Harness): Promise<string> {
  const deliveryId = await acceptNextOffer(harness);
  await harness.api.recordEvent(deliveryId, { type: 'arrived_at_pickup' });
  await harness.api.recordEvent(deliveryId, { type: 'picked_up', temperatureCelsius: 3 });
  await harness.api.recordEvent(deliveryId, { type: 'arrived_at_dropoff' });
  await harness.api.recordEvent(deliveryId, {
    type: 'delivered',
    proof: { kind: 'pin', pin: harness.mock.inspect.pin },
    temperatureCelsius: 3,
  });
  return deliveryId;
}

describe.each(MARKETS)('earnings of handoff 97 in $marketId', (settings) => {
  it('says why cash out now is not possible with an empty balance', async () => {
    const harness = await createHarness({ settings });
    await renderWith(harness, <EarningsScreen onBack={jest.fn()} />);
    await screen.findByText('Cash out now');
    expect(
      screen.getByText('Your balance is below the minimum for cashing out now.'),
    ).toBeOnTheScreen();
  });

  it('cashes out the balance once, and shows it sent', async () => {
    const harness = await createHarness({ settings });
    await deliverOne(harness);
    await deliverOne(harness);
    const overview = await harness.api.instantOverview();
    if (overview.quote.refusal) return; // a Market whose pay stays under the demo minimum
    const request = jest.spyOn(harness.api, 'requestInstant');
    await renderWith(harness, <EarningsScreen onBack={jest.fn()} />);
    await fireEvent.press(await screen.findByTestId('instant-cash-out-button'));
    await screen.findByText('On its way to your debit card. It usually arrives within minutes.');
    expect(request).toHaveBeenCalledTimes(1);
    const [amount, key] = request.mock.calls[0]!;
    expect(BigInt(amount.amount)).toBe(
      BigInt(overview.quote.net.amount) + BigInt(overview.quote.fee.amount),
    );
    expect(key).toMatch(/^[A-Za-z0-9._:-]{8,100}$/);
  });

  it('opens a delivery pay from its ledger line and lists its parts', async () => {
    const harness = await createHarness({ settings });
    const deliveryId = await deliverOne(harness);
    const onDelivery = jest.fn();
    const earnings = await renderWith(
      harness,
      <EarningsScreen onBack={jest.fn()} onDelivery={onDelivery} />,
    );
    await fireEvent.press(await screen.findByRole('button', { name: /^Delivery,/ }));
    expect(onDelivery).toHaveBeenCalledWith(deliveryId);
    await earnings.unmount();

    await renderWith(harness, <DeliveryPayScreen deliveryId={deliveryId} onBack={jest.fn()} />);
    await screen.findByTestId('delivery-pay-parts');
    expect(screen.getByText('Base')).toBeOnTheScreen();
    expect(screen.getByText('Distance')).toBeOnTheScreen();
  });

  it('shows the week and the tax year statements', async () => {
    const harness = await createHarness({ settings });
    await deliverOne(harness);
    await renderWith(harness, <StatementsScreen onBack={jest.fn()} onDelivery={jest.fn()} />);
    await screen.findByTestId('statement-totals');
    expect(screen.getByText('Deliveries')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('statements-year'));
    await screen.findByText('By month');
  });
});

it('shows nothing of cash out now while the Market has it off', async () => {
  const harness = await createHarness();
  const real = await harness.api.instantOverview();
  jest
    .spyOn(harness.api, 'instantOverview')
    .mockResolvedValue({ ...real, quote: { ...real.quote, state: 'off' } });
  await renderWith(harness, <EarningsScreen onBack={jest.fn()} />);
  await screen.findByText('This week');
  await waitFor(() => expect(screen.queryByTestId('instant-cash-out')).toBeNull());
});
