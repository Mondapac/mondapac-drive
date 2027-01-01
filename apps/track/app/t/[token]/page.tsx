import { headers } from 'next/headers';
import { trackConfig, trackHostFor } from '../../../src/config.ts';
import { fetchFeedback } from '../../../src/feedback-api.ts';
import type { FeedbackView } from '../../../src/feedback-model.ts';
import { FeedbackPanel } from '../../../src/feedback-panel.tsx';
import { directionOf, messagesFor } from '../../../src/i18n/messages.ts';
import { pageLimiter } from '../../../src/rate-limit.ts';
import { fetchView, type ViewAnswer } from '../../../src/tracking-api.ts';
import { TrackingPage } from '../../../src/tracking-page.tsx';
import { Unavailable } from '../../../src/unavailable.tsx';

/**
 * Every answer that shows no delivery takes at least this long, so an unknown, an expired and a
 * malformed token cannot be told apart by timing (no token oracle).
 */
const REFUSAL_FLOOR_MS = 400;

async function atLeast<T>(started: number, answer: T): Promise<T> {
  const left = REFUSAL_FLOOR_MS - (Date.now() - started);
  if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
  return answer;
}

export default async function TrackPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const started = Date.now();
  const { token } = await params;
  const asked = (await searchParams)['lang'];
  const lang = typeof asked === 'string' ? asked : undefined;
  const config = trackConfig();
  const incoming = await headers();
  let messages = messagesFor(config.locale);
  const host = trackHostFor(config, incoming.get('host'));
  const address = incoming.get('x-drive-client-address') ?? 'unknown';
  let answer: ViewAnswer;
  if (host === undefined) answer = { kind: 'unavailable' };
  else if (!pageLimiter.take(address, started)) answer = { kind: 'error' };
  else answer = await fetchView(config, host, incoming, token);
  if (answer.kind !== 'ok') {
    await atLeast(started, null);
    return <Unavailable messages={messages} kind={answer.kind === 'error' ? 'error' : 'link'} />;
  }
  // The recipient's part (package 95); the page still tracks when it is not available.
  const feedback = await fetchFeedback(config, host!, incoming, token, lang);
  const view: FeedbackView | undefined = feedback.kind === 'ok' ? feedback.view : undefined;
  const language = view?.language ?? config.locale;
  messages = messagesFor(language);
  const locale = view === undefined ? config.locale : language;
  return (
    <div lang={locale} dir={directionOf(locale)}>
      <TrackingPage
        token={token}
        initial={answer.view}
        messages={messages}
        locale={locale}
        timeZone={config.timeZone}
        map={
          config.mapStyleUrl === null
            ? null
            : { styleUrl: config.mapStyleUrl, zoom: config.mapZoom }
        }
      >
        {view === undefined ? null : (
          <FeedbackPanel
            token={token}
            initial={view}
            phase={answer.view.phase}
            messages={messages}
            locale={locale}
            timeZone={config.timeZone}
          />
        )}
      </TrackingPage>
    </div>
  );
}
