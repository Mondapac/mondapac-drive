import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { AccountScreen } from '../src/account/AccountScreen';
import { ApiError } from '../src/api/client';
import { createHttpAssistantApi } from '../src/assistant/api';
import { HelpScreen } from '../src/assistant/HelpScreen';
import { courierHelp, MAX_QUESTION_LENGTH } from '../src/assistant/schemas';
import { setLocaleForTesting, t } from '../src/i18n';
import { fallbackLocale, PSEUDO_LOCALE } from '../src/i18n/locales';
import { MARKETS } from './markets';
import { createHarness, renderWith } from './render';

const ask = (question: string) =>
  fireEvent.changeText(screen.getByTestId('help-question'), question);

afterEach(() => setLocaleForTesting(fallbackLocale()));

describe('courier help contract', () => {
  it('takes the server answer and refuses an unknown topic', () => {
    const article = { id: 'a', topic: 'pay', title: 'T', body: 'B' };
    expect(courierHelp.safeParse({ enabled: true, articles: [article] }).success).toBe(true);
    expect(
      courierHelp.safeParse({ enabled: true, articles: [{ ...article, topic: 'other' }] }).success,
    ).toBe(false);
  });

  it('posts the question in the body, never in the URL', async () => {
    const call = jest.fn<Promise<void>, unknown[]>(() => Promise.resolve());
    const api = createHttpAssistantApi(call as never);
    await api.courierHelp('en');
    await api.courierHelp('fa', '   ');
    await api.courierHelp('en', ' pay & tips? ');
    expect(
      call.mock.calls.map(([method, route, , body]) => [method, (route as () => string)(), body]),
    ).toEqual([
      ['POST', '/assistant/courier/help', { locale: 'en' }],
      ['POST', '/assistant/courier/help', { locale: 'fa' }],
      ['POST', '/assistant/courier/help', { locale: 'en', q: 'pay & tips?' }],
    ]);
  });

  it('has a mock that refuses too long a question, like the server', async () => {
    const harness = await createHarness();
    await expect(
      harness.api.courierHelp('en', 'a'.repeat(MAX_QUESTION_LENGTH + 1)),
    ).rejects.toMatchObject({ status: 400, code: 'assistant.question-too-long' });
  });
});

describe.each(MARKETS)('help screen in $marketId', (settings) => {
  async function open() {
    const harness = await createHarness({ settings });
    const help = jest.spyOn(harness.api, 'courierHelp');
    await renderWith(harness, <HelpScreen onBack={jest.fn()} />);
    return { harness, help };
  }

  it('lists the articles by topic and opens one', async () => {
    const { help } = await open();
    await screen.findByText(t('assistant.topics.pay'));
    expect(screen.getByText(t('assistant.topics.cold-chain'))).toBeOnTheScreen();
    expect(screen.getByText(t('assistant.source'))).toBeOnTheScreen();
    expect(help).toHaveBeenCalledWith('en', undefined);
    expect(screen.queryByText(/Call the customer/)).toBeNull();
    await fireEvent.press(screen.getByTestId('help-article-nobody-home'));
    // The server fills in the Market's support phone.
    expect(screen.getByText(/Call the customer/)).toHaveTextContent(
      new RegExp(settings.supportPhone.replace('+', '\\+')),
    );
    await fireEvent.press(screen.getByTestId('help-article-nobody-home'));
    expect(screen.queryByText(/Call the customer/)).toBeNull();
  });

  it('searches once the courier pauses, and goes back to topics when emptied', async () => {
    const { help } = await open();
    await screen.findByText(t('assistant.topics.pay'));
    await ask('p');
    await ask('pin');
    await waitFor(() => expect(screen.queryByTestId('help-article-payout-day')).toBeNull());
    expect(await screen.findByTestId('help-article-delivery-pin')).toBeOnTheScreen();
    // Only the settled question was sent.
    expect(help.mock.calls.map(([, question]) => question)).toEqual([undefined, 'pin']);
    await ask('');
    expect(await screen.findByTestId('help-article-payout-day')).toBeOnTheScreen();
  });

  it('offers to call support when nothing answers', async () => {
    const call = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await open();
    await screen.findByText(t('assistant.topics.pay'));
    await ask('zebra');
    await screen.findByText(t('assistant.noAnswer'));
    await fireEvent.press(screen.getByTestId('help-call-support'));
    expect(call).toHaveBeenCalledWith(`tel:${settings.supportPhone}`);
    call.mockRestore();
  });

  it('says when help is switched off', async () => {
    const harness = await createHarness({ settings });
    harness.mock.inspect.assistant.set({ enabled: false });
    await renderWith(harness, <HelpScreen />);
    await screen.findByText(t('assistant.unavailable'));
    expect(screen.queryByTestId('help-question')).toBeNull();
    expect(await screen.findByTestId('help-call-support')).toBeOnTheScreen();
  });

  it('says it is offline and tries again on request', async () => {
    const harness = await createHarness({ settings });
    jest
      .spyOn(harness.api, 'courierHelp')
      .mockRejectedValueOnce(new ApiError(0, 'network.unavailable'));
    await renderWith(harness, <HelpScreen />);
    await screen.findByText(t('assistant.offline'));
    await fireEvent.press(screen.getByTestId('help-retry'));
    await screen.findByText(t('assistant.topics.pay'));
  });

  it("explains a question longer than the Market's limit", async () => {
    const { help } = await open();
    await screen.findByText(t('assistant.topics.pay'));
    help.mockRejectedValueOnce(new ApiError(400, 'assistant.question-too-long'));
    await ask('a long question');
    await screen.findByText(t('assistant.tooLong'));
    expect(screen.queryByTestId('help-retry')).toBeNull();
  });

  it('asks in the language the app shows and takes its copy from it', async () => {
    setLocaleForTesting(PSEUDO_LOCALE);
    const { help } = await open();
    await screen.findByText(t('assistant.topics.pay'));
    expect(help).toHaveBeenCalledWith('en-XA', undefined);
    expect(screen.getByText(t('assistant.title'))).toBeOnTheScreen();
  });

  it('is reached from the account tab', async () => {
    const harness = await createHarness({ settings });
    const openHelp = jest.fn();
    await renderWith(harness, <AccountScreen onOpenHelp={openHelp} />);
    await fireEvent.press(await screen.findByTestId('account-help'));
    expect(openHelp).toHaveBeenCalled();
  });
});
