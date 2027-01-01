import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../src/api/client';
import { createHttpCourierApi } from '../src/api/http-client';
import { jobFeedback } from '../src/feedback/schemas';
import { t } from '../src/i18n';
import { JobScreen } from '../src/screens/JobScreen';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith, type Harness } from './render';

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const star = (score: number) => t('feedback.rating.stars', { score });

describe.each(MARKETS)('job feedback in $marketId', (settings) => {
  async function setup() {
    const harness = await createHarness({ settings });
    const deliveryId = await acceptNextOffer(harness);
    return { harness, deliveryId, feedback: harness.mock.inspect.feedback };
  }

  async function advance(harness: Harness, deliveryId: string, to: 'picked_up' | 'failed') {
    const job = await harness.api.job(deliveryId);
    const reading =
      job.parcel.temperature === 'ambient'
        ? {}
        : { temperatureCelsius: settings.coldChain[job.parcel.temperature].maxCelsius };
    await harness.api.recordEvent(deliveryId, { type: 'arrived_at_pickup' });
    await harness.api.recordEvent(deliveryId, { type: 'picked_up', ...reading });
    if (to === 'failed') {
      await harness.api.recordEvent(deliveryId, {
        type: 'delivery_failed',
        reason: 'customer_unavailable',
      });
    }
  }

  const show = (harness: Harness, deliveryId: string) =>
    renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);

  it("shows the recipient's instructions as plain text, and no rating before pickup", async () => {
    const { harness, deliveryId, feedback } = await setup();
    feedback.wish(deliveryId, {
      dropPreference: 'leave_at_door',
      safePlace: 'Meter box',
      instructions: '<b>Do not ring</b> [link](https://example.test)',
    });
    await show(harness, deliveryId);

    await screen.findByText(t('feedback.recipient.title'));
    expect(screen.getByText(t('feedback.recipient.leaveAtDoor'))).toBeTruthy();
    expect(screen.getByText('Meter box')).toBeTruthy();
    expect(screen.getByText('<b>Do not ring</b> [link](https://example.test)')).toBeTruthy();
    expect(screen.queryByText(t('feedback.rating.ask.pickup'))).toBeNull();
    expect(screen.queryByText(t('feedback.rating.ask.dropoff'))).toBeNull();
  });

  it('shows no card when the recipient said nothing', async () => {
    const { harness, deliveryId } = await setup();
    await show(harness, deliveryId);
    await waitFor(() => expect(screen.queryByText(t('feedback.loading'))).toBeNull());
    expect(screen.queryByText(t('feedback.recipient.title'))).toBeNull();
  });

  it('rates the pickup with a star, tags and a comment, and shows it back', async () => {
    const { harness, deliveryId, feedback } = await setup();
    feedback.wish(deliveryId, { dropPreference: 'hand_to_me' });
    await advance(harness, deliveryId, 'picked_up');
    const send = jest.spyOn(harness.api, 'rateStop');
    await show(harness, deliveryId);

    await screen.findByText(t('feedback.rating.ask.pickup'));
    expect(screen.getByText(t('feedback.recipient.handToMe'))).toBeTruthy();
    expect(screen.queryByText(t('feedback.rating.ask.dropoff'))).toBeNull();
    // Nothing is sent, and nothing more is asked, until a star is tapped.
    expect(screen.queryByRole('button', { name: t('feedback.rating.send') })).toBeNull();
    await press(star(2));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Long wait' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Well packed' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Well packed' }));
    await fireEvent.changeText(screen.getByTestId('rating-pickup-comment'), '  20 minutes ');
    expect(send).not.toHaveBeenCalled();
    await press(t('feedback.rating.send'));

    await screen.findByText(t('feedback.rating.given.pickup'));
    expect(send).toHaveBeenCalledWith(deliveryId, {
      target: 'pickup',
      score: 2,
      tags: ['long-wait'],
      comment: '20 minutes',
    });
    expect(screen.getByLabelText(star(2))).toBeTruthy();
    expect(screen.getByText('Long wait')).toBeTruthy();
    expect(screen.getByText('20 minutes')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('asks for the drop-off once the delivery ended, and drops the instructions', async () => {
    const { harness, deliveryId, feedback } = await setup();
    feedback.wish(deliveryId, { instructions: 'Side gate' });
    await advance(harness, deliveryId, 'failed');
    const send = jest.spyOn(harness.api, 'rateStop');
    await show(harness, deliveryId);

    await screen.findByText(t('feedback.rating.ask.dropoff'));
    expect(screen.getByText(t('feedback.rating.ask.pickup'))).toBeTruthy();
    expect(screen.queryByText('Side gate')).toBeNull();
    await fireEvent.press(screen.getByTestId('rating-dropoff-5'));
    await press(t('feedback.rating.send'));
    await screen.findByText(t('feedback.rating.given.dropoff'));
    expect(send).toHaveBeenCalledWith(deliveryId, { target: 'dropoff', score: 5, tags: [] });
  });

  it('offers no ratings when the Market has them off, and no comment at length 0', async () => {
    const { harness, deliveryId, feedback } = await setup();
    await advance(harness, deliveryId, 'failed');
    feedback.set({ commentMaxLength: 0 });
    await show(harness, deliveryId);
    await screen.findByText(t('feedback.rating.ask.dropoff'));
    await fireEvent.press(screen.getByTestId('rating-dropoff-4'));
    expect(screen.queryByTestId('rating-dropoff-comment')).toBeNull();

    await screen.unmount();
    feedback.set({ enabled: false });
    await show(harness, deliveryId);
    await waitFor(() => expect(screen.queryByText(t('feedback.loading'))).toBeNull());
    expect(screen.queryByText(t('feedback.rating.ask.dropoff'))).toBeNull();
  });

  it('keeps the choice when the rating cannot be sent', async () => {
    const { harness, deliveryId } = await setup();
    await advance(harness, deliveryId, 'picked_up');
    jest.spyOn(harness.api, 'rateStop').mockRejectedValue(new ApiError(0, 'network.unavailable'));
    await show(harness, deliveryId);
    await screen.findByText(t('feedback.rating.ask.pickup'));
    await press(star(4));
    await fireEvent.changeText(screen.getByTestId('rating-pickup-comment'), 'Fine');
    await press(t('feedback.rating.send'));
    await screen.findByText(t('errors.network'));
    expect(screen.getByTestId('rating-pickup-comment').props.value).toBe('Fine');
    expect(screen.getByRole('button', { name: star(4) })).toBeSelected();
  });

  it('shows how it stands when the stop was already rated', async () => {
    const { harness, deliveryId } = await setup();
    await advance(harness, deliveryId, 'picked_up');
    await show(harness, deliveryId);
    await screen.findByText(t('feedback.rating.ask.pickup'));
    await harness.api.rateStop(deliveryId, { target: 'pickup', score: 3, tags: [] });
    await press(star(1));
    await press(t('feedback.rating.send'));
    await screen.findByText(t('feedback.errors.alreadyRated'));
    await screen.findByText(t('feedback.rating.given.pickup'));
    expect(screen.getByLabelText(star(3))).toBeTruthy();
  });

  it('does not block the job when it cannot be loaded, and retries', async () => {
    const { harness, deliveryId } = await setup();
    const load = jest.spyOn(harness.api, 'jobFeedback').mockRejectedValue(new Error('offline'));
    await show(harness, deliveryId);
    await screen.findByText(t('feedback.unavailable'));
    expect(screen.getByRole('button', { name: t('job.arrivedAtPickup') })).toBeTruthy();
    load.mockRestore();
    await press(t('feedback.retry'));
    await waitFor(() => expect(screen.queryByText(t('feedback.unavailable'))).toBeNull());
  });
});

describe('the feedback routes over HTTP', () => {
  const view = {
    recipient: null,
    enabled: true,
    pickup: null,
    dropoff: null,
    tags: { pickup: [], dropoff: [] },
    commentMaxLength: 300,
  };
  const given = { score: 4, tags: [], comment: null, createdAt: '2026-10-24T09:00:00Z' };

  function client(body: unknown, status = 200) {
    const fetch = jest.fn<Promise<Response>, [string, RequestInit]>(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status, headers: {} })),
    );
    const api = createHttpCourierApi({
      baseUrl: 'https://api.test',
      marketId: 'ZZ',
      session: { current: () => ({ token: 'token-0000000000000000', marketId: 'ZZ' }) },
      fetch,
    });
    return { api, fetch };
  }

  it('calls the contract paths', async () => {
    const read = client(view);
    await expect(read.api.jobFeedback('d1')).resolves.toEqual(view);
    const write = client(given, 201);
    await write.api.rateStop('d1', { target: 'pickup', score: 4, tags: [] });
    const base = 'https://api.test/feedback/courier/deliveries/d1';
    expect(read.fetch.mock.calls[0]![0]).toBe(base);
    expect(write.fetch.mock.calls[0]![0]).toBe(`${base}/ratings`);
    expect(write.fetch.mock.calls[0]![1].method).toBe('POST');
  });

  it('refuses an answer of the wrong shape', async () => {
    const { api } = client({ ...view, enabled: 'yes' });
    await expect(api.jobFeedback('d1')).rejects.toMatchObject({ code: 'response.invalid' });
    expect(jobFeedback.safeParse(view).success).toBe(true);
  });
});
