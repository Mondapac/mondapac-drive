import { z } from 'zod';

// The `communications` section of a Market file (handoff 90): number masking and the chat
// between couriers, recipients and dispatchers. Every value is an admin setting (Settings >
// Communications); the file holds the default. Pool numbers are Drive's own numbers at the
// provider, never a person's.

const E164 = /^\+[1-9][0-9]{6,14}$/;
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

const replies = z
  .record(
    z.string().max(12).regex(LANGUAGE, 'must be a language tag'),
    z.array(z.string().trim().min(1).max(120)).max(8),
  )
  .refine((map) => Object.keys(map).length <= 12, 'at most 12 languages');

const whole = (min: number, max: number) => z.number().int().min(min).max(max);

export const communicationsSchema = z.strictObject({
  masking: z.strictObject({
    enabled: z.boolean(),
    provider: z.enum(['twilio', 'none']),
    poolNumbers: z
      .array(z.string().regex(E164, 'must be an E.164 number'))
      .max(50)
      .refine((list) => new Set(list).size === list.length, 'each number once'),
    sessionMinutesAfterEnd: whole(0, 1440),
    callCodeSeconds: whole(30, 600),
    smsRelay: z.boolean(),
    recipientCallback: z.enum(['dispatcher', 'message']),
  }),
  chat: z.strictObject({
    recipientEnabled: z.boolean(),
    dispatcherEnabled: z.boolean(),
    maxLength: whole(1, 2000),
    messagesPer10Minutes: whole(1, 500),
    redactContactDetails: z.boolean(),
    blockedWords: z.array(z.string().trim().min(2).max(40)).max(500),
    quickReplies: z.strictObject({ courier: replies, recipient: replies }),
  }),
  transcriptRetentionDays: whole(1, 3650),
});

export type CommunicationsMarketConfig = z.infer<typeof communicationsSchema>;
