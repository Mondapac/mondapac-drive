import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { FEE_LINE_VIEW } from '../../contracts/permissions';
import type { FeeLine } from '../../domain/fee-lines';
import { isSystem } from '../callers';
import type { BillingDependencies } from '../dependencies';
import { ACCESS_DENIED, type BillingFailure } from '../failure';
import type { DeliveryFeeTotal } from '../ports';

// Package 109: Drive prices every delivery and tells the merchant each cost (the marketplace
// computes none itself, owner rule 2027-01-01). Each fee line is announced by a webhook
// (`billing.fee-line-recorded.v1` -> notifications) and the merchant can read them all here, to
// reconcile or to catch up after a missed call.

/** The most lines one page answers. */
export const MAX_MERCHANT_LINE_PAGE = 200;

/** The merchant's own actor: its merchant id, or null for any other actor. */
function merchantOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' &&
    (actor.population === 'merchant' || actor.population === 'merchant-user')
    ? actor.merchantId
    : null;
}

export interface MerchantFeeLinesInput {
  readonly deliveryId?: string;
  readonly externalReference?: string;
  /** Only lines recorded at or after this instant. */
  readonly recordedFrom?: Temporal.Instant;
  /** The `next` of the previous page. */
  readonly after?: string;
  readonly limit: number;
}

export interface MerchantFeeLinePage {
  readonly lines: readonly FeeLine[];
  /** The cursor of the next page; null on the last one. */
  readonly next: string | null;
  /**
   * When the query names one delivery (by id, or by reference with one delivery behind it):
   * what it has been charged so far, every line summed (credits negative); null without lines.
   */
  readonly deliveryTotal?: DeliveryFeeTotal | null;
}

/**
 * The merchant's fee lines (delivery fee, waiting fee, cancellation fee, credit), in the order
 * Drive recorded them. Rule `permissions [billing.fee-line.view]`, merchant keys only; the
 * merchant is always the actor's, so another merchant's delivery answers no line.
 */
export class ListMerchantFeeLines extends UseCase<
  MerchantFeeLinesInput,
  MerchantFeeLinePage,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.list-merchant-fee-lines',
    rule: { kind: 'permissions', allOf: [FEE_LINE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MerchantFeeLinesInput,
  ): Promise<Result<MerchantFeeLinePage, BillingFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const limit = Math.min(Math.max(Math.trunc(input.limit), 1), MAX_MERCHANT_LINE_PAGE);
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<MerchantFeeLinePage, BillingFailure>> => {
        // One more than the page: whether a next page exists without a count.
        const found = await this.deps.lines.merchantLines(market, {
          merchantId,
          ...(input.deliveryId === undefined ? {} : { deliveryId: input.deliveryId }),
          ...(input.externalReference === undefined
            ? {}
            : { externalReference: input.externalReference }),
          ...(input.recordedFrom === undefined ? {} : { recordedFrom: input.recordedFrom }),
          ...(input.after === undefined ? {} : { after: input.after }),
          limit: limit + 1,
        });
        const lines = found.slice(0, limit);
        const next = found.length > limit ? (lines[lines.length - 1]?.id ?? null) : null;
        if (input.deliveryId === undefined && input.externalReference === undefined) {
          return ok({ lines, next });
        }
        // The total of the one delivery the query names; a reference is unique per merchant.
        const deliveryId =
          input.deliveryId ??
          (
            await this.deps.lines.merchantLines(market, {
              merchantId,
              externalReference: input.externalReference!,
              limit: 1,
            })
          )[0]?.deliveryId;
        const total =
          deliveryId === undefined
            ? undefined
            : // Only the merchant's own lines: another merchant's delivery sums to nothing.
              await this.deps.lines.deliveryTotal(market, deliveryId, merchantId);
        return ok({ lines, next, deliveryTotal: total ?? null });
      },
      { readOnly: true },
    );
  }
}

/** One recorded line as the merchant is told of it, with the delivery's total after it. */
export interface FeeLineNotice {
  readonly line: FeeLine;
  readonly deliveryTotal: DeliveryFeeTotal;
}

/**
 * Notifications' read of a line just recorded, to tell the merchant (rule `system`): the line
 * and what the delivery had been charged up to and including it (the recorded order of the
 * listing), so a merchant that missed a call still holds the right total on the next one. Undefined when the Market has no such line.
 */
export class ViewFeeLineNotice extends UseCase<
  { readonly feeLineId: string },
  FeeLineNotice | undefined,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.view-fee-line-notice',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  /** The notice, or undefined; throws when called outside the system context. */
  async noticeFor(context: CallContext, feeLineId: string): Promise<FeeLineNotice | undefined> {
    const result = await this.execute(context, { feeLineId });
    if (!result.ok) throw new Error(`billing system read refused: ${result.error.code}`);
    return result.value;
  }

  protected handle(
    context: CallContext,
    input: { readonly feeLineId: string },
  ): Promise<Result<FeeLineNotice | undefined, BillingFailure>> {
    if (!isSystem(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<FeeLineNotice | undefined, BillingFailure>> => {
        const line = await this.deps.lines.findById(market, input.feeLineId);
        if (line === undefined) return ok(undefined);
        // The total as of this line (Hassan L1), of the line's merchant only (L2): a later line
        // recorded before this notice is sent does not change what this notice says.
        const deliveryTotal = await this.deps.lines.deliveryTotal(
          market,
          line.deliveryId,
          line.merchantId,
          line,
        );
        return ok(deliveryTotal === undefined ? undefined : { line, deliveryTotal });
      },
      { readOnly: true },
    );
  }
}
