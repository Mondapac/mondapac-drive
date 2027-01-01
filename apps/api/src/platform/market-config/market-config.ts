import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseMarketId, POPULATIONS } from '@mondapac-drive/shared-kernel';
import type { MarketId, Population } from '@mondapac-drive/shared-kernel';
import { z } from 'zod';
import { routingConfigSchema } from '../routing/routing-config';
import { notificationsSchema } from './notifications-section';
import { payoutsSchema } from './payouts-config';
import { agentsSchema } from './agents-config';
import { billingSchema } from './billing-config';
import { aiSchema } from './ai-config';
import { placesSchema } from './places-config';
import { FORECASTING_DEFAULTS, forecastingSchema } from './forecasting-config';

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const TIME_ZONES = new Set(Intl.supportedValuesOf('timeZone'));

// Market locales always name a region: language[-Script]-REGION.
const LOCALE_SHAPE = /^[a-z]{2,3}(-[A-Z][a-z]{3})?-[A-Z]{2}$/;
const locale = z.string().refine((value) => {
  if (!LOCALE_SHAPE.test(value)) return false;
  try {
    return Intl.getCanonicalLocales(value)[0] === value;
  } catch {
    return false;
  }
}, 'must be a BCP 47 locale of the form language-REGION');
const currency = z.string().refine((value) => CURRENCIES.has(value), 'must be an ISO 4217 code');
/** The Market code, by the kernel's single rule (`parseMarketId`). */
const marketCode = z.string().transform((value, context) => {
  const marketId = parseMarketId(value);
  if (marketId.ok) return marketId.value;
  context.addIssue('must be a market code such as "NZ"');
  return z.NEVER;
});

/** A per-minute limit of the generic per-origin rate limiter (identity design 6.8). */
const perMinute = z.number().int().min(1).max(100_000);

/**
 * Limits of the generic per-origin rate limiter (`platform/rate-limit/`; identity design 6.8,
 * ADR-0015 decision 3). The counters are kept per origin and are not split by Market (PF I11):
 * the limiter is the cross-Market control, and the request's Market chooses only the limit.
 */
const requestLimitsSchema = z.strictObject({
  /** Routes marked `@RateLimit('anonymous-identity')`: sign-up, sign-in, reset requests. */
  anonymousIdentityPerMinute: perMinute,
  /** Every other market-scoped route. */
  defaultPerMinute: perMinute,
});

/** Minutes, at most 60 days: the unit of every lifetime, window and block below. */
const minutes = z.number().int().min(1).max(86_400);

/**
 * A session lifetime of one population (marketplace identity design 6.1): the idle timeout and
 * the absolute lifetime, both fixed on the session at creation.
 */
const sessionLifetimeSchema = z
  .strictObject({ idleTimeoutMinutes: minutes, absoluteLifetimeMinutes: minutes })
  .refine((lifetime) => lifetime.idleTimeoutMinutes <= lifetime.absoluteLifetimeMinutes, {
    message: 'idleTimeoutMinutes must not exceed absoluteLifetimeMinutes',
    path: ['idleTimeoutMinutes'],
  });

/**
 * The admin session (marketplace identity design 6.1; HF6): at most 30 minutes idle and 12
 * hours absolute, never persistent.
 */
const adminSessionLifetimeSchema = z
  .strictObject({
    idleTimeoutMinutes: z.number().int().min(1).max(30),
    absoluteLifetimeMinutes: z.number().int().min(1).max(720),
  })
  .refine((lifetime) => lifetime.idleTimeoutMinutes <= lifetime.absoluteLifetimeMinutes, {
    message: 'idleTimeoutMinutes must not exceed absoluteLifetimeMinutes',
    path: ['idleTimeoutMinutes'],
  });

/**
 * One throttle counter: at most `limit` attempts in a fixed window of `windowMinutes`; a failure
 * that reaches the limit blocks the counter for `blockMinutes` (0: no block, the window alone
 * refuses until it ends).
 */
const throttleCounterSchema = z.strictObject({
  limit: z.number().int().min(1).max(1000),
  windowMinutes: z.number().int().min(1).max(1440),
  blockMinutes: z.number().int().min(0).max(1440),
});

/** Hosts a browser resolves to this machine only: the one place plain http is allowed. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether a URL host name is a loopback host: `localhost`, `*.localhost`, `127.0.0.1` or
 * `[::1]`. The one rule for plain http, shared by the link pages and `allowedOrigins`, so the
 * two can never drift apart.
 */
export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.localhost');
}

/**
 * A page a mail links to: an absolute https URL without a fragment (the token goes there) and
 * without credentials. Plain http is accepted only for a loopback host, for local development,
 * so a mailed token never crosses a network in clear text.
 */
const pageUrl = z
  .string()
  .max(200)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && isLoopbackHostname(url.hostname))) &&
        !value.includes('#') &&
        url.username === '' &&
        url.password === ''
      );
    } catch {
      return false;
    }
  }, 'must be an absolute https URL (http only for a loopback host) without a fragment, such as "https://panel.example/page"');

/** The origin and the host name of a page URL, or null when it does not parse. */
function hostOf(page: string): { readonly origin: string; readonly hostname: string } | null {
  try {
    const url = new URL(page);
    return { origin: url.origin, hostname: url.hostname };
  } catch {
    return null;
  }
}

/**
 * The page a mail links to, per population and page (`LinkTargets`). Admins get the dispatch
 * panel's four sign-in pages, given together or not at all; couriers get the pages the courier
 * app opens (its universal links). Merchants get no mail: an operator hands them their keys.
 * Each population's pages are on one origin, and never on another population's host.
 */
const linkTargetsSchema = z
  .strictObject({
    admin: z
      .strictObject({
        'sign-in': pageUrl,
        'accept-invitation': pageUrl,
        'enrol-second-factor': pageUrl,
        'reset-password': pageUrl,
      })
      .optional(),
    courier: z
      .strictObject({
        'sign-in': pageUrl,
        'accept-invitation': pageUrl,
        'reset-password': pageUrl,
      })
      .optional(),
  })
  .superRefine((targets, context) => {
    const populations = ['admin', 'courier'] as const;
    for (const population of populations) {
      const pages = targets[population];
      if (pages === undefined) continue;
      // A population's token is only ever mailed to its own app, never to another host a config
      // change might name.
      const signIn = hostOf(pages['sign-in']);
      for (const [page, url] of Object.entries(pages)) {
        if (signIn === null) continue;
        if (hostOf(url)?.origin !== signIn.origin) {
          context.addIssue({
            code: 'custom',
            message: `a ${population} page must have the origin of the ${population} sign-in page`,
            path: [population, page],
          });
        }
      }
    }
    // The admin panel is a host of its own (HF7): origins and host names both.
    if (targets.admin === undefined || targets.courier === undefined) return;
    const courierHosts = new Set(
      Object.values(targets.courier)
        .map((url) => hostOf(url)?.hostname)
        .filter((hostname) => hostname !== undefined),
    );
    for (const [page, url] of Object.entries(targets.admin)) {
      const hostname = hostOf(url)?.hostname;
      if (hostname !== undefined && courierHosts.has(hostname)) {
        context.addIssue({
          code: 'custom',
          message: 'an admin page must not share its host name with a courier page',
          path: ['admin', page],
        });
      }
    }
  });

/**
 * The identity policy section (the marketplace's `IdentityMarketPolicy`, adapted to Drive's
 * populations). A population without a session lifetime here cannot open a session, and every
 * optional value fails closed when absent (`access.unavailable`).
 */
