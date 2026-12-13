'use client';

import { Banner, Button, Card } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { portalProblem } from './portal-forms.tsx';
import type { PayoutAccountStatus, PayoutOnboardingLink } from './types.ts';

/** Where a Stripe onboarding link may lead: https on connect.stripe.com, nothing else. */
export function stripeOnboardingUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('https://connect.stripe.com/')) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.hostname === 'connect.stripe.com' ? url.href : null;
  } catch {
    return null;
  }
}

/** The agent's referral code, large, with a button that copies it, and what drivers do with it. */
export function ReferralCodeCard({ code }: { readonly code: string }) {
  const t = useTranslations('portal.home');
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  }
  return (
    <Card title={t('code-title')}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <p
            className="font-mono text-3xl font-semibold tracking-widest"
            dir="ltr"
            aria-label={t('code-label')}
          >
            {code}
          </p>
          <Button type="button" variant="secondary" onClick={() => void copy()}>
            {t('code-copy')}
          </Button>
        </div>
        <p className="text-fg-secondary">{t('code-help')}</p>
        <p role="status" className="text-sm text-fg-muted">
          {copied === 'yes' ? t('code-copied') : copied === 'failed' ? t('code-copy-failed') : ''}
        </p>
      </div>
    </Card>
  );
}

/**
 * The payout account: none or pending starts (or resumes) Stripe onboarding and sends the browser
 * to the one-time link; ready says so. The link is followed only when it is on connect.stripe.com.
 */
export function PayoutAccountCard({
  status,
  csrfToken,
}: {
  readonly status: PayoutAccountStatus;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function start(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<PayoutOnboardingLink>(
      'POST',
      'agents/me/payout-account/link',
      {},
      csrfToken,
    );
    inFlight.current = false;
    if (!result.ok) {
      setPending(false);
      setProblem(portalProblem(t, result.failure));
      return;
    }
    const url = stripeOnboardingUrl(result.body.url);
    if (url === null) {
      setPending(false);
      setProblem(t('portal.home.payout-link-refused'));
      return;
    }
    window.location.assign(url);
  }

  return (
    <Card title={t('portal.home.payout-title')}>
      <div className="flex flex-col gap-3">
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        {status === 'ready' ? (
          <p className="font-medium">{t('portal.home.payout-ready')}</p>
        ) : (
          <>
            <p className="text-fg-secondary">
              {status === 'pending'
                ? t('portal.home.payout-pending')
                : t('portal.home.payout-none')}
            </p>
            <div>
              <Button type="button" loading={pending} onClick={() => void start()}>
                {status === 'pending'
                  ? t('portal.home.payout-continue')
                  : t('portal.home.payout-setup')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
