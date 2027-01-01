import type { MarketContext } from '@mondapac-drive/shared-kernel';
import type { MailTransport } from '../../../platform/mail/mail-transport';
import type { OnCallNotifier } from '../application/ports';
import type { Alert } from '../domain/records';
import type { SafetySettings } from '../domain/settings';

const TITLES: Readonly<Record<Alert['kind'], string>> = {
  emergency: 'EMERGENCY: a courier pressed the emergency button',
  'missed-check-in': 'A courier missed a safety check-in',
  'long-stop': 'A courier has not moved and did not answer the safety check',
};

/**
 * {@link OnCallNotifier} over the platform mail port: one plain-text mail to each on-call
 * address, with the alert's kind, time and ids only (no name, phone or position: those are in
 * the panel, behind `safety.alert.respond`). Throws when any send fails, so the sweep tries again.
 */
export class MailOnCallNotifier implements OnCallNotifier {
  constructor(private readonly mail: MailTransport) {}

  async notify(_market: MarketContext, settings: SafetySettings, alert: Alert): Promise<void> {
    if (settings.mailFrom === null) return;
    const local = alert.raisedAt.toZonedDateTimeISO(settings.timeZone);
    const time = `${local.toPlainDate().toString()} ${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
    const text = [
      TITLES[alert.kind],
      '',
      `Raised: ${time} (${settings.timeZone})`,
      `Alert: ${alert.id}`,
      `Delivery: ${alert.deliveryId ?? 'none'}`,
      '',
      'Open the operations panel, Safety > Alerts, to see the courier, their shared position and',
      'their emergency contact, and to acknowledge the alert.',
    ].join('\n');
    for (const to of settings.emergency.onCallEmails) {
      await this.mail.send({
        to,
        from: settings.mailFrom,
        subject: TITLES[alert.kind],
        text,
      });
    }
  }
}
