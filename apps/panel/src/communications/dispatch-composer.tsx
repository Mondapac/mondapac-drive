'use client';

import { Banner, Button } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';

/** Write to the courier in the delivery's dispatch chat. The API checks length and state. */
export function DispatchComposer({
  deliveryId,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const id = useId();
  const [body, setBody] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const text = body.trim();
    if (text === '') {
      setProblem(t('communications.compose.required'));
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      `communications/admin/deliveries/${deliveryId}/messages`,
      { body: text },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'communications'));
      return;
    }
    setBody('');
    router.refresh();
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-2"
    >
      <label htmlFor={id} className="text-sm font-medium">
        {t('communications.compose.label')}
      </label>
      <textarea
        id={id}
        rows={2}
        dir="auto"
        value={body}
        aria-invalid={problem === null ? undefined : true}
        aria-describedby={problem === null ? undefined : `${id}-problem`}
        onChange={(event) => setBody(event.target.value)}
        className="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg focus-visible:outline-2 focus-visible:outline-focus"
      />
      {problem === null ? null : (
        <div id={`${id}-problem`}>
          <Banner tone="critical">{problem}</Banner>
        </div>
      )}
      <div>
        <Button type="submit" variant="secondary" loading={pending}>
          {t('communications.compose.send')}
        </Button>
      </div>
    </form>
  );
}
