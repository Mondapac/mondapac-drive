// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FEEDBACK } from './test-feedback.ts';
import { readFeedback, type FeedbackView } from './feedback-model.ts';
import { FeedbackPanel, type SendFeedback } from './feedback-panel.tsx';
import { directionOf, messagesFor, PAGE_LANGUAGES } from './i18n/messages.ts';
import { en } from './i18n/en.ts';
import { TEST_MARKETS } from './test-markets.ts';

const TOKEN = 'C'.repeat(43);
afterEach(cleanup);

const base = readFeedback(FEEDBACK)!;
const delivered: FeedbackView = {
  ...base,
  actions: {
    ...base.actions,
    instructions: false,
    dropPreference: false,
    rate: true,
    proofPhoto: true,
    tip: true,
  },
  tip: { presets: [300, 500], max: 5000, currency: 'AUD', given: null },
};

describe.each(TEST_MARKETS)('the feedback panel in market $code', (market) => {
  const show = (view: FeedbackView, phase: string, send: SendFeedback, openCheckout = vi.fn()) =>
    render(
      <FeedbackPanel
        token={TOKEN}
        initial={view}
        phase={phase}
        messages={en}
        locale={market.locale}
        timeZone={market.timeZone}
        send={send}
        openCheckout={openCheckout}
      />,
    );

  it('saves instructions and the drop-off choice while it runs', async () => {
    const send = vi.fn<SendFeedback>().mockResolvedValue({ view: base });
    show(base, 'on_the_way', send);
    fireEvent.click(screen.getByLabelText(en.feedback.drop.hand_to_me));
    fireEvent.change(screen.getByLabelText(en.feedback.safePlace), {
      target: { value: ' Porch ' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: en.feedback.save }));
      await Promise.resolve();
    });
    expect(send).toHaveBeenCalledWith({
      action: 'preferences',
      dropPreference: 'hand_to_me',
      instructions: null,
      safePlace: 'Porch',
    });
    expect(screen.getByRole('status').textContent).toBe(en.feedback.saved);
    expect(screen.queryByText(en.feedback.rateTitle)).toBeNull();
  });

  it('hides the instructions at the door', () => {
    show(base, 'arriving', vi.fn());
    expect(screen.queryByText(en.feedback.wishesTitle)).toBeNull();
  });

  it('rates with tags after delivery, shows the photo, and opens an https tip checkout', async () => {
    const rated: FeedbackView = { ...delivered, rating: { score: 4, tags: ['on-time'] } };
    const send = vi
      .fn<SendFeedback>()
      .mockResolvedValueOnce({ view: rated })
      .mockResolvedValueOnce({ view: rated, checkoutUrl: 'https://pay.example/c/1' });
    const openCheckout = vi.fn();
    show(delivered, 'delivered', send, openCheckout);
    expect(screen.getByAltText(en.feedback.photoAlt).getAttribute('src')).toBe(
      `/t/${TOKEN}/proof-photo`,
    );
    fireEvent.click(screen.getByRole('radio', { name: '4 of 5 stars' }));
    fireEvent.click(screen.getByRole('button', { name: 'On time' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: en.feedback.rateSend }));
      await Promise.resolve();
    });
    expect(send).toHaveBeenNthCalledWith(1, {
      action: 'rating',
      score: 4,
      tags: ['on-time'],
      comment: null,
    });
    expect(screen.getByText(en.feedback.rated)).toBeTruthy();
    const tip = screen.getByRole('button', { name: /^Tip / });
    await act(async () => {
      fireEvent.click(tip);
      await Promise.resolve();
    });
    expect(send).toHaveBeenNthCalledWith(2, { action: 'tip', amount: 300 });
    expect(openCheckout).toHaveBeenCalledWith('https://pay.example/c/1');
  });

  it("shows the API's refusal in words and reports a problem", async () => {
    const send = vi
      .fn<SendFeedback>()
      .mockResolvedValueOnce({ code: 'feedback.too-many-problems' });
    show(delivered, 'delivered', send);
    fireEvent.change(screen.getByLabelText(en.feedback.problemType), { target: { value: 'late' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: en.feedback.problemSend }));
      await Promise.resolve();
    });
    expect(send).toHaveBeenCalledWith({ action: 'problem', type: 'late', comment: null });
    expect(screen.getByRole('status').textContent).toBe(
      en.feedback.errors['feedback.too-many-problems'],
    );
  });
});

describe('the page languages', () => {
  it('has every language the Market may offer, right to left where it should', () => {
    for (const lang of ['en', 'fa', 'ar', 'ur', 'tr']) {
      expect(PAGE_LANGUAGES[lang]).toBeDefined();
      expect(Object.keys(messagesFor(lang).feedback)).toEqual(Object.keys(en.feedback));
    }
    expect(['fa', 'ar', 'ur'].map(directionOf)).toEqual(['rtl', 'rtl', 'rtl']);
    expect(directionOf('tr')).toBe('ltr');
    expect(messagesFor('fa').feedback.save).toBe('ذخیره');
    expect(messagesFor('xx')).toBe(en);
  });

  it('keeps only known fields of the API view', () => {
    expect(readFeedback({ ...FEEDBACK, language: 'EN' })).toBeUndefined();
    expect(
      readFeedback({ ...FEEDBACK, ratingTags: [{ code: '<x>', label: 'x' }] })!.ratingTags,
    ).toEqual([]);
  });
});
