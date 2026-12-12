import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import type { CourierState } from './courier-state';
import { FleetDomainError } from './errors';

/** A message an operator sent a courier. The text stays in fleet: events and audit hold the id. */
export interface CourierMessage {
  readonly id: Id<'CourierMessage'>;
  readonly courierId: Id<'Courier'>;
  readonly text: string;
  /** The admin account that sent it. */
  readonly sentBy: string;
  readonly sentAt: Temporal.Instant;
}

export const MAX_MESSAGE_CHARACTERS = 500;
/** The messages a list answers. */
export const MESSAGE_LIST_LIMIT = 50;
/** Messages are kept this long. */
export const MESSAGE_RETENTION_DAYS = 30;

const hasControlCharacter = (text: string): boolean => {
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  // Invisible format characters (zero-width, bidirectional overrides) and line or paragraph
  // separators could make the text read differently than it is (Hassan L1 on package 66).
  return /[\p{Cf}\p{Zl}\p{Zp}]/u.test(text);
};

/** The text to send: trimmed, 1 to 500 characters, no control characters (not even a newline). */
export function messageText(raw: string): string {
  const text = raw.trim();
  const length = [...text].length;
  if (length < 1 || length > MAX_MESSAGE_CHARACTERS || hasControlCharacter(text)) {
    throw new FleetDomainError(
      'fleet.message.text-invalid',
      `A message is 1 to ${MAX_MESSAGE_CHARACTERS} characters without control characters`,
    );
  }
  return text;
}

/** A new message to a courier. */
export function newCourierMessage(input: {
  readonly id: Id<'CourierMessage'>;
  readonly courierId: Id<'Courier'>;
  readonly text: string;
  readonly sentBy: string;
  readonly sentAt: Temporal.Instant;
}): CourierMessage {
  return { ...input, text: messageText(input.text) };
}

/** A courier is messaged while they work for the operator: not an applicant, not offboarded. */
export function requireMessageable(courier: CourierState): void {
  if (courier.status !== 'active' && courier.status !== 'suspended') {
    throw new FleetDomainError(
      'fleet.courier.not-active',
      `Not allowed for a courier who is ${courier.status}`,
    );
  }
}
