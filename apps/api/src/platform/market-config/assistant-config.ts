import { z } from 'zod';

// The `assistant` section of a Market file (package 103): the courier help articles
// (deterministic search, no model) and the limits of the support copilot. Every leaf is a panel
// setting (Settings > Assistant); the file holds the defaults. The copilot's on/off switches,
// routes and spend caps are in the `ai` section, by capability id.

const whole = (min: number, max: number) => z.number().int().min(min).max(max);

/** `en`, `fa`, `pt-BR`: a language with an optional region. */
const languageTag = z
  .string()
  .regex(/^[a-z]{2,3}(?:-(?:[A-Z]{2}|[0-9]{3}))?$/, 'must be a language tag such as en or pt-BR');

export const ASSISTANT_TOPICS = [
  'pay',
  'offers',
  'deliveries',
  'cold-chain',
  'proof',
  'safety',
  'account',
  'app',
] as const;

/** Most UTF-8 bytes of all articles together: one setting value must fit one change (64 KiB). */
export const MAX_ARTICLES_BYTES = 48_000;

/** No control or format character (the joiners Persian needs aside) and no HTML tag. */
const isPlain = (text: string, lines: boolean): boolean =>
  !/[\p{Cc}\p{Cf}]/u.test(text.replace(lines ? /\u200C|\u200D|\n|\t/g : /\u200C|\u200D/g, '')) &&
  !/<[a-z!/]/i.test(text);

/** A web address: a scheme, `www.` or a domain-like name such as `x.com` or `a.com.au`. */
const LINK = /https?:\/\/|www\.|[\p{L}\p{N}-]\.\p{L}{2,}(?![\p{L}\p{N}])/iu;
/** 8 digits or more, also written with spaces, dashes, dots or parentheses: a phone number. */
const PHONE = /\p{Nd}(?:[\p{Zs}\p{Pd}().\t\n]*\p{Nd}){7,}/u;

/** As a reader sees it: full-width forms folded and invisible joiners dropped. */
const seen = (text: string): string => text.normalize('NFKC').replace(/\u200C|\u200D/g, '');

/** Couriers see no address or number an article typed: only {{supportPhone}} (Hassan L2). */
const noContact = <S extends z.ZodType<string>>(schema: S) =>
  schema
    .refine(
      (text) => !LINK.test(seen(text)),
      'must not contain a web address (a link or a domain name such as example.com)',
    )
    .refine(
      (text) => !PHONE.test(seen(text)),
      'must not contain a phone number (8 or more digits); write {{supportPhone}} instead',
    );

const line = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((text) => isPlain(text, false), 'must be one line of plain text');

const articleSchema = z.strictObject({
  id: z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be a kebab-case id'),
  locale: languageTag,
  topic: z.enum(ASSISTANT_TOPICS),
  title: noContact(line(120)),
  body: noContact(
    z
      .string()
      .min(1)
      .max(4000)
      .refine((text) => isPlain(text, true), 'must be plain text'),
  ),
  keywords: z.array(line(40)).max(20),
  published: z.boolean(),
});

export const assistantSchema = z.strictObject({
  courierHelp: z.strictObject({
    enabled: z.boolean(),
    maxResults: whole(1, 10),
    maxQuestionLength: whole(20, 500),
  }),
  copilot: z.strictObject({
    /** The languages a reply draft may be written in. */
    replyLanguages: z
      .array(languageTag)
      .min(1)
      .max(10)
      .refine((list) => new Set(list).size === list.length, 'each language once'),
    summaryMaxChars: whole(200, 2000),
    replyMaxChars: whole(200, 2000),
  }),
  articles: z
    .array(articleSchema)
    .max(200)
    .refine(
      (list) => new Set(list.map((item) => `${item.id} ${item.locale}`)).size === list.length,
      'each id once per locale',
    )
    .refine(
      (list) => new TextEncoder().encode(JSON.stringify(list)).length <= MAX_ARTICLES_BYTES,
      `all articles together are at most ${MAX_ARTICLES_BYTES} bytes`,
    ),
});

export type AssistantMarketConfig = z.infer<typeof assistantSchema>;
