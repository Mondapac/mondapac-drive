import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac-drive/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MerchantNotice } from '../../domain/events';
import type { AccountRepository } from '../ports/account.repository';
import type { IdentityMailComposer } from '../ports/identity-mails';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';

export interface SendMerchantNoticeMailInput {
  readonly delivery: EventDelivery;
  readonly accountId: Id;
  readonly notice: MerchantNotice;
  readonly occurredAt: Temporal.Instant;
}

export interface SendMerchantNoticeMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly composer: IdentityMailComposer;
  readonly transport: MailTransport;
  readonly policy: IdentityMarketPolicy;
}

/**
 * The store notices of the portal (package 106): no token and no button. Rule `system`. Only a
 * `merchant-user` account is mailed. At least once, like every identity mail.
 */
export class SendMerchantNoticeMail extends UseCase<
  SendMerchantNoticeMailInput,
  { readonly code: 'merchant-notice-mail.handled' },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.send-merchant-notice-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendMerchantNoticeMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendMerchantNoticeMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendMerchantNoticeMailInput,
  ): Promise<
    Result<{ readonly code: 'merchant-notice-mail.handled' }, { readonly code: 'access.denied' }>
  > {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const loaded = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.accounts.findById(market, input.accountId as Id<'Account'>)),
      { readOnly: true },
    );
    if (!loaded.ok) throw new Error('send-merchant-notice-mail: the read unit failed');
    const account = loaded.value;
    if (account !== null && account.state.population === 'merchant-user') {
      const composed = this.deps.composer.compose(market, {
        template: 'merchant-notice',
        population: 'merchant-user',
        notice: input.notice,
        changedAt: input.occurredAt,
      });
      await this.deps.transport.send({
        to: account.state.email.typed,
        from: this.deps.policy.mailSender(market),
        subject: composed.subject,
        text: composed.text,
      });
    }
    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('send-merchant-notice-mail: the inbox unit failed');
    this.#logger.log({
      msg: 'identity.merchant-notice-mail.handled',
      notice: input.notice,
      accountId: input.accountId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ code: 'merchant-notice-mail.handled' });
  }
}
