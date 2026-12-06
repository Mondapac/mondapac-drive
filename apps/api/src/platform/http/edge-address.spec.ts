import { parseClientAddressTrust } from './client-address-trust';
import { parseEdgeTrust } from './edge-address';

const PANEL_KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';
const BFF = parseClientAddressTrust('172.30.1.2/32', `panel-1:172.30.1.2/32:${PANEL_KEY}`).trust!
  .bffCidrs;

describe('parseEdgeTrust', () => {
  it.each([
    [undefined, undefined],
    ['', ''],
    [' ', '  '],
  ])('is off when both are blank (%p, %p)', (cidrs, header) => {
    expect(parseEdgeTrust(cidrs, header, BFF)).toEqual({ edge: null, issues: [] });
  });

  it('accepts several hosts, IPv6 included', () => {
    const { edge, issues } = parseEdgeTrust('172.30.0.2/32, fd00:30::2/128', 'x-edge', BFF);

    expect(issues).toEqual([]);
    expect(edge?.cidrs).toHaveLength(2);
  });

  it('parses the one-VM stack setting', () => {
    const { edge, issues } = parseEdgeTrust('172.30.0.2/32', 'x-drive-edge-client', BFF);

    expect(issues).toEqual([]);
    expect(edge?.header).toBe('x-drive-edge-client');
    expect(edge?.cidrs.map((cidr) => cidr.text)).toEqual(['172.30.0.2/32']);
  });

  it.each<[string | undefined, string | undefined, RegExp]>([
    ['172.30.0.2/32', undefined, /EDGE_CLIENT_ADDRESS_HEADER is empty/],
    [undefined, 'x-drive-edge-client', /EDGE_CIDRS is empty/],
    ['172.30.0.2/32', 'X-Drive-Edge-Client', /lower-case header name/],
    ['172.30.0.2/32', 'x-forwarded-for', /cannot be x-forwarded-for/],
    ['172.30.0.2/32', 'x-client-address', /cannot be x-client-address/],
    ['0.0.0.0/0', 'x-drive-edge-client', /trusts every address/],
    ['10.0.0.0/8', 'x-drive-edge-client', /wider than \/16/],
    ['172.30.0.0/24', 'x-drive-edge-client', /must name one host/],
    ['fd00:30::/64', 'x-drive-edge-client', /must name one host/],
    ['172.30.0.2/32,', 'x-drive-edge-client', /empty CIDR/],
    ['172.30.1.2/32', 'x-drive-edge-client', /overlaps TRUSTED_BFF_CIDRS "172.30.1.2\/32"/],
  ])('refuses %p with %p', (cidrs, header, message) => {
    const { edge, issues } = parseEdgeTrust(cidrs, header, BFF);

    expect(edge).toBeNull();
    expect(issues.join('\n')).toMatch(message);
  });
});
