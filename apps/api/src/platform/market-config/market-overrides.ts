import { Logger } from '@nestjs/common';
import { Temporal, type Clock, type MarketId } from '@mondapac-drive/shared-kernel';
import { AI_MODEL_FAMILIES, AI_ROUTE_IDS } from '../ai/catalogue';
import { ROUTE_KINDS } from '../ai/catalogue/route-catalogue';
import { INCIDENT_TYPE_CODES } from './incidents-config';
import { checkMarketConfig, type MarketConfig } from './market-config';

// Settings changed at run time (package 69): versioned per-Market values over the defaults of
// `config/markets/<CODE>.json` and `config/service-areas/<CODE>.json`. The files stay the
// default and the test fixture; the settings module stores each change with who proposed and
// approved it and from when it applies, and hands the approved ones to this class. Only the
// leaves listed here can change at run time, and a configuration with a changed value is
// validated by the file's own rules before any module reads it.

/** The groups of settings the panel edits, one page each. */
export const SETTING_SECTIONS = [
  'rate-card',
  'dispatch-rules',
  'service-level',
  'scheduling',
  'operating-hours',
  'recipient-texts',
  'service-areas',
  'planner',
  'courier-pay',
  'courier-rules',
  'surcharges',
  'weather',
  'sign-in',
  'smart-dispatch',
  'dispatch-pay-boost',
  'cold-chain-dispatch',
  'ai',
  'incidents',
  'eta-watch',
  'seller-sla',
  'scanning',
  'places',
  'forecasting',
  'quote-terms',
  'payouts-instant',
  'communications',
  'merchant-api',
  'safety',
  'merchant-portal',
] as const;
export type SettingSection = (typeof SETTING_SECTIONS)[number];

/**
 * Money sections: what merchants pay and what couriers earn. A change takes a second admin's
 * approval.
 */
export const PRICE_SECTIONS: ReadonlySet<SettingSection> = new Set([
  'rate-card',
  'courier-pay',
  'surcharges',
  'dispatch-pay-boost',
  'payouts-instant',
]);

/**
 * What one leaf holds. `json` is a whole object and `list` a whole array, both checked by the
 * Market file's schema; `polygon` is an area's boundary (see {@link polygonOf}).
 */
export type LeafKind = 'integer' | 'number' | 'text' | 'boolean' | 'json' | 'list' | 'polygon';

/** A point as `[longitude, latitude]`, the order GeoJSON and the map use. */
export type LngLat = readonly [number, number];

/** Most corners a drawn boundary may have. */
export const MAX_BOUNDARY_POINTS = 200;

export interface SettingLeaf {
  /** Dotted path in the Market configuration, or `areas.<code>.deliveryEnabled`. */
  readonly path: string;
  readonly kind: LeafKind;
}

/** An area as the settings read it (the service area directory's `ServiceArea`). */
export interface ServiceArea {
  readonly code: string;
  readonly deliveryEnabled: boolean;
  /** The boundary drawn on the map, when one is in force. */
  readonly boundary?: readonly LngLat[] | null;
}

/** One approved change of a section: its values replace the defaults from `effectiveFrom`. */
export interface OverrideEntry {
  readonly id: string;
  readonly section: SettingSection;
  /** Leaf path to value; null puts the whole section back to the file's defaults. */
  readonly values: Readonly<Record<string, unknown>> | null;
  readonly effectiveFrom: Temporal.Instant;
  /** When it was approved: of two changes with the same start, the later approval wins. */
  readonly decidedAt: Temporal.Instant;
}

/**
 * Leaves that moved to another section, by the section that held them: a stored change of the
 * old section that still names one is applied without it (the leaf keeps its defaults until a
 * change of its new section), so the move never revives a value one admin set alone.
 */
export const MOVED_LEAVES: Readonly<Partial<Record<SettingSection, readonly string[]>>> = {
  // Package 81 (Hassan L4): from smart-dispatch (one admin) to cold-chain-dispatch (two).
  'smart-dispatch': ['dispatch.smart.coldChain'],
};

/** A stored change's values less the leaves that left its section. */
export function withoutMovedLeaves(
  section: SettingSection,
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const moved = MOVED_LEAVES[section];
  if (moved === undefined || !moved.some((path) => Object.hasOwn(values, path))) return values;
  return Object.fromEntries(Object.entries(values).filter(([path]) => !moved.includes(path)));
}