const identitySchema = z
  .strictObject({
    password: z
      .strictObject({
        /** Code points after NFKC; never below 15 (NIST SP 800-63B-4, single factor). */
        minLength: z.number().int().min(15).max(128),
        /** Code points after NFKC; at most 128, so the raw-input bound of 1024 bytes holds. */
        maxLength: z.number().int().min(64).max(128),
      })
      .refine((password) => password.minLength <= password.maxLength, {
        message: 'minLength must not exceed maxLength',
        path: ['minLength'],
      }),
    /** Per population that signs in with a password. */
    sessions: z.strictObject({
      /** The dispatch panel (30 minutes idle, 12 hours absolute at most). */
      admin: adminSessionLifetimeSchema.optional(),
      /** The courier app: a shift-long idle timeout, re-sign-in at least monthly. */
      courier: sessionLifetimeSchema.optional(),
      /**
       * The agent portal (in the panel app): it shows money and shops, so the admin panel's
       * bounds hold (at most 30 minutes idle, 12 hours absolute, never persistent).
       */
      agent: adminSessionLifetimeSchema.optional(),
    }),
    /**
     * Merchant API keys: how long a key lives from its issue, in days (at most two years). A key
     * has no idle timeout: the marketplace may book nothing for weeks. Without it no key is
     * issued.
     */
    apiKeys: z.strictObject({ lifetimeDays: z.number().int().min(1).max(730) }).optional(),
    /** The sign-in counters. */
    signInThrottles: z.strictObject({
      /** `sign-in.account-origin`: failed sign-ins per address and origin. */
      accountOrigin: throttleCounterSchema,
      /** `sign-in.account`: failed sign-ins per address, all origins. */
      account: throttleCounterSchema,
      /** `sign-in.origin`: failed sign-ins per origin, any address. */
      origin: throttleCounterSchema,
    }),
    /** The mail counters: reset, enrolment, invitation. */
    mailThrottles: z.strictObject({
      account: throttleCounterSchema,
      origin: throttleCounterSchema,
    }),
    /** Sign-in records are deleted this many days after the attempt. */
    signInRecordRetentionDays: z.number().int().min(1).max(3650),
    /**
     * One-time links: `lifetimeMinutes` per purpose, from the issue (a reset link exactly 60
     * minutes, in every Market); a purpose without one is never issued. `targets`: the page a
     * mail links to, per population and page.
     */
    links: z.strictObject({
      lifetimeMinutes: z.strictObject({
        'reset-password': z.literal(60),
        /** The admin's enrolment link, at most 60 minutes. */
        'enrol-second-factor': z.number().int().min(1).max(60).optional(),
      }),
      targets: linkTargetsSchema,
    }),
    /**
     * Invitations: the lifetime per kind from the dispatch. An admin invitation lives at most 72
     * hours, a courier's at most 7 days. A kind without one is never issued.
     */
    invitations: z
      .strictObject({
        lifetimeMinutes: z.strictObject({
          admin: z
            .number()
            .int()
            .min(1)
            .max(72 * 60)
            .optional(),
          courier: z
            .number()
            .int()
            .min(1)
            .max(7 * 24 * 60)
            .optional(),
        }),
      })
      .optional(),
    /** The sign-in challenge of the code step: at most 5 code checks and 5 minutes. */
    challenges: z
      .strictObject({
        maxAttempts: z.number().int().min(1).max(5),
        lifetimeSeconds: z.number().int().min(30).max(300),
      })
      .optional(),
    /**
     * The `second-factor.account` counter: at most 10 failed codes in a window of at least 24
     * hours, then a block of at least 24 hours (never 0: the block is the lock).
     */
    secondFactorThrottles: z
      .strictObject({
        account: z.strictObject({
          limit: z.number().int().min(1).max(10),
          windowMinutes: z
            .number()
            .int()
            .min(24 * 60)
            .max(7 * 24 * 60),
          blockMinutes: z
            .number()
            .int()
            .min(24 * 60)
            .max(7 * 24 * 60),
        }),
      })
      .optional(),
    /** The `sign-out-others.account` counter: how often the holder signs out the other sessions. */
    signOutOthersThrottle: z
      .strictObject({
        limit: z.number().int().min(1).max(20),
        windowMinutes: z
          .number()
          .int()
          .min(10)
          .max(24 * 60),
        blockMinutes: z
          .number()
          .int()
          .min(0)
          .max(24 * 60),
      })
      .optional(),
    /** Custom platform roles a Market allows; without it the role editor's create fails closed. */
    customRoleLimits: z.strictObject({ platform: z.number().int().min(1).max(500) }).optional(),
    /** The sender of the Market's mail. */
    mail: z.strictObject({
      fromAddress: z.email().max(254),
      fromName: z
        .string()
        .min(1)
        .max(64)
        .regex(/^[^\p{Cc}\p{Cf}"<>]+$/u, 'must be plain text without control or format characters'),
    }),
  })
  .superRefine((identity, context) => {
    // Admin sign-in is configured whole or not at all: an admin session needs the challenge, the
    // second-factor counter, the enrolment link, the admin pages and the invitation lifetime.
    if (identity.sessions.admin !== undefined) {
      const missing = [
        identity.challenges === undefined ? 'challenges' : null,
        identity.secondFactorThrottles === undefined ? 'secondFactorThrottles' : null,
        identity.links.lifetimeMinutes['enrol-second-factor'] === undefined
          ? 'links.lifetimeMinutes.enrol-second-factor'
          : null,
        identity.links.targets.admin === undefined ? 'links.targets.admin' : null,
        identity.invitations?.lifetimeMinutes.admin === undefined
          ? 'invitations.lifetimeMinutes.admin'
          : null,
      ].filter((key) => key !== null);
      if (missing.length > 0) {
        context.addIssue({
          code: 'custom',
          message: `sessions.admin needs ${missing.join(', ')}`,
          path: ['sessions', 'admin'],
        });
      }
    }
    // Courier sign-in likewise needs its pages and its invitation lifetime.
    if (identity.sessions.courier !== undefined) {
      const missing = [
        identity.links.targets.courier === undefined ? 'links.targets.courier' : null,
        identity.invitations?.lifetimeMinutes.courier === undefined
          ? 'invitations.lifetimeMinutes.courier'
          : null,
      ].filter((key) => key !== null);
      if (missing.length > 0) {
        context.addIssue({
          code: 'custom',
          message: `sessions.courier needs ${missing.join(', ')}`,
          path: ['sessions', 'courier'],
        });
      }
    }
  });

/**
 * One exact origin (`scheme://host[:port]`, no path, no credentials) a browser may send an unsafe
 * request from. https, or plain http only for a loopback host.
 */
const allowedOrigin = z
  .string()
  .max(200)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && isLoopbackHostname(url.hostname))) &&
        url.origin === value
      );
    } catch {
      return false;
    }
  }, 'must be an exact https origin (http only for a loopback host) such as "https://panel.example"');

/** One population's list: at most 20 origins, none twice. Empty: every `Origin` is refused. */
const originList = z
  .array(allowedOrigin)
  .max(20)
  .superRefine((origins, context) => {
    origins.forEach((origin, index) => {
      if (origins.indexOf(origin) !== index) {
        context.addIssue({ code: 'custom', message: 'an origin must not repeat', path: [index] });
      }
    });
  });

