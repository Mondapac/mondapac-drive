// The only entry point other code may import from this module (marketplace ADR-0008 decision 6).
export { ForecastingModule } from './forecasting.module';
// For incentives (handoff 98): the demand of the horizon by area and slot, while the forecast is on.
export { DemandForecastReader } from './application/use-cases/demand-forecast.use-case';
export type { DemandOutlook, DemandSlot } from './application/use-cases/demand-forecast.use-case';
