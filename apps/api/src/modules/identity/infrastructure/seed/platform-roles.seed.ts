import type { SeededRole } from '../../application/ports/role-seed';

/**
 * The platform scope's roles (identity design 5.6): the Platform Administrator (the system role,
 * every platform key, the first admin of a Market receives it) and Drive's two default admin
 * roles. Each later module's work package adds its own keys to the default roles that need them
 * (R10). A default role never lists a protected key: merchants, API keys, admin accounts and
 * roles are the Platform Administrator's to manage, or a custom role's it grants.
 *
 * **A change of a role here raises its `seedVersion`.** The seed routine applies a newer version
 * to the stored row key by key, with an `identity.role.seed-applied` audit row; it never applies
 * an older one. No admin account is created by any seed (the first-admin routine owns it).
 */
export const PLATFORM_ROLES_SEED: readonly SeededRole[] = [
  {
    scope: 'platform',
    kind: 'system',
    seedCode: 'platform-administrator',
    seedVersion: 1,
    nameKey: 'identity.role.platform-administrator',
    permissionKeys: [],
  },
  {
    // Runs the operation day to day: sees merchants, couriers, admins and every delivery (with
    // the live map), cancels a delivery on a merchant's behalf, re-sends a dead webhook call to a
    // merchant and sees merchants' webhook subscriptions (never a secret), and reads courier
    // payout lines and balances (never records or settles money).
    scope: 'platform',
    kind: 'default',
    seedCode: 'operator',
    seedVersion: 18,
    nameKey: 'identity.role.operator',
    permissionKeys: [
      'identity.admin-account.view',
      'identity.platform-role.view',
      'identity.merchant.view',
      'identity.courier-account.view',
      'delivery.delivery.view',
      'delivery.delivery.cancel',
      'tracking.map.view',
      'fleet.courier.view',
      'dispatch.job.view',
      'notifications.webhook-call.resend',
      'payouts.ledger.view',
      'notifications.webhook-subscription.view',
      // Package 64: notes and changes after booking, proof photos, credit notes, the recipient's
      // tracking link (copy, re-send).
      'delivery.delivery.manage',
      'delivery.proof.view',
      'delivery.credit.request',
      'notifications.recipient-sms.resend',
      'tracking.link.issue',
      // Package 67: the sellers view and their handover notes, settlement statements (read,
      // prepare; issuing one is protected and stays with the Platform Administrator).
      'delivery.seller.view',
      'delivery.seller.manage',
      'billing.statement.view',
      'billing.statement.prepare',
      // Package 71: the reports and their figures by day and area as a CSV file.
      'reporting.report.view',
      'reporting.report.export',
      // The reports' money figures: operators only, not dispatchers (owner, 2026-12-13).
      'reporting.money.view',
      // Package 69: read the settings pages (values in force, defaults, history).
      'settings.market.view',
      // Package 65: see the scheduled-delivery planner and its routes.
      'dispatch.route.view',
      // Handoff 92: the incident and claims centre (credits above the threshold are approved by
      // the Platform Administrator: protected).
      'incidents.incident.view',
      'incidents.incident.manage',
      'incidents.credit.propose',
      'incidents.report.view',
      // Package 94: address memory and geofence figures; hide notes, remove codes and pins.
      'places.place.view',
      'places.place.manage',
      // Handoff 100: the demand forecast, gaps, open shifts and the forecast's accuracy.
      'forecasting.forecast.view',
      // Package 90: chat transcripts and reported messages.
      'communications.transcript.view',
      'communications.report.manage',
      // Package 91: courier safety alerts and reports (with the courier's emergency contact).
      'safety.alert.view',
      'safety.alert.respond',
      // Package 106: approve, decline and invite the owners of outside stores.
      'merchant-portal.merchant.review',
    ],
  },
  {
    // Runs the fleet: onboards and disables couriers (approves, reviews their documents and
    // vehicles, suspends and offboards them), opens dispatch, assigns and unassigns
    // couriers, watches them on the live map and the offers of each job, and cancels.
    scope: 'platform',
    kind: 'default',
    seedCode: 'dispatcher',
    seedVersion: 15,
    nameKey: 'identity.role.dispatcher',
    permissionKeys: [
      'identity.courier-account.view',
      'identity.courier-account.invite',
      'identity.courier-account.disable',
      'delivery.delivery.view',
      'delivery.delivery.dispatch',
      'delivery.delivery.cancel',
      'tracking.map.view',
      'fleet.courier.view',
      'fleet.courier.decide',
      'fleet.document.review',
      'fleet.vehicle.manage',
      'fleet.shift-plan.manage',
      'fleet.courier.message',
      'dispatch.job.view',
      'dispatch.job.assign',
      // Package 64: exceptions at the door and the recipient's tracking link.
      'delivery.delivery.manage',
      'delivery.proof.view',
      'notifications.recipient-sms.resend',
      'tracking.link.issue',
      // Package 67: the sellers view and their handover notes.
      'delivery.seller.view',
      'delivery.seller.manage',
      // Package 71: the reports and their figures by day and area as a CSV file.
      'reporting.report.view',
      'reporting.report.export',
      // Package 69: read the settings pages and change the dispatch rules (audited).
      'settings.market.view',
      'settings.dispatch.manage',
      // Package 65: plan scheduled deliveries into routes, name their couriers, release them.
      'dispatch.route.view',
      'dispatch.route.plan',
      // Handoff 92: incidents on the road and at the door (they read credit amounts, never
      // propose or approve one, and never adjust pay).
      'incidents.incident.view',
      'incidents.incident.manage',
      // Package 94: read address memory (a delivery's stops, low-confidence addresses).
      'places.place.view',
      // Handoff 100: the demand forecast, and open shifts for gig couriers from its gaps.
      'forecasting.forecast.view',
      'forecasting.open-shift.manage',
      // Package 90: chat, its transcript, reports and calls a dispatcher must relay.
      'communications.transcript.view',
      'communications.chat.dispatch',
      'communications.report.manage',
      'communications.relay.manage',
      // Package 91: courier safety alerts, reports and unsafe zones.
      'safety.alert.view',
      'safety.alert.respond',
      'safety.zone.manage',
    ],
  },
];
