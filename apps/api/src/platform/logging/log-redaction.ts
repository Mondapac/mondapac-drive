/**
 * Personal data never belongs in a log line (handoff 58 item 4; Privacy Act): no name, phone,
 * email, street address or exact position of a courier, recipient or merchant. The code logs
 * ids, codes and counts instead, and `log-fields.spec.ts` keeps it that way by reading every log
 * call of the source. These keys are the second line: should a value under one of them reach a
 * log call anyway (a spread object, a key added later), pino writes the censor in its place, at
 * the top level and one level down.
 */
export const PERSONAL_DATA_KEYS = [
  'name',
  'firstName',
  'lastName',
  'fullName',
  'displayName',
  'legalName',
  'recipientName',
  'contactName',
  'email',
  'contactEmail',
  'phone',
  'phoneNumber',
  'mobile',
  'contactPhone',
  'address',
  'addressLine1',
  'addressLine2',
  'street',
  'line1',
  'line2',
  'instructions',
  'lat',
  'lng',
  'latitude',
  'longitude',
  'point',
  'position',
  'location',
  'coordinates',
  'pin',
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'resetToken',
  'apiKey',
  'authorization',
  'cookie',
  'secret',
] as const;

export const REDACTED = '[redacted]';

/** pino's `redact` option: each key at the top level and inside any top-level object. */
export const LOG_REDACTION = {
  paths: PERSONAL_DATA_KEYS.flatMap((key) => [key, `*.${key}`]),
  censor: REDACTED,
};
