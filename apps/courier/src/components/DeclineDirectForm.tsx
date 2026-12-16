import { useState } from 'react';
import { ApiError } from '../api/client';
import type { DirectDeclineReason } from '../api/schemas';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';

interface Props {
  /** The Market's reasons, as `GET /dispatch/courier/assignments/:id` lists them. */
  readonly reasons: readonly DirectDeclineReason[];
  readonly busy: boolean;
  readonly error: unknown;
  readonly onSubmit: (reason: DirectDeclineReason) => void;
  readonly onCancel: () => void;
}

/** Declining a delivery dispatch gave directly: the courier picks one of the Market's reasons. */
export function DeclineDirectForm({ reasons, busy, error, onSubmit, onCancel }: Props) {
  const [reason, setReason] = useState<DirectDeclineReason | null>(null);
  return (
    <Card>
      <Notice tone="warning" text={t('decline.title')} />
      <Notice text={t('decline.hint')} />
      {reasons.map((code) => (
        <Button
          key={code}
          label={`${reason === code ? '✓ ' : ''}${t(`decline.reasons.${code}`)}`}
          variant={reason === code ? 'primary' : 'secondary'}
          size="small"
          testID={`job-decline-reason-${code}`}
          onPress={() => setReason(code)}
        />
      ))}
      {error ? <Notice tone="danger" text={declineErrorMessage(error)} /> : null}
      <Button
        label={t('decline.submit')}
        variant="danger"
        busy={busy}
        disabled={!reason}
        testID="job-decline-submit"
        onPress={() => reason && onSubmit(reason)}
      />
      <Button
        label={t('common.cancel')}
        variant="secondary"
        testID="job-decline-cancel"
        onPress={onCancel}
        disabled={busy}
      />
    </Card>
  );
}

/** A refused reason is the decline's own case; anything else reads as everywhere else. */
function declineErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'validation.failed') {
    return t('errors.declineReasonRejected');
  }
  return errorMessage(error);
}
