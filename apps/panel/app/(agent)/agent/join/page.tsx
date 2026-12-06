import { getTranslations } from 'next-intl/server';
import { AgentAuthFrame } from '../../../../src/agents/agent-auth-frame.tsx';
import { JoinForm } from '../../../../src/agents/portal-forms.tsx';
import { panelConfig } from '../../../../src/server/config.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.join.page-title') };
}

/** Join as an agent with the verification code an admin issued. */
export default async function AgentJoinPage() {
  const t = await getTranslations();
  const config = panelConfig();
  return (
    <AgentAuthFrame title={t('portal.join.title')}>
      <JoinForm passwordMin={config.passwordMinLength} passwordMax={config.passwordMaxLength} />
    </AgentAuthFrame>
  );
}
