import type { IconName, PaletteSettingSpec } from '@mondapac-drive/ui';

// The one map of the panel's Settings pages (package 72, as the marketplace admin's
// settings-nav). The hub, the Settings menu in the sidebar and the command palette all read it,
// so they never disagree. Pages that have not shipped are absent, not disabled: package 69 adds
// its pages (service areas, rate card, dispatch rules, courier pay ...) to the groups below,
// append-only. Filtering is presentation only: the server authorises every route.

export interface SettingsLink {
  readonly id: string;
  /** Message key of the link's label (also its entry in the Settings menu). */
  readonly labelKey: string;
  /** Message key of extra comma-separated search words (a former name, synonyms). */
  readonly keywordsKey?: string;
  /** Message key of the one-line description under the link on the hub. */
  readonly descriptionKey?: string;
  readonly href: string;
  /** The page shows with any one of these. */
  readonly view: readonly string[];
  /** Holding a view key but none of these makes the page "View only". */
  readonly manage: readonly string[];
}

export interface SettingsGroup {
  readonly id: string;
  readonly labelKey: string;
  readonly icon: IconName;
  readonly links: readonly SettingsLink[];
}

export const settingsGroups: readonly SettingsGroup[] = [
  {
    id: 'team',
    labelKey: 'settings.hub.group.team',
    icon: 'lock',
    links: [
      {
        id: 'admins',
        labelKey: 'settings.hub.link.admins',
        keywordsKey: 'settings.hub.words.admins',
        descriptionKey: 'settings.hub.about.admins',
        href: '/team',
        view: ['identity.admin-account.view'],
        manage: ['identity.admin-account.invite', 'identity.platform-role.assign'],
      },
      {
        id: 'roles',
        labelKey: 'settings.hub.link.roles',
        keywordsKey: 'settings.hub.words.roles',
        descriptionKey: 'settings.hub.about.roles',
        href: '/roles',
        view: ['identity.platform-role.view'],
        manage: ['identity.platform-role.create'],
      },
      // Admin session times, only stricter than the Market file; two admins (2026-12-16).
      {
        id: 'sign-in',
        labelKey: 'settings.hub.link.sign-in',
        keywordsKey: 'settings.hub.words.sign-in',
        descriptionKey: 'settings.hub.about.sign-in',
        href: '/settings/sign-in',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
    ],
  },
  // Package 69: the Market's settings, as versioned changes over the Market file.
  {
    id: 'operations',
    labelKey: 'settings.hub.group.operations',
    icon: 'map-pin',
    links: [
      {
        id: 'service-areas',
        labelKey: 'settings.hub.link.service-areas',
        keywordsKey: 'settings.hub.words.service-areas',
        descriptionKey: 'settings.hub.about.service-areas',
        href: '/settings/service-areas',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
      {
        id: 'operating-hours',
        labelKey: 'settings.hub.link.operating-hours',
        keywordsKey: 'settings.hub.words.operating-hours',
        descriptionKey: 'settings.hub.about.operating-hours',
        href: '/settings/operating-hours',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
      {
        id: 'recipient-texts',
        labelKey: 'settings.hub.link.recipient-texts',
        keywordsKey: 'settings.hub.words.recipient-texts',
        descriptionKey: 'settings.hub.about.recipient-texts',
        href: '/settings/recipient-texts',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
      // Package 92: incident types, their due times, who may report, credit and pay limits.
      {
        id: 'incidents',
        labelKey: 'settings.hub.link.incidents',
        keywordsKey: 'settings.hub.words.incidents',
        descriptionKey: 'settings.hub.about.incidents',
        href: '/settings/incidents',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
      // Seller SLA and the order-ready signal (handoff 101): one admin, audited.
      {
        id: 'seller-sla',
        labelKey: 'settings.hub.link.seller-sla',
        keywordsKey: 'settings.hub.words.seller-sla',
        descriptionKey: 'settings.hub.about.seller-sla',
        href: '/settings/seller-sla',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
      // Package 93: when couriers scan parcels, typed codes and the labels Drive prints.
      {
        id: 'scanning',
        labelKey: 'settings.hub.link.scanning',
        keywordsKey: 'settings.hub.words.scanning',
        descriptionKey: 'settings.hub.about.scanning',
        href: '/settings/scanning',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
      // What a quote tells the merchant beside its price (package 109): one admin, audited.
      {
        id: 'quote-terms',
        labelKey: 'settings.hub.link.quote-terms',
        keywordsKey: 'settings.hub.words.quote-terms',
        descriptionKey: 'settings.hub.about.quote-terms',
        href: '/settings/quote-terms',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
      // Package 90: masked calls, delivery chat, quick replies and transcript retention.
      {
        id: 'communications',
        labelKey: 'settings.hub.link.communications',
        keywordsKey: 'settings.hub.words.communications',
        descriptionKey: 'settings.hub.about.communications',
        href: '/settings/communications',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
      // Courier safety (package 91): emergency, check-ins, reports, unsafe zones; one admin.
      {
        id: 'safety',
        labelKey: 'settings.hub.link.safety',
        keywordsKey: 'settings.hub.words.safety',
        descriptionKey: 'settings.hub.about.safety',
        href: '/settings/safety',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
    ],
  },
  // Package 69: the Market's settings, as versioned changes over the Market file.
  {
    id: 'pricing',
    labelKey: 'settings.hub.group.pricing',
    icon: 'wallet',
    links: [
      {
        id: 'rate-card',
        labelKey: 'settings.hub.link.rate-card',
        keywordsKey: 'settings.hub.words.rate-card',
        descriptionKey: 'settings.hub.about.rate-card',
        href: '/settings/rate-card',
        view: ['settings.market.view'],
        manage: ['settings.pricing.propose'],
      },
      // Peak, bad-weather and holiday surcharges: prices, two admins (panel gaps, 2026-12-16).
      {
        id: 'surcharges',
        labelKey: 'settings.hub.link.surcharges',
        keywordsKey: 'settings.hub.words.surcharges',
        descriptionKey: 'settings.hub.about.surcharges',
        href: '/settings/surcharges',
        view: ['settings.market.view'],
        manage: ['settings.pricing.propose'],
      },
    ],
  },
  // Package 69: the Market's settings, as versioned changes over the Market file.
  {
    id: 'dispatch',
    labelKey: 'settings.hub.group.dispatch',
    icon: 'clock',
    links: [
      {
        id: 'dispatch-rules',
        labelKey: 'settings.hub.link.dispatch-rules',
        keywordsKey: 'settings.hub.words.dispatch-rules',
        descriptionKey: 'settings.hub.about.dispatch-rules',
        href: '/settings/dispatch-rules',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
      // The smart dispatcher's features, weights and per-area modes: one dispatcher, audited.
      {
        id: 'smart-dispatch',
        labelKey: 'settings.hub.link.smart-dispatch',
        keywordsKey: 'settings.hub.words.smart-dispatch',
        descriptionKey: 'settings.hub.about.smart-dispatch',
        href: '/settings/smart-dispatch',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
      // Delay alerts and rescue (package 96): one dispatcher, audited.
      {
        id: 'eta-watch',
        labelKey: 'settings.hub.link.eta-watch',
        keywordsKey: 'settings.hub.words.eta-watch',
        descriptionKey: 'settings.hub.about.eta-watch',
        href: '/settings/eta-watch',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
      // The cold-chain limit of smart dispatch: a dispatcher proposes, a second admin approves
      // (Hassan L4, package 81).
      {
        id: 'cold-chain-dispatch',
        labelKey: 'settings.hub.link.cold-chain-dispatch',
        keywordsKey: 'settings.hub.words.cold-chain-dispatch',
        descriptionKey: 'settings.hub.about.cold-chain-dispatch',
        href: '/settings/cold-chain-dispatch',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
      {
        id: 'scheduling',
        labelKey: 'settings.hub.link.scheduling',
        keywordsKey: 'settings.hub.words.scheduling',
        descriptionKey: 'settings.hub.about.scheduling',
        href: '/settings/scheduling',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
      {
        id: 'service-level',
        labelKey: 'settings.hub.link.service-level',
        keywordsKey: 'settings.hub.words.service-level',
        descriptionKey: 'settings.hub.about.service-level',
        href: '/settings/service-level',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
      {
        id: 'planner',
        labelKey: 'settings.hub.link.planner',
        keywordsKey: 'settings.hub.words.planner',
        descriptionKey: 'settings.hub.about.planner',
        href: '/settings/planner',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
      // The bad-weather switch: one dispatcher, audited (owner decision 2026-12-16).
      {
        id: 'weather',
        labelKey: 'settings.hub.link.weather',
        keywordsKey: 'settings.hub.words.weather',
        descriptionKey: 'settings.hub.about.weather',
        href: '/settings/weather',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
      // Demand forecast and shift suggestions (handoff 100): one dispatcher, audited.
      {
        id: 'forecasting',
        labelKey: 'settings.hub.link.forecasting',
        keywordsKey: 'settings.hub.words.forecasting',
        descriptionKey: 'settings.hub.about.forecasting',
        href: '/settings/forecasting',
        view: ['settings.market.view'],
        manage: ['settings.dispatch.manage'],
      },
    ],
  },
  // What couriers earn: two admins, like the rate card (owner decision 2026-12-13).
  {
    id: 'couriers',
    labelKey: 'settings.hub.group.couriers',
    icon: 'users',
    links: [
      {
        id: 'courier-pay',
        labelKey: 'settings.hub.link.courier-pay',
        keywordsKey: 'settings.hub.words.courier-pay',
        descriptionKey: 'settings.hub.about.courier-pay',
        href: '/settings/courier-pay',
        view: ['settings.market.view'],
        manage: ['settings.pricing.propose'],
      },
      // The automatic pay boost for offers nobody takes: money, so two admins.
      {
        id: 'dispatch-pay-boost',
        labelKey: 'settings.hub.link.dispatch-pay-boost',
        keywordsKey: 'settings.hub.words.dispatch-pay-boost',
        descriptionKey: 'settings.hub.about.dispatch-pay-boost',
        href: '/settings/dispatch-pay-boost',
        view: ['settings.market.view'],
        manage: ['settings.pricing.propose'],
      },
      // Cash out now (handoff 97): money, so two admins.
      {
        id: 'payouts-instant',
        labelKey: 'settings.hub.link.payouts-instant',
        keywordsKey: 'settings.hub.words.payouts-instant',
        descriptionKey: 'settings.hub.about.payouts-instant',
        href: '/settings/payouts-instant',
        view: ['settings.market.view'],
        manage: ['settings.pricing.propose'],
      },
      // Vehicle types and required documents: two admins (a change can relax vetting).
      {
        id: 'courier-rules',
        labelKey: 'settings.hub.link.courier-rules',
        keywordsKey: 'settings.hub.words.courier-rules',
        descriptionKey: 'settings.hub.about.courier-rules',
        href: '/settings/courier-rules',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
    ],
  },
  // AI gateway lite (handoff 84): off by default; one senior admin, audited.
  {
    id: 'ai',
    labelKey: 'settings.hub.group.ai',
    icon: 'shield-check',
    links: [
      {
        id: 'ai',
        labelKey: 'settings.hub.link.ai',
        keywordsKey: 'settings.hub.words.ai',
        descriptionKey: 'settings.hub.about.ai',
        href: '/settings/ai',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
    ],
  },
  // Address memory and geofence arrival (package 94): one admin, audited.
  {
    id: 'places',
    labelKey: 'settings.hub.group.places',
    icon: 'map-pin',
    links: [
      {
        id: 'places',
        labelKey: 'settings.hub.link.places',
        keywordsKey: 'settings.hub.words.places',
        descriptionKey: 'settings.hub.about.places',
        href: '/settings/places',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
    ],
  },
  // Fraud and integrity signals (handoff 99): each signal off, shadow or on; one admin, audited.
  {
    id: 'integrity',
    labelKey: 'settings.hub.group.integrity',
    icon: 'shield-check',
    links: [
      {
        id: 'integrity',
        labelKey: 'settings.hub.link.integrity',
        keywordsKey: 'settings.hub.words.integrity',
        descriptionKey: 'settings.hub.about.integrity',
        href: '/settings/integrity',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
    ],
  },
  // The public merchant API v1 and the store plugins (package 104).
  {
    id: 'integrations',
    labelKey: 'settings.hub.group.integrations',
    icon: 'link',
    links: [
      {
        id: 'merchant-api',
        labelKey: 'settings.hub.link.merchant-api',
        keywordsKey: 'settings.hub.words.merchant-api',
        descriptionKey: 'settings.hub.about.merchant-api',
        href: '/settings/merchant-api',
        view: ['settings.market.view'],
        manage: ['settings.operations.manage'],
      },
    ],
  },
];

/** Every key that opens a settings page: the sidebar's Settings item shows with any one. */
export const SETTINGS_VIEW_KEYS: readonly string[] = [
  ...new Set(settingsGroups.flatMap((group) => group.links.flatMap((link) => link.view))),
];

export interface VisibleSettingsLink {
  readonly link: SettingsLink;
  readonly viewOnly: boolean;
}

export interface VisibleSettingsGroup {
  readonly group: SettingsGroup;
  readonly links: readonly VisibleSettingsLink[];
}

/** The groups and links the caller may open, in config order; a group without a link is left out. */
export function visibleSettings(keys: readonly string[]): readonly VisibleSettingsGroup[] {
  const held = new Set(keys);
  return settingsGroups.flatMap((group) => {
    const links = group.links
      .filter((link) => link.view.some((key) => held.has(key)))
      .map((link) => ({ link, viewOnly: !link.manage.some((key) => held.has(key)) }));
    return links.length === 0 ? [] : [{ group, links }];
  });
}

/** A link and the group it sits in, by link id. */
export function settingsLink(
  id: string,
): { readonly group: SettingsGroup; readonly link: SettingsLink } | undefined {
  for (const group of settingsGroups) {
    const link = group.links.find((candidate) => candidate.id === id);
    if (link !== undefined) return { group, link };
  }
  return undefined;
}

/**
 * Settings the command palette finds by name, on a page of the map above (the page's row with
 * the same id is highlighted at `#setting-<id>` once it tags it). Labels live under
 * `palette.setting`.
 */
export const settingEntries: readonly PaletteSettingSpec[] = [
  { id: 'two-step', pageId: 'account-security', labelKey: 'palette.setting.two-step' },
];
