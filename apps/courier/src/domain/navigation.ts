import type { GeoPoint } from '../api/schemas';

/** Where to go: the stop's point, or its address when the API has no point for it. */
export type Destination = GeoPoint | string;

function encode(destination: Destination): string {
  return typeof destination === 'string'
    ? encodeURIComponent(destination)
    : `${destination.lat},${destination.lng}`;
}

/**
 * A deep link that opens the device's map app with directions. The platform's own map app is
 * used, so no maps SDK or key is needed in the app.
 */
export function directionsUrl(destination: Destination, platform: string): string {
  const target = encode(destination);
  if (platform === 'ios') return `maps://?daddr=${target}&dirflg=d`;
  if (platform === 'android') return `google.navigation:q=${target}`;
  return webDirectionsUrl(destination);
}

/** The web fallback when no map app takes the deep link. */
export function webDirectionsUrl(destination: Destination): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encode(destination)}`;
}

/** The map apps a courier may pick for directions (Account, Preferences). */
export type NavigationApp = 'default' | 'google' | 'waze';

/**
 * The deep link for the courier's chosen map app; `default` is the phone's own. Waze and Google
 * Maps take a point best; with only an address they search for it.
 */
export function directionsUrlFor(
  destination: Destination,
  platform: string,
  app: NavigationApp,
): string {
  const target = encode(destination);
  if (app === 'waze') {
    return typeof destination === 'string'
      ? `https://waze.com/ul?q=${target}&navigate=yes`
      : `https://waze.com/ul?ll=${target}&navigate=yes`;
  }
  if (app === 'google') {
    if (platform === 'android') return `google.navigation:q=${target}`;
    if (platform === 'ios') return `comgooglemaps://?daddr=${target}&directionsmode=driving`;
    return webDirectionsUrl(destination);
  }
  return directionsUrl(destination, platform);
}
