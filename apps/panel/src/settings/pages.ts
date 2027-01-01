import type { SettingLeaf, SettingSection } from './types.ts';
import type { Unit } from './units.ts';

// How each settings page lays out its leaves: cards of fields, each with its unit and the
// message keys of its label and help. Keys never hold a "." (next-intl), so a leaf's path maps
// to a field id. Vehicles, areas and texts come from the leaves the API lists for the Market.

export interface FieldSpec {
  readonly path: string;
  readonly unit: Unit;
  readonly labelKey: string;
  readonly labelValues?: Readonly<Record<string, string>>;
  readonly helpKey?: string;
  readonly helpValues?: Readonly<Record<string, string>>;
  /** The values a `choice` field offers; their labels are `settings.choice.<id>.<value>`. */
  readonly choices?: readonly string[];
}

export interface CardSpec {
  readonly id: string;
  readonly titleKey: string;
  readonly titleValues?: Readonly<Record<string, string>>;
  readonly fields: readonly FieldSpec[];
}

/** The settings pages in menu order: their link ids are the section names. */
export const SETTING_PAGES: readonly SettingSection[] = [
  'sign-in',
  'service-areas',
  'operating-hours',
  'recipient-texts',
  'seller-sla',
  'quote-terms',
  'communications',
  'rate-card',
  'surcharges',
  'dispatch-rules',
  'smart-dispatch',
  'eta-watch',
  'cold-chain-dispatch',
  'scheduling',
  'service-level',
  'planner',
  'weather',
  'forecasting',
  'courier-pay',
  'dispatch-pay-boost',
  'payouts-instant',
  'incentives',
  'courier-rules',
  'ai',
  'places',
];

export function isSettingPage(value: string): value is SettingSection {
  return (SETTING_PAGES as readonly string[]).includes(value);
}

/** The states of a smart dispatch feature (off, shadow: computed and shown only, on). */
const FEATURE_STATES = ['off', 'shadow', 'on'] as const;

const field = (path: string, unit: Unit, id: string): FieldSpec => ({
  path,
  unit,
  labelKey: `settings.field.${id}`,
  helpKey: `settings.help.${id}`,
});

