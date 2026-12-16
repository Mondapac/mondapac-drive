// The public interface of platform/routing (handoff 12): the port, its token and its types.
// Modules bind their own distance or ETA ports to ROUTING_PROVIDER in their infrastructure/.
export {
  GeocodingUnavailableError,
  InvalidAddressQueryError,
  InvalidMatrixRequestError,
  MAX_ADDRESS_LENGTH,
  MAX_MATRIX_CELLS,
  ROUTING_PROVIDER,
} from './routing-provider';
export type {
  AddressQuery,
  GeocodedAddress,
  RouteEstimate,
  RouteSource,
  RoutingProvider,
} from './routing-provider';
export { ROUTING_VEHICLE_TYPES } from './routing-config';
export type { RoutingVehicleType } from './routing-config';
export { RoutingModule } from './routing.module';
// Travel times to one point for dispatch's ranking (handoff 80): OSRM and Google, capped.
export { TRAVEL_TIME_MATRIX, MAX_TRAVEL_ORIGINS } from './travel-times';
export type { TravelBudget, TravelSource, TravelTimeMatrix } from './travel-times';
// Road lines for the panel's maps (package 81): OSRM's road geometry or the straight line.
export { ROAD_LINES, MAX_ROAD_LINE_POINTS } from './road-lines';
export type { LineSource, RoadLine, RoadLines } from './road-lines';
// Road matrices for the scheduled planner (handoff 83): OSRM's table or a fallback reason.
export { ROAD_MATRICES, MAX_ROAD_MATRIX_POINTS } from './road-matrix';
export type {
  RoadMatrices,
  RoadMatrix,
  RoadMatrixAnswer,
  RoadMatrixFallback,
  RoadMatrixState,
} from './road-matrix';
