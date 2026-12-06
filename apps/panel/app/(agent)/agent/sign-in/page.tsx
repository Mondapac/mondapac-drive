import { getTranslations } from 'next-intl/server';
import { AgentAuthFrame } from '../../../../src/agents/agent-auth-frame.tsx';
import { AgentSignInForm, type AgentSignInNotice } from '../../../../src/agents/portal-forms.tsx';

const NOTICES: readonly AgentSignInNotice[] = ['session-ended', 'signed-out', 'joined'];

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.sign-in.page-title') };
}

/** The agent portal's sign-in. */
export default async function AgentSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations();
  const { notice } = await searchParams;
  return (
    <AgentAuthFrame title={t('portal.sign-in.title')}>
      <AgentSignInForm notice={NOTICES.find((candidate) => candidate === notice) ?? null} />
    </AgentAuthFrame>
  );
}