/** Start, then approval, then id order: the last of a section that started is in force. */
export function compareEntries(a: OverrideEntry, b: OverrideEntry): number {
  return (
    Temporal.Instant.compare(a.effectiveFrom, b.effectiveFrom) ||
    Temporal.Instant.compare(a.decidedAt, b.decidedAt) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

const DISPATCH_LEAVES = [
  'offerTimeoutSeconds',
  'waveSize',
  'maxRounds',
  'searchRadiusMetres',
  'candidateLimit',
  'scheduledLeadMinutes',
  'onDemandTargetMinutes',
] as const;

/** The delay watch (handoff 96): its states and sources, then its numbers. */
const ETA_WATCH_TEXTS = [
  'state',
  'etaSource',
  'notify.recipient',
  'notify.merchant',
  'autoRescue.state',
] as const;
const ETA_WATCH_INTEGERS = [
  'intervalSeconds',
  'atRiskMinutes',
  'atRiskPercent',
  'coldAtRiskMinutes',
  'lateGraceMinutes',
  'unassignedAssumeMinutes',
  'maxDeliveries',
  'notify.minDelayMinutes',
  'autoRescue.minGainMinutes',
  'autoRescue.maxPerDelivery',
] as const;

/** The smart dispatcher's weights (handoff 80), in minutes of ETA. */
const SMART_INTEGERS = [
  'employeeLeadMinutes',
  'idleMinutesPerHour',
  'idleMaxMinutes',
  'fairnessMinutesPerDelivery',
  'fairnessMaxMinutes',
  'reliabilityMaxMinutes',
] as const;

/** Phase 2 (handoff 82): each feature's state, then its numbers. */
const PHASE2_STATES = ['batch.state', 'soonFree.state', 'stacking.state'] as const;
const PHASE2_INTEGERS = [
  'batch.intervalSeconds',
  'batch.maxJobs',
  'soonFree.withinMinutes',
  'stacking.maxOrders',
  'stacking.pickupRadiusMetres',
  'stacking.detourMaxMinutes',
  'stacking.pickupExtraMinutes',
] as const;

const PLANNER_INTEGERS = [
  'cutOffMinutes',
  'maxStopsPerRoute',
  'serviceMinutesPerStop',
  'roadLineTimeoutMs',
  'roadLineCacheSeconds',
  'roadMatrix.timeoutMs',
  'roadMatrix.maxPoints',
  'roadMatrix.cacheSeconds',
  'roadMatrix.maxCallsPerRequest',
  'roadMatrix.concurrency',
] as const;
/** The forecast's whole numbers (handoff 100). */
const FORECASTING_INTEGERS = [
  'horizonDays',
  'slotMinutes',
  'historyWeeks',
  'minHistoryWeeks',
  'recencyPercent',
  'bufferPercent',
  'minCouriers',
  'accuracyDays',
  'openShifts.minMinutes',
  'openShifts.maxPerCourierPerDay',
  'openShifts.claimCutoffMinutes',
] as const;
const PLANNER_BOOLEANS = ['lockManualEdits', 'roadLines'] as const;
const PLANNER_NUMBERS = ['averageSpeedKmh', 'roadFactor'] as const;

/** The seller SLA's numbers (handoff 101), in the order the panel shows them. */
const SELLER_SLA_INTEGERS = [
  'defaultPrepMinutes',
  'maxPrepMinutes',
  'offerLeadMinutes',
  'prepGraceMinutes',
  'prepOnTimeTargetPercent',
  'notReadyMaxPercent',
  'waitTargetMinutes',
] as const;

/** Cash out now (handoff 97): the fee, the limits and the settling time. */
const INSTANT_INTEGERS = [
  'feeFixed',
  'feeBps',
  'feeMinimum',
  'minimum',
  'maximum',
  'dailyCap',
  'perDay',
  'settleMinutes',
] as const;

const SMS_KINDS = ['booked', 'on_the_way', 'arriving', 'delivered', 'failed', 'delayed'] as const;

/** The leaf of one area's opening hours. */
const AREA_HOURS = /^delivery\.areaHours\.[a-z0-9-]{1,40}$/u;

/** The leaves of a section in this Market, in the order the panel shows them. */
export function leavesOf(
  section: SettingSection,
  config: MarketConfig,
  areas: readonly ServiceArea[],
): readonly SettingLeaf[] {
  const integer = (path: string): SettingLeaf => ({ path, kind: 'integer' });
  switch (section) {
    case 'rate-card':
      return [
        ...Object.keys(config.delivery.rateCard.vehicles).flatMap((vehicle) => [
          integer(`delivery.rateCard.vehicles.${vehicle}.baseFee`),
          integer(`delivery.rateCard.vehicles.${vehicle}.perKm`),
        ]),
        integer('delivery.rateCard.coldChainSurcharge.ambient'),
        integer('delivery.rateCard.coldChainSurcharge.chilled'),
        integer('delivery.rateCard.coldChainSurcharge.frozen'),
        integer('delivery.rateCard.scheduledDiscountBps'),
        integer('delivery.rateCard.minimumFare'),
        integer('delivery.rateCard.waiting.freeMinutes'),
        integer('delivery.rateCard.waiting.perMinute'),
        integer('delivery.rateCard.waiting.maxChargedMinutes'),
      ];
    case 'surcharges':
      return [
        integer('delivery.surcharges.peak.bps'),
        { path: 'delivery.surcharges.peak.windows', kind: 'list' },
        integer('delivery.surcharges.weather.bps'),
        integer('delivery.surcharges.holiday.amount'),
        { path: 'delivery.surcharges.holiday.dates', kind: 'list' },
      ];
    case 'weather':
      return [{ path: 'delivery.surcharges.weather.active', kind: 'boolean' }];
    case 'sign-in':
      return [
        integer('identity.sessions.admin.idleTimeoutMinutes'),
        integer('identity.sessions.admin.absoluteLifetimeMinutes'),
      ];
    case 'dispatch-rules':
      return [
        { path: 'dispatch.mode', kind: 'text' },
        { path: 'dispatch.preferEmployed', kind: 'boolean' },
        ...DISPATCH_LEAVES.map((leaf) => integer(`dispatch.${leaf}`)),
      ];
    case 'smart-dispatch':
      return [
        { path: 'dispatch.smart.scoring', kind: 'text' },
        { path: 'dispatch.smart.employeeDirect', kind: 'text' },
        ...SMART_INTEGERS.map((leaf) => integer(`dispatch.smart.${leaf}`)),
        { path: 'dispatch.smart.declineReasons', kind: 'list' },
        { path: 'dispatch.smart.escalation', kind: 'json' },
        { path: 'dispatch.smart.areaModes', kind: 'json' },
        { path: 'dispatch.smart.windows', kind: 'list' },
        // Phase 2 (handoff 82): batch matching, soon-free couriers, stacking.
        ...PHASE2_STATES.map((leaf) => ({ path: `dispatch.smart.${leaf}`, kind: 'text' as const })),
        ...PHASE2_INTEGERS.map((leaf) => integer(`dispatch.smart.${leaf}`)),
      ];
    // The delay watch and rescue (handoff 96): one admin, the dispatch key.
    case 'eta-watch':
      return [
        ...ETA_WATCH_TEXTS.map((leaf) => ({
          path: `dispatch.etaWatch.${leaf}`,
          kind: 'text' as const,
        })),
        ...ETA_WATCH_INTEGERS.map((leaf) => integer(`dispatch.etaWatch.${leaf}`)),
        { path: 'dispatch.etaWatch.autoRescue.employeesOnly', kind: 'boolean' },
        { path: 'dispatch.etaWatch.aiExplanation', kind: 'boolean' },
      ];
    // The cold-chain limit (and cold jobs first) in its own section, which a second admin
    // approves (Hassan L4, package 81): a looser limit risks food safety.
    case 'cold-chain-dispatch':
      return [{ path: 'dispatch.smart.coldChain', kind: 'json' }];
    // Paid routing sits with the pay boost: both cost money, so a second admin approves
    // (Hassan M2, package 80).
    case 'dispatch-pay-boost':
      return [
        { path: 'dispatch.smart.eta', kind: 'json' },
        { path: 'dispatch.smart.payBoost.enabled', kind: 'boolean' },
        integer('dispatch.smart.payBoost.fromRound'),
        integer('dispatch.smart.payBoost.percent'),
        integer('dispatch.smart.payBoost.capMinor'),
      ];
    case 'planner':
      return [
        { path: 'dispatch.planner.windows', kind: 'list' },
        { path: 'dispatch.planner.roadMatrix.state', kind: 'text' },
        ...PLANNER_INTEGERS.map((leaf) => integer(`dispatch.planner.${leaf}`)),
        ...PLANNER_NUMBERS.map((leaf) => ({
          path: `dispatch.planner.${leaf}`,
          kind: 'number' as const,
        })),
        ...PLANNER_BOOLEANS.map((leaf) => ({
          path: `dispatch.planner.${leaf}`,
          kind: 'boolean' as const,
        })),
      ];
    case 'courier-pay':
      return [
        ...Object.keys(config.payouts.earnings.vehicles).flatMap((vehicle) => [
          integer(`payouts.earnings.vehicles.${vehicle}.perDelivery`),
          integer(`payouts.earnings.vehicles.${vehicle}.perKm`),
        ]),
        integer('payouts.earnings.coldChainBonus.ambient'),
        integer('payouts.earnings.coldChainBonus.chilled'),
        integer('payouts.earnings.coldChainBonus.frozen'),
        integer('payouts.earnings.waiting.freeMinutes'),
        integer('payouts.earnings.waiting.perMinute'),
        integer('payouts.earnings.waiting.maxPaidMinutes'),
      ];
    case 'courier-rules':
      return [
        { path: 'fleet.vehicleTypes', kind: 'list' },
        { path: 'fleet.documents', kind: 'list' },
      ];
    case 'service-level':
      return [
        integer('delivery.promise.onDemandMinutes'),
        integer('delivery.serviceLevel.onDemandMinutes'),
        { path: 'delivery.serviceLevel.onTimeTargetPercent', kind: 'number' },
      ];
    case 'scheduling':
      return [
        integer('delivery.scheduling.minLeadMinutes'),
        integer('delivery.scheduling.maxDaysAhead'),
        integer('delivery.scheduling.minWindowMinutes'),
      ];
    case 'operating-hours':
      return [
        { path: 'delivery.operatingHours', kind: 'json' },
        ...areas.map((area) => ({
          path: `delivery.areaHours.${area.code}`,
          kind: 'json' as const,
        })),
      ];
    case 'recipient-texts':
      return [
        ...SMS_KINDS.map((kind) => ({
          path: `notifications.sms.templates.${kind}`,
          kind: 'text' as const,
        })),
        { path: 'notifications.sms.arriving.enabled', kind: 'boolean' },
        integer('notifications.sms.arriving.radiusMetres'),
        { path: 'notifications.sms.translations', kind: 'json' },
        // Package 91: the outside-light reminder of night drops, a text to recipients.
        { path: 'safety.nightDrop.text', kind: 'text' },
      ];
    // The Market's AI settings (handoff 84): one senior admin, audited. The Market's own regions
    // (`ai.routing`) are file only; which route kinds may process outside them, and each
    // capability's routes in order, are settings (package 85, ADR-0003).
    // Parcel scanning and labels (package 93): one operations admin, audited.
    case 'scanning':
      return [
        { path: 'delivery.scanning.pickup', kind: 'text' },
        { path: 'delivery.scanning.dropoff', kind: 'text' },
        { path: 'delivery.scanning.allowManualEntry', kind: 'boolean' },
        { path: 'delivery.scanning.labelFormat', kind: 'text' },
        integer('delivery.scanning.maxParcels'),
        integer('delivery.scanning.pointRetentionDays'),
        { path: 'delivery.scanning.areas', kind: 'json' },
        { path: 'delivery.scanning.merchants', kind: 'json' },
      ];
    case 'ai':
      return [
        { path: 'ai.stopped', kind: 'boolean' },
        { path: 'ai.capabilities', kind: 'json' },
        integer('ai.caps.marketDayMicroUsd'),
        integer('ai.caps.marketMonthMicroUsd'),
        { path: 'ai.caps.capabilityDayMicroUsd', kind: 'json' },
        { path: 'ai.models.write', kind: 'list' },
        { path: 'ai.outsideRegion', kind: 'list' },
        { path: 'ai.routes', kind: 'json' },
      ];
    // Incidents and claims (handoff 92): types on/off with their SLA hours, outside sources, and
    // the money limits of an outcome. Two admins (the credit limits move money).
    case 'incidents':
      return [
        // One switch and one SLA per type, so the panel edits them as plain fields.
        ...INCIDENT_TYPE_CODES.flatMap((type) => [
          { path: `incidents.types.${type}.enabled`, kind: 'boolean' as const },
          integer(`incidents.types.${type}.slaHours`),
        ]),
        { path: 'incidents.sources.courier', kind: 'boolean' },
        { path: 'incidents.sources.merchant', kind: 'boolean' },
        { path: 'incidents.sources.tracking', kind: 'boolean' },
        integer('incidents.credit.maxAmount'),
        integer('incidents.credit.approvalThreshold'),
        integer('incidents.courierAdjustment.maxAmount'),
      ];
    // The seller SLA (handoff 101): one admin (operations), audited; gating starts in shadow.
    case 'seller-sla':
      return [
        { path: 'delivery.sellers.sla.readyGating', kind: 'text' },
        integer('delivery.sellers.latePickupMinutes'),
        ...SELLER_SLA_INTEGERS.map((leaf) => integer(`delivery.sellers.sla.${leaf}`)),
      ];
    // Address memory and automatic arrival (package 94): one admin, audited.
    case 'places':
      return [
        { path: 'places.autoArrival.mode', kind: 'text' },
        integer('places.autoArrival.radiusMetres'),
        integer('places.autoArrival.dwellSeconds'),
        integer('places.autoArrival.maxAccuracyMetres'),
        integer('places.autoArrival.undoSeconds'),
        { path: 'places.notes.enabled', kind: 'boolean' },
        { path: 'places.notes.accessCodes', kind: 'boolean' },
        integer('places.notes.retentionDays'),
        integer('places.notes.maxLength'),
        integer('places.notes.maxPerCourierPerDay'),
        integer('places.notes.maxPerPlace'),
        { path: 'places.learnedPin.enabled', kind: 'boolean' },
        integer('places.learnedPin.minSamples'),
        integer('places.learnedPin.maxSamples'),
        integer('places.learnedPin.maxShiftMetres'),
        { path: 'places.lowConfidence.warn', kind: 'boolean' },
        integer('places.lowConfidence.pinGapMetres'),
      ];
    // Demand forecast and shift suggestions (handoff 100): the dispatcher's planning numbers.
    case 'forecasting':
      return [
        { path: 'forecasting.state', kind: 'text' },
        ...FORECASTING_INTEGERS.map((leaf) => integer(`forecasting.${leaf}`)),
        { path: 'forecasting.deliveriesPerCourierHour', kind: 'number' },
        { path: 'forecasting.events', kind: 'list' },
      ];
    // The quote's ETA and validity (package 109): one admin (operations), audited; no price.
    case 'quote-terms':
      return [
        integer('delivery.quoteTerms.validMinutes'),
        integer('delivery.quoteTerms.pickupEtaMinutes'),
        integer('delivery.quoteTerms.averageSpeedKmh'),
        integer('delivery.quoteTerms.dropoffStopMinutes'),
      ];
    // Cash out now (handoff 97): money, so a second admin approves.
    case 'payouts-instant':
      return [
        { path: 'payouts.instant.state', kind: 'text' },
        ...INSTANT_INTEGERS.map((leaf) => integer(`payouts.instant.${leaf}`)),
        { path: 'payouts.instant.hours.from', kind: 'text' },
        { path: 'payouts.instant.hours.to', kind: 'text' },
      ];
    // The public merchant API v1 (package 104): one admin, audited. Whether the Market may be a
    // sandbox, and its sandbox courier, are file only.
    case 'merchant-api':
      return [
        { path: 'merchantApi.enabled', kind: 'boolean' },
        { path: 'merchantApi.openSignUp', kind: 'boolean' },
        integer('merchantApi.defaultRequestsPerMinute'),
        integer('merchantApi.maxRequestsPerMinute'),
        integer('merchantApi.idempotencyHours'),
        integer('merchantApi.defaultPageSize'),
        integer('merchantApi.maxPageSize'),
        { path: 'merchantApi.sandbox.enabled', kind: 'boolean' },
        { path: 'merchantApi.plugins.shopify', kind: 'boolean' },
        { path: 'merchantApi.plugins.woocommerce', kind: 'boolean' },
        { path: 'merchantApi.webhookHosts', kind: 'list' },
      ];
    // Courier safety (package 91): one admin, audited (operations); nothing here moves money.
    case 'safety':
      return [
        { path: 'safety.emergency.enabled', kind: 'boolean' },
        integer('safety.emergency.heartbeatSeconds'),
        { path: 'safety.emergency.onCallEmails', kind: 'list' },
        { path: 'safety.checkIn.state', kind: 'text' },
        { path: 'safety.checkIn.nightStart', kind: 'text' },
        { path: 'safety.checkIn.nightEnd', kind: 'text' },
        integer('safety.checkIn.intervalMinutes'),
        integer('safety.checkIn.graceMinutes'),
        { path: 'safety.checkIn.flaggedPlaces', kind: 'boolean' },
        { path: 'safety.reports.enabled', kind: 'boolean' },
        integer('safety.reports.avoidDays'),
        integer('safety.reports.avoidRadiusMetres'),
        { path: 'safety.reports.avoidMode', kind: 'text' },
        integer('safety.reports.flagDays'),
        integer('safety.reports.flagRadiusMetres'),
        { path: 'safety.zones.enabled', kind: 'boolean' },
        integer('safety.zones.maxHours'),
        integer('safety.zones.noticeRadiusMetres'),
        { path: 'safety.longStop.state', kind: 'text' },
        integer('safety.longStop.stillMinutes'),
        integer('safety.longStop.stillRadiusMetres'),
        integer('safety.longStop.stopRadiusMetres'),
        integer('safety.longStop.answerMinutes'),
        { path: 'safety.nightDrop.enabled', kind: 'boolean' },
        integer('safety.positionRetentionHours'),
      ];
    case 'merchant-portal':
      return [
        { path: 'merchantPortal.signUpMode', kind: 'text' },
        { path: 'merchantPortal.secondFactor', kind: 'text' },
        { path: 'merchantPortal.businessNumberRequired', kind: 'boolean' },
        { path: 'merchantPortal.features.bulkImport', kind: 'boolean' },
        { path: 'merchantPortal.features.scheduledOrders', kind: 'boolean' },
        { path: 'merchantPortal.features.apiKeys', kind: 'boolean' },
        { path: 'merchantPortal.features.webhooks', kind: 'boolean' },
        { path: 'merchantPortal.features.plugins', kind: 'boolean' },
        { path: 'merchantPortal.features.billing', kind: 'boolean' },
        integer('merchantPortal.maxImportRows'),
        integer('merchantPortal.importRowsPerHour'),
        integer('merchantPortal.verifyLinkHours'),
        integer('merchantPortal.inviteLinkHours'),
        integer('merchantPortal.maxTeamMembers'),
      ];
    case 'service-areas':
      return areas.flatMap((area) => [
        { path: `areas.${area.code}.deliveryEnabled`, kind: 'boolean' as const },
        { path: `areas.${area.code}.boundary`, kind: 'polygon' as const },
      ]);
    case 'communications':
      return [
        { path: 'communications.masking.enabled', kind: 'boolean' },
        { path: 'communications.masking.provider', kind: 'text' },
        { path: 'communications.masking.poolNumbers', kind: 'list' },
        integer('communications.masking.sessionMinutesAfterEnd'),
        integer('communications.masking.callCodeSeconds'),
        { path: 'communications.masking.dialablePrefixes', kind: 'list' },
        integer('communications.masking.wrongCodesPerMinute'),
        { path: 'communications.masking.smsRelay', kind: 'boolean' },
        { path: 'communications.masking.recipientCallback', kind: 'text' },
        { path: 'communications.chat.recipientEnabled', kind: 'boolean' },
        { path: 'communications.chat.dispatcherEnabled', kind: 'boolean' },
        integer('communications.chat.maxLength'),
        integer('communications.chat.messagesPer10Minutes'),
        { path: 'communications.chat.redactContactDetails', kind: 'boolean' },
        { path: 'communications.chat.blockedWords', kind: 'list' },
        { path: 'communications.chat.quickReplies', kind: 'json' },
        integer('communications.transcriptRetentionDays'),
      ];
  }
}

const parts = (path: string): string[] => path.split('.');

/** A leaf's value in a configuration (or the areas), undefined when absent. */
export function readLeaf(
  path: string,
  config: MarketConfig,
  areas: readonly ServiceArea[],
): unknown {
  const steps = parts(path);
  if (steps[0] === 'areas') {
    const area = areas.find((item) => item.code === steps[1]);
    if (area === undefined) return undefined;
    return steps[2] === 'boundary' ? (area.boundary ?? null) : area.deliveryEnabled;
  }
  // Absent in the file means every vehicle type of the rate card.
  if (path === 'fleet.vehicleTypes') {
    return config.fleet.vehicleTypes ?? Object.keys(config.delivery.rateCard.vehicles);
  }
  let node: unknown = config;
  for (const step of steps) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, step)) return undefined;
    node = (node as Record<string, unknown>)[step];
  }
  return node;
}

