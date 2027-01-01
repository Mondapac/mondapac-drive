'use client';

import { Badge, Banner, Button, Card, TextField } from '@mondapac-drive/ui';
import { useState, type FormEvent } from 'react';
import { CommandDialog } from './command-dialog.tsx';
import { useCommand } from './command.ts';
import { methodName } from './method-label.ts';
import type { MethodSetup, PaymentMethodRow } from './types.ts';

/** The saved methods of an account, and adding one through its gateway. */
export function MethodsCard({
  merchantId,
  methods,
  canManage,
  gatewayReady,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly methods: readonly PaymentMethodRow[];
  readonly canManage: boolean;
  readonly gatewayReady: boolean;
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const [setup, setSetup] = useState<MethodSetup | null>(null);
  const [token, setToken] = useState('');
  const [tokenError, setTokenError] = useState<string | undefined>();
  const [removing, setRemoving] = useState<PaymentMethodRow | null>(null);
  const base = `accounts/${merchantId}`;
  const words = { bank: t('payments.method.bank'), card: t('payments.method.card') };

  async function add(): Promise<void> {
    setSetup(null);
    const result = await run<{ readonly setup: MethodSetup } | MethodSetup>(
      'POST',
      `${base}/method-setup`,
      {},
    );
    if (result === null) return;
    const answer = 'setup' in result.body ? result.body.setup : result.body;
    setSetup(answer);
    if (answer.kind === 'redirect' && answer.url.startsWith('https://')) {
      window.open(answer.url, '_blank', 'noopener,noreferrer');
    }
  }

  async function refresh(): Promise<void> {
    if ((await run('POST', `${base}/methods/refresh`, {})) !== null) {
      notify({ tone: 'success', text: t('payments.method.refreshed') });
    }
  }

  async function attach(event: FormEvent): Promise<void> {
    event.preventDefault();
    const sourceToken = token.trim();
    if (sourceToken === '') {
      setTokenError(t('payments.method.token-error'));
      return;
    }
    if ((await run('POST', `${base}/methods`, { sourceToken })) !== null) {
      setSetup(null);
      setToken('');
      notify({ tone: 'success', text: t('payments.method.added') });
    }
  }

  async function makeDefault(method: PaymentMethodRow): Promise<void> {
    if ((await run('POST', `${base}/methods/${method.id}/default`, {})) !== null) {
      notify({
        tone: 'success',
        text: t('payments.method.default-done', { name: methodName(method, words) }),
      });
    }
  }

  async function remove(method: PaymentMethodRow): Promise<void> {
    if ((await run('DELETE', `${base}/methods/${method.id}`)) !== null) {
      setRemoving(null);
      notify({ tone: 'success', text: t('payments.method.removed') });
    }
  }

  return (
    <Card title={t('payments.method.title')}>
      {methods.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('payments.method.none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line-row">
          {methods.map((method) => {
            const name = methodName(method, words);
            return (
              <li key={method.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0">
                <div className="me-auto min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {name}
                    {method.isDefault ? (
                      <Badge tone="success">{t('payments.method.default')}</Badge>
                    ) : null}
                  </p>
                  {method.expMonth === null || method.expYear === null ? null : (
                    <p className="text-sm text-fg-muted">
                      {t('payments.method.expires', {
                        date: `${String(method.expMonth).padStart(2, '0')}/${method.expYear}`,
                      })}
                    </p>
                  )}
                </div>
                {canManage && !method.isDefault ? (
                  <Button
                    variant="secondary"
                    aria-label={t('payments.method.set-default-name', { name })}
                    disabled={pending}
                    onClick={() => void makeDefault(method)}
                  >
                    {t('payments.method.set-default')}
                  </Button>
                ) : null}
                {canManage ? (
                  <Button
                    variant="destructive"
                    aria-label={t('payments.method.remove-name', { name })}
                    onClick={() => {
                      setProblem(null);
                      setRemoving(method);
                    }}
                  >
                    {t('payments.method.remove')}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {canManage ? (
        <div className="flex flex-wrap gap-3">
          <Button
            loading={pending && removing === null}
            disabled={!gatewayReady}
            onClick={() => void add()}
          >
            {t('payments.method.add')}
          </Button>
          <Button variant="secondary" onClick={() => void refresh()}>
            {t('payments.method.refresh')}
          </Button>
        </div>
      ) : null}
      {problem !== null && removing === null ? <Banner tone="critical">{problem}</Banner> : null}
      {setup?.kind === 'redirect' ? (
        <Banner tone="info" title={t('payments.method.redirect-title')}>
          <p>{t('payments.method.redirect-body')}</p>
          {setup.url.startsWith('https://') ? (
            <a
              className="inline-flex min-h-12 items-center font-medium underline"
              href={setup.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('payments.method.redirect-link')}
            </a>
          ) : null}
        </Banner>
      ) : null}
      {setup?.kind === 'card-form' ? (
        <>
          <Banner tone="info" title={t('payments.method.form-title')}>
            {t('payments.method.form-body')}
          </Banner>
          {/* A sandbox token moves no money; production cards are entered by the merchant only. */}
          {setup.environment === 'sandbox' ? (
            <form
              method="post"
              noValidate
              onSubmit={(e) => void attach(e)}
              className="flex flex-col gap-3"
            >
              <TextField
                label={t('payments.method.token')}
                help={t('payments.method.token-help')}
                autoComplete="off"
                value={token}
                error={tokenError}
                onChange={(event) => {
                  setToken(event.target.value);
                  setTokenError(undefined);
                }}
              />
              <div>
                <Button type="submit" variant="secondary" loading={pending}>
                  {t('payments.method.token-save')}
                </Button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}
      <CommandDialog
        open={removing !== null}
        title={t('payments.method.remove-title', {
          name: removing === null ? '' : methodName(removing, words),
        })}
        submit={t('payments.method.remove')}
        destructive
        pending={pending}
        problem={problem}
        onClose={() => setRemoving(null)}
        onSubmit={() => {
          if (removing !== null) void remove(removing);
        }}
      >
        <p>{t('payments.method.remove-body')}</p>
      </CommandDialog>
    </Card>
  );
}
