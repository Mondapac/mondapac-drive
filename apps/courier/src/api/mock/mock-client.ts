import { createMockChat } from '../../chat/mock-chat';
import type { Clock } from '../../platform/clock/clock';
import { checkReading } from '../../domain/cold-chain';
import { ApiError, type CourierApi, type JobEvent } from '../client';
import {
  courierSettings,
  pinInput,
  pushDevice as pushDeviceSchema,
  signInInput,
  type CourierSettings,
  type CourierStatus,
  DIRECT_DECLINE_REASONS,
  type DirectDeclineReason,
  type EarningsBalance,
  type EarningsSummary,
  type Job,
  type LedgerEntry,
  type LocationPing,
  type Offer,
  type PushDevice,
  type Temperature,
  onboardingRules as onboardingRulesSchema,
  plateInput,
  REFERRAL_CODE_PATTERN,
  type CourierProfile,
  type CourierMessage,
  type CourierShiftPlan,
  type CourierRoute,
  type OnboardingRules,
} from '../schemas';
import { createMockParcels } from '../../scan/mock-parcels';
import type {
  CourierStatement,
  DeliveryPay,
  InstantOverview,
  InstantPayout,
  StatementPeriod,
} from '../../earnings/schemas';
import fixture from './mock-market.json';
import { createMockOpenShifts } from '../../open-shifts/mock';
import { createMockPlaces } from '../../place-notes/mock';
import { createMockSafety } from '../../safety/mock';

type FixtureOffer = (typeof fixture.offers)[number];

interface MockOptions {
  readonly clock: Clock;
  /** The Market settings the mock answers with; the bundled fixture by default. */
  readonly settings?: CourierSettings;
  /** The Market's onboarding rules; the bundled fixture by default, null as an API without them. */
  readonly onboardingRules?: OnboardingRules | null;
  /** Start as a courier who has not applied yet (an email starting `new` at sign-in does too). */
  readonly newCourier?: boolean;
  /**
   * Start with the fixture's earlier ledger entries, so the earnings screen has something to
   * show before the first delivery: the demo build does this.
   */
  readonly sampleHistory?: boolean;
  /** Start already linked to a recruiting agent (the referral field is then not asked). */
  readonly alreadyReferred?: boolean;
  /** Start with a released two-delivery route, so the home and route screens have one to show. */
  readonly sampleRoute?: boolean;
  /** Every stop already has place notes (the demo build). */
  readonly samplePlaces?: boolean;
}

/** Which event may follow which status, as the delivery API enforces it. */
const FROM: Readonly<Record<JobEvent['type'], readonly Job['status'][]>> = {
  arrived_at_pickup: ['ASSIGNED'],
  picked_up: ['AT_PICKUP'],
  arrived_at_dropoff: ['PICKED_UP'],
  delivered: ['AT_DROPOFF'],
  delivery_failed: ['PICKED_UP', 'AT_DROPOFF'],
};
const TO: Readonly<Record<JobEvent['type'], Job['status']>> = {
  arrived_at_pickup: 'AT_PICKUP',
  picked_up: 'PICKED_UP',
  arrived_at_dropoff: 'AT_DROPOFF',
  delivered: 'DELIVERED',
  delivery_failed: 'DELIVERY_FAILED',
};

/**
 * An in-memory backend: the app runs with it before the API routes exist (EXPO_PUBLIC_API_MODE
 * mock), and the screen tests drive it. It answers like the API: it refuses an event out of
 * order, a missing or out-of-limit cold-chain reading and a wrong PIN.
 */
/** Wrong PINs the mock takes per delivery before it closes PIN entry (the API's is per Market). */
export const MOCK_PIN_ATTEMPTS = 3;

/** How long after the last submission the mock's operator approves the courier and documents. */
export const MOCK_REVIEW_MS = 10_000;

/** A courier the operator has approved, with a verified vehicle: the mock's default. */
function activeCourier(rules: OnboardingRules | null): CourierProfile {
  const car = rules?.vehicleClasses.find((vehicle) => vehicle.type === 'car');
  return {
    id: 'mock-courier-1',
    status: 'active',
    employmentType: 'employee',
    coldChainCapable: true,
    serviceAreaCode: rules?.serviceAreas[0]?.code ?? 'mock-area',
    vehicles: [
      {
        id: 'mock-vehicle-1',
        type: 'car',
        plate: 'MOCK01',
        maxWeightGrams: car?.maxWeightGrams ?? 50_000,
        maxVolumeLitres: car?.maxVolumeLitres ?? 300,
        coldBox: 'insulated',
        active: true,
      },
    ],
    documents: [],
  };
}