const UNSAFE_STEPS = new Set(['__proto__', 'constructor', 'prototype']);

/** Sets a leaf in a mutable copy; the parent objects exist for every leaf of {@link leavesOf}. */
function writeLeaf(target: Record<string, unknown>, path: string, value: unknown): void {
  const steps = parts(path);
  // Defence in depth: stored paths are whitelisted (checkLeaves), but a row written past the
  // API must never reach an object's prototype.
  if (steps.some((step) => UNSAFE_STEPS.has(step))) return;
  const last = steps.pop()!;
  let node = target;
  for (const step of steps) {
    if (!Object.hasOwn(node, step)) return;
    const next = node[step];
    if (typeof next !== 'object' || next === null) return;
    node = next as Record<string, unknown>;
  }
  // Hours set to none: the Market's are always open, an area's follow the Market's.
  if (value === null && (last === 'operatingHours' || steps.at(-1) === 'areaHours')) {
    delete node[last];
    return;
  }
  node[last] = value;
}

function kindHolds(kind: LeafKind, value: unknown): boolean {
  switch (kind) {
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'text':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'json':
      return value === null || (typeof value === 'object' && !Array.isArray(value));
    case 'list':
      return Array.isArray(value);
    case 'polygon':
      return value === null || polygonOf(value) !== undefined;
  }
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * A drawn boundary as stored: 3 to {@link MAX_BOUNDARY_POINTS} distinct `[lng, lat]` corners
 * (the ring is closed implicitly; a repeated first corner at the end is dropped), each a valid
 * position, with an area larger than zero. Undefined for anything else.
 */
export function polygonOf(value: unknown): readonly LngLat[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_BOUNDARY_POINTS + 1) return undefined;
  const points: LngLat[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length !== 2) return undefined;
    const [lng, lat] = item as unknown[];
    if (!finite(lng) || !finite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return undefined;
    points.push([lng, lat]);
  }
  const first = points[0];
  const last = points.at(-1);
  if (points.length > 1 && first![0] === last![0] && first![1] === last![1]) points.pop();
  if (points.length < 3 || points.length > MAX_BOUNDARY_POINTS) return undefined;
  let twiceArea = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[(i + 1) % points.length]!;
    twiceArea += x1 * y2 - x2 * y1;
  }
  return Math.abs(twiceArea) > 1e-12 ? points : undefined;
}

