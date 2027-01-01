// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { SettingsForm } from '../settings/settings-form.tsx';
import type { SectionPage } from '../settings/types.ts';
import { CopilotCard } from './copilot-card.tsx';
import { HelpPreview } from './help-preview.tsx';
import { ArticlesEditor } from './settings-editor.tsx';
import type { ArticleRow } from './state.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-000000000001';

const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const answer = (text: string) => ({
  ok: true as const,
  status: 200,
  body: { text, model: 'm-1', generatedAt: '2027-01-01T00:00:00Z', label: 'ai-suggestion' },
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('support copilot card', () => {
  const card = (summary: boolean, replyDraft: boolean) =>
    show(
      <CopilotCard
        deliveryId={ID}
        summary={summary}
        replyDraft={replyDraft}
        languages={['en', 'fa']}
        csrfToken="t"
      />,
    );

  it('is hidden while neither suggestion is offered', () => {
    expect(card(false, false).container.textContent).toBe('');
  });

  it('shows only what is offered', () => {
    card(true, false);
    expect(button('Summarise this delivery')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Draft a reply' })).toBeNull();
  });

  it('drafts for the chosen audience and language, labelled, and copies it', async () => {
    const write = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: write },
    });
    call.mockResolvedValue(answer('Hello [name]'));
    card(true, true);
    fireEvent.change(screen.getByLabelText('Reply to'), { target: { value: 'recipient' } });
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'fa' } });
    fireEvent.click(button('Draft a reply'));
    await screen.findByText('Hello [name]');
    expect(call).toHaveBeenCalledWith(
      'POST',
      `assistant/admin/deliveries/${ID}/reply-draft`,
      { audience: 'recipient', language: 'fa' },
      't',
    );
    expect(screen.getByText('AI suggestion')).toBeDefined();
    fireEvent.click(button('Copy'));
    await screen.findByText('Copied.');
    expect(write).toHaveBeenCalledWith('Hello [name]');
  });

  it('says when AI is not available', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'ai.not-available' } });
    card(true, false);
    fireEvent.click(button('Summarise this delivery'));
    await screen.findByText(/not available now/);
    expect(call).toHaveBeenCalledWith(
      'POST',
      `assistant/admin/deliveries/${ID}/summary`,
      undefined,
      't',
    );
  });
});

describe('articles editor', () => {
  function Harness({
    error,
    seen,
  }: {
    error?: string;
    seen: (rows: readonly ArticleRow[]) => void;
  }) {
    const [rows, setRows] = useState<readonly ArticleRow[]>([]);
    return (
      <ArticlesEditor
        value={rows}
        disabled={false}
        error={error}
        onChange={(next) => {
          seen(next);
          setRows(next);
        }}
      />
    );
  }

  it('adds an article, suggests its id, publishes and removes it', () => {
    let rows: readonly ArticleRow[] = [];
    show(<Harness seen={(next) => (rows = next)} />);
    expect(screen.getByText(/No articles yet/)).toBeDefined();
    fireEvent.click(button('Add article'));
    const title = screen.getByLabelText('Title');
    fireEvent.change(title, { target: { value: 'Payout day' } });
    fireEvent.blur(title);
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'On {{payDay}}' } });
    expect(rows[0]).toMatchObject({ id: 'payout-day', locale: 'en', published: false });
    expect(screen.getByText(/they are not placeholders: payDay/)).toBeDefined();
    fireEvent.click(screen.getByLabelText('Published: Payout day'));
    expect(rows[0]?.published).toBe(true);
    fireEvent.click(button('Remove article'));
    expect(rows).toEqual([]);
  });

  it('marks broken articles after a refused save', () => {
    show(<Harness error="Fix them" seen={() => undefined} />);
    fireEvent.click(button('Add article'));
    expect(screen.getByText('Needs fixing')).toBeDefined();
    expect(screen.getAllByText('Fill this in.').length).toBeGreaterThan(0);
  });
});

describe('help preview', () => {
  it('asks with the language and question and lists the ranked answers', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { enabled: false, articles: [{ id: 'a', topic: 'pay', title: 'Pay', body: 'Weekly' }] },
    });
    show(<HelpPreview initialLocale="en" helpOn={false} maxQuestionLength={200} csrfToken="t" />);
    expect(screen.getByText(/couriers do not see it/)).toBeDefined();
    fireEvent.change(screen.getByLabelText(/^Question/), { target: { value: 'when pay' } });
    fireEvent.click(button('Show answers'));
    await waitFor(() => expect(screen.getByText('Weekly')).toBeDefined());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'assistant/admin/help-preview',
      { locale: 'en', q: 'when pay' },
      't',
    );
  });
});

describe('Settings > Assistant form', () => {
  const article = {
    id: 'pay-day',
    locale: 'en',
    topic: 'pay',
    title: 'Payout day',
    body: 'Weekly.',
    keywords: ['pay'],
    published: false,
  };
  // `assistant.articles` is a `list` leaf: an array, read and sent as it is.
  const page: SectionPage = {
    section: 'assistant',
    category: 'operations',
    needsApproval: false,
    leaves: [
      {
        path: 'assistant.articles',
        kind: 'list',
        value: [article],
        defaultValue: [],
      },
    ],
    context: {
      currency: 'AUD',
      timeZone: 'UTC',
      taxRateBps: 0,
      pricesIncludeTax: true,
      areas: [],
    },
    inForce: null,
    scheduled: [],
    pending: null,
    history: [],
  };

  it('saves the articles as an array', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show(
      <NoticeProvider>
        <SettingsForm page={page} canEdit csrfToken="t" tomorrowLocal="2027-01-02T00:00" />
      </NoticeProvider>,
    );
    fireEvent.click(screen.getByLabelText('Published: Payout day'));
    fireEvent.click(button('Save'));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]?.[2]).toMatchObject({
      section: 'assistant',
      values: { 'assistant.articles': [{ ...article, published: true }] },
    });
  });
});