/** The host name of an origin or page URL, or null when it does not parse. */
function hostnameOf(value: string): string | null {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

/**
 * The origins whose browsers may send an unsafe request to this Market's routes, per population
 * of the route (marketplace identity design 6.4, HF14): an admin route checks only `admin`, a
 * merchant route only `merchant`, a courier route only `courier`, an agent route only `agent`. All
 * four keys are required;
 * an empty list fails closed (every request with an `Origin` header is refused), and admin routes
 * also refuse a request without the header (in code, `csrf.ts`). The lists are disjoint by host
 * name, so the same host on another scheme or port is refused too, with one exception: the agent
 * portal is part of the panel app, so `agent` may list the admin panel's origins.
 */
const panelPair = (one: Population, other: Population): boolean =>
  (one === 'agent' && other === 'admin') || (one === 'admin' && other === 'agent');

const allowedOriginsSchema = z
  .strictObject({
    admin: originList,
    merchant: originList,
    courier: originList,
    agent: originList,
  })
  .superRefine((lists, context) => {
    POPULATIONS.forEach((population, index) => {
      const earlier = new Set(
        POPULATIONS.slice(0, index)
          .filter((other) => !panelPair(population, other))
          .flatMap((other) => lists[other].map(hostnameOf).filter((hostname) => hostname !== null)),
      );
      lists[population].forEach((origin, position) => {
        const hostname = hostnameOf(origin);
        if (hostname !== null && earlier.has(hostname)) {
          context.addIssue({
            code: 'custom',
            message: "an origin must not share its host name with another population's origin",
            path: [population, position],
          });
        }
      });
    });
  });

/** The pages of one population's link targets. */
function linkPagesOf(targets: object | undefined): string[] {
  return targets === undefined
    ? []
    : Object.values(targets).filter((page): page is string => typeof page === 'string');
}

/**
 * The cross-check of `allowedOrigins` and the link targets: a non-empty list holds the origin of
 * every page its own population's mails link to, so a linked page can post back; and no list
 * shares a host name with another population's pages.
 */
function checkOriginsAgainstLinkTargets(
  market: {
    readonly allowedOrigins: Readonly<Record<Population, readonly string[]>>;
    readonly identity: {
      readonly links: { readonly targets: Partial<Record<Population, object>> };
    };
  },
  context: z.RefinementCtx,
): void {
  const { allowedOrigins, identity } = market;
  for (const population of POPULATIONS) {
    const list = allowedOrigins[population];
    if (list.length > 0) {
      for (const page of linkPagesOf(identity.links.targets[population])) {
        const origin = hostOf(page)?.origin;
        if (origin !== undefined && !list.includes(origin)) {
          context.addIssue({
            code: 'custom',
            message: `must hold the origin of every ${population} link page (${origin})`,
            path: ['allowedOrigins', population],
          });
        }
      }
    }
    const otherHosts = new Set(
      POPULATIONS.filter((other) => other !== population && !panelPair(population, other))
        .flatMap((other) => linkPagesOf(identity.links.targets[other]))
        .map(hostnameOf)
        .filter((hostname) => hostname !== null),
    );
    list.forEach((origin, index) => {
      const hostname = hostnameOf(origin);
      if (hostname !== null && otherHosts.has(hostname)) {
        context.addIssue({
          code: 'custom',
          message: "an origin must not share its host name with another population's link page",
          path: ['allowedOrigins', population, index],
        });
      }
    });
  }
}

/** Vehicle types in order of size (delivery domain); a Market's rate card offers some of them. */
export const VEHICLE_TYPES = ['bicycle', 'motorbike', 'car', 'van'] as const;
/** Parcel temperatures; chilled and frozen need cold-chain readings on the way. */
export const TEMPERATURES = ['ambient', 'chilled', 'frozen'] as const;

/** Minor units of the Market's currency. */
const minor = z.number().int().nonnegative().max(10_000_000);
const basisPoints = z.number().int().min(0).max(10_000);

/** One vehicle's prices and limits. */
const vehicleRateSchema = z.strictObject({
  baseFee: minor,
  perKm: minor,
  maxDistanceMetres: z.number().int().positive(),
  maxWeightGrams: z.number().int().positive(),
  maxVolumeLitres: z.number().int().positive(),
  temperatures: z.array(z.enum(TEMPERATURES)).min(1),
});

/** A local wall-clock time, `HH:MM` (24 hours). */
const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u, 'must be HH:MM');

/** One day's opening: `open` before `close`, the same local day; null when closed all day. */
const dayHours = z
  .strictObject({ open: clockTime, close: clockTime })
  .refine((day) => day.open < day.close, { message: 'open must be before close', path: ['close'] })
  .nullable();

/** The days of the week of {@link operatingHoursSchema}, Monday first (ISO 8601). */
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/**
 * When the Market takes deliveries (package 69), in its own zone: one opening per weekday and
 * whole local dates it is closed (public holidays). Absent, it is open around the clock.
 */
const operatingHoursSchema = z.strictObject({
  week: z.strictObject({
    mon: dayHours,
    tue: dayHours,
    wed: dayHours,
    thu: dayHours,
    fri: dayHours,
    sat: dayHours,
    sun: dayHours,
  }),
  closedDates: z
    .array(
      z.strictObject({
        date: z.iso.date(),
        label: z.string().trim().min(1).max(60),
      }),
    )
    .max(100)
    .refine((dates) => new Set(dates.map((d) => d.date)).size === dates.length, {
      message: 'each date is listed once',
    }),
});

/** A local date, `YYYY-MM-DD`, with a short label (a public holiday, a closed day). */
const labelledDates = z
  .array(z.strictObject({ date: z.iso.date(), label: z.string().trim().min(1).max(60) }))
  .max(100)
  .refine((dates) => new Set(dates.map((d) => d.date)).size === dates.length, {
    message: 'each date is listed once',
  });

/**
 * Surcharges on the quote (settings page "Surcharges"), all in the Market's zone and decided by
 * when the delivery happens: its window's start when scheduled, the booking when on demand.
 * `peak` adds a share of the fare in its weekday windows; `weather` adds a share while a
 * dispatcher has it switched on (owner decision 2026-12-16: one dispatcher, audited; the share
 * itself takes two admins); `holiday` adds a fixed amount on its dates. Absent: none.
 */
const surchargesSchema = z.strictObject({
  peak: z.strictObject({
    bps: basisPoints,
    windows: z
      .array(
        z
          .strictObject({
            days: z
              .array(z.enum(WEEKDAYS))
              .min(1)
              .max(7)
              .refine((days) => new Set(days).size === days.length, {
                message: 'each day is listed once',
              }),
            start: clockTime,
            end: clockTime,
          })
          .refine((window) => window.start < window.end, {
            message: 'start must be before end',
            path: ['end'],
          }),
      )
      .max(12),
  }),
  weather: z.strictObject({ bps: basisPoints, active: z.boolean() }),
  holiday: z.strictObject({ amount: minor, dates: labelledDates }),
});

/** No surcharge at all: what a Market file without `delivery.surcharges` means. */
export const NO_SURCHARGES = Object.freeze({
  peak: { bps: 0, windows: [] },
  weather: { bps: 0, active: false },
  holiday: { amount: 0, dates: [] },
});

/**
 * The `delivery` section, owned by the delivery module (Drive's addition to the marketplace's
 * Market file): the rate card, the cold-chain limits and the scheduling rules. Service areas are
 * the platform's `config/service-areas/<CODE>.json`.
 */

/** How much a stage of a delivery asks for parcel scans (package 93). */
const scanMode = z.enum(['off', 'optional', 'required']);
const scanOverride = z.strictObject({ pickup: scanMode.optional(), dropoff: scanMode.optional() });

/**
 * Parcel barcode scanning and chain of custody (package 93): whether the courier scans the
 * parcels at pickup and at drop-off (`off`, `optional` warns, `required` blocks the step until
 * every parcel is scanned or a dispatcher overrides), whether a code may be typed in with a
 * reason, the format of Drive's own labels and the most parcels one delivery takes. Areas (by
 * code) and merchants (by id) may set their own modes; a merchant's wins over an area's.
 */
const scanningSchema = z.strictObject({
  pickup: scanMode,
  dropoff: scanMode,
  allowManualEntry: z.boolean(),
  labelFormat: z.enum(['qr', 'code128']),
  maxParcels: z.number().int().min(1).max(50),
  /** Days the courier's position at a scan is kept (Privacy Act); then cleared. */
  pointRetentionDays: z.number().int().min(1).max(365).default(30),
  areas: z
    .record(z.string().regex(/^[a-z0-9-]{1,40}$/u, 'must be an area code'), scanOverride)
    .refine((areas) => Object.keys(areas).length <= 100, { message: 'at most 100 areas' })
    .default({}),
  merchants: z
    .record(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u, 'must be a merchant id'), scanOverride)
    .refine((merchants) => Object.keys(merchants).length <= 200, {
      message: 'at most 200 merchants',
    })
    .default({}),
});