const FIXED: Readonly<Record<string, FieldSpec>> = Object.fromEntries(
  [
    field('delivery.rateCard.coldChainSurcharge.ambient', 'money', 'cold-ambient'),
    field('delivery.rateCard.coldChainSurcharge.chilled', 'money', 'cold-chilled'),
    field('delivery.rateCard.coldChainSurcharge.frozen', 'money', 'cold-frozen'),
    field('delivery.rateCard.scheduledDiscountBps', 'bps', 'scheduled-discount'),
    field('delivery.rateCard.minimumFare', 'money', 'minimum-fare'),
    field('delivery.rateCard.waiting.freeMinutes', 'minutes', 'charge-waiting-free'),
    field('delivery.rateCard.waiting.perMinute', 'money', 'charge-waiting-per-minute'),
    field('delivery.rateCard.waiting.maxChargedMinutes', 'minutes', 'charge-waiting-max'),
    field('delivery.surcharges.peak.bps', 'bps', 'peak-share'),
    field('delivery.surcharges.weather.bps', 'bps', 'weather-share'),
    field('delivery.surcharges.holiday.amount', 'money', 'holiday-amount'),
    field('delivery.surcharges.weather.active', 'toggle', 'weather-active'),
    field('dispatch.preferEmployed', 'toggle', 'prefer-employed'),
    field('identity.sessions.admin.idleTimeoutMinutes', 'minutes', 'admin-idle'),
    field('identity.sessions.admin.absoluteLifetimeMinutes', 'minutes', 'admin-lifetime'),
    {
      ...field('dispatch.mode', 'choice', 'dispatch-mode'),
      choices: ['automatic', 'assisted', 'manual'],
    },
    field('dispatch.offerTimeoutSeconds', 'seconds', 'offer-timeout'),
    field('dispatch.waveSize', 'count', 'wave-size'),
    field('dispatch.maxRounds', 'count', 'max-rounds'),
    field('dispatch.searchRadiusMetres', 'km', 'search-radius'),
    field('dispatch.candidateLimit', 'count', 'candidate-limit'),
    field('dispatch.scheduledLeadMinutes', 'minutes', 'scheduled-lead'),
    field('dispatch.onDemandTargetMinutes', 'minutes', 'on-demand-target'),
    field('delivery.promise.onDemandMinutes', 'minutes', 'promise'),
    field('delivery.serviceLevel.onDemandMinutes', 'minutes', 'on-time-minutes'),
    field('delivery.serviceLevel.onTimeTargetPercent', 'percent', 'on-time-target'),
    field('delivery.scheduling.minLeadMinutes', 'minutes', 'min-lead'),
    field('delivery.scheduling.maxDaysAhead', 'days', 'max-days-ahead'),
    field('delivery.scheduling.minWindowMinutes', 'minutes', 'min-window'),
    field('notifications.sms.templates.booked', 'text', 'sms-booked'),
    field('notifications.sms.templates.delayed', 'text', 'sms-delayed'),
    field('notifications.sms.templates.on_the_way', 'text', 'sms-on-the-way'),
    field('notifications.sms.templates.delivered', 'text', 'sms-delivered'),
    field('notifications.sms.templates.failed', 'text', 'sms-failed'),
    field('notifications.sms.templates.arriving', 'text', 'sms-arriving'),
    field('notifications.sms.arriving.enabled', 'toggle', 'sms-arriving-enabled'),
    field('notifications.sms.arriving.radiusMetres', 'metres', 'sms-arriving-radius'),
    {
      ...field('dispatch.smart.scoring', 'choice', 'smart-scoring'),
      choices: FEATURE_STATES,
    },
    {
      ...field('dispatch.smart.employeeDirect', 'choice', 'smart-employee-direct'),
      choices: FEATURE_STATES,
    },
    field('dispatch.smart.employeeLeadMinutes', 'minutes', 'smart-employee-lead'),
    field('dispatch.smart.idleMinutesPerHour', 'minutes', 'smart-idle-per-hour'),
    field('dispatch.smart.idleMaxMinutes', 'minutes', 'smart-idle-max'),
    field('dispatch.smart.fairnessMinutesPerDelivery', 'minutes', 'smart-fairness-per-delivery'),
    field('dispatch.smart.fairnessMaxMinutes', 'minutes', 'smart-fairness-max'),
    field('dispatch.smart.reliabilityMaxMinutes', 'minutes', 'smart-reliability-max'),
    {
      ...field('dispatch.smart.batch.state', 'choice', 'smart-batch'),
      choices: FEATURE_STATES,
    },
    field('dispatch.smart.batch.intervalSeconds', 'seconds', 'smart-batch-interval'),
    field('dispatch.smart.batch.maxJobs', 'count', 'smart-batch-max-jobs'),
    {
      ...field('dispatch.smart.soonFree.state', 'choice', 'smart-soon-free'),
      choices: FEATURE_STATES,
    },
    field('dispatch.smart.soonFree.withinMinutes', 'minutes', 'smart-soon-free-within'),
    {
      ...field('dispatch.smart.stacking.state', 'choice', 'smart-stacking'),
      choices: FEATURE_STATES,
    },
    field('dispatch.smart.stacking.maxOrders', 'count', 'smart-stacking-max-orders'),
    field('dispatch.smart.stacking.pickupRadiusMetres', 'metres', 'smart-stacking-radius'),
    field('dispatch.smart.stacking.detourMaxMinutes', 'minutes', 'smart-stacking-detour'),
    field('dispatch.smart.stacking.pickupExtraMinutes', 'minutes', 'smart-stacking-pickup-extra'),
    field('dispatch.smart.payBoost.enabled', 'toggle', 'boost-enabled'),
    field('dispatch.smart.payBoost.fromRound', 'count', 'boost-from-round'),
    field('dispatch.smart.payBoost.percent', 'count', 'boost-percent'),
    field('dispatch.smart.payBoost.capMinor', 'money', 'boost-cap'),
    field('dispatch.planner.cutOffMinutes', 'minutes', 'cut-off'),
    field('dispatch.planner.maxStopsPerRoute', 'count', 'max-stops'),
    field('dispatch.planner.serviceMinutesPerStop', 'minutes', 'service-minutes'),
    field('dispatch.planner.averageSpeedKmh', 'kmh', 'average-speed'),
    field('dispatch.planner.roadFactor', 'factor', 'road-factor'),
    field('dispatch.planner.lockManualEdits', 'toggle', 'lock-manual-edits'),
    field('dispatch.planner.roadLines', 'toggle', 'road-lines'),
    field('dispatch.planner.roadLineTimeoutMs', 'count', 'road-line-timeout'),
    field('dispatch.planner.roadLineCacheSeconds', 'seconds', 'road-line-cache'),
    {
      ...field('dispatch.planner.roadMatrix.state', 'choice', 'road-matrix-state'),
      choices: FEATURE_STATES,
    },
    field('dispatch.planner.roadMatrix.timeoutMs', 'count', 'road-matrix-timeout'),
    field('dispatch.planner.roadMatrix.maxPoints', 'count', 'road-matrix-max-points'),
    field('dispatch.planner.roadMatrix.cacheSeconds', 'seconds', 'road-matrix-cache'),
    field('dispatch.planner.roadMatrix.maxCallsPerRequest', 'count', 'road-matrix-max-calls'),
    field('dispatch.planner.roadMatrix.concurrency', 'count', 'road-matrix-concurrency'),
    field('payouts.earnings.coldChainBonus.ambient', 'money', 'bonus-ambient'),
    field('payouts.earnings.coldChainBonus.chilled', 'money', 'bonus-chilled'),
    field('payouts.earnings.coldChainBonus.frozen', 'money', 'bonus-frozen'),
    field('payouts.earnings.waiting.freeMinutes', 'minutes', 'waiting-free'),
    field('payouts.earnings.waiting.perMinute', 'money', 'waiting-per-minute'),
    field('payouts.earnings.waiting.maxPaidMinutes', 'minutes', 'waiting-max'),
    // Cash out now (handoff 97): money, so a second admin approves every change.
    {
      ...field('payouts.instant.state', 'choice', 'instant-state'),
      choices: FEATURE_STATES,
    },
    field('payouts.instant.feeFixed', 'money', 'instant-fee-fixed'),
    field('payouts.instant.feeBps', 'bps', 'instant-fee-share'),
    field('payouts.instant.feeMinimum', 'money', 'instant-fee-minimum'),
    field('payouts.instant.minimum', 'money', 'instant-minimum'),
    field('payouts.instant.maximum', 'money', 'instant-maximum'),
    field('payouts.instant.dailyCap', 'money', 'instant-daily-cap'),
    field('payouts.instant.perDay', 'count', 'instant-per-day'),
    field('payouts.instant.settleMinutes', 'minutes', 'instant-settle'),
    field('payouts.instant.hours.from', 'text', 'instant-hours-from'),
    field('payouts.instant.hours.to', 'text', 'instant-hours-to'),
    // AI gateway lite (handoff 84): the emergency stop and the Market's caps in US dollars.
    field('ai.stopped', 'toggle', 'ai-stopped'),
    field('ai.caps.marketDayMicroUsd', 'usd', 'ai-market-day'),
    field('ai.caps.marketMonthMicroUsd', 'usd', 'ai-market-month'),
    // Seller SLA and the order-ready signal (handoff 101).
    {
      ...field('delivery.sellers.sla.readyGating', 'choice', 'seller-ready-gating'),
      choices: FEATURE_STATES,
    },
    field('delivery.sellers.sla.offerLeadMinutes', 'minutes', 'seller-offer-lead'),
    field('delivery.sellers.sla.defaultPrepMinutes', 'minutes', 'seller-default-prep'),
    field('delivery.sellers.sla.maxPrepMinutes', 'minutes', 'seller-max-prep'),
    field('delivery.sellers.latePickupMinutes', 'minutes', 'seller-wait-tolerance'),
    field('delivery.sellers.sla.prepGraceMinutes', 'minutes', 'seller-prep-grace'),
    field('delivery.sellers.sla.prepOnTimeTargetPercent', 'count', 'seller-prep-target'),
    field('delivery.sellers.sla.notReadyMaxPercent', 'count', 'seller-not-ready-max'),
    field('delivery.sellers.sla.waitTargetMinutes', 'minutes', 'seller-wait-target'),
    // What a quote tells the merchant beside its price (package 109).
    field('delivery.quoteTerms.validMinutes', 'minutes', 'quote-valid'),
    field('delivery.quoteTerms.pickupEtaMinutes', 'minutes', 'quote-pickup-eta'),
    field('delivery.quoteTerms.averageSpeedKmh', 'kmh', 'quote-average-speed'),
    field('delivery.quoteTerms.dropoffStopMinutes', 'minutes', 'quote-dropoff-stop'),
    // Delay alerts and rescue (package 96).
    { ...field('dispatch.etaWatch.state', 'choice', 'eta-watch-state'), choices: ['off', 'on'] },
    field('dispatch.etaWatch.intervalSeconds', 'seconds', 'eta-watch-interval'),
    field('dispatch.etaWatch.atRiskMinutes', 'minutes', 'eta-watch-risk-minutes'),
    field('dispatch.etaWatch.atRiskPercent', 'percent', 'eta-watch-risk-percent'),
    field('dispatch.etaWatch.coldAtRiskMinutes', 'minutes', 'eta-watch-cold-minutes'),
    field('dispatch.etaWatch.lateGraceMinutes', 'minutes', 'eta-watch-grace'),
    field('dispatch.etaWatch.unassignedAssumeMinutes', 'minutes', 'eta-watch-unassigned'),
    field('dispatch.etaWatch.maxDeliveries', 'count', 'eta-watch-max'),
    {
      ...field('dispatch.etaWatch.etaSource', 'choice', 'eta-watch-source'),
      choices: ['straight', 'osrm'],
    },
    {
      ...field('dispatch.etaWatch.notify.recipient', 'choice', 'eta-watch-recipient'),
      choices: ['off', 'on'],
    },
    {
      ...field('dispatch.etaWatch.notify.merchant', 'choice', 'eta-watch-merchant'),
      choices: ['off', 'on'],
    },
    field('dispatch.etaWatch.notify.minDelayMinutes', 'minutes', 'eta-watch-min-delay'),
    {
      ...field('dispatch.etaWatch.autoRescue.state', 'choice', 'eta-watch-auto'),
      choices: FEATURE_STATES,
    },
    field('dispatch.etaWatch.autoRescue.minGainMinutes', 'minutes', 'eta-watch-min-gain'),
    field('dispatch.etaWatch.autoRescue.maxPerDelivery', 'count', 'eta-watch-max-rescues'),
    field('dispatch.etaWatch.autoRescue.employeesOnly', 'toggle', 'eta-watch-employees'),
    field('dispatch.etaWatch.aiExplanation', 'toggle', 'eta-watch-ai'),
    // Address memory and geofence arrival (package 94).
    {
      ...field('places.autoArrival.mode', 'choice', 'places-arrival-mode'),
      choices: FEATURE_STATES,
    },
    field('places.autoArrival.radiusMetres', 'metres', 'places-arrival-radius'),
    field('places.autoArrival.dwellSeconds', 'seconds', 'places-arrival-dwell'),
    field('places.autoArrival.maxAccuracyMetres', 'metres', 'places-arrival-accuracy'),
    field('places.autoArrival.undoSeconds', 'seconds', 'places-arrival-undo'),
    field('places.notes.enabled', 'toggle', 'places-notes-enabled'),
    field('places.notes.accessCodes', 'toggle', 'places-access-codes'),
    field('places.notes.retentionDays', 'days', 'places-notes-retention'),
    field('places.notes.maxLength', 'count', 'places-notes-length'),
    field('places.notes.maxPerCourierPerDay', 'count', 'places-notes-per-courier'),
    field('places.notes.maxPerPlace', 'count', 'places-notes-per-place'),
    field('places.learnedPin.enabled', 'toggle', 'places-pin-enabled'),
    field('places.learnedPin.minSamples', 'count', 'places-pin-min'),
    field('places.learnedPin.maxSamples', 'count', 'places-pin-max'),
    field('places.learnedPin.maxShiftMetres', 'metres', 'places-pin-shift'),
    field('places.lowConfidence.warn', 'toggle', 'places-warn'),
    field('places.lowConfidence.pinGapMetres', 'metres', 'places-warn-gap'),
    // Demand forecast and shift suggestions (handoff 100); its events are the events editor's.
    { ...field('forecasting.state', 'choice', 'forecast-state'), choices: FEATURE_STATES },
    field('forecasting.horizonDays', 'days', 'forecast-horizon'),
    field('forecasting.slotMinutes', 'minutes', 'forecast-slot'),
    field('forecasting.historyWeeks', 'count', 'forecast-history-weeks'),
    field('forecasting.minHistoryWeeks', 'count', 'forecast-min-history-weeks'),
    field('forecasting.recencyPercent', 'count', 'forecast-recency'),
    field('forecasting.deliveriesPerCourierHour', 'factor', 'forecast-per-courier-hour'),
    field('forecasting.bufferPercent', 'count', 'forecast-buffer'),
    field('forecasting.minCouriers', 'count', 'forecast-min-couriers'),
    field('forecasting.accuracyDays', 'days', 'forecast-accuracy-days'),
    field('forecasting.openShifts.minMinutes', 'minutes', 'open-shift-min'),
    field('forecasting.openShifts.maxPerCourierPerDay', 'count', 'open-shift-per-day'),
    field('forecasting.openShifts.claimCutoffMinutes', 'minutes', 'open-shift-cutoff'),
    // Courier incentives (handoff 98): money, so a second admin approves every change.
    { ...field('incentives.state', 'choice', 'incentive-state'), choices: FEATURE_STATES },
    field('incentives.kinds.peak', 'toggle', 'incentive-kind-peak'),
    field('incentives.kinds.challenge', 'toggle', 'incentive-kind-challenge'),
    field('incentives.kinds.streak', 'toggle', 'incentive-kind-streak'),
    field('incentives.kinds.guarantee', 'toggle', 'incentive-kind-guarantee'),
    field('incentives.kinds.referral', 'toggle', 'incentive-kind-referral'),
    field('incentives.limits.maxCampaignBudget', 'money', 'incentive-max-budget'),
    field('incentives.limits.monthlyBudget', 'money', 'incentive-monthly-budget'),
    field('incentives.limits.maxPerCourierPerDay', 'money', 'incentive-per-courier-day'),
    field('incentives.limits.maxCampaignDays', 'days', 'incentive-max-days'),
    field('incentives.limits.maxOpenCampaigns', 'count', 'incentive-max-open'),
    field('incentives.limits.settleMinutes', 'minutes', 'incentive-settle'),
    field('incentives.peak.perDelivery.default', 'money', 'incentive-peak-amount-default'),
    field('incentives.peak.perDelivery.max', 'money', 'incentive-peak-amount-max'),
    field(
      'incentives.challenge.deliveries.default',
      'count',
      'incentive-challenge-deliveries-default',
    ),
    field('incentives.challenge.deliveries.min', 'count', 'incentive-challenge-deliveries-min'),
    field('incentives.challenge.deliveries.max', 'count', 'incentive-challenge-deliveries-max'),
    field('incentives.challenge.reward.default', 'money', 'incentive-challenge-reward-default'),
    field('incentives.challenge.reward.max', 'money', 'incentive-challenge-reward-max'),
    field('incentives.streak.days.default', 'count', 'incentive-streak-days-default'),
    field('incentives.streak.days.min', 'count', 'incentive-streak-days-min'),
    field('incentives.streak.days.max', 'count', 'incentive-streak-days-max'),
    field('incentives.streak.minPerDay.default', 'count', 'incentive-streak-per-day-default'),
    field('incentives.streak.minPerDay.min', 'count', 'incentive-streak-per-day-min'),
    field('incentives.streak.minPerDay.max', 'count', 'incentive-streak-per-day-max'),
    field('incentives.streak.reward.default', 'money', 'incentive-streak-reward-default'),
    field('incentives.streak.reward.max', 'money', 'incentive-streak-reward-max'),
    field('incentives.guarantee.hourly.default', 'money', 'incentive-guarantee-hourly-default'),
    field('incentives.guarantee.hourly.max', 'money', 'incentive-guarantee-hourly-max'),
    field(
      'incentives.guarantee.minDeliveries.default',
      'count',
      'incentive-guarantee-deliveries-default',
    ),
    field('incentives.guarantee.minDeliveries.min', 'count', 'incentive-guarantee-deliveries-min'),
    field('incentives.guarantee.minDeliveries.max', 'count', 'incentive-guarantee-deliveries-max'),
    field(
      'incentives.referral.deliveries.default',
      'count',
      'incentive-referral-deliveries-default',
    ),
    field('incentives.referral.deliveries.min', 'count', 'incentive-referral-deliveries-min'),
    field('incentives.referral.deliveries.max', 'count', 'incentive-referral-deliveries-max'),
    field('incentives.referral.withinDays.default', 'days', 'incentive-referral-within-default'),
    field('incentives.referral.withinDays.min', 'days', 'incentive-referral-within-min'),
    field('incentives.referral.withinDays.max', 'days', 'incentive-referral-within-max'),
    field('incentives.referral.reward.default', 'money', 'incentive-referral-reward-default'),
    field('incentives.referral.reward.max', 'money', 'incentive-referral-reward-max'),
    field('incentives.tiers.enabled', 'toggle', 'incentive-tiers-enabled'),
    field('incentives.tiers.windowDays', 'days', 'incentive-tiers-window'),
    field('incentives.demandMap.enabled', 'toggle', 'incentive-demand-enabled'),
    field('incentives.demandMap.recentMinutes', 'minutes', 'incentive-demand-recent'),
    field('incentives.demandMap.busyAt', 'count', 'incentive-demand-busy'),
    field('incentives.demandMap.quietBelow', 'count', 'incentive-demand-quiet'),
    field('incentives.demandMap.busyGap', 'count', 'incentive-demand-gap'),
    field('incentives.demandMap.refreshSeconds', 'seconds', 'incentive-demand-refresh'),
    // Calls and chat (handoff 90); the lists and quick replies are the editor's.
    field('communications.masking.enabled', 'toggle', 'comms-masking'),
    {
      ...field('communications.masking.provider', 'choice', 'comms-provider'),
      choices: ['twilio', 'none'],
    },
    field('communications.masking.sessionMinutesAfterEnd', 'minutes', 'comms-session'),
    field('communications.masking.callCodeSeconds', 'seconds', 'comms-code'),
    field('communications.masking.smsRelay', 'toggle', 'comms-sms-relay'),
    field('communications.masking.wrongCodesPerMinute', 'count', 'comms-wrong-codes'),
    {
      ...field('communications.masking.recipientCallback', 'choice', 'comms-callback'),
      choices: ['dispatcher', 'message'],
    },
    field('communications.chat.recipientEnabled', 'toggle', 'comms-recipient-chat'),
    field('communications.chat.dispatcherEnabled', 'toggle', 'comms-dispatcher-chat'),
    field('communications.chat.maxLength', 'count', 'comms-max-length'),
    field('communications.chat.messagesPer10Minutes', 'count', 'comms-rate'),
    field('communications.chat.redactContactDetails', 'toggle', 'comms-redact'),
    field('communications.transcriptRetentionDays', 'days', 'comms-retention'),
  ].map((spec) => [spec.path, spec]),
);

