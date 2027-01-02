import { Module } from '@nestjs/common';
import type { IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import { BookDelivery, DeliveryModule, QuoteDelivery } from '../delivery';
import { NotificationsModule } from '../notifications';
import { TrackingModule } from '../tracking';
import { ImportBookings } from './application/use-cases/import-bookings.use-case';
import { MERCHANT_PORTAL_PERMISSIONS } from './contracts/permissions';
import { PortalDeliveriesController } from './presentation/portal-deliveries.controller';
import { PortalWebhooksController } from './presentation/portal-webhooks.controller';

/**
 * The merchant portal for outside stores (package 106): bookings, the CSV import and webhooks
 * over the delivery, tracking and notifications use cases. A store's accounts, team, sign-up and
 * review are identity's (its `merchant-portal/...` routes); this module declares the portal's
 * permission keys. It owns no table.
 */
@Module({
  imports: [DeliveryModule, NotificationsModule, TrackingModule],
  controllers: [PortalDeliveriesController, PortalWebhooksController],
  providers: [
    registerPermissions('merchant-portal', MERCHANT_PORTAL_PERMISSIONS),
    SubjectRateLimits,
    {
      provide: ImportBookings,
      inject: [USE_CASE_GATE, QuoteDelivery, BookDelivery, ID_GENERATOR],
      useFactory: (
        gate: UseCaseGate,
        quoteDelivery: QuoteDelivery,
        bookDelivery: BookDelivery,
        ids: IdGenerator,
      ) => new ImportBookings(gate, { quoteDelivery, bookDelivery, ids }),
    },
  ],
})
export class MerchantPortalModule {}
