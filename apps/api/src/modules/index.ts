// Bounded-context modules of the core (marketplace ADR-0008 decision 3), each imported through
// its public entry point only.
import { AgentsModule } from './agents';
import { BillingModule } from './billing';
import { CommunicationsModule } from './communications';
import { DeliveryModule } from './delivery';
import { DispatchModule } from './dispatch';
import { FleetModule } from './fleet';
import { ForecastingModule } from './forecasting';
import { IdentityModule } from './identity';
import { IncidentsModule } from './incidents';
import { MerchantApiModule } from './merchant-api';
import { MerchantPortalModule } from './merchant-portal';
import { NotificationsModule } from './notifications';
import { PayoutsModule } from './payouts';
import { PlacesModule } from './places';
import { ReportingModule } from './reporting';
import { SafetyModule } from './safety';
import { SettingsModule } from './settings';
import { TrackingModule } from './tracking';

export const CORE_MODULES = [
  IdentityModule,
  DeliveryModule,
  DispatchModule,
  NotificationsModule,
  FleetModule,
  PayoutsModule,
  TrackingModule,
  AgentsModule,
  BillingModule,
  ReportingModule,
  SettingsModule,
  IncidentsModule,
  PlacesModule,
  ForecastingModule,
  CommunicationsModule,
  MerchantApiModule,
  SafetyModule,
  MerchantPortalModule,
];