const NO_SCANNING: z.infer<typeof scanningSchema> = {
  pickup: 'off',
  dropoff: 'off',
  allowManualEntry: true,
  labelFormat: 'qr',
  maxParcels: 20,
  pointRetentionDays: 30,
  areas: {},
  merchants: {},
};

/** A kebab-case code of the Market's own list (return types, item categories). */
const listCode = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u, 'must be a lower-case code');

/**
 * Reverse pickups (package 102): the return types merchants may book, each with its fee in minor
 * units (added to the quote, the way the rate card states prices), whether a return must be
 * booked for a window, and how long after the delivery a return of it may be booked.
 */
const returnsSchema = z.strictObject({
  enabled: z.boolean(),
  types: z
    .record(listCode, z.strictObject({ enabled: z.boolean(), fee: minor }))
    .refine((types) => Object.keys(types).length <= 20, { message: 'at most 20 return types' }),
  scheduledOnly: z.boolean(),
  maxDaysAfterDelivery: z.number().int().min(1).max(365),
});

/**
 * Multi-seller orders (package 102): deliveries of one merchant order (`orderReference`) go to
 * one courier. `off` does nothing; `shadow` only counts what would be kept together; `on` gives
 * the rest of the order to the courier who took its first part.
 */
const consolidationSchema = z.strictObject({
  mode: z.enum(['off', 'shadow', 'on']),
  maxPickups: z.number().int().min(2).max(10),
  /** The drop-offs of one order must lie within this many metres of each other. */
  maxDropoffGapMetres: z.number().int().min(10).max(2000),
});

/**
 * The ID and age check at the drop-off (package 102), by item category: whether an ID must be
 * seen and the least age. Only the check's result is kept, with the ID's last four characters and
 * expiry when `keepLast4AndExpiry`; a photo of the ID only when `storeIdImages`, for
 * `imageRetentionDays`. A refused hand-over goes back to the pickup when `refusalReturns`.
 */
const verificationSchema = z.strictObject({
  mode: z.enum(['off', 'on']),
  categories: z
    .record(
      listCode,
      z.strictObject({
        idRequired: z.boolean(),
        minimumAge: z.number().int().min(1).max(99).nullable(),
      }),
    )
    .refine((categories) => Object.keys(categories).length <= 50, {
      message: 'at most 50 categories',
    }),
  methods: z
    .array(z.enum(['id-photo', 'id-scan', 'visual']))
    .min(1)
    .refine((methods) => new Set(methods).size === methods.length, {
      message: 'each method once',
    }),
  keepLast4AndExpiry: z.boolean(),
  storeIdImages: z.boolean(),
  imageRetentionDays: z.number().int().min(1).max(90),
  refusalReturns: z.boolean(),
});

const NO_RETURNS: z.infer<typeof returnsSchema> = {
  enabled: false,
  types: {},
  scheduledOnly: true,
  maxDaysAfterDelivery: 30,
};
const NO_CONSOLIDATION: z.infer<typeof consolidationSchema> = {
  mode: 'off',
  maxPickups: 4,
  maxDropoffGapMetres: 150,
};
const NO_VERIFICATION: z.infer<typeof verificationSchema> = {
  mode: 'off',
  categories: {},
  methods: ['id-photo', 'id-scan', 'visual'],
  keepLast4AndExpiry: false,
  storeIdImages: false,
  imageRetentionDays: 30,
  refusalReturns: true,
};

const deliverySchema = z.strictObject({
  rateCard: z
    .strictObject({
      vehicles: z.partialRecord(z.enum(VEHICLE_TYPES), vehicleRateSchema),
      coldChainSurcharge: z.strictObject({ ambient: minor, chilled: minor, frozen: minor }),
      scheduledDiscountBps: basisPoints,
      /**
       * The least a delivery's fare (base plus distance, before cold chain, discount and
       * surcharges) may be; 0 is none. Absent is 0.
       */
      minimumFare: minor.default(0),
      /**
       * What the merchant pays for a courier's waiting at the stops (owner decision 2026-12-16:
       * charged after delivery on the settlement statement, never in the quote): the whole
       * minutes at both stops beyond `freeMinutes` at each, capped at `maxChargedMinutes`, at
       * `perMinute`. A `perMinute` of 0 charges nothing. Absent charges nothing.
       */
      waiting: z
        .strictObject({
          freeMinutes: z.number().int().nonnegative().max(120),
          perMinute: minor,
          maxChargedMinutes: z.number().int().nonnegative().max(240),
        })
        .default({ freeMinutes: 5, perMinute: 0, maxChargedMinutes: 30 }),
    })
    .refine((card) => Object.keys(card.vehicles).length > 0, {
      message: 'the rate card offers no vehicle',
      path: ['vehicles'],
    }),
  coldChain: z.strictObject({
    chilled: z.strictObject({ maxCelsius: z.number().min(-40).max(15) }),
    frozen: z.strictObject({ maxCelsius: z.number().min(-40).max(0) }),
  }),
  scheduling: z.strictObject({
    minLeadMinutes: z.number().int().nonnegative(),
    maxDaysAhead: z.number().int().positive().max(90),
    minWindowMinutes: z.number().int().positive(),
  }),
  /**
   * What the panel shows a delivery was promised by: a scheduled delivery its window's end, an
   * on-demand one its booking plus `onDemandMinutes`. Past it, a delivery under way is late.
   */
  promise: z.strictObject({
    onDemandMinutes: z
      .number()
      .int()
      .min(10)
      .max(24 * 60),
  }),
  /**
   * The recipient's PIN: its digits, and how many wrong PINs a delivery takes before the
   * courier must prove the hand-over with a photo instead.
   */
  proofOfDelivery: z.strictObject({
    pinLength: z.number().int().min(4).max(8),
    maxPinAttempts: z.number().int().min(1).max(10),
  }),
  /**
   * How long a quote or a booking may wait on the map provider (the marketplace gives Drive
   * 2.5 s per attempt; Drive aims to answer within 2 s). Past `geocodeMs` an address answers
   * `address.geocoding-unavailable` (the late answer still fills the cache, so a retry is
   * quick); past `routeMs` the distance is the straight line times `estimateRoadFactor`, and the
   * quote says it is estimated. Geocoded points are kept `geocodeCacheSeconds`.
   */
  responseBudget: z
    .strictObject({
      geocodeMs: z.number().int().min(100).max(1500),
      routeMs: z.number().int().min(100).max(1500),
      estimateRoadFactor: z.number().min(1).max(3),
      geocodeCacheSeconds: z
        .number()
        .int()
        .min(0)
        .max(7 * 86_400),
    })
    // Both waits in a row must leave room for the database within the 2 s budget.
    .refine((budget) => budget.geocodeMs + budget.routeMs <= 1900, {
      message: 'geocodeMs + routeMs must be at most 1900',
      path: ['routeMs'],
    }),
  /**
   * The service level the panel's dashboard measures against: an on-demand delivery is on time
   * when it is delivered within `onDemandMinutes` of booking (a scheduled one, by its window's
   * end), and `onTimeTargetPercent` is the goal line of the on-time chart.
   */
  serviceLevel: z.strictObject({
    onDemandMinutes: z
      .number()
      .int()
      .min(10)
      .max(24 * 60),
    onTimeTargetPercent: z.number().min(50).max(100),
  }),
  /**
   * Credit notes (package 67): the most one credit request may ask back, in minor units of the
   * Market's currency. A request above it is refused (`credit.above-ceiling`).
   */
  credit: z.strictObject({ maxAmount: z.number().int().positive().max(100_000_000) }),
  /**
   * The sellers view (package 67): a pickup is late when the courier waited at the pickup longer
   * than `latePickupMinutes`.
   */
  sellers: z.strictObject({
    latePickupMinutes: z.number().int().min(1).max(240),
    /**
     * Seller SLA and the order-ready signal (package 101, settings section `seller-sla`).
     * `readyGating`: `off` offers at once; `shadow` offers at once and the scorecard shows the
     * wait gating would save; `on` holds an on-demand offer until `offerLeadMinutes` before the
     * order's ready time (the seller's ready signal releases it at once). `defaultPrepMinutes` is
     * the prep time of a booking that names none (0: no ready time). A seller's pickup is
     * prepared on time when the ready signal came within the promised time plus
     * `prepGraceMinutes`. The targets colour the scorecard: prep on time at least
     * `prepOnTimeTargetPercent`, not ready at most `notReadyMaxPercent`, average courier wait at
     * most `waitTargetMinutes`.
     */
    sla: z
      .strictObject({
        readyGating: z.enum(['off', 'shadow', 'on']),
        defaultPrepMinutes: z.number().int().min(0).max(240),
        maxPrepMinutes: z.number().int().min(1).max(240),
        offerLeadMinutes: z.number().int().min(0).max(120),
        prepGraceMinutes: z.number().int().min(0).max(60),
        prepOnTimeTargetPercent: z.number().int().min(0).max(100),
        notReadyMaxPercent: z.number().int().min(0).max(100),
        waitTargetMinutes: z.number().int().min(0).max(120),
      })
      .refine((sla) => sla.defaultPrepMinutes <= sla.maxPrepMinutes, {
        message: 'defaultPrepMinutes must be at most maxPrepMinutes',
        path: ['defaultPrepMinutes'],
      }),
  }),
  /** When deliveries are taken (package 69); absent means always open. */
  operatingHours: operatingHoursSchema.optional(),
  /**
   * Opening hours of single service areas (by area code), each replacing `operatingHours` for
   * deliveries in that area (owner decision 2026-12-16). An area not listed follows the Market's.
   */
  areaHours: z
    .record(z.string().regex(/^[a-z0-9-]{1,40}$/u, 'must be an area code'), operatingHoursSchema)
    .refine((hours) => Object.keys(hours).length <= 50, { message: 'at most 50 areas' })
    .default({}),
  /** Peak, bad-weather and holiday surcharges; absent is none. */
  surcharges: surchargesSchema.default(() => structuredClone(NO_SURCHARGES)),
  /** Parcel barcode scanning and labels (package 93); absent is no scanning. */
  scanning: scanningSchema.default(() => structuredClone(NO_SCANNING)),
  /**
   * What a quote tells the merchant beside its price (package 109, settings section
   * `quote-terms`): `expiresAt` is `validMinutes` after the quote (quote again after it; Drive
   * holds no price, `expectedTotal` guards the booking); an on-demand quote's pickup ETA is
   * `pickupEtaMinutes`, its drop-off ETA that plus the quoted distance at `averageSpeedKmh` plus
   * `dropoffStopMinutes`. A scheduled quote has no ETA: its window is the promise.
   */
  quoteTerms: z
    .strictObject({
      validMinutes: z.number().int().min(1).max(1440),
      pickupEtaMinutes: z.number().int().min(1).max(240),
      averageSpeedKmh: z.number().int().min(5).max(120),
      dropoffStopMinutes: z.number().int().min(0).max(60),
    })
    .default({
      validMinutes: 10,
      pickupEtaMinutes: 15,
      averageSpeedKmh: 30,
      dropoffStopMinutes: 5,
    }),
  /** Reverse pickups (package 102); absent is none. */
  returns: returnsSchema.default(() => structuredClone(NO_RETURNS)),
  /** Multi-seller orders (package 102); absent is off. */
  consolidation: consolidationSchema.default(() => structuredClone(NO_CONSOLIDATION)),
  /** ID and age checks at the drop-off (package 102); absent is off. */
  verification: verificationSchema.default(() => structuredClone(NO_VERIFICATION)),
});

