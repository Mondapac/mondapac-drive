import { z } from 'zod';

// The `trackingPage` section of a Market file (handoff 95): what the recipient may do on the
// tracking page (delivery instructions, a safe place, leave at the door or hand it to me,
// reschedule or ask for redelivery, see the proof photo, report a problem), the ratings both ways,
// tips, the page's languages and how long feedback is kept. Every leaf is a panel setting
// (Settings > Tracking page); the file holds the defaults. Absent: the defaults below (tips off).
// Kept in its own file so this section changes without touching the others.

const whole = (min: number, max: number) => z.number().int().min(min).max(max);
const CODE = /^[a-z][a-z0-9-]{1,39}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A rating tag: a stable code (what is stored and counted) and the label the admin chose. */
const tagSchema = z.strictObject({
  code: z.string().regex(CODE, 'must be a lower-case code'),
  /** Shown when the page has no translation of the code. */
  label: z.string().trim().min(1).max(40),
});

const tagList = z
  .array(tagSchema)
  .max(20)
  .refine((tags) => new Set(tags.map((tag) => tag.code)).size === tags.length, {
    message: 'tag codes must be unique',
  });

/** The problems a recipient may report (codes of the incidents module, handoff 92). */
export const RECIPIENT_PROBLEM_TYPES = [
  'not-received',
  'damaged',
  'wrong-item',
  'missing-item',
  'late',
  'courier-conduct',
  'other',
] as const;
export type RecipientProblemType = (typeof RECIPIENT_PROBLEM_TYPES)[number];

/** The languages the tracking page has texts in (apps/track/src/i18n). */
export const TRACKING_PAGE_LANGUAGES = ['en', 'fa', 'ar', 'ur', 'tr'] as const;

export const trackingPageSchema = z
  .strictObject({
    /** Each thing the recipient may do on the page, on or off. */
    actions: z.strictObject({
      instructions: z.boolean(),
      dropPreference: z.boolean(),
      reschedule: z.boolean(),
      redelivery: z.boolean(),
      proofPhoto: z.boolean(),
      reportProblem: z.boolean(),
    }),
    preferences: z.strictObject({
      /** The longest instructions or safe place text, in characters. */
      maxLength: whole(20, 500),
      /** How often the recipient may change them for one delivery. */
      maxChanges: whole(1, 50),
    }),
    reschedule: z.strictObject({
      /** The earliest new window starts this many minutes from now. */
      minLeadMinutes: whole(0, 2880),
      /** The latest new window starts within this many days. */
      maxDaysAhead: whole(1, 30),
      windowMinutes: whole(30, 480),
      /** The Market's local hours the windows fall in. */
      dayStart: z.string().regex(TIME, 'must be HH:MM'),
      dayEnd: z.string().regex(TIME, 'must be HH:MM'),
      /** Requests one delivery may make (reschedule and redelivery together). */
      maxRequests: whole(1, 10),
    }),
    ratings: z.strictObject({
      recipientEnabled: z.boolean(),
      courierEnabled: z.boolean(),
      /** Days after the delivery ended that a rating is still taken. */
      windowDays: whole(1, 60),
      /** A score at or below this goes to the review list (never to an automatic action). */
      reviewAtOrBelow: whole(1, 5),
      commentMaxLength: whole(0, 1000),
      tags: z.strictObject({
        /** The recipient's tags for the delivery. */
        delivery: tagList,
        /** The courier's tags for the pickup (the seller's readiness). */
        pickup: tagList,
        /** The courier's tags for the drop-off. */
        dropoff: tagList,
      }),
    }),
    problems: z.strictObject({
      types: z.array(z.enum(RECIPIENT_PROBLEM_TYPES)).min(1).max(RECIPIENT_PROBLEM_TYPES.length),
      maxPerDelivery: whole(1, 10),
      commentMaxLength: whole(0, 1000),
    }),
    tips: z.strictObject({
      /** Tips move money: off until a payment gateway (handoff 105) is configured. */
      enabled: z.boolean(),
      /** The amounts the page offers, minor units of the Market's currency. */
      presetsMinor: z.array(whole(1, 1_000_000)).min(1).max(5),
      /** The largest tip, minor units; an own amount above it is refused. */
      maxMinor: whole(1, 1_000_000),
      /** Hours after delivery that a tip is still taken. */
      windowHours: whole(1, 720),
    }),
    /** The page's languages in this Market, first the fallback. */
    languages: z.array(z.enum(TRACKING_PAGE_LANGUAGES)).min(1).max(TRACKING_PAGE_LANGUAGES.length),
    retention: z.strictObject({
      /** Days the recipient's instructions and safe place are kept after the last change. */
      instructionsDays: whole(1, 90),
      /** Days ratings, comments, problem reports and requests are kept. */
      feedbackDays: whole(30, 1825),
      /** Days after delivery the page still shows the proof photo. */
      proofPhotoDays: whole(0, 90),
    }),
  })
  .refine((page) => page.reschedule.dayStart < page.reschedule.dayEnd, {
    path: ['reschedule', 'dayEnd'],
    message: 'must be after dayStart',
  })
  .refine((page) => page.tips.presetsMinor.every((amount) => amount <= page.tips.maxMinor), {
    path: ['tips', 'presetsMinor'],
    message: 'must not be above maxMinor',
  })
  .refine((page) => new Set(page.languages).size === page.languages.length, {
    path: ['languages'],
    message: 'must not repeat a language',
  });

export type TrackingPageConfig = z.infer<typeof trackingPageSchema>;

export const TRACKING_PAGE_DEFAULTS: TrackingPageConfig = {
  actions: {
    instructions: true,
    dropPreference: true,
    reschedule: false,
    redelivery: false,
    proofPhoto: true,
    reportProblem: true,
  },
  preferences: { maxLength: 200, maxChanges: 10 },
  reschedule: {
    minLeadMinutes: 120,
    maxDaysAhead: 7,
    windowMinutes: 120,
    dayStart: '08:00',
    dayEnd: '20:00',
    maxRequests: 2,
  },
  ratings: {
    recipientEnabled: true,
    courierEnabled: true,
    windowDays: 7,
    reviewAtOrBelow: 2,
    commentMaxLength: 500,
    tags: {
      delivery: [
        { code: 'on-time', label: 'On time' },
        { code: 'friendly', label: 'Friendly' },
        { code: 'careful', label: 'Handled with care' },
        { code: 'late', label: 'Late' },
        { code: 'damaged', label: 'Damaged' },
        { code: 'wrong-place', label: 'Left in the wrong place' },
      ],
      pickup: [
        { code: 'ready', label: 'Order was ready' },
        { code: 'not-ready', label: 'Order not ready' },
        { code: 'hard-to-find', label: 'Hard to find' },
        { code: 'packed-well', label: 'Packed well' },
        { code: 'poorly-packed', label: 'Poorly packed' },
      ],
      dropoff: [
        { code: 'easy', label: 'Easy drop-off' },
        { code: 'hard-to-find', label: 'Hard to find' },
        { code: 'no-answer', label: 'No answer' },
        { code: 'unsafe', label: 'Felt unsafe' },
      ],
    },
  },
  problems: {
    types: ['not-received', 'damaged', 'wrong-item', 'missing-item', 'late', 'other'],
    maxPerDelivery: 3,
    commentMaxLength: 500,
  },
  tips: { enabled: false, presetsMinor: [300, 500, 1000], maxMinor: 5000, windowHours: 48 },
  languages: ['en'],
  retention: { instructionsDays: 7, feedbackDays: 730, proofPhotoDays: 7 },
};
