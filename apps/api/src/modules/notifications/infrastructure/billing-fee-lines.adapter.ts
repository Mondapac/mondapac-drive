import type { CallContext } from '@mondapac-drive/shared-kernel';
import { deliveryTotalBody, merchantFeeLineBody, type ViewFeeLineNotice } from '../../billing';
import type { FeeLineNoticeFacts, FeeLineNotices } from '../application/ports';

/**
 * {@link FeeLineNotices} over billing's `ViewFeeLineNotice` (rule `system`), in the Market's
 * system context of the subscriber: the line in billing's merchant shape and the delivery's
 * total after it (package 109).
 */
export class BillingFeeLineNotices implements FeeLineNotices {
  constructor(private readonly view: ViewFeeLineNotice) {}

  async noticeOf(context: CallContext, feeLineId: string): Promise<FeeLineNoticeFacts | undefined> {
    const notice = await this.view.noticeFor(context, feeLineId);
    if (notice === undefined) return undefined;
    const { deliveryId, externalReference, ...feeLine } = merchantFeeLineBody(notice.line);
    return {
      merchantId: notice.line.merchantId,
      deliveryId,
      externalReference,
      feeLine,
      deliveryTotal: deliveryTotalBody(notice.deliveryTotal),
    };
  }
}
