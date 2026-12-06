import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { trackConfig } from '../src/config.ts';
import { directionOf, messagesFor } from '../src/i18n/messages.ts';
import './globals.css';

export function generateMetadata() {
  return {
    title: messagesFor(trackConfig().locale).title,
    // A tracking link is private to its recipient: never indexed, never sent on as a referrer.
    robots: { index: false, follow: false },
    referrer: 'no-referrer' as const,
  };
}

export const viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the request headers makes every page dynamic, so the proxy's nonce reaches Next's
  // own scripts.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const { locale } = trackConfig();
  return (
    <html
      lang={locale}
      dir={directionOf(locale)}
      data-theme-choice="system"
      suppressHydrationWarning
    >
      <head>
        {/* Blocking on purpose: it must set the theme before the first paint. */}
        <script nonce={nonce} src="/theme.js" />
      </head>
      <body className="bg-page text-fg">{children}</body>
    </html>
  );
}
