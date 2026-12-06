import { parseCidr, type Cidr } from './client-address-trust';

/**
 * The public edge in front of the API (ADR-0037 addendum, package 59): a reverse proxy such as
 * the one-VM stack's Caddy, which overwrites one header with the peer it saw. Without it every
 * client behind the proxy shares the proxy's address, so rate limits and sign-in throttles of
 * every courier and merchant would be one bucket.
 *
 * `EDGE_CIDRS` names the proxy's own addresses, `EDGE_CLIENT_ADDRESS_HEADER` the header it sets.
 * Only a request whose socket peer lies inside `EDGE_CIDRS` is read through the header; any
 * other request keeps its socket address and the header is ignored. The panel's server uses
 * the same two variables (packages/panel-server, client-address-source.ts).
 */
export interface EdgeTrust {
  readonly cidrs: readonly Cidr[];
  /** Lower-case header name. */
  readonly header: string;
}

const BITS = { 4: 32, 6: 128 } as const;

const HEADER_TOKEN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Names the edge header may not take: they carry meaning elsewhere or come from clients. */
const RESERVED_HEADERS: ReadonlySet<string> = new Set([
  'x-forwarded-for',
  'forwarded',
  'x-real-ip',
  'x-client-address',
  'x-drive-client-address',
  'x-market-id',
  'authorization',
  'cookie',
  'host',
]);

function isBlank(value: string | undefined): boolean {
  return value === undefined || value.trim().length === 0;
}

/**
 * Parses `EDGE_CIDRS` and `EDGE_CLIENT_ADDRESS_HEADER`. Both blank: no edge (`edge: null`).
 * An edge network may not overlap a BFF network (`bffCidrs`): a peer is one or the other.
 */
export function parseEdgeTrust(
  cidrsText: string | undefined,
  headerText: string | undefined,
  bffCidrs: readonly Cidr[],
): { readonly edge: EdgeTrust | null; readonly issues: readonly string[] } {
  if (isBlank(cidrsText) && isBlank(headerText)) return { edge: null, issues: [] };
  const issues: string[] = [];
  if (isBlank(cidrsText)) {
    issues.push('EDGE_CLIENT_ADDRESS_HEADER: is set but EDGE_CIDRS is empty; set both or neither');
  }
  if (isBlank(headerText)) {
    issues.push('EDGE_CIDRS: is set but EDGE_CLIENT_ADDRESS_HEADER is empty; set both or neither');
  }
  if (issues.length > 0) return { edge: null, issues };

  const header = headerText!.trim();
  if (!HEADER_TOKEN.test(header)) {
    issues.push('EDGE_CLIENT_ADDRESS_HEADER: must be a lower-case header name');
  } else if (RESERVED_HEADERS.has(header)) {
    issues.push(`EDGE_CLIENT_ADDRESS_HEADER: cannot be ${header}`);
  }

  const cidrs: Cidr[] = [];
  cidrsText!
    .split(',')
    .map((entry) => entry.trim())
    .forEach((part) => {
      if (part.length === 0) {
        issues.push('EDGE_CIDRS: has an empty CIDR');
        return;
      }
      const cidr = parseCidr(part);
      if (typeof cidr === 'string') issues.push(`EDGE_CIDRS: "${part}" ${cidr}`);
      // The edge is a list of hosts, never a network: a range would let any other container in
      // it write the header and pick another client's throttle bucket (Hassan S59-06).
      else if (cidr.prefix !== BITS[cidr.family]) {
        issues.push(`EDGE_CIDRS: "${part}" must name one host (/32 or /128)`);
      } else cidrs.push(cidr);
    });
  for (const cidr of cidrs) {
    const twin = bffCidrs.find((bff) => cidrsOverlap(cidr, bff));
    if (twin !== undefined) {
      issues.push(`EDGE_CIDRS: "${cidr.text}" overlaps TRUSTED_BFF_CIDRS "${twin.text}"`);
    }
  }

  if (issues.length > 0) return { edge: null, issues };
  return { edge: Object.freeze({ cidrs: Object.freeze(cidrs), header }), issues: [] };
}

/** True when the two networks share at least one address. */
export function cidrsOverlap(a: Cidr, b: Cidr): boolean {
  if (a.family !== b.family) return false;
  const shift = BigInt(BITS[a.family] - Math.min(a.prefix, b.prefix));
  return a.network >> shift === b.network >> shift;
}
