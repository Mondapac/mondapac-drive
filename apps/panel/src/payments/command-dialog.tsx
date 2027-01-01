'use client';

import { Banner, Button, Dialog } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useId, type FormEvent, type ReactNode } from 'react';

/** A dialog around one form: cancel, one submit named for its action, the API's refusal below. */
export function CommandDialog({
  open,
  title,
  submit,
  destructive = false,
  pending,
  problem,
  onClose,
  onSubmit,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly submit: string;
  readonly destructive?: boolean;
  readonly pending: boolean;
  readonly problem: string | null;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations();
  const formId = useId();
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('ops.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={destructive ? 'destructive' : 'primary'}
            loading={pending}
          >
            {submit}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        method="post"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          onSubmit();
        }}
        className="flex flex-col gap-4"
      >
        {children}
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      </form>
    </Dialog>
  );
}