const VEHICLE = /^delivery\.rateCard\.vehicles\.([a-z]+)\.(baseFee|perKm)$/u;
const PAY = /^payouts\.earnings\.vehicles\.([a-z]+)\.(perDelivery|perKm)$/u;
const AREA = /^areas\.([a-z0-9-]+)\.deliveryEnabled$/u;

/** The field of a leaf, or null for a leaf this panel does not know (left out, never guessed). */
export function fieldOf(
  path: string,
  postcodes: ReadonlyMap<string, readonly string[]> = new Map(),
): FieldSpec | null {
  const fixed = FIXED[path];
  if (fixed !== undefined) return fixed;
  const vehicle = VEHICLE.exec(path);
  if (vehicle !== null) {
    const id = vehicle[2] === 'baseFee' ? 'base-fee' : 'per-km';
    return {
      path,
      unit: 'money',
      labelKey: `settings.field.${id}`,
      helpKey: `settings.help.${id}`,
    };
  }
  const pay = PAY.exec(path);
  if (pay !== null) {
    const id = pay[2] === 'perDelivery' ? 'pay-per-delivery' : 'pay-per-km';
    return {
      path,
      unit: 'money',
      labelKey: `settings.field.${id}`,
      helpKey: `settings.help.${id}`,
    };
  }
  const area = AREA.exec(path);
  if (area !== null) {
    return {
      path,
      unit: 'toggle',
      labelKey: 'settings.field.area-taking-bookings',
      labelValues: { area: area[1] as string },
      helpKey: 'settings.help.area-postcodes',
      helpValues: { postcodes: (postcodes.get(area[1] as string) ?? []).join(', ') },
    };
  }
  return null;
}

