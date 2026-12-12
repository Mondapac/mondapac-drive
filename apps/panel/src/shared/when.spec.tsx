// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import { When } from './when.tsx';

afterEach(cleanup);

const show = (locale: string, timeZone: string) =>
  render(
    <NextIntlClientProvider locale={locale} timeZone={timeZone} messages={{}}>
      <When iso="2026-10-09T23:30:00.000Z" missing="none" />
    </NextIntlClientProvider>,
  );

describe('When', () => {
  it('writes the date over the time in the Market locale and zone (AU)', () => {
    show('en-AU', 'Australia/Brisbane');
    expect(screen.getByText('10 Oct 2026')).toBeTruthy();
    expect(screen.getByText(/^9:30\s?am$/i)).toBeTruthy();
  });

  it('writes the date over the time in another Market locale and zone (ZZ)', () => {
    show('de-DE', 'Pacific/Auckland');
    expect(screen.getByText('10.10.2026')).toBeTruthy();
    expect(screen.getByText('12:30')).toBeTruthy();
  });
});
