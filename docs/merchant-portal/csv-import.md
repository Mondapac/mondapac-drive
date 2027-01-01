# Bulk booking file (merchant portal)

`POST merchant-portal/imports` `{ "csv": "<file text>", "dryRun": false }`. Needs the Market's
`bulkImport` feature and the `delivery.booking.create` key (owner, manager).

## Format

UTF-8, comma separated, LF or CRLF, first line the column names (any order). A value with a comma,
a quote or a line break is quoted; a quote inside is doubled. Blank lines are skipped. At most
512 KiB and `maxImportRows` data rows (settings section `merchant-portal`).

| Column | Required | Value |
| --- | --- | --- |
| `externalReference` | yes | the store's order number; unique per booking |
| `displayReference` | no | shown to the courier and recipient |
| `pickupAddress`, `pickupPostcode` | yes | |
| `pickupContactName`, `pickupContactPhone` | yes | |
| `pickupNotes` | no | |
| `dropoffAddress`, `dropoffPostcode` | yes | |
| `dropoffContactName`, `dropoffContactPhone` | yes | |
| `dropoffNotes` | no | |
| `language` | no | recipient's language |
| `weightGrams`, `volumeLitres` | yes | whole numbers |
| `temperature` | yes | `ambient`, `chilled` or `frozen` |
| `vehicle` | no | `bicycle`, `motorbike`, `car` or `van` |
| `windowStart`, `windowEnd` | no | ISO 8601 instants; both make the booking scheduled (needs the `scheduledOrders` feature) |

Example:

```csv
externalReference,pickupAddress,pickupPostcode,pickupContactName,pickupContactPhone,dropoffAddress,dropoffPostcode,dropoffContactName,dropoffContactPhone,weightGrams,volumeLitres,temperature
A-1001,"12 Example St, Unit 2",4000,Sam,+61 400 000 000,3 Sample Rd,4101,Kim,+61 400 000 001,2000,10,chilled
```

## Behaviour

1. A file that cannot be read is refused whole (400): `csv.quotes`, `csv.empty`,
   `csv.unknown-column`, `csv.duplicate-column`, `csv.missing-column` (`details.column`),
   `csv.cell-count` (`details.row`), `csv.too-many-rows` (`details.max`); over 512 KiB
   `csv.too-large` (413).
2. Every row is then validated and priced. The answer is 200
   `{ importId, rows: [{ row, ok, externalReference, deliveryId?, error? }] }`, `row` counted from
   1 after the header. Row errors: `validation.failed` (`field`), `reference.repeated`,
   `feature.disabled`, or the quote's refusal code.
3. If any row fails, or with `dryRun`, nothing is booked. Otherwise every row is booked; a booking
   is idempotent on `externalReference`, so sending the same file again books nothing twice. A row
   that fails at booking time (price or schedule changed meanwhile) answers its error; the others
   stand.
