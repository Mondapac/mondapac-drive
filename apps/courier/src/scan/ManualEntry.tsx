import { useState } from 'react';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { MAX_REASON_LENGTH } from './schemas';

interface Props {
  readonly busy: boolean;
  readonly onSubmit: (code: string, reason: string) => void;
  readonly onCancel: () => void;
}

/** A code typed by hand, with why it could not be scanned: both go into the custody log. */
export function ManualEntry({ busy, onSubmit, onCancel }: Props) {
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const ready = code.trim().length > 0 && reason.trim().length > 0;
  return (
    <>
      <TextField
        label={t('scan.code')}
        value={code}
        onChangeText={setCode}
        maxLength={64}
        testID="scan-manual-code"
      />
      <TextField
        label={t('scan.reason')}
        value={reason}
        onChangeText={setReason}
        maxLength={MAX_REASON_LENGTH}
        testID="scan-manual-reason"
      />
      <Button
        label={t('scan.addByHand')}
        busy={busy}
        disabled={!ready}
        testID="scan-manual-submit"
        onPress={() => onSubmit(code.trim(), reason.trim())}
      />
      <Button label={t('common.cancel')} variant="link" size="small" onPress={onCancel} />
    </>
  );
}
