// The tracking page's configuration, read from server environment variables once (package 54).
// Read by the page server, the live relay and `proxy.ts` (its map origins join the CSP), so no
// `server-only` marker. Nothing here is sent to the browser except the map style URL.
import { parseClientAddressKey, type ClientAddressKey } from '@mondapac-drive/panel-server/signer';

export interface TrackHost {
  /** `https://track.example.com`: the origin a recipient's link names. */
  readonly origin: string;
  /** `track.example.com`: the Host header of that origin. */
  readonly host: string;
  /** The Market the host serves, sent to the API as `x-market-id`. */
  readonly marketId: string;
}

export interface TrackConfig {
  readonly apiBaseUrl: string;
  readonly hosts: readonly TrackHost[];
  /** The page language, a canonical BCP 47 tag. English first (package 54). */
  readonly locale: string;
  /** The Market's IANA time zone, for the ETA window. */
  readonly timeZone: string;
  /** A MapLibre style URL with the provider's key in it; null: the page shows no map. */
  readonly mapStyleUrl: string | null;
  /** The style's tile, glyph and sprite origins (CSP connect-src and img-src). */
  readonly mapOrigins: readonly string[];
  readonly mapZoom: number;
  readonly clientAddressKey: ClientAddressKey | null;
}

const MARKET_ID = /^[A-Z]{2}$/;
const HOST_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$|^localhost$/;

/** `https://track.example.com=AU,http://track.localhost:3003=ZZ`. Throws on anything malformed. */
export function parseTrackHosts(raw: string | undefined): readonly TrackHost[] {
  if (raw === undefined || raw.trim() === '') {
    throw new Error(
      'TRACK_HOSTS is required: origin=MARKET pairs, for example http://track.localhost:3003=AU',
    );
  }
  return raw.split(',').map((entry) => {
    const separator = entry.lastIndexOf('=');
    if (separator < 1) throw new Error(`TRACK_HOSTS: '${entry.trim()}' is not origin=MARKET`);
    const url = new URL(entry.slice(0, separator).trim());
    const marketId = entry.slice(separator + 1).trim();
    if (url.pathname !== '/' || url.search !== '' || url.username !== '') {
      throw new Error(`TRACK_HOSTS: '${url.href}' must be an origin`);
    }
    if (!MARKET_ID.test(marketId)) throw new Error(`TRACK_HOSTS: '${marketId}' is not a Market`);
    return { origin: url.origin, host: url.host, marketId };
  });
}

function parseApiBaseUrl(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === '') throw new Error('API_BASE_URL is required');
  const url = new URL(raw);
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error('API_BASE_URL must be an origin with no path');
  }
  return url.origin;
}

function parseLocale(raw: string | undefined): string {
  const value = raw?.trim() || 'en';
  let canonical: string | undefined;
  try {
    canonical = Intl.getCanonicalLocales(value)[0];
  } catch {
    canonical = undefined;
  }
  if (canonical !== value)
    throw new Error(`TRACK_LOCALE: '${value}' is not a canonical BCP 47 tag`);
  return canonical;
}

function parseTimeZone(raw: string | undefined): string {
  const value = raw?.trim() ?? '';
  try {
    if (value !== '')
      return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    // reported below
  }
  throw new Error(
    'TRACK_TIME_ZONE is required: the Market IANA time zone, e.g. Australia/Brisbane',
  );
}

function parseOrigin(raw: string, name: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name}: '${raw}' is not a URL`);
  }
  if (url.protocol !== 'https:') throw new Error(`${name}: '${url.origin}' must use https`);
  // The origin goes into the CSP: a host with `;` or `*` would add a directive or a wildcard.
  if (url.username !== '' || url.password !== '' || !HOST_NAME.test(url.hostname)) {
    throw new Error(`${name}: '${raw}' must be a plain https host name`);
  }
  return url.origin;
}

export function parseTrackConfig(env: Readonly<Record<string, string | undefined>>): TrackConfig {
  const style = env['TRACK_MAP_STYLE_URL']?.trim() ?? '';
  const styleOrigin = style === '' ? null : parseOrigin(style, 'TRACK_MAP_STYLE_URL');
  const extra = (env['TRACK_MAP_ORIGINS'] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => parseOrigin(entry, 'TRACK_MAP_ORIGINS'));
  const zoom = Number(env['TRACK_MAP_ZOOM'] ?? '14');
  if (!Number.isFinite(zoom) || zoom < 3 || zoom > 18) {
    throw new Error('TRACK_MAP_ZOOM must be a number from 3 to 18');
  }
  return {
    apiBaseUrl: parseApiBaseUrl(env['API_BASE_URL']),
    hosts: parseTrackHosts(env['TRACK_HOSTS']),
    locale: parseLocale(env['TRACK_LOCALE']),
    timeZone: parseTimeZone(env['TRACK_TIME_ZONE']),
    mapStyleUrl: styleOrigin === null ? null : style,
    mapOrigins: styleOrigin === null ? [] : [...new Set([styleOrigin, ...extra])],
    mapZoom: zoom,
    clientAddressKey: parseClientAddressKey(env),
  };
}

/**
 * Start-up tripwire (ADR-0037): without the signed client address every recipient shares one
 * throttle bucket at the API. A host that is not `*.localhost` therefore needs a signing key.
 */
export function assertClientAddressForwarding(config: TrackConfig): void {
  const local = config.hosts.every((host) => /^[a-z0-9-]+\.localhost(:\d+)?$/.test(host.host));
  if (local || config.clientAddressKey !== null) return;
  throw new Error(
    'A tracking page on a real host must sign the client address: set BFF_CLIENT_ADDRESS_KEY_ID ' +
      'and BFF_CLIENT_ADDRESS_SECRET (ADR-0037).',
  );
}

let cached: TrackConfig | undefined;

/** The configuration of this process, read once; throws when it is missing or malformed. */
export function trackConfig(): TrackConfig {
  if (cached === undefined) {
    const config = parseTrackConfig(process.env);
    assertClientAddressForwarding(config);
    cached = config;
  }
  return cached;
}

export function trackHostFor(config: TrackConfig, host: string | null): TrackHost | undefined {
  return host === null ? undefined : config.hosts.find((entry) => entry.host === host);
}
