import { err, ok } from '@mondapac-drive/shared-kernel';
import type { Result } from '@mondapac-drive/shared-kernel';

// A store's business number at sign-up, checked by the Market's kind (file-only setting
// `merchantPortal.businessNumber.kind`). A checksum only: no register is asked.

export type BusinessNumberKind = 'abn' | 'none';

export type BusinessNumberInvalid = {
  readonly code: 'business-number.invalid';
  readonly rule: 'format' | 'checksum';
};

/** The weights of the public ABN checksum (11 digits). */
const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const;

/** ABN: subtract 1 from the first digit, weigh, and the sum divides by 89. */
function abnChecksumHolds(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < ABN_WEIGHTS.length; i += 1) {
    const digit = Number(digits[i]) - (i === 0 ? 1 : 0);
    sum += digit * ABN_WEIGHTS[i]!;
  }
  return sum % 89 === 0;
}

/**
 * The number as it is stored: for `abn` its 11 digits (spaces typed between them are dropped);
 * for `none` the trimmed text, up to 32 letters, digits, spaces, dots and dashes.
 */
export function parseBusinessNumber(
  raw: string,
  kind: BusinessNumberKind,
): Result<string, BusinessNumberInvalid> {
  const text = raw.trim();
  if (kind === 'abn') {
    const digits = text.replace(/ /gu, '');
    if (!/^[0-9]{11}$/u.test(digits)) {
      return err({ code: 'business-number.invalid', rule: 'format' });
    }
    return abnChecksumHolds(digits)
      ? ok(digits)
      : err({ code: 'business-number.invalid', rule: 'checksum' });
  }
  return /^[A-Za-z0-9 .-]{1,32}$/u.test(text)
    ? ok(text)
    : err({ code: 'business-number.invalid', rule: 'format' });
}
