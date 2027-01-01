# Recipient tracking page (`apps/track`)

The page behind the link in the recipient's booked SMS (`trackingPageUrl`, package 54):
`/t/<token>` shows the order reference, the status timeline, the arrival window, the courier's
first name and vehicle, a live dot from pickup until drop-off, the delivery PIN hint and the
Market's support number. It reads one API route, `GET /tracking/links/:token` (and its
`/stream`), which is anonymous, read-only and scoped to the token.

## Privacy and security

- No sign-in, no cookies (the proxy drops any the browser sends), no third-party scripts or
  analytics. Strict nonce CSP (`src/security-headers.ts`); the only other origins are the map
  tiles'. `style-src 'unsafe-inline'` is accepted (React style attributes and MapLibre need it;
  scripts stay nonce-only). `Referrer-Policy: no-referrer`, `noindex`, `no-store`.
- The courier's surname, phone and id never reach the page. The position is rounded to about
  11 m by the API and shown only from pickup until drop-off, and not while the courier carries
  another delivery past pickup. Once the delivery ends, the page shows the outcome only.
- The merchant's order reference is shown as the merchant sent it, until the link expires;
  merchants must not put personal details in it.
- An unknown, expired or malformed token shows one page, after a response-time floor
  (`REFUSAL_FLOOR_MS`), and the live channel ends with one code for both, so the page is no
  token oracle.
- Each address may load 60 pages or live channels a minute (`src/rate-limit.ts`), in front of
  the API's own per-address limit; the server signs the address for the API (ADR-0037).

## Run it

```sh
pnpm --filter @mondapac-drive/track dev   # http://track.localhost:3003/t/<token>
```

Environment: `API_BASE_URL`, `TRACK_HOSTS` (`http://track.localhost:3003=AU`),
`TRACK_TIME_ZONE`; optional `TRACK_LOCALE` (default `en`), `TRACK_MAP_STYLE_URL`,
`TRACK_MAP_ORIGINS`, `TRACK_MAP_ZOOM`, `BFF_CLIENT_ADDRESS_KEY_ID`/`_SECRET` (required on a real
host). See `docs/runbooks/go-live.md`.

A language is one more file shaped like `src/i18n/en.ts`; the layout sets `dir` from the locale
and the page uses logical properties only, so a right-to-left Market works.

## Chat with the courier (package 90)

`src/chat*`: when the API says the chat is enabled, the page shows it and re-reads it every 10 s
while visible. The browser calls only `/t/<token>/chat` (GET, POST) and
`/t/<token>/chat/<messageId>/reports` (POST) on this origin; the server relays them to
`/communications/links/:token/chat*` with the same headers as the tracking link. Writes must be
same-origin, bodies are size-limited and rebuilt, and chat has its own 60 requests a minute per
address.
