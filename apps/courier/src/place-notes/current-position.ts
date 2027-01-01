import * as Location from 'expo-location';

/**
 * A fix this poor is refused on the phone: it is the loosest limit the `places` settings allow
 * (`autoArrival.maxAccuracyMetres`, at most 200). The server judges its own live
 * position against the Market's limit.
 */
export const WORST_PIN_ACCURACY_METRES = 200;

/** How long to wait for a fix before giving up. */
const TIMEOUT_MS = 15_000;

export type PositionProblem = 'denied' | 'unavailable' | 'inaccurate';

export class PositionError extends Error {
  constructor(readonly problem: PositionProblem) {
    super(problem);
    this.name = 'PositionError';
  }
}

export type ReadPosition = () => Promise<{
  readonly lat: number;
  readonly lng: number;
  readonly accuracyM: number;
}>;

/** One fresh, high-accuracy fix; location permission was asked for when the courier went online. */
export const currentPosition: ReadPosition = async () => {
  const permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted) throw new PositionError('denied');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fix = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  if (!fix) throw new PositionError('unavailable');
  const { latitude, longitude, accuracy } = fix.coords;
  if (accuracy === null || accuracy < 0 || accuracy > WORST_PIN_ACCURACY_METRES) {
    throw new PositionError('inaccurate');
  }
  return { lat: latitude, lng: longitude, accuracyM: Math.round(accuracy) };
};
