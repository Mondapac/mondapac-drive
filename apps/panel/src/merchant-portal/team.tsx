'use client';

import { Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { CommandButton } from './command.tsx';
import { EMAIL } from './form-check.ts';
import { FormDialog } from './form-dialog.tsx';
import { portalRole, type PortalRole } from './roles.ts';

const ROLES: readonly PortalRole[] = ['owner', 'manager', 'viewer'];
/** The API's role codes are the seeded population roles. */
export const roleCode = (role: PortalRole) => `merchant-${role}`;

function RoleSelect({
  value,
  onChange,
}: {
  readonly value: PortalRole;
  readonly onChange: (role: PortalRole) => void;
}) {
  const t = useTranslations('merchantPortal.team');
  return (
    <Select
      label={t('role')}
      help={t(`role-help.${value}`)}
      value={value}
      options={ROLES.map((role) => ({ value: role, label: t(`roles.${role}`) }))}
      onChange={(event) => onChange(portalRole(event.target.value))}
    />
  );
}

export function InviteMemberButton({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('merchantPortal.team');
  return (
    <FormDialog<{ email: string; role: PortalRole }>
      variant="primary"
      button={t('invite')}
      title={t('invite-title')}
      action={t('invite-send')}
      path="merchant-portal/team/invitations"
      csrfToken={csrfToken}
      done={t('invited')}
      initial={{ email: '', role: 'viewer' }}
      check={(values) =>
        EMAIL.test(values.email.trim())
          ? { body: { email: values.email.trim(), role: roleCode(values.role) } }
          : { error: t('email-invalid') }
      }
      fields={(values, set) => (
        <>
          <TextField
            label={t('email')}
            type="email"
            autoComplete="off"
            value={values.email}
            onChange={(event) => set({ email: event.target.value })}
          />
          <RoleSelect value={values.role} onChange={(role) => set({ role })} />
        </>
      )}
    />
  );
}

export function MemberActions({
  accountId,
  who,
  role,
  csrfToken,
}: {
  readonly accountId: string;
  readonly who: string;
  readonly role: PortalRole;
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchantPortal.team');
  return (
    <span className="inline-flex flex-wrap justify-end gap-2">
      <FormDialog
        button={t('change-role')}
        name={t('change-role-of', { who })}
        title={t('change-role-of', { who })}
        action={t('save-role')}
        method="PUT"
        path={`merchant-portal/team/${accountId}/role`}
        csrfToken={csrfToken}
        done={t('role-saved', { who })}
        initial={{ role }}
        check={(values) => ({ body: { role: roleCode(values.role) } })}
        fields={(values, set) => (
          <RoleSelect value={values.role} onChange={(next) => set({ role: next })} />
        )}
      />
      <CommandButton
        label={t('remove')}
        name={t('remove-of', { who })}
        path={`merchant-portal/team/${accountId}/remove`}
        csrfToken={csrfToken}
        done={t('removed', { who })}
        confirm={{
          title: t('remove-of', { who }),
          body: t('remove-body'),
          action: t('remove'),
        }}
      />
    </span>
  );
}

export function RevokeInvitation({
  id,
  email,
  csrfToken,
}: {
  readonly id: string;
  readonly email: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchantPortal.team');
  return (
    <CommandButton
      method="DELETE"
      label={t('revoke')}
      name={t('revoke-of', { email })}
      path={`merchant-portal/team/invitations/${id}`}
      csrfToken={csrfToken}
      done={t('revoked', { email })}
      confirm={{ title: t('revoke-of', { email }), body: t('revoke-body'), action: t('revoke') }}
    />
  );
}
