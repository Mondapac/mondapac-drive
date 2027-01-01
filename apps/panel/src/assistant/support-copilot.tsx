import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import type { SectionPage } from '../settings/types.ts';
import { CopilotCard } from './copilot-card.tsx';
import { ASSISTANT_PATHS } from './state.ts';

const QUICK = { timeoutMs: 1500 };

/**
 * The support copilot of one delivery: shown only while the API offers a suggestion (any failure
 * means no card, and the page works as without AI). The reply languages come from the settings
 * page; an admin who cannot read settings is offered English.
 */
export async function SupportCopilot({
  deliveryId,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly csrfToken: string;
}) {
  const status = await serverGet<{ readonly summary?: unknown; readonly replyDraft?: unknown }>(
    'assistant/admin/copilot/status',
    QUICK,
  );
  if (status.kind !== 'ok') return null;
  const summary = status.body.summary === true;
  const replyDraft = status.body.replyDraft === true;
  if (!summary && !replyDraft) return null;
  let languages: readonly string[] = ['en'];
  if (replyDraft) {
    const page = await serverGet<SectionPage>('settings/admin/sections/assistant', QUICK);
    if (page.kind === 'ok') {
      const value = page.body.leaves.find((leaf) => leaf.path === ASSISTANT_PATHS.languages)?.value;
      if (Array.isArray(value) && value.length > 0) languages = value.map(String);
    }
  }
  return (
    <CopilotCard
      deliveryId={deliveryId}
      summary={summary}
      replyDraft={replyDraft}
      languages={languages}
      csrfToken={csrfToken}
    />
  );
}
