import { t } from '../i18n';
import { formatDateTime } from '../domain/format';
import { useSettings } from '../providers';
import { Notice } from '../ui/Notice';
import type { SafetyZone } from './schemas';

/** Unsafe areas the courier is in or near: why, and until when (the phone's local time). */
export function Notices({ notices }: { readonly notices: readonly SafetyZone[] }) {
  const locale = useSettings()?.locale ?? 'en';
  return notices.map((zone) => (
    <Notice
      key={zone.id}
      tone="warning"
      text={t('safety.notice', { reason: zone.reason, until: formatDateTime(zone.until, locale) })}
    />
  ));
}
