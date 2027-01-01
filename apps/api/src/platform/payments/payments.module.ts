import { Global, Module } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { CREDIT_HOLDS, CreditHolds } from './credit-hold';
import { PAYMENT_GATEWAYS, PaymentGateways } from './payment-gateways';

/**
 * The payment gateways (package 105) and the credit-hold seam, for every module: billing charges
 * merchants through them, tips (package 95) and instant-payout fees (package 97) take the same
 * port, and delivery asks the credit-hold seam before a booking.
 */
@Global()
@Module({
  providers: [
    {
      provide: PAYMENT_GATEWAYS,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => PaymentGateways.fromConfig(config.paymentGateways),
    },
    { provide: CREDIT_HOLDS, useValue: new CreditHolds() },
  ],
  exports: [PAYMENT_GATEWAYS, CREDIT_HOLDS],
})
export class PaymentsModule {}