/**
 * The scheduled-delivery planner (handoff 65): the day's delivery windows in the Market's zone (a
 * scheduled delivery belongs to the window its own window starts in), the cut-off before each
 * window after which its routes can no longer be changed, and what one route may hold and how its
 * times are estimated (straight line times a road factor, at an average speed, plus a few minutes
 * at each stop).
 */
const plannerSchema = z.strictObject({
  windows: z
    .array(
      z
        .strictObject({ start: clockTime, end: clockTime })
        .refine((window) => window.start < window.end, {
          message: 'start must be before end',
          path: ['end'],
        }),
    )
    .min(1)
    .max(12)
    .refine(
      (windows) => windows.every((window, i) => i === 0 || windows[i - 1]!.end <= window.start),
      { message: 'windows are in order and do not overlap' },
    ),
  cutOffMinutes: z.number().int().nonnegative().max(1440),
  maxStopsPerRoute: z.number().int().min(1).max(50),
  serviceMinutesPerStop: z.number().int().nonnegative().max(60),
  averageSpeedKmh: z.number().min(5).max(120),
  roadFactor: z.number().min(1).max(3),
  /**
   * A route a dispatcher changed by hand (moved a delivery, named its courier, made it) is locked
   * at once, so a later auto-plan leaves it and its deliveries alone (package 81; manual decisions
   * win). Off: only an explicit lock keeps a route out of auto-plan. Absent is on.
   */
  lockManualEdits: z.boolean().default(true),
  /**
   * The panel's maps draw a route or a delivery along the roads from the self-hosted OSRM
   * (`OSRM_URL`, no per-call cost) for car-like vehicles; off, unset, failing or for a bicycle
   * they draw straight lines. Absent is off.
   */
  roadLines: z.boolean().default(false),
  /** How long one OSRM road-line call may take before the straight line is drawn. */
  roadLineTimeoutMs: z.number().int().min(200).max(10_000).default(1500),
  /** How long one road line is reused for the same points in order. 0 turns the cache off. */
  roadLineCacheSeconds: z.number().int().min(0).max(3600).default(300),
  /**
   * Route order and times on a road matrix (handoff 83): one OSRM `table` call (self-hosted, no
   * per-call cost) gives road seconds and metres between a route's stops. `off`: straight lines
   * times the road factor, as before. `shadow`: routes keep the straight-line order and times,
   * and the panel shows the road estimate beside them. `on`: routes are ordered and timed on road
   * seconds. Without OSRM, on a timeout, an error or past `maxPoints`, a route falls back to the
   * straight line. Absent is off.
   */
  roadMatrix: z
    .strictObject({
      state: z.enum(['off', 'shadow', 'on']).default('off'),
      /** How long one matrix call may take before the route falls back to the straight line. */
      timeoutMs: z.number().int().min(200).max(10_000).default(2000),
      /** The most points (stops) one matrix is asked for; OSRM's own table limit is 100. */
      maxPoints: z.number().int().min(2).max(100).default(100),
      /** How long one matrix is reused for the same points. 0 turns the cache off. */
      cacheSeconds: z.number().int().min(0).max(3600).default(300),
      /** The most matrices one planner request asks for; routes past it stay straight. */
      maxCallsPerRequest: z.number().int().min(1).max(200).default(25),
      /** The most matrix calls of one Market waiting on OSRM at once (protects the router). */
      concurrency: z.number().int().min(1).max(16).default(4),
    })
    .default({
      state: 'off',
      timeoutMs: 2000,
      maxPoints: 100,
      cacheSeconds: 300,
      maxCallsPerRequest: 25,
      concurrency: 4,
    }),
});

/**
 * The `dispatch` section, owned by the dispatch module: how offers go out to couriers (accept
 * timeout, couriers per wave, rounds before a dispatcher takes over), when a scheduled delivery
 * opens for dispatch, and how far and how many nearby couriers are considered.
 */
/** How deliveries find couriers in a Market (the `dispatch.mode` setting). */
export const DISPATCH_MODES = ['automatic', 'assisted', 'manual'] as const;
export type DispatchMode = (typeof DISPATCH_MODES)[number];

/**
 * A smart dispatch feature's state (handoff 80, owner decision 4): `off`, `shadow` (computed and
 * shown on the board, acts on nothing) or `on`. A new feature starts in shadow.
 */
export const FEATURE_STATES = ['off', 'shadow', 'on'] as const;
export type FeatureState = (typeof FEATURE_STATES)[number];