/** Whether a point lies inside a boundary (even-odd rule; a point on an edge may go either way). */
export function insideBoundary(point: LngLat, boundary: readonly LngLat[]): boolean {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = boundary.length - 1; i < boundary.length; j = i, i += 1) {
    const [xi, yi] = boundary[i]!;
    const [xj, yj] = boundary[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Checks a section's values by their leaves only (unknown leaf, wrong kind). The Market file's
 * rules (ranges, placeholders) are checked by {@link MarketOverrides.preview}. Answers issues as
 * `path: message`, never values.
 */
export function checkLeaves(
  section: SettingSection,
  values: Readonly<Record<string, unknown>>,
  config: MarketConfig,
  areas: readonly ServiceArea[],
): readonly string[] {
  const leaves = new Map(leavesOf(section, config, areas).map((leaf) => [leaf.path, leaf.kind]));
  const issues: string[] = [];
  for (const [path, value] of Object.entries(values)) {
    // An area's hours when the caller does not list the areas (a stored change applied again):
    // the code's form is checked here, the hours by the Market file's rules. With the areas
    // listed, only a known area's hours are a setting.
    const kind =
      leaves.get(path) ??
      (section === 'operating-hours' && areas.length === 0 && AREA_HOURS.test(path)
        ? ('json' as const)
        : undefined);
    if (kind === undefined) issues.push(`${path}: not a setting of ${section}`);
    else if (!kindHolds(kind, value)) issues.push(`${path}: must be ${kind}`);
  }
  if (section === 'sign-in') issues.push(...looserSessionIssues(values, config));
  if (section === 'ai') issues.push(...aiModelIssues(values));
  if (section === 'courier-rules' && Array.isArray(values['fleet.documents'])) {
    issues.push(...mandatoryDocumentIssues(values['fleet.documents'], config));
  }
  return issues.slice(0, 20);
}

/**
 * A model an admin names must be a family of the checked-in route catalogue (handoff 84): the
 * panel never types a model id, and a family outside the catalogue would never route anyway.
 */
function aiModelIssues(values: Readonly<Record<string, unknown>>): string[] {
  const issues: string[] = [];
  const list = values['ai.models.write'];
  if (Array.isArray(list)) {
    issues.push(
      ...list
        .filter((family) => typeof family !== 'string' || !AI_MODEL_FAMILIES.includes(family))
        .slice(0, 3)
        .map(() => 'ai.models.write: must name models of the approved catalogue'),
    );
  }
  // Package 85: a route kind of the catalogue, and catalogue routes only (never a typed host).
  const outside = values['ai.outsideRegion'];
  if (
    Array.isArray(outside) &&
    outside.some(
      (kind) => typeof kind !== 'string' || !(ROUTE_KINDS as readonly string[]).includes(kind),
    )
  ) {
    issues.push('ai.outsideRegion: must name route kinds of the approved catalogue');
  }
  const routes = values['ai.routes'];
  if (typeof routes === 'object' && routes !== null && !Array.isArray(routes)) {
    for (const list of Object.values(routes as Record<string, unknown>)) {
      if (
        !Array.isArray(list) ||
        list.some((id) => typeof id !== 'string' || !AI_ROUTE_IDS.includes(id))
      ) {
        issues.push('ai.routes: must name routes of the approved catalogue');
        break;
      }
    }
  }
  return issues;
}

/**
 * The admin session can only get stricter at run time (owner decision 2026-12-16): no session
 * time above the Market file's, so a change cannot keep a stolen session alive longer. Two-step
 * sign-in is not a setting at all.
 */
const MIN_SESSION_MINUTES = 5;

function looserSessionIssues(
  values: Readonly<Record<string, unknown>>,
  config: MarketConfig,
): string[] {
  const file = config.identity.sessions.admin;
  if (file === undefined) return ['identity.sessions.admin: the Market has no admin sessions'];
  const issues: string[] = [];
  for (const leaf of ['idleTimeoutMinutes', 'absoluteLifetimeMinutes'] as const) {
    const path = `identity.sessions.admin.${leaf}`;
    const value = values[path];
    if (typeof value === 'number' && value > file[leaf]) {
      issues.push(`${path}: must not be longer than the Market's ${file[leaf]} minutes`);
    }
    // Shorter than this would sign dispatchers out in the middle of their work.
    if (typeof value === 'number' && value < MIN_SESSION_MINUTES) {
      issues.push(`${path}: must be at least ${MIN_SESSION_MINUTES} minutes`);
    }
  }
  return issues;
}

/**
 * The vetting floor of the courier rules (security review of the follow-ups, M1/M2): a document
 * the Market file names in `fleet.mandatoryDocuments` stays required, keeps its expiry, applies
 * to no fewer couriers than in the file (vehicle types, employment types, cold chain) and keeps
 * its per-vehicle scope. Two admins can make the rules stricter, never weaker than this.
 */
function mandatoryDocumentIssues(documents: readonly unknown[], config: MarketConfig): string[] {
  const issues: string[] = [];
  // Absent scope applies to everyone; a narrower list (or none where the file has none) weakens.
  const covers = (wide: readonly string[] | undefined, narrow: readonly string[] | undefined) =>
    wide === undefined || (narrow !== undefined && narrow.every((item) => wide.includes(item)));
  for (const type of config.fleet.mandatoryDocuments ?? []) {
    const file = config.fleet.documents.find((document) => document.type === type);
    if (file === undefined) continue;
    const row = documents.find(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null && (item as { type?: unknown }).type === type,
    );
    const weaker =
      row === undefined ||
      row['perVehicle'] !== file.perVehicle ||
      (file.expires && row['expires'] !== true) ||
      (!file.coldChainOnly && row['coldChainOnly'] === true) ||
      !covers(row['vehicleTypes'] as string[] | undefined, file.vehicleTypes) ||
      !covers(row['employmentTypes'] as string[] | undefined, file.employmentTypes);
    if (weaker) issues.push(`fleet.documents: ${type} is a mandatory document of the Market`);
  }
  return issues;
}

interface Applied {
  readonly signature: string;
  readonly config: MarketConfig;
}

/**
 * The approved changes of every hosted Market, kept in memory and refreshed by
 * `MarketOverridesRefresher`, and the configuration they make. `MarketRegistry.get` and the
 * service area directory read through it, so every module sees a change without a deploy, from
 * its `effectiveFrom` on. The merged configuration is cached until the set of changes in force
 * changes. A section whose changed values break the file's rules (which the settings module
 * refuses before storing) is left at its defaults and logged, never half applied.
 */
export class MarketOverrides {
  private readonly logger = new Logger('MarketOverrides');
  readonly #entries = new Map<MarketId, readonly OverrideEntry[]>();
  readonly #applied = new Map<MarketId, Applied>();

  constructor(private readonly clock: Clock) {}

  /** Replaces a Market's approved changes (any order). */
  set(marketId: MarketId, entries: readonly OverrideEntry[]): void {
    this.#entries.set(marketId, [...entries].sort(compareEntries));
  }

  /** The change in force of each section now (or at `at`): the latest that started by then. */
  inForce(
    marketId: MarketId,
    at: Temporal.Instant = this.clock.now(),
  ): ReadonlyMap<SettingSection, OverrideEntry> {
    const now = at.epochNanoseconds;
    const current = new Map<SettingSection, OverrideEntry>();
    for (const entry of this.#entries.get(marketId) ?? []) {
      if (entry.effectiveFrom.epochNanoseconds <= now) current.set(entry.section, entry);
    }
    return current;
  }

  /**
   * The configuration in force: the defaults with every section's change in force applied, now
   * or at an earlier instant (courier pay of a delivery made before a change, Hassan M1).
   */
  apply(marketId: MarketId, defaults: MarketConfig, at?: Temporal.Instant): MarketConfig {
    const current = this.inForce(marketId, at);
    const sections = [...current.values()].filter(
      (entry) => entry.section !== 'service-areas' && entry.values !== null,
    );
    if (sections.length === 0) return defaults;
    const signature = sections.map((entry) => entry.id).join(',');
    const cached = this.#applied.get(marketId);
    if (cached?.signature === signature) return cached.config;
    let config = defaults;
    for (const entry of sections) {
      // A stored row is checked again, leaf by leaf, before it touches the configuration.
      const values = withoutMovedLeaves(entry.section, entry.values!);
      const leafIssues = checkLeaves(entry.section, values, defaults, []);
      const next =
        leafIssues.length > 0
          ? ({ ok: false, issues: leafIssues } as const)
          : withSection(config, values);
      if (next.ok) config = next.config;
      else {
        this.logger.error(
          { marketId, section: entry.section, changeId: entry.id, issues: next.issues },
          'A setting change breaks the Market rules; its section keeps the defaults',
        );
      }
    }
    // Only the configuration of now is cached; a read at an earlier instant must not displace it.
    if (at === undefined) this.#applied.set(marketId, { signature, config });
    return config;
  }

  /** Whether an area takes deliveries now: its change in force, else undefined (the file). */
  areaEnabled(marketId: MarketId, code: string): boolean | undefined {
    const value =
      this.inForce(marketId).get('service-areas')?.values?.[`areas.${code}.deliveryEnabled`];
    return typeof value === 'boolean' ? value : undefined;
  }

  /**
   * The boundary drawn for an area in the change in force, or null when none is drawn. A stored
   * value that is not a valid boundary counts as none (checked again here, like `apply`).
   */
  areaBoundary(marketId: MarketId, code: string): readonly LngLat[] | null {
    const value = this.inForce(marketId).get('service-areas')?.values?.[`areas.${code}.boundary`];
    return polygonOf(value) ?? null;
  }

  /**
   * The configuration a proposed change of one section would make over the changes in force
   * now, checked by the file's rules: its issues as `path: message`, or none.
   */
  preview(
    marketId: MarketId,
    defaults: MarketConfig,
    section: SettingSection,
    values: Readonly<Record<string, unknown>> | null,
    areas: readonly ServiceArea[],
  ): readonly string[] {
    if (values === null) return [];
    const leafIssues = checkLeaves(section, values, defaults, areas);
    if (leafIssues.length > 0) return leafIssues;
    if (section === 'service-areas') return [];
    const others = [...this.inForce(marketId).values()].filter(
      (entry) =>
        entry.section !== section && entry.section !== 'service-areas' && entry.values !== null,
    );
    let config = defaults;
    for (const entry of others) {
      const next = withSection(config, withoutMovedLeaves(entry.section, entry.values!));
      if (next.ok) config = next.config;
    }
    const checked = withSection(config, values);
    return checked.ok ? [] : checked.issues;
  }
}

function withSection(
  config: MarketConfig,
  values: Readonly<Record<string, unknown>>,
): ReturnType<typeof checkMarketConfig> {
  const copy = structuredClone(config) as unknown as Record<string, unknown>;
  for (const [path, value] of Object.entries(values)) {
    if (!path.startsWith('areas.')) writeLeaf(copy, path, value);
  }
  return checkMarketConfig(copy);
}
