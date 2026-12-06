import type { Messages } from './i18n/messages.ts';

/** The one page for an unknown, expired or malformed link, and for an API that is down. */
export function Unavailable({ messages: t, kind }: { messages: Messages; kind: 'link' | 'error' }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-3 px-4 py-6">
      <h1 className="text-2xl font-semibold">
        {kind === 'link' ? t.unavailableTitle : t.errorTitle}
      </h1>
      <p className="text-fg-secondary">{kind === 'link' ? t.unavailableBody : t.errorBody}</p>
      {kind === 'error' ? (
        <p>
          <a className="font-semibold text-link underline" href="">
            {t.tryAgain}
          </a>
        </p>
      ) : null}
      <p className="text-xs text-fg-muted">{t.privacy}</p>
    </main>
  );
}