/** Where a road ETA to the pickup comes from (owner decision 8). */
export const ETA_SOURCES = ['straight', 'osrm', 'hybrid', 'google'] as const;
export type EtaSource = (typeof ETA_SOURCES)[number];

const SMART_AREA_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** The reasons an employee may give to decline a direct assignment (dispatch's list, a spec keeps them equal). */
export const DECLINE_REASONS = [
  'vehicle-problem',
  'safety-concern',
  'on-break',
  'cannot-carry',
  'other',
] as const;

/**
 * A time window that overrides the mode (owner decision 2), e.g. peak hours: on the given ISO
 * weekdays (1 Monday .. 7 Sunday), from `start` to `end` local time (`end` after `start`), in
 * the listed areas or, without `areas`, the whole Market.
 */
const modeWindowSchema = z
  .strictObject({
    days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    start: clockTime,
    end: clockTime,
    mode: z.enum(DISPATCH_MODES),
    areas: z.array(z.string().regex(SMART_AREA_CODE)).min(1).max(50).optional(),
  })
  .refine((window) => window.start < window.end, { message: 'end must be after start' })
  .refine((window) => new Set(window.days).size === window.days.length, {
    message: 'days must not repeat',
  });

/**
 * `dispatch.smart` (handoff 80): how the automatic dispatcher ranks, escalates and overrides.
 * Every feature is a panel setting (owner rule 2026-12-16); minutes are the unit of the cost a
 * courier is ranked by (lower is better).
 */
const smartSchema = z.strictObject({
  /** The cost ranking (ETA, employee lead, idle, fairness, reliability) instead of distance. */
  scoring: z.enum(FEATURE_STATES).default('shadow'),
  /** An employee wins unless a contractor is this many minutes closer (owner decision 7). */
  employeeLeadMinutes: z.number().int().min(0).max(60).default(8),
  /** Bonus minutes per idle hour, at most `idleMaxMinutes`. */
  idleMinutesPerHour: z.number().min(0).max(30).default(2),
  idleMaxMinutes: z.number().min(0).max(30).default(5),
  /** Bonus minutes per delivery a courier is below the candidates' average today, capped. */
  fairnessMinutesPerDelivery: z.number().min(0).max(10).default(1),
  fairnessMaxMinutes: z.number().min(0).max(30).default(4),
  /**
   * Light reliability term (owner decision 10): at most this many minutes for a courier who
   * accepts nothing and is never on time. Ordering only, never a restriction or a penalty.
   */
  reliabilityMaxMinutes: z.number().min(0).max(5).default(2),
  eta: z
    .strictObject({
      source: z.enum(ETA_SOURCES).default('hybrid'),
      /** Couriers ranked by road ETA, picked by straight-line distance first. */
      topK: z.number().int().min(1).max(25).default(8),
      /** Of those, how many Google ranks again (hybrid). */
      googleTop: z.number().int().min(0).max(10).default(3),
      /** Google matrix elements per calendar month; past it, OSRM or straight line. */
      // At most 100,000 Google elements a month per Market (about US$500 past the free tier).
      googleMonthlyCap: z.number().int().min(0).max(100_000).default(9000),
    })
    .default({ source: 'hybrid', topK: 8, googleTop: 3, googleMonthlyCap: 9000 }),
  /** Employees in shift are assigned directly, without an offer (owner decision 6). */
  employeeDirect: z.enum(FEATURE_STATES).default('shadow'),
  /** The reasons an employee may give to decline a direct assignment. */
  declineReasons: z
    .array(z.enum(DECLINE_REASONS))
    .min(1)
    .max(DECLINE_REASONS.length)
    .refine((reasons) => new Set(reasons).size === reasons.length, {
      message: 'reasons must not repeat',
    })
    .default(['vehicle-problem', 'safety-concern', 'on-break', 'cannot-carry', 'other']),
  coldChain: z
    .strictObject({
      /** Chilled and frozen jobs are swept first. */
      priority: z.boolean().default(true),
      /** Most minutes of ETA to pickup plus trip; 0 is no limit. */
      maxMinutes: z
        .strictObject({
          chilled: z.number().int().min(0).max(600).default(0),
          frozen: z.number().int().min(0).max(600).default(0),
        })
        .default({ chilled: 0, frozen: 0 }),
    })
    .default({ priority: true, maxMinutes: { chilled: 0, frozen: 0 } }),
  /** The escalation ladder (owner decision 9); each step its own switch. */
  escalation: z
    .strictObject({
      radius: z
        .strictObject({
          enabled: z.boolean().default(false),
          fromRound: z.number().int().min(2).max(50).default(3),
          factor: z.number().min(1).max(3).default(1.5),
        })
        .default({ enabled: false, fromRound: 3, factor: 1.5 }),
      wave: z
        .strictObject({
          enabled: z.boolean().default(false),
          fromRound: z.number().int().min(2).max(50).default(4),
          size: z.number().int().min(1).max(20).default(3),
        })
        .default({ enabled: false, fromRound: 4, size: 3 }),
    })
    .default({
      radius: { enabled: false, fromRound: 3, factor: 1.5 },
      wave: { enabled: false, fromRound: 4, size: 3 },
    }),
  /** The mode per service area, over the Market's (owner decision 2). */
  areaModes: z
    .record(z.string().regex(SMART_AREA_CODE), z.enum(DISPATCH_MODES))
    .refine((modes) => Object.keys(modes).length <= 200, { message: 'at most 200 areas' })
    .default({}),
  /** Time windows over the area and Market modes; the first window that matches wins. */
  windows: z.array(modeWindowSchema).max(20).default([]),
  /**
   * Automatic pay boost from a round on (owner decision 9): off by default; a change needs two
   * admins (section `dispatch-pay-boost`). `capMinor` is in the Market's currency.
   */
  payBoost: z
    .strictObject({
      enabled: z.boolean().default(false),
      fromRound: z.number().int().min(2).max(50).default(3),
      percent: z.number().int().min(1).max(100).default(10),
      capMinor: z.number().int().min(0).max(100_000).default(500),
    })
    .default({ enabled: false, fromRound: 3, percent: 10, capMinor: 500 }),
  /**
   * Batch matching (handoff 82): every `intervalSeconds` the due automatic jobs are matched to
   * couriers together (lowest total cost), at most `maxJobs` per batch. Starts in shadow.
   */
  batch: z
    .strictObject({
      state: z.enum(FEATURE_STATES).default('shadow'),
      intervalSeconds: z.number().int().min(5).max(120).default(15),
      // At most 100 (Hassan M1): the matching runs in the sweep, every interval.
      maxJobs: z.number().int().min(2).max(100).default(50),
    })
    .default({ state: 'shadow', intervalSeconds: 15, maxJobs: 50 }),
  /** Couriers whose only job is picked up and ends within `withinMinutes` (handoff 82). */
  soonFree: z
    .strictObject({
      state: z.enum(FEATURE_STATES).default('shadow'),
      withinMinutes: z.number().int().min(1).max(30).default(8),
    })
    .default({ state: 'shadow', withinMinutes: 8 }),
  /**
   * Stacking (owner decision 11): a second on-demand job from the same or a nearby pickup, the
   * first drop-off delayed by at most `detourMaxMinutes`. At most `maxOrders` jobs together.
   */
  stacking: z
    .strictObject({
      state: z.enum(FEATURE_STATES).default('shadow'),
      maxOrders: z.number().int().min(1).max(3).default(2),
      pickupRadiusMetres: z.number().int().min(0).max(2000).default(300),
      detourMaxMinutes: z.number().int().min(0).max(30).default(10),
      pickupExtraMinutes: z.number().int().min(0).max(15).default(3),
    })
    .default({
      state: 'shadow',
      maxOrders: 2,
      pickupRadiusMetres: 300,
      detourMaxMinutes: 10,
      pickupExtraMinutes: 3,
    }),
});

export type SmartDispatchConfig = z.infer<typeof smartSchema>;

/** The defaults of `dispatch.smart`: a Market file without the block gets these. */
export const DEFAULT_SMART_DISPATCH: SmartDispatchConfig = smartSchema.parse({});

/** Whether the delay watch tells a party (recipient SMS, merchant webhook). */
export const NOTIFY_STATES = ['off', 'on'] as const;

/** Where the delay watch's travel times come from: never a paid source (handoff 96). */
export const ETA_WATCH_SOURCES = ['straight', 'osrm'] as const;

/**
 * `dispatch.etaWatch` (handoff 96): the proactive delay watch. Every open delivery's predicted
 * arrival is compared with the time it is due (on-demand: booking + `onDemandTargetMinutes`;
 * scheduled: the window's end) and marked on track, at risk or late; at risk and late show on
 * the dispatch board, may tell the recipient and the merchant, and may be rescued (moved to
 * another courier before pickup). Every number is a panel setting (section `eta-watch`).
 */
const etaWatchSchema = z.strictObject({
  /** The watch itself and its alerts on the board. */
  state: z.enum(NOTIFY_STATES).default('on'),
  /** How often the watch checks, at least. */
  intervalSeconds: z.number().int().min(30).max(600).default(60),
  /** At risk when the predicted arrival is within this many minutes of the due time. */
  atRiskMinutes: z.number().int().min(0).max(120).default(5),
  /** ...or when the spare time is under this share (percent) of the time left. */
  atRiskPercent: z.number().int().min(0).max(100).default(10),
  /** Chilled and frozen deliveries are flagged this early instead (cold-chain guard). */
  coldAtRiskMinutes: z.number().int().min(0).max(120).default(10),
  /** Late only when the predicted arrival is this many minutes past the due time. */
  lateGraceMinutes: z.number().int().min(0).max(60).default(0),
  /** The time assumed to find a courier for a delivery that has none yet. */
  unassignedAssumeMinutes: z.number().int().min(0).max(60).default(5),
  /** The most deliveries one check looks at. */
  maxDeliveries: z.number().int().min(10).max(2000).default(300),
  etaSource: z.enum(ETA_WATCH_SOURCES).default('osrm'),
  notify: z
    .strictObject({
      /** An SMS to the recipient with the new time (once per delivery). */
      recipient: z.enum(NOTIFY_STATES).default('off'),
      /** A `delivery.delayed` webhook to the merchant's subscriptions that want it. */
      merchant: z.enum(NOTIFY_STATES).default('off'),
      /** Tell the recipient or the merchant only when predicted at least this late. */
      minDelayMinutes: z.number().int().min(0).max(240).default(10),
    })
    .default({ recipient: 'off', merchant: 'off', minDelayMinutes: 10 }),
  /**
   * Moving an at-risk delivery, before pickup, to a courier who gets it there sooner.
   * `shadow` records what it would do; `on` does it. A dispatcher's choice always wins.
   */
  autoRescue: z
    .strictObject({
      state: z.enum(FEATURE_STATES).default('shadow'),
      /** Only when the new courier saves at least this many minutes. */
      minGainMinutes: z.number().int().min(1).max(120).default(5),
      /** The most automatic moves of one delivery. */
      maxPerDelivery: z.number().int().min(1).max(3).default(1),
      /** Move automatically to employees on shift only: a contractor never got an offer. */
      employeesOnly: z.boolean().default(true),
    })
    .default({ state: 'shadow', minGainMinutes: 5, maxPerDelivery: 1, employeesOnly: true }),
  /** Show the AI delay explanation (package 84) in the rescue panel, when AI is available. */
  aiExplanation: z.boolean().default(false),
});

export type EtaWatchConfig = z.infer<typeof etaWatchSchema>;

/** The defaults of `dispatch.etaWatch`: a Market file without the block gets these. */
export const DEFAULT_ETA_WATCH: EtaWatchConfig = etaWatchSchema.parse({});

const dispatchSchema = z.strictObject({
  offerTimeoutSeconds: z.number().int().min(5).max(600),
  waveSize: z.number().int().min(1).max(20),
  maxRounds: z.number().int().min(1).max(50),
  scheduledLeadMinutes: z.number().int().nonnegative().max(1440),
  searchRadiusMetres: z.number().int().positive().max(200_000),
  candidateLimit: z.number().int().min(1).max(200),
  /**
   * Decimal places of the drop-off point an offer shows before accept (security L3): 3 is a
   * cell of about 110 m, so the point names a street block, not a house. At most 4 (about 11 m).
   */
  offerPointDecimals: z.number().int().min(1).max(4),
  /**
   * When an on-demand delivery is due, counted from its booking: the dispatch board (handoff 63)
   * sorts and flags late deliveries by it. A scheduled delivery is due at its window's end.
   */
  onDemandTargetMinutes: z.number().int().min(10).max(480),
  /**
   * How a delivery finds its courier: `automatic` sends offers in waves; `manual` sends none and
   * leaves every delivery unassigned on the dispatch board until a dispatcher assigns it (owner
   * decision 2026-12-13). Absent is automatic.
   */
  mode: z.enum(DISPATCH_MODES).default('automatic'),
  /**
   * Offer a delivery to employed couriers on shift before gig couriers (within the search
   * radius, nearest first in each group). Absent is false: nearest first, whoever they are.
   */
  preferEmployed: z.boolean().default(false),
  planner: plannerSchema,
  /** Smart dispatch (handoff 80). Absent: the defaults (scoring and direct assignment in shadow). */
  smart: smartSchema.default(DEFAULT_SMART_DISPATCH),
  /** The delay watch and rescue (handoff 96). Absent: the defaults (on, rescue in shadow). */
  etaWatch: etaWatchSchema.default(DEFAULT_ETA_WATCH),
});

/** Whole seconds, bounded so a typo cannot disable a check. */
const seconds = (max: number) => z.number().int().positive().max(max);

/**
 * The `tracking` section, owned by the tracking module: which courier location pings are
 * accepted, how long a live position and a breadcrumb trail are kept (personal data, Privacy
 * Act: the trail's retention is the Market's decision), how long a customer tracking link lives,
 * and how often the ETA is asked of routing.
 */
const trackingSchema = z.strictObject({
  ping: z.strictObject({
    /** A ping recorded longer ago than this is stale and refused. */
    maxAgeSeconds: seconds(3600),
    /** A ping recorded further ahead of the server clock than this is refused. */
    maxFutureSkewSeconds: seconds(300),
    /** One accepted ping per courier per this many seconds; the others are throttled. */
    minIntervalSeconds: seconds(300),
    maxAccuracyMetres: z.number().int().positive().max(10_000),
    maxSpeedKmh: z.number().int().positive().max(400),
  }),
  /** A courier without a ping for this long drops out of the live map and of dispatch. */
  livePositionTtlSeconds: seconds(86_400),
  breadcrumbRetentionDays: z.number().int().positive().max(365),
  trackingLinkTtlHours: z.number().int().positive().max(720),
  /** How often the tracking page's live channel sends a new view. */
  streamIntervalSeconds: seconds(60),
  nearestCouriers: z.strictObject({
    maxRadiusMetres: z.number().int().positive().max(200_000),
    maxResults: z.number().int().positive().max(500),
  }),
  /** How long one road ETA (platform routing) is reused before routing is asked again. */
  etaRefreshSeconds: seconds(600),
  /** The number the recipient's tracking page offers for help with a delivery (package 54). */
  recipientSupportPhone: z.string().regex(/^\+[1-9][0-9]{6,14}$/, 'must be an E.164 phone number'),
});

/** Employment types of the hybrid fleet (fleet domain). */
export const EMPLOYMENT_TYPES = ['employee', 'contractor'] as const;

/**
 * The `fleet` section, owned by the fleet module: the documents the Market requires of its
 * couriers. A document type is the Market's own code (`abn` in AU), never a list in core code.
 */
const fleetSchema = z
  .strictObject({
    documents: z
      .array(
        z.strictObject({
          type: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'must be a lower-case code'),
          employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)).min(1).optional(),
          vehicleTypes: z.array(z.enum(VEHICLE_TYPES)).min(1).optional(),
          coldChainOnly: z.boolean(),
          perVehicle: z.boolean(),
          expires: z.boolean(),
        }),
      )
      .max(50)
      .refine((documents) => new Set(documents.map((d) => d.type)).size === documents.length, {
        message: 'each document type is listed once',
      }),
    /**
     * The document that proves a contractor's business registration (`abn` in AU), which payouts
     * reads as "business id verified". One of `documents`, of the courier, not of a vehicle.
     */
    businessIdDocumentType: z.string().optional(),
    /**
     * Documents no run-time change may drop or weaken (settings section `courier-rules`): the
     * Market's vetting floor, such as the licence and police check. Each is one of `documents`.
     */
    mandatoryDocuments: z.array(z.string()).max(50).optional(),
    /**
     * The vehicle types couriers may register (settings section `courier-rules`); absent: every
     * type of the rate card. A vehicle already registered stays usable.
     */
    vehicleTypes: z
      .array(z.enum(VEHICLE_TYPES))
      .min(1)
      .refine((types) => new Set(types).size === types.length, {
        message: 'each vehicle type is listed once',
      })
      .optional(),
    /** What the courier app shows: the support line couriers call, and the unit of distances. */
    courierApp: z.strictObject({
      /** E.164, as the app dials it. */
      supportPhone: z.string().regex(/^\+[1-9][0-9]{6,14}$/, 'must be an E.164 phone number'),
      distanceUnit: z.enum(['km', 'mi']),
      /**
       * The courier privacy policy, linked from sign-in and the location disclosure. Read at
       * build time by apps/courier/app.config.ts (the stores want it before sign-in).
       */
      privacyPolicyUrl: z
        .string()
        .regex(/^https:\/\/[^\s#]+$/, 'must be an absolute https URL')
        .optional(),
    }),
  })
  .refine(
    (fleet) =>
      (fleet.mandatoryDocuments ?? []).every((type) =>
        fleet.documents.some((document) => document.type === type),
      ),
    { message: 'mandatoryDocuments must name documents of the list', path: ['mandatoryDocuments'] },
  )
  .refine(
    (fleet) =>
      fleet.businessIdDocumentType === undefined ||
      fleet.documents.some((d) => d.type === fleet.businessIdDocumentType && !d.perVehicle),
    {
      message: "businessIdDocumentType must name one of the courier's own documents",
      path: ['businessIdDocumentType'],
    },
  );

