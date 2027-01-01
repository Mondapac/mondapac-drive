import type { GeoPoint } from '../api/schemas';

export interface MapStop {
  readonly kind: 'pickup' | 'dropoff';
  readonly point: GeoPoint;
  readonly label: string;
}

export interface MapArea {
  readonly id: string;
  readonly boundary: readonly GeoPoint[];
  readonly centre: GeoPoint | null;
  readonly colour: string;
  readonly marker: string | null;
}

/**
 * The web preview has no map: react-native-maps' native views do not load in a browser, so this
 * stands in and draws nothing (the screen shows its street backdrop instead).
 */
interface Props {
  readonly areas?: readonly MapArea[];
  readonly stops?: readonly MapStop[];
  readonly height?: number;
  readonly fill?: boolean;
  readonly label: string;
}

export function LiveMap(props: Props): null {
  void props;
  return null;
}
