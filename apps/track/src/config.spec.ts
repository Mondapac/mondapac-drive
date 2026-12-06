import { describe, expect, it } from 'vitest';
import { assertClientAddressForwarding, parseTrackConfig, trackHostFor } from './config.ts';

const env = {
  API_BASE_URL: 'http://localhost:3000',
  TRACK_HOSTS: 'http://track.localhost:3003=AU,https://track.zz.example=ZZ',
  TRACK_TIME_ZONE: 'Australia/Brisbane',
};

describe('parseTrackConfig', () => {
  it('reads the hosts, the Market of each and no map by default', () => {
    const config = parseTrackConfig(env);
    expect(config.hosts).toEqual([
      { origin: 'http://track.localhost:3003', host: 'track.localhost:3003', marketId: 'AU' },
      { origin: 'https://track.zz.example', host: 'track.zz.example', marketId: 'ZZ' },
    ]);
    expect(config.locale).toBe('en');
    expect(config.mapStyleUrl).toBeNull();
    expect(config.mapOrigins).toEqual([]);
    expect(trackHostFor(config, 'track.zz.example')?.marketId).toBe('ZZ');
    expect(trackHostFor(config, 'evil.example')).toBeUndefined();
  });

  it('takes the map style origin into the CSP origins', () => {
    const config = parseTrackConfig({
      ...env,
      TRACK_MAP_STYLE_URL: 'https://tiles.example.com/style.json?key=k',
      TRACK_MAP_ORIGINS: 'https://fonts.example.com',
    });
    expect(config.mapOrigins).toEqual(['https://tiles.example.com', 'https://fonts.example.com']);
  });

  it.each([
    [{ TRACK_HOSTS: '' }, /TRACK_HOSTS/],
    [{ TRACK_HOSTS: 'https://a.example=au' }, /Market/],
    [{ API_BASE_URL: 'http://api/x' }, /API_BASE_URL/],
    [{ TRACK_TIME_ZONE: 'Mars/Base' }, /TRACK_TIME_ZONE/],
    [{ TRACK_MAP_STYLE_URL: 'http://tiles.example.com/s.json' }, /https/],
    [{ TRACK_MAP_ORIGINS: 'https://*.example.com' }, /plain https host/],
    [{ TRACK_LOCALE: 'en_au' }, /TRACK_LOCALE/],
  ])('refuses %j', (override, message) => {
    expect(() => parseTrackConfig({ ...env, ...override })).toThrow(message);
  });

  it('needs a signing key on a real host', () => {
    expect(() => assertClientAddressForwarding(parseTrackConfig(env))).toThrow(/ADR-0037/);
    const local = parseTrackConfig({ ...env, TRACK_HOSTS: 'http://track.localhost:3003=AU' });
    expect(() => assertClientAddressForwarding(local)).not.toThrow();
  });
});
