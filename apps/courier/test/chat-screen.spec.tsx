import { act, fireEvent, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { ChatScreen } from '../src/chat/ChatScreen';
import { ContactActions } from '../src/chat/ContactActions';
import { setLocaleForTesting, t } from '../src/i18n';
import { fallbackLocale, PSEUDO_LOCALE } from '../src/i18n/locales';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith } from './render';

afterEach(() => setLocaleForTesting(fallbackLocale()));

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

describe.each(MARKETS)('chat and calls in $marketId', (settings) => {
  async function setup() {
    const harness = await createHarness({ settings });
    const deliveryId = await acceptNextOffer(harness);
    return { harness, deliveryId };
  }
  const openChat = async (harness: Awaited<ReturnType<typeof setup>>['harness'], id: string) => {
    await renderWith(harness, <ChatScreen deliveryId={id} onBack={jest.fn()} />);
    await screen.findByRole('header');
    await screen.findByRole('tab', { name: t('chat.tabs.recipient') });
  };

  it('sends text and quick replies on the chosen channel', async () => {
    const { harness, deliveryId } = await setup();
    const send = jest.spyOn(harness.api, 'sendChatMessage');
    await openChat(harness, deliveryId);
    await fireEvent.changeText(screen.getByLabelText(t('chat.input.recipient')), ' At the gate ');
    await press(t('chat.send'));
    await screen.findByText('At the gate');
    await fireEvent.press(screen.getByRole('tab', { name: t('chat.tabs.dispatch') }));
    await press("I'm outside");
    await screen.findByText(t('chat.authors.you'));
    expect(send.mock.calls.map((call) => call[1])).toEqual([
      { channel: 'recipient', body: 'At the gate' },
      { channel: 'dispatch', quickReply: 0 },
    ]);
  });

  it('reports a message with a reason', async () => {
    const { harness, deliveryId } = await setup();
    const received = harness.mock.inspect.receiveChat(deliveryId, {
      channel: 'recipient',
      author: 'recipient',
      body: 'Rude words',
      filtered: true,
    });
    await openChat(harness, deliveryId);
    await screen.findByText(t('chat.filtered'));
    await fireEvent(screen.getByTestId(`chat-message-${received.id}`), 'longPress');
    await fireEvent.changeText(screen.getByLabelText(t('chat.reportReason')), 'Abusive');
    await press(t('chat.sendReport'));
    await screen.findByText(t('chat.reported'));
    expect(harness.mock.inspect.reports()).toEqual([{ messageId: received.id, reason: 'Abusive' }]);
  });

  it('shows a closed chat without a composer and a disabled channel', async () => {
    const { harness, deliveryId } = await setup();
    harness.mock.inspect.setChat({ open: false, dispatch: false });
    await openChat(harness, deliveryId);
    await screen.findByText(t('chat.closed'));
    expect(screen.queryByTestId('chat-input')).toBeNull();
    expect(screen.getByRole('tab', { name: t('chat.tabs.dispatch') })).toBeDisabled();
  });

  it('dials the pool number with the code', async () => {
    const { harness, deliveryId } = await setup();
    harness.mock.inspect.setChat({ calling: 'masked' });
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const onOpenChat = jest.fn();
    await renderWith(
      harness,
      <ContactActions deliveryId={deliveryId} recipientName="Sam" onOpenChat={onOpenChat} />,
    );
    await act(async () => fireEvent.press(await screen.findByTestId('job-call')));
    await screen.findByText(/4321 then #/);
    expect(openURL).toHaveBeenCalledWith('tel:+000000000,,4321%23');
    await press(t('chat.message'));
    expect(onOpenChat).toHaveBeenCalledWith(deliveryId);
  });

  it('hands the call to dispatch when masking is not available', async () => {
    const { harness, deliveryId } = await setup();
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    openURL.mockClear();
    await renderWith(harness, <ContactActions deliveryId={deliveryId} recipientName={null} />);
    await act(async () => fireEvent.press(await screen.findByTestId('job-call')));
    await screen.findByText(t('chat.relay'));
    expect(openURL).not.toHaveBeenCalled();
  });

  it('hides the call button when calling is off', async () => {
    const { harness, deliveryId } = await setup();
    harness.mock.inspect.setChat({ calling: 'off' });
    const read = jest.spyOn(harness.api, 'conversation');
    await renderWith(harness, <ContactActions deliveryId={deliveryId} recipientName={null} />);
    await act(() => Promise.resolve());
    await act(async () => {
      await read.mock.results[0]?.value;
    });
    expect(screen.queryByTestId('job-call')).toBeNull();
  });

  it('has no hard-coded copy in pseudo-English', async () => {
    setLocaleForTesting(PSEUDO_LOCALE);
    const { harness, deliveryId } = await setup();
    await openChat(harness, deliveryId);
    expect(screen.getByText(t('chat.empty.recipient'))).toBeOnTheScreen();
    expect(screen.getByLabelText(t('chat.input.recipient'))).toBeOnTheScreen();
  });
});
