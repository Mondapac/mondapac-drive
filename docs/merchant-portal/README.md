# Merchant portal for outside stores (package 106, PR 1)

## Where it lives

- `identity`: population `merchant-user` (cookie session, CSRF), store sign-up, email
  verification, invitations, team, store roles, second factor, API keys, admin review
  (`identity/merchant-user/*`, `merchant-portal/public/*`, `merchant-portal/{me,team,keys}`,
  `merchant-portal/admin/*`).
- `merchant-portal` module (no table): quotes, bookings, CSV import, webhooks, over the public
  use cases of `delivery`, `tracking` and `notifications`.

## Rules

- One account belongs to one store. A store books only while `active`; a person of another state
  can sign in and read `me`.
- Store states: `pending-verification` -> `pending-approval` (approval mode) or `active`;
  `pending-approval` -> `active` or `declined`; `active` <-> `suspended`.
- Roles: `merchant-owner`, `merchant-manager` (books and imports), `merchant-viewer` (reads). The
  last owner cannot be removed or demoted.
- Portal sessions work only on portal routes; API keys only on `/v1` and the older merchant routes.
- Settings section `merchant-portal`: sign-up mode (`closed`, `invite`, `approval`, `open`),
  second factor (`off`, `optional`, `required`), business number required, features, limits. The
  business number's kind (`abn` checksum or `none`) is in the Market file only.
- Bulk import: [csv-import.md](csv-import.md).
