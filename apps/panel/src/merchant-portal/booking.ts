// The booking form's values and the bodies they become (the v1 quote and booking shapes).
import { PHONE, POSTCODE } from './form-check.ts';
import type { Delivery, Vehicle } from './types.ts';

export interface StopValues {
  readonly address: string;
  readonly postcode: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly notes: string;
}

export interface BookingValues {
  readonly externalReference: string;
  readonly pickup: StopValues;
  readonly dropoff: StopValues;
  /** Kilograms as typed ("2.5"). */
  readonly weight: string;
  readonly volume: string;
  readonly temperature: 'ambient' | 'chilled' | 'frozen';
  readonly vehicle: Vehicle | '';
  readonly mode: 'on_demand' | 'scheduled';
  /** `YYYY-MM-DDTHH:MM` in the Market's zone. */
  readonly windowStart: string;
  readonly windowEnd: string;
}

const STOP: StopValues = {
  address: '',
  postcode: '',
  contactName: '',
  contactPhone: '',
  notes: '',
};

export const EMPTY_BOOKING: BookingValues = {
  externalReference: '',
  pickup: STOP,
  dropoff: STOP,
  weight: '',
  volume: '',
  temperature: 'ambient',
  vehicle: '',
  mode: 'on_demand',
  windowStart: '',
  windowEnd: '',
};

/** Kilograms as typed to whole grams, exact (no float); null when not a positive weight. */
export function gramsOf(text: string): number | null {
  const match = /^(\d{1,5})(?:[.,](\d{1,3}))?$/u.exec(text.trim());
  if (match === null) return null;
  const grams = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  return grams > 0 ? grams : null;
}

const kilograms = (grams: number) =>
  `${Math.floor(grams / 1000)}${
    grams % 1000 === 0
      ? ''
      : `.${String(grams % 1000)
          .padStart(3, '0')
          .replace(/0+$/u, '')}`
  }`;

/** What the zone's clock shows at an instant, as UTC milliseconds of the same digits. */
function wallClock(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'));
}

/** A `YYYY-MM-DDTHH:MM` local time of a zone as an ISO instant; null when not such a time. */
export function instantIn(local: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(local)) return null;
  const wanted = Date.parse(`${local}:00Z`);
  if (Number.isNaN(wanted)) return null;
  // Two passes settle the offset on either side of a daylight saving change.
  let at = wanted - (wallClock(wanted, timeZone) - wanted);
  at = wanted - (wallClock(at, timeZone) - at);
  return new Date(at).toISOString();
}

/** Field errors, keyed `pickup.address`, `weight`, ...; values are keys under `book.error`. */
export function bookingErrors(values: BookingValues): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  for (const side of ['pickup', 'dropoff'] as const) {
    const stop = values[side];
    if (stop.address.trim().length < 3) errors[`${side}.address`] = 'address';
    if (!POSTCODE.test(stop.postcode.trim())) errors[`${side}.postcode`] = 'postcode';
    if (stop.contactName.trim() === '') errors[`${side}.contactName`] = 'name';
    if (!PHONE.test(stop.contactPhone.trim())) errors[`${side}.contactPhone`] = 'phone';
  }
  if (gramsOf(values.weight) === null) errors.weight = 'weight';
  if (!/^[1-9]\d{0,5}$/u.test(values.volume.trim())) errors.volume = 'volume';
  if (values.mode === 'scheduled') {
    if (values.windowStart === '') errors.windowStart = 'window';
    if (values.windowEnd === '' || values.windowEnd <= values.windowStart)
      errors.windowEnd = 'window-end';
  }
  return errors;
}

function common(values: BookingValues, timeZone: string) {
  return {
    parcel: {
      weightGrams: gramsOf(values.weight),
      volumeLitres: Number(values.volume.trim()),
      temperature: values.temperature,
    },
    mode: values.mode,
    ...(values.mode === 'scheduled'
      ? {
          window: {
            start: instantIn(values.windowStart, timeZone),
            end: instantIn(values.windowEnd, timeZone),
          },
        }
      : {}),
    ...(values.vehicle === '' ? {} : { vehicle: values.vehicle }),
  };
}

export function quoteBodyOf(values: BookingValues, timeZone: string) {
  const stop = (s: StopValues) => ({ postcode: s.postcode.trim(), address: s.address.trim() });
  return {
    pickup: stop(values.pickup),
    dropoff: stop(values.dropoff),
    ...common(values, timeZone),
  };
}

export function bookingBodyOf(values: BookingValues, timeZone: string, expectedTotal: string) {
  const stop = (s: StopValues) => ({
    address: s.address.trim(),
    postcode: s.postcode.trim(),
    contactName: s.contactName.trim(),
    contactPhone: s.contactPhone.trim(),
    ...(s.notes.trim() === '' ? {} : { notes: s.notes.trim() }),
  });
  return {
    // Without one the API takes a reference from the idempotency key.
    ...(values.externalReference.trim() === ''
      ? {}
      : { externalReference: values.externalReference.trim() }),
    pickup: stop(values.pickup),
    dropoff: stop(values.dropoff),
    expectedTotal,
    ...common(values, timeZone),
  };
}

/** A past delivery (or a book-again answer) as the form's values; the reference starts empty. */
export function prefillOf(past: Partial<Delivery>): BookingValues {
  const stop = (s: Delivery['pickup'] | undefined): StopValues => ({
    address: s?.address ?? '',
    postcode: s?.postcode ?? '',
    contactName: s?.contactName ?? '',
    contactPhone: s?.contactPhone ?? '',
    notes: s?.notes ?? '',
  });
  return {
    ...EMPTY_BOOKING,
    pickup: stop(past.pickup),
    dropoff: stop(past.dropoff),
    weight: past.parcel === undefined ? '' : kilograms(past.parcel.weightGrams),
    volume: past.parcel === undefined ? '' : String(past.parcel.volumeLitres),
    temperature: past.parcel?.temperature ?? 'ambient',
  };
}