/**
 * The `events` section, owned by `platform/events`: how long a handled inbox row is kept
 * (`platform.inbox-retention`). At least 7 days, well past every retry of a delivery.
 */
const eventsSchema = z.strictObject({
  inboxRetentionDays: z.number().int().min(7).max(3650),
});

const marketSchema = z
  .strictObject({
    code: marketCode,
    status: z.enum(['planned', 'soft_launch', 'active', 'suspended']),
    defaultLocale: locale,
    supportedLocales: z.array(locale).min(1),
    defaultCurrency: currency,
    settlementCurrency: currency,
    /**
     * The Market's price display convention (marketplace ADR-0007 decision 4): true when prices
     * are entered and shown tax-inclusive (AU). Required: a Market never defaults it.
     */
    pricesIncludeTax: z.boolean(),
    /** Fallback only (ADR-0005): areas, depots and addresses may carry their own zone. */
    timezone: z.string().refine((value) => TIME_ZONES.has(value), 'must be an IANA time zone'),
    requestLimits: requestLimitsSchema,
    /** `defaultRateBps`: the tax rate inside or on top of a delivery fee (AU GST 1000 = 10 %). */
    tax: z.strictObject({ defaultRateBps: z.number().int().min(0).max(5000) }),
    allowedOrigins: allowedOriginsSchema,
    identity: identitySchema,
    delivery: deliverySchema,
    /** Owned by `platform/routing`; absent, routes are straight-line estimates. */
    routing: routingConfigSchema.optional(),
    dispatch: dispatchSchema,
    tracking: trackingSchema,
    notifications: notificationsSchema,
    fleet: fleetSchema,
    /** Courier earnings and payouts (payouts-config.ts). */
    payouts: payoutsSchema,
    /** The agent (marketer) hub (agents-config.ts). */
    agents: agentsSchema,
    /** Settlement of delivery fees with the merchant (billing-config.ts). */
    billing: billingSchema,
    /**
     * AI as an assistive capability (handoff 84, ai-config.ts): data residency, emergency stop,
     * switches, caps and models. Required, so every Market states where a model may process its
     * data; the settings inside default to off and 0.
     */
    ai: aiSchema,
    /** Address memory and automatic arrival (package 94, places-config.ts). */
    places: placesSchema,
    /** Demand forecast and shift suggestions (handoff 100, forecasting-config.ts). Absent: off. */
    forecasting: forecastingSchema.default(FORECASTING_DEFAULTS),
    events: eventsSchema,
  })
  .refine((market) => market.supportedLocales.includes(market.defaultLocale), {
    message: 'supportedLocales must include defaultLocale',
    path: ['supportedLocales'],
  })
  .refine(
    (market) =>
      (market.fleet.vehicleTypes ?? []).every((type) =>
        Object.hasOwn(market.delivery.rateCard.vehicles, type),
      ),
    {
      message: 'fleet.vehicleTypes may list only vehicle types of the rate card',
      path: ['fleet', 'vehicleTypes'],
    },
  )
  .superRefine(checkOriginsAgainstLinkTargets);

