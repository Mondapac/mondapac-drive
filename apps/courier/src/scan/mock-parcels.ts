import { ApiError } from '../api/client';
import type { Job } from '../api/schemas';
import type { JobEvent } from '../api/client';
import {
  CODE_PATTERN,
  type DeliveryParcels,
  type ScanGuard,
  type ScanInput,
  type ScanResult,
  type ScanStage,
} from './schemas';

/**
 * The mock backend's parcels: two per delivery, scanning optional at both stops unless a test
 * says otherwise. It refuses what the API refuses.
 */

const OPEN: Readonly<Record<ScanStage, readonly Job['status'][]>> = {
  pickup: ['ASSIGNED', 'AT_PICKUP'],
  dropoff: ['PICKED_UP', 'AT_DROPOFF'],
};

interface Parcel {
  readonly seq: number;
  readonly code: string;
  readonly source: 'merchant' | 'drive';
  readonly scanned: Set<ScanStage>;
}

interface Delivery {
  readonly parcels: readonly Parcel[];
  readonly overridden: Set<ScanStage>;
  /** The last drop-off scan was a parcel of another delivery. */
  wrongParcel: boolean;
}

export function createMockParcels(jobs: ReadonlyMap<string, Job>) {
  const deliveries = new Map<string, Delivery>();
  /** Parcels of the courier's other stops that a test adds, by code. */
  const others = new Map<string, number>();
  const sent: (ScanInput & { deliveryId: string })[] = [];
  let policy: DeliveryParcels['policy'] = {
    pickup: 'optional',
    dropoff: 'optional',
    allowManualEntry: true,
  };

  function deliveryOf(deliveryId: string): Delivery {
    if (!jobs.has(deliveryId)) throw new ApiError(404, 'delivery.not-found');
    let delivery = deliveries.get(deliveryId);
    if (!delivery) {
      const n = deliveries.size + 1;
      delivery = {
        parcels: [
          { seq: 1, code: `MDA1B2C3D4E${n}01`, source: 'drive', scanned: new Set() },
          { seq: 2, code: `93000000${n}0002`, source: 'merchant', scanned: new Set() },
        ],
        overridden: new Set(),
        wrongParcel: false,
      };
      deliveries.set(deliveryId, delivery);
    }
    return delivery;
  }

  const missing = (delivery: Delivery, stage: ScanStage) =>
    delivery.parcels.filter((parcel) => !parcel.scanned.has(stage)).map((parcel) => parcel.code);

  function guard(deliveryId: string, stage: ScanStage): ScanGuard {
    const delivery = deliveryOf(deliveryId);
    if (delivery.overridden.has(stage)) return { state: 'ok' };
    const left = missing(delivery, stage);
    if (stage === 'dropoff' && delivery.wrongParcel && policy.dropoff !== 'off') {
      return { state: 'blocked', code: 'parcel.wrong-parcel', missing: left };
    }
    if (policy[stage] === 'required' && left.length > 0) {
      return { state: 'blocked', code: 'parcel.scan-required', missing: left };
    }
    return { state: 'ok' };
  }

  /** The number of the courier's other delivery a code belongs to, if any. */
  function otherNumber(deliveryId: string, code: string): number | undefined {
    const added = others.get(code);
    if (added !== undefined) return added;
    const index = [...deliveries]
      .filter(([id]) => jobs.has(id))
      .findIndex(([id, other]) => id !== deliveryId && other.parcels.some((p) => p.code === code));
    return index < 0 ? undefined : index + 1;
  }

  return {
    parcels(deliveryId: string): DeliveryParcels {
      const delivery = deliveryOf(deliveryId);
      return {
        policy,
        parcels: delivery.parcels.map(({ seq, code, source, scanned }) => ({
          seq,
          code,
          source,
          pickedUp: scanned.has('pickup'),
          droppedOff: scanned.has('dropoff'),
        })),
        guards: { pickup: guard(deliveryId, 'pickup'), dropoff: guard(deliveryId, 'dropoff') },
      };
    },
    scan(deliveryId: string, input: ScanInput): ScanResult {
      const delivery = deliveryOf(deliveryId);
      if (!OPEN[input.stage].includes(jobs.get(deliveryId)!.status)) {
        throw new ApiError(422, 'parcel.wrong-stage');
      }
      for (const scan of input.scans) {
        if (!CODE_PATTERN.test(scan.code)) throw new ApiError(422, 'parcel.invalid-code');
        if (scan.method !== 'manual') continue;
        if (!policy.allowManualEntry) throw new ApiError(422, 'parcel.manual-entry-off');
        if (!scan.reason?.trim()) throw new ApiError(422, 'parcel.reason-required');
      }
      sent.push({ ...input, deliveryId });
      const matched: string[] = [];
      const extra: ScanResult['extra'] = [];
      for (const { code } of input.scans) {
        const parcel = delivery.parcels.find((item) => item.code === code);
        const number = parcel ? undefined : otherNumber(deliveryId, code);
        if (parcel) {
          parcel.scanned.add(input.stage);
          matched.push(code);
        } else {
          extra.push(number === undefined ? { code } : { code, otherDeliveryNumber: number });
        }
        if (input.stage === 'dropoff') delivery.wrongParcel = number !== undefined;
      }
      const left = missing(delivery, input.stage);
      return { matched, missing: left, extra, complete: left.length === 0 };
    },
    /** Refuses `picked_up` and `delivered` while the guard of that stop is blocked. */
    check(deliveryId: string, event: JobEvent['type']): void {
      if (event !== 'picked_up' && event !== 'delivered') return;
      const state = guard(deliveryId, event === 'picked_up' ? 'pickup' : 'dropoff');
      if (state.state === 'blocked') throw new ApiError(422, state.code);
    },
    inspect: {
      scans: () => sent,
      setScanPolicy: (next: Partial<DeliveryParcels['policy']>) => {
        policy = { ...policy, ...next };
      },
      /** A parcel of another of the courier's deliveries. */
      addOtherParcel: (code: string, deliveryNumber: number) => {
        others.set(code, deliveryNumber);
      },
      /** The dispatcher's override. */
      override: (deliveryId: string, stage: ScanStage) => {
        deliveryOf(deliveryId).overridden.add(stage);
      },
    },
  };
}
