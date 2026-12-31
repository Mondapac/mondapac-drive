'use client';

import { Banner, Button, CheckboxRow, Dialog, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import { accessInput, type AccessErrors } from './access-input.ts';
import { API_SCOPES, scopeId, type ApiScope, type KeyProfile } from './types.ts';

/**
 * What one key may do and how often: its scopes and requests per minute
 * (identity.merchant-api-key.issue). A key without a profile starts with every scope.
 */
export function EditAccessButton({
  merchantId,
  keyId,
  label,
  profile,
  maxRequestsPerMinute,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly keyId: string;
  readonly label: string;
  readonly profile: KeyProfile | null;
  readonly maxRequestsPerMinute: number | null;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<ApiScope>>(new Set());
  const [limit, setLimit] = useState('');
  const [errors, setErrors] = useState<AccessErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  function show(): void {
    setTicked(
      new Set(API_SCOPES.filter((scope) => profile === null || profile.scopes.includes(scope))),
    );
    setLimit(profile?.requestsPerMinute == null ? '' : String(profile.requestsPerMinute));
    setErrors({});
    setProblem(null);
    setOpen(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const input = accessInput(ticked, limit, maxRequestsPerMinute);
    if (!input.ok) {
      setErrors(input.errors);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setErrors({});
    setProblem(null);
    const result = await callApi(
      'PUT',
      `merchant-api/admin/merchants/${merchantId}/keys/${keyId}/profile`,
      { scopes: input.scopes, requestsPerMinute: input.requestsPerMinute },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      const paths = (result.failure.details?.fields ?? []).map((field) => field.path);
      const found: AccessErrors = {
        ...(paths.some((path) => path.startsWith('scopes')) ? { scopes: 'empty' as const } : {}),
        ...(paths.includes('requestsPerMinute') ? { limit: 'range' as const } : {}),
      };
      setErrors(found);
      setProblem(messageFor(t, result.failure.code));
      return;
    }
    setOpen(false);
    notify({ tone: 'success', text: t('api-clients.access.done', { label }) });
    router.refresh();
  }

  return (
    <>
      <Button
        variant="secondary"
        aria-label={t('api-clients.access.button-name', { label })}
        onClick={show}
      >
        {t('api-clients.access.button')}
      </Button>
      <Dialog
        open={open}
        title={t('api-clients.access.title', { label })}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('ops.cancel')}
            </Button>
            <Button type="submit" form={formId} loading={pending}>
              {t('api-clients.access.save')}
            </Button>
          </>
        }
      >
        <form
          method="post"
          id={formId}
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <fieldset
            className="flex flex-col gap-3"
            aria-describedby={errors.scopes === undefined ? undefined : `${formId}-scopes`}
          >
            <legend className="mb-2 text-sm font-medium">{t('api-clients.access.scopes')}</legend>
            {API_SCOPES.map((scope) => (
              <CheckboxRow
                key={scope}
                label={t(`api-clients.scope.${scopeId(scope)}`)}
                help={scope}
                checked={ticked.has(scope)}
                onChange={(event) => {
                  const next = new Set(ticked);
                  if (event.target.checked) next.add(scope);
                  else next.delete(scope);
                  setTicked(next);
                  setErrors({});
                }}
              />
            ))}
            {errors.scopes === undefined ? null : (
              <p id={`${formId}-scopes`} role="alert" className="text-sm text-critical-fg">
                {t('api-clients.access.scopes-error')}
              </p>
            )}
          </fieldset>
          <TextField
            label={t('api-clients.access.limit')}
            help={t('api-clients.access.limit-help')}
            inputMode="numeric"
            value={limit}
            error={
              errors.limit === undefined
                ? undefined
                : maxRequestsPerMinute === null
                  ? t('api-clients.access.limit-error')
                  : t('api-clients.access.limit-error-max', { max: maxRequestsPerMinute })
            }
            onChange={(event) => {
              setLimit(event.target.value);
              setErrors({});
            }}
          />
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </form>
      </Dialog>
    </>
  );
}