/** Market configuration as code (ADR-0003 decision 5). */
export type MarketConfig = Readonly<z.infer<typeof marketSchema>>;

/**
 * Validates a Market configuration that was changed at run time (package 69: a setting over the
 * file's default) by the same rules as the file. Answers the issues as `path: message`, never
 * the values.
 */
export function checkMarketConfig(
  raw: unknown,
):
  | { readonly ok: true; readonly config: MarketConfig }
  | { readonly ok: false; readonly issues: readonly string[] } {
  const parsed = marketSchema.safeParse(raw);
  if (parsed.success) return { ok: true, config: deepFreeze(parsed.data) };
  return {
    ok: false,
    issues: parsed.error.issues
      .slice(0, 20)
      .map((issue) => `${issue.path.join('.') || 'market'}: ${issue.message}`),
  };
}

export class InvalidMarketConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMarketConfigError';
  }
}

/**
 * Reads `<CODE>.json` for each hosted market from the given directories and validates it.
 * Throws when a hosted market has no configuration or an invalid one, so a Region Stack
 * never starts half-configured.
 */
export function loadMarketConfigs(
  directories: readonly string[],
  hostedMarkets: readonly MarketId[],
): ReadonlyMap<MarketId, MarketConfig> {
  const files = new Map<string, string>();
  for (const directory of directories) {
    for (const name of readdirSync(directory)) {
      if (!name.endsWith('.json')) continue;
      const code = path.basename(name, '.json');
      if (files.has(code)) {
        throw new InvalidMarketConfigError(`Market "${code}" is configured more than once`);
      }
      files.set(code, path.join(directory, name));
    }
  }

  const markets = new Map<MarketId, MarketConfig>();
  for (const code of hostedMarkets) {
    const file = files.get(code);
    if (file === undefined) {
      throw new InvalidMarketConfigError(
        `Hosted market "${code}" has no configuration file (${code}.json)`,
      );
    }

    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new InvalidMarketConfigError(`${file} is not valid JSON`);
    }
    const parsed = marketSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'market'}: ${issue.message}`)
        .join('; ');
      throw new InvalidMarketConfigError(`${file} is invalid: ${issues}`);
    }
    if (parsed.data.code !== code) {
      throw new InvalidMarketConfigError(
        `${file} declares code "${parsed.data.code}"; it must match the file name`,
      );
    }
    markets.set(code, deepFreeze(parsed.data));
  }
  return markets;
}

/** Freezes the parsed configuration and every nested section: it never changes after boot. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}