/** The cards of a page, from the leaves the API lists; a card without fields is left out. */
export function cardsOf(
  section: SettingSection,
  leaves: readonly SettingLeaf[],
  postcodes: ReadonlyMap<string, readonly string[]> = new Map(),
): readonly CardSpec[] {
  const fields = leaves.flatMap((leaf) => {
    const spec = fieldOf(leaf.path, postcodes);
    return spec === null ? [] : [spec];
  });
  const card = (id: string, picked: readonly FieldSpec[], titleValues?: Record<string, string>) =>
    picked.length === 0
      ? []
      : [
          {
            id,
            titleKey: `settings.card.${
              id.startsWith('vehicle-') ? 'vehicle' : id.startsWith('pay-') ? 'pay-vehicle' : id
            }`,
            ...(titleValues === undefined ? {} : { titleValues }),
            fields: picked,
          },
        ];
  const having = (prefix: string) => fields.filter((spec) => spec.path.startsWith(prefix));
  const named = (...paths: string[]) => fields.filter((spec) => paths.includes(spec.path));
  switch (section) {
    case 'rate-card': {
      const vehicles = [...new Set(fields.flatMap((spec) => VEHICLE.exec(spec.path)?.[1] ?? []))];
      return [
        ...vehicles.flatMap((vehicle) =>
          card(`vehicle-${vehicle}`, having(`delivery.rateCard.vehicles.${vehicle}.`), {
            vehicle,
          }),
        ),
        ...card('minimum', named('delivery.rateCard.minimumFare')),
        ...card('extras', [
          ...having('delivery.rateCard.coldChainSurcharge.'),
          ...named('delivery.rateCard.scheduledDiscountBps'),
        ]),
        ...card('charge-waiting', having('delivery.rateCard.waiting.')),
      ];
    }
    case 'surcharges':
      return [
        ...card('peak', named('delivery.surcharges.peak.bps')),
        ...card('weather', named('delivery.surcharges.weather.bps')),
        ...card('holiday', named('delivery.surcharges.holiday.amount')),
      ];
    case 'weather':
      return card('weather-switch', fields);
    // Pool numbers, blocked words and quick replies are the editor's (settings-form).
    case 'communications':
      return [
        ...card('comms-masking', having('communications.masking.')),
        ...card('comms-chat', having('communications.chat.')),
        ...card('comms-retention', named('communications.transcriptRetentionDays')),
      ];
    case 'sign-in':
      return card('sessions', fields);
    // The capabilities, their caps and the models are the AI editor's (settings-form).
    case 'ai':
      return [
        ...card('ai-stop', named('ai.stopped')),
        ...card('ai-caps', named('ai.caps.marketDayMicroUsd', 'ai.caps.marketMonthMicroUsd')),
      ];
    case 'places':
      return [
        ...card('places-arrival', having('places.autoArrival.')),
        ...card('places-notes', having('places.notes.')),
        ...card('places-pin', having('places.learnedPin.')),
        ...card('places-warn', having('places.lowConfidence.')),
      ];
    case 'dispatch-rules':
      return [
        ...card('mode', named('dispatch.mode', 'dispatch.preferEmployed')),
        ...card(
          'offers',
          named('dispatch.offerTimeoutSeconds', 'dispatch.waveSize', 'dispatch.maxRounds'),
        ),
        ...card('matching', named('dispatch.searchRadiusMetres', 'dispatch.candidateLimit')),
        ...card('timing', named('dispatch.scheduledLeadMinutes', 'dispatch.onDemandTargetMinutes')),
      ];
    case 'smart-dispatch':
      return [
        ...card('smart-features', named('dispatch.smart.scoring', 'dispatch.smart.employeeDirect')),
        ...card(
          'smart-weights',
          named(
            'dispatch.smart.employeeLeadMinutes',
            'dispatch.smart.idleMinutesPerHour',
            'dispatch.smart.idleMaxMinutes',
            'dispatch.smart.fairnessMinutesPerDelivery',
            'dispatch.smart.fairnessMaxMinutes',
            'dispatch.smart.reliabilityMaxMinutes',
          ),
        ),
        ...card('smart-batch', having('dispatch.smart.batch.')),
        ...card('smart-soon-free', having('dispatch.smart.soonFree.')),
        ...card('smart-stacking', having('dispatch.smart.stacking.')),
      ];
    case 'dispatch-pay-boost':
      return card('boost', fields);
    case 'payouts-instant':
      return [
        ...card('instant-switch', named('payouts.instant.state')),
        ...card(
          'instant-fee',
          named('payouts.instant.feeFixed', 'payouts.instant.feeBps', 'payouts.instant.feeMinimum'),
        ),
        ...card(
          'instant-limits',
          named(
            'payouts.instant.minimum',
            'payouts.instant.maximum',
            'payouts.instant.dailyCap',
            'payouts.instant.perDay',
            'payouts.instant.settleMinutes',
          ),
        ),
        ...card('instant-hours', having('payouts.instant.hours.')),
      ];
    // One structured leaf, shown by the cold-chain editor (settings-form).
    case 'cold-chain-dispatch':
      return [];
    case 'service-level':
      return [
        ...card('promise', named('delivery.promise.onDemandMinutes')),
        ...card('on-time', having('delivery.serviceLevel.')),
      ];
    case 'scheduling':
      return card('windows', fields);
    case 'recipient-texts':
      return [
        ...card(
          'sms',
          having('notifications.sms.templates.').filter((spec) => !spec.path.endsWith('.arriving')),
        ),
        // The switch first, then the distance, then the text it sends.
        ...card(
          'sms-arriving',
          [
            'notifications.sms.arriving.enabled',
            'notifications.sms.arriving.radiusMetres',
            'notifications.sms.templates.arriving',
          ].flatMap((path) => named(path)),
        ),
      ];
    case 'seller-sla':
      return [
        ...card(
          'seller-ready',
          named(
            'delivery.sellers.sla.readyGating',
            'delivery.sellers.sla.offerLeadMinutes',
            'delivery.sellers.sla.defaultPrepMinutes',
            'delivery.sellers.sla.maxPrepMinutes',
          ),
        ),
        ...card(
          'seller-targets',
          named(
            'delivery.sellers.latePickupMinutes',
            'delivery.sellers.sla.prepGraceMinutes',
            'delivery.sellers.sla.prepOnTimeTargetPercent',
            'delivery.sellers.sla.notReadyMaxPercent',
            'delivery.sellers.sla.waitTargetMinutes',
          ),
        ),
      ];
    case 'quote-terms':
      return [
        ...card('quote-validity', named('delivery.quoteTerms.validMinutes')),
        ...card(
          'quote-eta',
          named(
            'delivery.quoteTerms.pickupEtaMinutes',
            'delivery.quoteTerms.averageSpeedKmh',
            'delivery.quoteTerms.dropoffStopMinutes',
          ),
        ),
      ];
    case 'service-areas':
      return card('areas', fields);
    case 'operating-hours':
    case 'courier-rules':
      return [];
    case 'planner':
      return [
        ...card('cut-off', named('dispatch.planner.cutOffMinutes')),
        ...card(
          'routes',
          named(
            'dispatch.planner.maxStopsPerRoute',
            'dispatch.planner.serviceMinutesPerStop',
            'dispatch.planner.averageSpeedKmh',
            'dispatch.planner.roadFactor',
          ),
        ),
        ...card('auto-plan', named('dispatch.planner.lockManualEdits')),
        ...card(
          'road-lines',
          named(
            'dispatch.planner.roadLines',
            'dispatch.planner.roadLineTimeoutMs',
            'dispatch.planner.roadLineCacheSeconds',
          ),
        ),
        ...card(
          'road-matrix',
          named(
            'dispatch.planner.roadMatrix.state',
            'dispatch.planner.roadMatrix.timeoutMs',
            'dispatch.planner.roadMatrix.maxPoints',
            'dispatch.planner.roadMatrix.cacheSeconds',
            'dispatch.planner.roadMatrix.maxCallsPerRequest',
            'dispatch.planner.roadMatrix.concurrency',
          ),
        ),
      ];
    case 'eta-watch': {
      const who = having('dispatch.etaWatch.notify.');
      const rescue = having('dispatch.etaWatch.autoRescue.');
      return [
        ...card(
          'eta-watch',
          fields.filter((spec) => !who.includes(spec) && !rescue.includes(spec)),
        ),
        ...card('eta-watch-who', who),
        ...card('eta-watch-rescue', rescue),
      ];
    }
    case 'forecasting':
      return [
        ...card('forecast-state', named('forecasting.state')),
        ...card(
          'forecast-model',
          named(
            'forecasting.horizonDays',
            'forecasting.slotMinutes',
            'forecasting.historyWeeks',
            'forecasting.minHistoryWeeks',
            'forecasting.recencyPercent',
            'forecasting.accuracyDays',
          ),
        ),
        ...card(
          'forecast-couriers',
          named(
            'forecasting.deliveriesPerCourierHour',
            'forecasting.bufferPercent',
            'forecasting.minCouriers',
          ),
        ),
        ...card('open-shifts', having('forecasting.openShifts.')),
      ];
    case 'incentives':
      return [
        ...card('incentive-state', named('incentives.state')),
        ...card('incentive-kinds', having('incentives.kinds.')),
        ...card('incentive-limits', having('incentives.limits.')),
        ...card('incentive-peak', having('incentives.peak.')),
        ...card('incentive-challenge', having('incentives.challenge.')),
        ...card('incentive-streak', having('incentives.streak.')),
        ...card('incentive-guarantee', having('incentives.guarantee.')),
        ...card('incentive-referral', having('incentives.referral.')),
        ...card('incentive-demand', having('incentives.demandMap.')),
        // Last: the levels editor (settings-form) follows it.
        ...card('incentive-tiers', having('incentives.tiers.')),
      ];
    case 'courier-pay': {
      const vehicles = [...new Set(fields.flatMap((spec) => PAY.exec(spec.path)?.[1] ?? []))];
      return [
        ...vehicles.flatMap((vehicle) =>
          card(`pay-${vehicle}`, having(`payouts.earnings.vehicles.${vehicle}.`), { vehicle }),
        ),
        ...card('cold-bonus', having('payouts.earnings.coldChainBonus.')),
        ...card('waiting', having('payouts.earnings.waiting.')),
      ];
    }
  }
}