export function createMockCourierApi(options: MockOptions) {
  const settings = courierSettings.parse(options.settings ?? fixture.settings);
  const clock = options.clock;
  let signedIn = false;
  let status: CourierStatus = {
    shift: 'offline',
    activeDeliveryId: null,
    openDeliveryIds: [],
    forcedOffline: null,
  };
  let pending: Offer | null = null;
  let offerCount = 0;
  const jobs = new Map<string, Job>();
  const parcels = createMockParcels(jobs);
  const pings: LocationPing[] = [];
  const events: { deliveryId: string; event: JobEvent }[] = [];
  const pinAttempts = new Map<string, number>();
  /** Deliveries dispatch gave directly, with the Market's reasons to decline each. */
  const direct = new Map<string, readonly DirectDeclineReason[]>();
  const declines: { deliveryId: string; reason: DirectDeclineReason }[] = [];
  let earnedToday = 0n;
  let deliveriesToday = 0;
  const rules =
    options.onboardingRules === undefined
      ? onboardingRulesSchema.parse(fixture.onboarding)
      : options.onboardingRules;
  let profile: CourierProfile | null = options.newCourier ? null : activeCourier(rules);
  let lastSubmissionAt: number | null = null;
  let nextId = 0;
  const uploads: { type: string; uri: string; mimeType: string }[] = [];
  /** The referral code the courier linked, if any (a mock courier has none to begin with). */
  let referralCode: string | null = options.alreadyReferred ? 'MOCKREF2' : null;

  function requireProfile(): CourierProfile {
    requireSession();
    if (!profile) throw new ApiError(404, 'fleet.courier.not-found');
    return profile;
  }

  /** The mock's operator: some time after the last submission, everything submitted is approved. */
  function review(): void {
    if (!profile || lastSubmissionAt === null) return;
    if (clock.now() - lastSubmissionAt < MOCK_REVIEW_MS) return;
    lastSubmissionAt = null;
    profile = {
      ...profile,
      status: profile.status === 'applicant' ? 'active' : profile.status,
      documents: profile.documents.map((document) =>
        document.status === 'submitted' ? { ...document, status: 'verified' } : document,
      ),
    };
  }
  let device: PushDevice | null = null;
  let shiftPlan: CourierShiftPlan = { timeZone: 'UTC', weeks: [] };
  let messages: CourierMessage[] = [];
  /** A route set by a test; null leaves the answer to the sample route (or none). */
  let routeOverride: { route: CourierRoute | null } | null = null;
  const SAMPLE_ROUTE_DELIVERIES = ['mock-route-aaaa1111', 'mock-route-bbbb2222'] as const;
  if (options.sampleRoute) {
    SAMPLE_ROUTE_DELIVERIES.forEach((id, index) => {
      const source = fixture.offers[index % fixture.offers.length]!;
      jobs.set(id, {
        id,
        status: 'ASSIGNED',
        pickup: source.pickup,
        dropoff: source.dropoff,
        parcel: { ...source.parcel, temperature: source.temperature as Temperature },
      });
    });
  }

  /** The sample route: two pickups then two drop-offs; a visit is done once its job has moved on. */
  function sampleRoute(): CourierRoute {
    const [a, b] = SAMPLE_ROUTE_DELIVERIES;
    const at = (minutes: number) => new Date(clock.now() + minutes * 60_000).toISOString();
    const passed = (id: string, statuses: readonly Job['status'][]) =>
      statuses.includes(jobs.get(id)?.status as Job['status']);
    const pickedUp = ['PICKED_UP', 'AT_DROPOFF', 'DELIVERED', 'DELIVERY_FAILED'] as const;
    const closed = ['DELIVERED', 'DELIVERY_FAILED'] as const;
    return {
      id: 'mock-route-1',
      status: 'RELEASED',
      window: { start: at(0), end: at(90) },
      vehicle: 'MOCK01',
      deliveries: 2,
      visits: [
        { deliveryId: a, kind: 'pickup', at: at(10), done: passed(a, pickedUp) },
        { deliveryId: b, kind: 'pickup', at: at(25), done: passed(b, pickedUp) },
        { deliveryId: a, kind: 'dropoff', at: at(45), done: passed(a, closed) },
        { deliveryId: b, kind: 'dropoff', at: at(70), done: passed(b, closed) },
      ],
    };
  }

  const money = (amount: bigint) => ({ amount: amount.toString(), currency: settings.currency });
  const ledger: LedgerEntry[] = options.sampleHistory
    ? fixture.sampleHistory
        .map((entry, index) => ({
          id: `mock-sample-${index + 1}`,
          kind: entry.kind,
          amount: money(BigInt(entry.amount)),
          tax: money(0n),
          deliveryId: entry.delivery ?? undefined,
          occurredAt: new Date(clock.now() - entry.hoursAgo * 3_600_000).toISOString(),
        }))
        .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    : [];
  /** What the sample entries earned (payouts leave earnings as they were). */
  const earnedBefore = ledger
    .filter((entry) => entry.kind !== 'payout')
    .reduce((sum, entry) => sum + BigInt(entry.amount.amount), 0n);

  // Cash out now as the demo shows it: on, with AU's default fee (1.5 %, at least 50).
  const instants: InstantPayout[] = [];
  const instantKeys = new Map<string, InstantPayout>();
  const INSTANT_MINIMUM = 1000n;
  const INSTANT_MAXIMUM = 50000n;
  const INSTANT_DAILY_CAP = 100000n;
  const INSTANT_PER_DAY = 3;
  const instantFeeOf = (gross: bigint): bigint => {
    const share = (gross * 150n + 5000n) / 10000n;
    return share < 50n ? 50n : share;
  };
  function instantOverviewNow(): InstantOverview {
    const owed = ledger.reduce((sum, entry) => sum + BigInt(entry.amount.amount), 0n);
    const available = owed > 0n ? owed : 0n;
    const dayStart = clock.now() - 24 * 3_600_000;
    const today = instants.filter((one) => Date.parse(one.requestedAt) >= dayStart);
    const used = today.reduce((sum, one) => sum + BigInt(one.gross.amount), 0n);
    const remainingToday = INSTANT_DAILY_CAP - used;
    const remainingCount = Math.max(0, INSTANT_PER_DAY - today.length);
    const cap = [available, INSTANT_MAXIMUM, remainingToday].reduce((a, b) => (b < a ? b : a));
    const fee = cap > 0n ? instantFeeOf(cap) : 0n;
    const refusal =
      remainingCount === 0
        ? 'daily-count'
        : cap < INSTANT_MINIMUM
          ? available < INSTANT_MINIMUM
            ? 'below-minimum'
            : 'daily-cap'
          : undefined;
    return {
      quote: {
        state: 'on',
        available: money(available),
        fee: money(fee),
        net: money(cap > fee ? cap - fee : 0n),
        minimum: money(INSTANT_MINIMUM),
        maximum: money(INSTANT_MAXIMUM),
        remainingToday: money(remainingToday),
        remainingCount,
        ...(refusal ? { refusal } : {}),
      },
      recent: instants.slice(0, 10),
    };
  }
  function statementOf(period: StatementPeriod): CourierStatement {
    const now = new Date(clock.now());
    const day = now.toISOString().slice(0, 10);
    const sum = (kinds: readonly string[]) =>
      ledger
        .filter((entry) => kinds.includes(entry.kind))
        .reduce((total, entry) => total + BigInt(entry.amount.amount), 0n);
    const deliveryPay = sum(['earning']);
    const tips = sum(['tip']);
    const adjustments = sum(['adjustment']);
    const reversed = sum(['reversal']);
    const deliveries = ledger.filter((entry) => entry.kind === 'earning');
    return {
      period: { kind: period, firstDay: day, lastDay: day },
      view: profile?.employmentType === 'employee' ? 'employee' : 'contractor',
      currency: settings.currency,
      deliveries: deliveries.length,
      totals: {
        deliveryPay: money(deliveryPay),
        tips: money(tips),
        adjustments: money(adjustments),
        reversed: money(reversed),
        gross: money(deliveryPay + tips + adjustments + reversed),
        tax: money(0n),
        fees: money(-sum(['fee'])),
        paidOut: money(-sum(['payout'])),
      },
      deliveryLines:
        period === 'week'
          ? deliveries.map((entry) => ({
              deliveryId: entry.deliveryId ?? entry.id,
              deliveredAt: entry.occurredAt,
              total: entry.amount,
            }))
          : [],
      months:
        period === 'year'
          ? [
              {
                month: day.slice(0, 7),
                gross: money(deliveryPay + tips + adjustments + reversed),
                tax: money(0n),
                deliveries: deliveries.length,
              },
            ]
          : [],
      truncated: false,
    };
  }

  function requireSession(): void {
    if (!signedIn) throw new ApiError(401, 'session.missing');
  }

  function nextOffer(): Offer {
    const source: FixtureOffer = fixture.offers[offerCount % fixture.offers.length]!;
    offerCount += 1;
    const deliveryId = `mock-delivery-${offerCount}`;
    jobs.set(deliveryId, {
      id: deliveryId,
      status: 'ASSIGNED',
      pickup: source.pickup,
      dropoff: source.dropoff,
      parcel: { ...source.parcel, temperature: source.temperature as Temperature },
    });
    return {
      id: `mock-offer-${offerCount}`,
      deliveryId,
      expiresAt: new Date(clock.now() + settings.offerAcceptSeconds * 1000).toISOString(),
      pickup: stopArea(source.pickup),
      dropoff: stopArea(source.dropoff),
      distanceMetres: source.distanceMetres,
      earnings: money(BigInt(source.earnings)),
      earningsBreakdown: offerBreakdown(BigInt(source.earnings), source.temperature !== 'ambient'),
      temperature: source.temperature as Temperature,
    };
  }

  /** The demo's pay parts: 60 % base, the cold-chain part for cold orders, the rest distance. */
  function offerBreakdown(total: bigint, cold: boolean) {
    const base = (total * 6n) / 10n;
    const coldChain = cold ? (total * 15n) / 100n : 0n;
    return {
      base: money(base),
      distance: money(total - base - coldChain),
      coldChain: money(coldChain),
      boost: money(0n),
      tax: money(0n),
    };
  }

  /** Before accept the API names the area only, never the address (Security L3). */
  function stopArea(stop: FixtureOffer['pickup']) {
    return { suburb: stop.suburb, postcode: stop.postcode, point: stop.point };
  }

  function earningsOf(deliveryId: string): bigint {
    const index = Number(deliveryId.split('-').pop()) - 1;
    const source = fixture.offers[index % fixture.offers.length];
    return BigInt(source?.earnings ?? '0');
  }

  const chat = createMockChat(clock, (deliveryId) => {
    requireSession();
    if (!jobs.has(deliveryId)) {
      throw new ApiError(404, 'communications.delivery-not-found');
    }
  });

  const places = createMockPlaces({
    clock,
    jobs,
    requireSession,
    samplePlaces: options.samplePlaces,
  });

  const openShifts = createMockOpenShifts({
    clock,
    requireSession,
    isEmployee: () => profile?.employmentType === 'employee',
  });

  const safety = createMockSafety({
    clock,
    requireSession,
    dialNumber: fixture.emergencyNumber,
    // Suburb only, as the API names a place in a report.
    placeOf: (deliveryId, stop) =>
      jobs.get(deliveryId)?.[stop].address.split(',').pop()?.trim() ?? null,
    sample: options.sampleHistory,
  });

  const api: CourierApi = {
    parcels(deliveryId) {
      requireSession();
      return new Promise((resolve) => resolve(parcels.parcels(deliveryId)));
    },
    scanParcels(deliveryId, input) {
      requireSession();
      return new Promise((resolve) => resolve(parcels.scan(deliveryId, input)));
    },
    ...chat.api,
    ...places.api,
    ...openShifts.api,
    ...safety.api,
    signIn(input) {
      const parsed = signInInput.safeParse(input);
      if (!parsed.success) return Promise.reject(new ApiError(400, 'validation.failed'));
      if (parsed.data.password === fixture.wrongPassword) {
        return Promise.reject(new ApiError(401, 'credentials.invalid'));
      }
      signedIn = true;
      if (parsed.data.email.startsWith('new')) profile = null;
      return Promise.resolve({
        token: 'mock-session-token-0000000000',
        marketId: settings.marketId,
      });
    },
    signOut() {
      signedIn = false;
      device = null;
      status = {
        shift: 'offline',
        activeDeliveryId: null,
        openDeliveryIds: [],
        forcedOffline: null,
      };
      pending = null;
      return Promise.resolve();
    },
    settings() {
      requireSession();
      return Promise.resolve(settings);
    },
    status() {
      requireProfile();
      return Promise.resolve(status);
    },
    setShift(state) {
      requireSession();
      if (state === 'online' && profile?.status !== 'active') {
        return Promise.reject(new ApiError(422, 'fleet.courier.not-active'));
      }
      if (state === 'offline' && status.activeDeliveryId) {
        return Promise.reject(new ApiError(409, 'fleet.shift.active-delivery'));
      }
      status =
        state === 'online' && status.activeDeliveryId
          ? status
          : {
              ...status,
              shift: state,
              forcedOffline: state === 'online' ? null : status.forcedOffline,
            };
      if (state === 'offline') pending = null;
      return Promise.resolve(status);
    },
    currentOffer() {
      requireSession();
      if (status.shift !== 'online' || status.activeDeliveryId) return Promise.resolve(null);
      if (pending && Date.parse(pending.expiresAt) <= clock.now()) pending = null;
      pending ??= nextOffer();
      return Promise.resolve(pending);
    },
    acceptOffer(offerId) {
      requireSession();
      if (!pending || pending.id !== offerId) {
        return Promise.reject(new ApiError(404, 'offer.not-found'));
      }
      if (Date.parse(pending.expiresAt) <= clock.now()) {
        pending = null;
        return Promise.reject(new ApiError(409, 'offer.expired'));
      }
      const deliveryId = pending.deliveryId;
      const job = jobs.get(deliveryId)!;
      jobs.set(deliveryId, { ...job, courierId: 'mock-courier-1' });
      status = {
        shift: 'on_delivery',
        activeDeliveryId: deliveryId,
        openDeliveryIds: [deliveryId],
        forcedOffline: null,
      };
      pending = null;
      return Promise.resolve({ deliveryId });
    },
    declineOffer(offerId) {
      requireSession();
      if (pending?.id === offerId) pending = null;
      return Promise.resolve();
    },
    directAssignment(deliveryId) {
      requireSession();
      const job = jobs.get(deliveryId);
      if (!job || job.courierId !== 'mock-courier-1') {
        return Promise.reject(new ApiError(404, 'dispatch.not-found'));
      }
      // As dispatch: direct only until the goods are collected.
      const reasons = direct.get(deliveryId);
      const open =
        reasons !== undefined && (job.status === 'ASSIGNED' || job.status === 'AT_PICKUP');
      return Promise.resolve({
        deliveryId,
        direct: open,
        declineReasons: open ? [...reasons] : [],
      });
    },
    declineDirectAssignment(deliveryId, reason) {
      requireSession();
      const job = jobs.get(deliveryId);
      const reasons = direct.get(deliveryId);
      if (
        !job ||
        reasons === undefined ||
        (job.status !== 'ASSIGNED' && job.status !== 'AT_PICKUP')
      ) {
        return Promise.reject(new ApiError(404, 'dispatch.not-found'));
      }
      if (!reasons.includes(reason)) {
        return Promise.reject(new ApiError(400, 'validation.failed'));
      }
      // The delivery goes back to dispatch: it is no longer this courier's.
      jobs.delete(deliveryId);
      direct.delete(deliveryId);
      declines.push({ deliveryId, reason });
      if (status.activeDeliveryId === deliveryId) {
        status = {
          shift: 'online',
          activeDeliveryId: null,
          openDeliveryIds: [],
          forcedOffline: null,
        };
      }
      return Promise.resolve();
    },
    job(deliveryId) {
      requireSession();
      const job = jobs.get(deliveryId);
      return job ? Promise.resolve(job) : Promise.reject(new ApiError(404, 'delivery.not-found'));
    },
    recordEvent(deliveryId, event) {
      requireSession();
      const job = jobs.get(deliveryId);
      if (!job) return Promise.reject(new ApiError(404, 'delivery.not-found'));
      if (!FROM[event.type].includes(job.status)) {
        return Promise.reject(new ApiError(422, 'delivery.invalid-transition'));
      }
      if (event.type === 'picked_up' || event.type === 'delivered') {
        const reading = event.temperatureCelsius;
        const check = checkReading(
          job.parcel.temperature,
          reading === undefined ? '' : String(reading),
          settings.coldChain,
        );
        if (check.kind === 'missing' || check.kind === 'invalid') {
          return Promise.reject(new ApiError(422, 'cold-chain.reading-required'));
        }
        if (check.kind === 'breach') return Promise.reject(new ApiError(422, 'cold-chain.breach'));
      }
      if (event.type === 'delivered' && event.proof.kind === 'pin') {
        // As the API: a wrong PIN uses an attempt, and once they are used up PIN entry closes.
        const used = pinAttempts.get(deliveryId) ?? 0;
        if (used >= MOCK_PIN_ATTEMPTS) {
          return Promise.reject(new ApiError(423, 'delivery.pin-locked'));
        }
        if (
          !pinInput.safeParse(event.proof.pin).success ||
          event.proof.pin !== fixture.deliveryPin
        ) {
          pinAttempts.set(deliveryId, used + 1);
          return Promise.reject(new ApiError(422, 'delivery.pin-wrong'));
        }
      }
      try {
        parcels.check(deliveryId, event.type);
      } catch (error) {
        return Promise.reject(error instanceof ApiError ? error : new Error(String(error)));
      }
      const updated: Job = { ...job, status: TO[event.type] };
      jobs.set(deliveryId, updated);
      events.push({ deliveryId, event });
      if (event.type === 'delivered') {
        earnedToday += earningsOf(deliveryId);
        deliveriesToday += 1;
        ledger.unshift({
          id: `mock-entry-${ledger.length + 1}`,
          kind: 'earning',
          amount: money(earningsOf(deliveryId)),
          tax: money(0n),
          deliveryId,
          occurredAt: new Date(clock.now()).toISOString(),
        });
      }
      if (event.type === 'delivered' || event.type === 'delivery_failed') {
        status = {
          shift: 'online',
          activeDeliveryId: null,
          openDeliveryIds: [],
          forcedOffline: null,
        };
      }
      return Promise.resolve(updated);
    },
    uploadProofPhoto(deliveryId) {
      requireSession();
      if (!jobs.has(deliveryId)) return Promise.reject(new ApiError(404, 'delivery.not-found'));
      return Promise.resolve({ photoRef: `mock/proof/${deliveryId}.jpg` });
    },
    sendPings(batch) {
      requireSession();
      pings.push(...batch);
      return Promise.resolve();
    },
    earnings(): Promise<EarningsSummary> {
      requireSession();
      return Promise.resolve({
        today: money(earnedToday),
        week: money(earnedBefore + earnedToday),
        deliveriesToday,
      });
    },
    profile() {
      requireSession();
      review();
      return Promise.resolve(profile);
    },
    onboardingRules() {
      requireSession();
      return Promise.resolve(rules);
    },
    applyAsCourier(input) {
      requireSession();
      if (profile) return Promise.resolve(profile);
      if (!rules?.serviceAreas.some((area) => area.code === input.serviceAreaCode)) {
        return Promise.reject(new ApiError(422, 'fleet.service-area.unknown'));
      }
      profile = {
        id: 'mock-courier-1',
        status: 'applicant',
        employmentType: input.employmentType,
        coldChainCapable: input.coldChainCapable,
        serviceAreaCode: input.serviceAreaCode,
        vehicles: [],
        documents: [],
      };
      return Promise.resolve(profile);
    },
    addVehicle(input) {
      const current = requireProfile();
      const vehicleClass = rules?.vehicleClasses.find((vehicle) => vehicle.type === input.type);
      if (!vehicleClass) return Promise.reject(new ApiError(422, 'fleet.vehicle.type-not-offered'));
      const plate = input.plate === undefined ? undefined : plateInput.safeParse(input.plate);
      if (plate && !plate.success) {
        return Promise.reject(new ApiError(422, 'fleet.vehicle.plate-invalid'));
      }
      if (!plate && input.type !== 'bicycle') {
        return Promise.reject(new ApiError(422, 'fleet.vehicle.plate-required'));
      }
      nextId += 1;
      profile = {
        ...current,
        vehicles: [
          ...current.vehicles,
          {
            id: `mock-vehicle-${nextId + 1}`,
            type: input.type,
            plate: plate?.data ?? null,
            maxWeightGrams: vehicleClass.maxWeightGrams,
            maxVolumeLitres: vehicleClass.maxVolumeLitres,
            coldBox: input.coldBox,
            active: true,
          },
        ],
      };
      return Promise.resolve(profile);
    },
    submitDocument(upload) {
      const current = requireProfile();
      const requirement = rules?.documents.find((document) => document.type === upload.type);
      if (!requirement) return Promise.reject(new ApiError(422, 'fleet.document.type-unknown'));
      if (requirement.expires && upload.expiresAt === undefined) {
        return Promise.reject(new ApiError(422, 'fleet.document.expiry-required'));
      }
      if (!requirement.expires && upload.expiresAt !== undefined) {
        return Promise.reject(new ApiError(422, 'fleet.document.expiry-not-allowed'));
      }
      if (upload.expiresAt !== undefined && Date.parse(upload.expiresAt) <= clock.now()) {
        return Promise.reject(new ApiError(422, 'fleet.document.expired'));
      }
      if (requirement.perVehicle !== (upload.vehicleId !== undefined)) {
        return Promise.reject(
          new ApiError(
            422,
            requirement.perVehicle
              ? 'fleet.document.vehicle-required'
              : 'fleet.document.vehicle-not-allowed',
          ),
        );
      }
      if (
        upload.vehicleId !== undefined &&
        !current.vehicles.some((vehicle) => vehicle.id === upload.vehicleId)
      ) {
        return Promise.reject(new ApiError(404, 'fleet.vehicle.not-found'));
      }
      nextId += 1;
      uploads.push({ type: upload.type, uri: upload.file.uri, mimeType: upload.file.mimeType });
      lastSubmissionAt = clock.now();
      profile = {
        ...current,
        documents: [
          ...current.documents,
          {
            id: `mock-document-${nextId}`,
            type: upload.type,
            vehicleId: upload.vehicleId ?? null,
            expiresAt: upload.expiresAt ?? null,
            status: 'submitted',
            rejectionReason: null,
          },
        ],
      };
      return Promise.resolve(profile);
    },
    payoutOnboardingLink() {
      const current = requireProfile();
      if (current.employmentType !== 'contractor') {
        return Promise.reject(new ApiError(409, 'payouts.not-a-contractor'));
      }
      return Promise.resolve({
        url: 'https://connect.stripe.com/setup/e/mock-courier-1',
        expiresAt: new Date(clock.now() + 5 * 60 * 1000).toISOString(),
      });
    },
    referral() {
      requireSession();
      return Promise.resolve({ linked: referralCode !== null });
    },
    linkReferral(code) {
      requireSession();
      if (referralCode !== null)
        return Promise.reject(new ApiError(409, 'agents.courier-already-referred'));
      // The mock accepts any code of the right shape; the API also knows the agent.
      if (!REFERRAL_CODE_PATTERN.test(code)) {
        return Promise.reject(new ApiError(422, 'agents.referral-code-rejected'));
      }
      referralCode = code;
      return Promise.resolve({ linked: true });
    },
    balance(limit): Promise<EarningsBalance> {
      requireSession();
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        return Promise.reject(new ApiError(400, 'validation.failed'));
      }
      const owed = ledger.reduce((sum, entry) => sum + BigInt(entry.amount.amount), 0n);
      return Promise.resolve({
        balance: { amount: money(owed), tax: money(0n), total: money(owed) },
        entries: ledger.slice(0, limit),
      });
    },
    instantOverview(): Promise<InstantOverview> {
      requireSession();
      return Promise.resolve(instantOverviewNow());
    },
    requestInstant(amount, key): Promise<{ recorded: boolean; payout: InstantPayout }> {
      requireSession();
      if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key) || !/^\d+$/.test(amount.amount)) {
        return Promise.reject(new ApiError(400, 'validation.failed'));
      }
      const earlier = instantKeys.get(key);
      if (earlier) return Promise.resolve({ recorded: false, payout: earlier });
      const { quote } = instantOverviewNow();
      const gross = BigInt(amount.amount);
      const refusal =
        quote.refusal ??
        (gross < BigInt(quote.minimum.amount)
          ? 'below-minimum'
          : gross > BigInt(quote.maximum.amount)
            ? 'above-maximum'
            : gross > BigInt(quote.available.amount)
              ? 'over-available'
              : gross > BigInt(quote.remainingToday.amount)
                ? 'daily-cap'
                : undefined);
      if (refusal) return Promise.reject(new ApiError(422, `payouts.instant-${refusal}`));
      const fee = instantFeeOf(gross);
      const at = new Date(clock.now()).toISOString();
      const payout: InstantPayout = {
        id: `mock-instant-${instants.length + 1}`,
        gross: money(gross),
        fee: money(fee),
        net: money(gross - fee),
        status: 'paid',
        requestedAt: at,
      };
      instants.unshift(payout);
      instantKeys.set(key, payout);
      ledger.unshift(
        {
          id: `mock-entry-${ledger.length + 1}`,
          kind: 'payout',
          amount: money(fee - gross),
          tax: money(0n),
          occurredAt: at,
        },
        {
          id: `mock-entry-${ledger.length + 2}`,
          kind: 'fee',
          amount: money(-fee),
          tax: money(0n),
          occurredAt: at,
        },
      );
      return Promise.resolve({ recorded: true, payout });
    },
    statement(period): Promise<CourierStatement> {
      requireSession();
      return Promise.resolve(statementOf(period));
    },
    statementCsv(period): Promise<string> {
      requireSession();
      const statement = statementOf(period);
      const rows = [
        'line,amount,currency',
        ...Object.entries(statement.totals).map(
          ([name, value]) => `${name},${(Number(value.amount) / 100).toFixed(2)},${value.currency}`,
        ),
      ];
      return Promise.resolve(`${rows.join('\r\n')}\r\n`);
    },
    deliveryPay(deliveryId): Promise<DeliveryPay> {
      requireSession();
      const entry = ledger.find((one) => one.kind === 'earning' && one.deliveryId === deliveryId);
      if (!entry) return Promise.reject(new ApiError(404, 'payouts.delivery-not-found'));
      const total = BigInt(entry.amount.amount);
      const base = (total * 6n) / 10n;
      const tip = ledger
        .filter((one) => one.kind === 'tip' && one.deliveryId === deliveryId)
        .reduce((sum, one) => sum + BigInt(one.amount.amount), 0n);
      return Promise.resolve({
        deliveryId,
        deliveredAt: entry.occurredAt,
        distanceMetres: 4200,
        paidWaitingMinutes: 0,
        parts: {
          base: money(base),
          distance: money(total - base),
          coldChain: money(0n),
          waiting: money(0n),
          boost: money(0n),
        },
        earning: money(total),
        tax: money(0n),
        tip: money(tip),
        reversed: money(0n),
        total: money(total + tip),
      });
    },
    shiftPlan() {
      requireProfile();
      const employee = profile?.employmentType === 'employee';
      return Promise.resolve(
        employee
          ? shiftPlan
          : { ...shiftPlan, weeks: shiftPlan.weeks.map((week) => ({ ...week, shifts: [] })) },
      );
    },
    messages() {
      requireProfile();
      return Promise.resolve({ items: messages });
    },
    route() {
      requireSession();
      if (routeOverride) return Promise.resolve(routeOverride.route);
      return Promise.resolve(options.sampleRoute ? sampleRoute() : null);
    },
    registerPushDevice(input) {
      requireSession();
      const parsed = pushDeviceSchema.safeParse(input);
      if (!parsed.success) return Promise.reject(new ApiError(400, 'push-device.invalid-token'));
      device = parsed.data;
      return Promise.resolve();
    },
    removePushDevice() {
      requireSession();
      device = null;
      return Promise.resolve();
    },
    reportIntegrityDevice() {
      requireSession();
      return Promise.resolve({ photoProofRequired: false });
    },
  };

  /** What tests read back. */
  const inspect = {
    ...parcels.inspect,
    ...chat.inspect,
    pings: (): readonly LocationPing[] => pings,
    places: places.inspect,
    openShifts: openShifts.inspect,
    events: () => events,
    pushDevice: (): PushDevice | null => device,
    /** Dispatch publishes the courier's weeks, as the operator's planner would. */
    setShiftPlan: (plan: CourierShiftPlan) => {
      shiftPlan = plan;
    },
    /** Dispatch releases a route (or takes it back, with null). */
    setRoute: (route: CourierRoute | null) => {
      routeOverride = { route };
    },
    /** Dispatch sends a message; kept newest first, as the API lists them. */
    sendMessage: (message: CourierMessage) => {
      messages = [message, ...messages];
    },
    /**
     * Dispatch gives the courier its next delivery directly (no offer), as smart dispatch does
     * for an employee in shift; returns the delivery id.
     */
    assignDirectly: (reasons: readonly DirectDeclineReason[] = DIRECT_DECLINE_REASONS): string => {
      const deliveryId = nextOffer().deliveryId;
      const job = jobs.get(deliveryId)!;
      jobs.set(deliveryId, { ...job, courierId: 'mock-courier-1' });
      direct.set(deliveryId, reasons);
      status = {
        shift: 'on_delivery',
        activeDeliveryId: deliveryId,
        openDeliveryIds: [deliveryId],
        forcedOffline: null,
      };
      return deliveryId;
    },
    /** The direct assignments the courier declined, in order. */
    declines: () => declines,
    /** Dispatch sets the courier offline with a reason. */
    forceOffline: (reason: string, at: string) => {
      status = { ...status, shift: 'offline', forcedOffline: { reason, at } };
    },
    setEmployment: (employmentType: CourierProfile['employmentType']) => {
      if (profile) profile = { ...profile, employmentType };
    },
    pin: fixture.deliveryPin,
    wrongPassword: fixture.wrongPassword,
    uploads: () => uploads,
    referralCode: () => referralCode,
    /** The mock's operator rejects a submitted document, as fleet's operator route does. */
    rejectDocument: (documentId: string, reason: string) => {
      if (!profile) return;
      profile = {
        ...profile,
        documents: profile.documents.map((document) =>
          document.id === documentId
            ? { ...document, status: 'rejected', rejectionReason: reason }
            : document,
        ),
      };
    },
  };
  return { api, inspect, safety };
}
