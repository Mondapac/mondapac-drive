import { headers } from 'next/headers';
import { trackConfig, trackHostFor } from '../../../src/config.ts';
import { messagesFor } from '../../../src/i18n/messages.ts';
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

export default async function TrackPage({ params }: { params: Promise<{ token: string }> }) {
  const started = Date.now();
  const { token } = await params;
  const config = trackConfig();
  const incoming = await headers();
  const messages = messagesFor(config.locale);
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
  return (
    <TrackingPage
      token={token}
      initial={answer.view}
      messages={messages}
      locale={config.locale}
      timeZone={config.timeZone}
      map={
        config.mapStyleUrl === null ? null : { styleUrl: config.mapStyleUrl, zoom: config.mapZoom }
      }
    />
  );
}
