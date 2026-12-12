import { err, ok, type CallContext, type Clock, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { RECIPIENT_SMS_RESEND } from '../../contracts/permissions';
import { RecipientSmsResentAudit } from '../../domain/audit';
import type { SmsKind } from '../../domain/delivery-change';
import { requeue } from '../../domain/outbound-message';
import { ACCESS_DENIED, isAdmin } from '../callers';
import { refusingBrokenRules, type NotificationsFailure } from '../failure';
import type { OutboundRepository, SmsMessage } from '../ports';

/** The recipient messages that carry the tracking link, the newest first chosen. */
const LINK_KINDS: readonly SmsKind[] = Object.freeze(['booked', 'on_the_way']);

/** The shortest wait between two sendings of the same message to a recipient. */
export const RESEND_COOLDOWN_SECONDS = 120;

export interface ResendRecipientSmsDependencies {
  readonly outbound: OutboundRepository;
  readonly audit: AuditWriter;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

export interface ResentSms {
  readonly kind: SmsKind;
}

/**
 * An operator sends a delivery's recipient SMS with the tracking link again (package 64): the
 * newest of its "booked" and "on the way" messages is queued at once with a fresh count of
 * attempts, and the SMS job sends it with a new tracking link (which tracking refuses once the
 * delivery has ended). Rule `permissions [notifications.recipient-sms.resend]`, admins only.
 * Refused while that message is still queued and within {@link RESEND_COOLDOWN_SECONDS} of its
 * last sending; a delivery with no such message answers `sms.not-found`. Audited.
 */
export class ResendRecipientSms extends UseCase<
  { readonly deliveryId: string },
  ResentSms,
  NotificationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.resend-recipient-sms',
    rule: { kind: 'permissions', allOf: [RECIPIENT_SMS_RESEND.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ResendRecipientSmsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly deliveryId: string },
  ): Promise<Result<ResentSms, NotificationsFailure>> {
    if (!isAdmin(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { outbound, audit, unitOfWork, clock } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const sms = await outbound.latestSms(market, input.deliveryId, LINK_KINDS);
        if (sms === undefined) {
          return err({ code: 'sms.not-found', message: 'No message with a tracking link yet' });
        }
        const next: SmsMessage = { ...sms, ...requeue(sms, clock.now(), RESEND_COOLDOWN_SECONDS) };
        if (!(await outbound.saveSms(market, next, sms.attempts))) {
          return err({ code: 'sms.changed', message: 'The message changed; try again' });
        }
        await audit.record(
          context,
          RecipientSmsResentAudit.entry(sms.id as never, {
            before: { attempts: sms.attempts },
            after: {
              kind: sms.kind === 'on_the_way' ? 'on-the-way' : sms.kind,
              deliveryId: sms.deliveryId as never,
            },
          }),
        );
        return ok({ kind: sms.kind });
      }),
    );
  }
}
