/**
 * Every privilege a migration grants, checked in (docs/design/data/platform.md 10.2 and 10.5
 * guard 1). `privileges.db-spec.ts` compares the catalogs of the migrated database with this
 * map; a migration that grants, revokes or adds a table changes this file in the same PR.
 * The only grantee is the group role `drive_app`; the owner's own privileges are not listed.
 */
export interface ExpectedPrivileges {
  /** Schema-level privileges of `drive_app`, by schema. */
  readonly schemas: Readonly<Record<string, readonly string[]>>;
  /**
   * Every table of every schema that is not PostgreSQL's own, with the table-level privileges
   * of `drive_app` and the columns it may UPDATE when it has no table-level UPDATE.
   */
  readonly tables: Readonly<
    Record<string, { readonly table: readonly string[]; readonly columnUpdate: readonly string[] }>
  >;
  /**
   * Extensions the migrations install, each with its schema. A member function of a mapped
   * extension may be executable by PUBLIC (its owner is a superuser, so the migration role
   * cannot revoke that) only while the schema stays closed to the application: no `USAGE`, no
   * `CREATE` for anyone but its owner, and on nobody's `search_path` (platform.md 10.5 guard 1,
   * docs/design/data/sellers.md 9.2 and 9.6). Never `public`.
   */
  readonly extensions: Readonly<Record<string, string>>;
  /**
   * Extensions the cluster bootstrap installs as a superuser (scripts/db/bootstrap-dev.sql, and
   * the platform team's provisioning in a deployed Region Stack), each with its schema. PostGIS is
   * not a trusted extension, so no migration can create it. Its member objects keep the grants
   * PostGIS gives PUBLIC and are left out of every other check here; the migrations grant nothing
   * on them.
   */
  readonly clusterExtensions: Readonly<Record<string, string>>;
  /** Every SECURITY DEFINER function (`schema.name(arguments)`), with why it is one. */
  readonly securityDefinerFunctions: Readonly<Record<string, string>>;
}

export const EXPECTED_PRIVILEGES: ExpectedPrivileges = {
  schemas: {
    // No privilege for the application on `extensions` (see `extensions` below).
    extensions: [],
    agents: ['USAGE'],
    billing: ['USAGE'],
    safety: ['USAGE'],
    delivery: ['USAGE'],
    identity: ['USAGE'],
    dispatch: ['USAGE'],
    notifications: ['USAGE'],
    payouts: ['USAGE'],
    platform: ['USAGE'],
    tracking: ['USAGE'],
    fleet: ['USAGE'],
    reporting: ['USAGE'],
    places: ['USAGE'],
    integrity: ['USAGE'],
    communications: ['USAGE'],
    settings: ['USAGE'],
    incidents: ['USAGE'],
    forecasting: ['USAGE'],
    merchant_api: ['USAGE'],
  },
  tables: {
    'platform.audit_log': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/platform.md 11.6 (identity slice 6a): append-only like the audit log;
    // INSERT moves to a worker-only group before the hardening trigger (11.6, PA 13).
    'platform.audit_log_seal': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'platform.audit_chain_checkpoint': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Buyer assistant package 1 (identity design 13): the shared rate-limit counters, counted
    // and purged by the PostgreSQL store of rate-limiter-flexible.
    'platform.rate_limit_counters': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // 20261217030000 (handoff 84): the AI gateway's usage record. Calls are inserted and purged,
    // never changed; counters are created, moved (held and spent only) and purged; reservations
    // are created and deleted.
    'platform.ai_calls': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'platform.ai_budget_counters': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['held_micro_usd', 'spent_micro_usd'],
    },
    'platform.ai_budget_reservations': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/identity.md section 7 (slice 3; PM3): the envelope copy is immutable to
    // the application; DELETE arrives with the prune job.
    'platform.event_delivery': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'dead_at',
        'delivered_at',
        'error_code',
        'next_attempt_at',
        'status',
      ],
    },
    // docs/design/data/identity.md section 7 (PF 4): a tombstone, no DELETE; the identity
    // columns are frozen by the trigger as well.
    'platform.subject_keys': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['wrapped_key', 'wrapping_key_id', 'rewrapped_at', 'destroyed_at'],
    },
    // The delivery module: deliveries keep their identity, market and money columns; history
    // and the outbox envelope are append-only (20261024150000, 20261024160000); the exception
    // flag and the wrong-PIN count are set outside the version (20261026010000, 20261026011000).
    'delivery.deliveries': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempt',
        'courier_id',
        'dropoff',
        'exception',
        // Package 101: the order-ready signal and a cold-chain breach found at pickup.
        'pickup_cold_breach_at',
        'ready_at',
        'status',
        'version',
        'wrong_pins',
      ],
    },
    // Admin operations (20261213040000): the per-market number counter moves forward only, and
    // the internal timeline is append-only.
    'delivery.number_counters': { table: ['INSERT', 'SELECT'], columnUpdate: ['last_number'] },
    'delivery.activity': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Sellers (20261213070000): an ops profile is created, then only its text, who, when and the
    // version change.
    'delivery.seller_profiles': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['handover_notes', 'hours', 'updated_at', 'updated_by', 'version'],
    },
    // Proof photos are append-only (20261026011000).
    'delivery.proof_photos': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Parcels and the custody log are append-only (20270101093000, package 93).
    'delivery.parcels': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'delivery.custody_events': { table: ['INSERT', 'SELECT'], columnUpdate: ['lat', 'lng'] },
    'delivery.delivery_events': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'delivery.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // 20261027050000 (handoff 35): DELETE for platform.inbox-retention.
    'delivery.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // The identity module (20261024170000, copied from the marketplace's identity migrations):
    // no account is deleted by the application, the outbox envelope and the inbox are
    // append-only, a merchant and a membership change only their state.
    'identity.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // 20261027050000 (handoff 35): DELETE for platform.inbox-retention.
    'identity.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // 20261025121200 (Hassan, WP2 review): UPDATE only of the columns the application writes.
    'identity.accounts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'display_name',
        'timezone',
        'locale',
        'status',
        'email_verified_at',
        'signed_up_at',
        'version',
      ],
    },
    'identity.password_credentials': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'identity.sessions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['last_seen_at', 'revoked_at', 'revoked_reason', 'token_hash'],
    },
    'identity.sign_in_throttles': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.sign_in_records': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'identity.one_time_links': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.merchants': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['state', 'state_changed_at', 'version'],
    },
    'identity.merchant_memberships': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['removed_at', 'state', 'version'],
    },
    'identity.roles': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'identity.role_permissions': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'identity.role_assignments': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.second_factors': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.recovery_codes': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.sign_in_challenges': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.invitations': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    // The dispatch module: a job keeps its delivery and requirements, an offer only gets its
    // answer; the outbox envelope is append-only (20261025070000). The offer's stops, the
    // followed delivery version and an early opening change too (20261026020000); the stops are
    // suburbs and postcodes, not addresses (20261027020000). Smart dispatch (20261216100000)
    // adds manual-only, the suggestion, the declined employee, the ETA and the pay boost.
    'dispatch.jobs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'assigned_at',
        'assigned_courier_id',
        'assigned_eta_seconds',
        'assigned_vehicle',
        'assignment_method',
        'boost_cap_minor',
        'boost_percent',
        'delivery_version',
        'dropoff_lat',
        'dropoff_lng',
        'dropoff_postcode',
        'dropoff_suburb',
        'excluded_courier_ids',
        'manual_only',
        'next_action_at',
        'opens_at',
        'pickup_postcode',
        'pickup_suburb',
        'plan_dropoff_lat',
        'plan_dropoff_lng',
        'released_courier_id',
        'round',
        'route_id',
        'status',
        'suggestion',
        'suggestion_kind',
        'trip_distance_metres',
        'version',
        'window_end',
        'window_start',
      ],
    },
    // 20261216100000 (package 80): pauses of automatic dispatch end (never deleted); a courier
    // held out of automatic dispatch is a row that a dispatcher adds and removes.
    'dispatch.pauses': { table: ['INSERT', 'SELECT'], columnUpdate: ['ended_at', 'ended_by'] },
    'dispatch.courier_holds': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // 20261216120200 (package 81): a month's paid routing count is added once and only goes up.
    'dispatch.routing_usage': { table: ['INSERT', 'SELECT'], columnUpdate: ['elements'] },
    // 20270101096000 (package 96): a delivery's watch row is added once and its check columns
    // change; never deleted (whom it told stays told).
    'dispatch.eta_watches': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'auto_rescues',
        'checked_at',
        'closed',
        'courier_id',
        'due_at',
        'leg_seconds',
        'notified_merchant',
        'notified_recipient',
        'phase',
        'predicted_at',
        'rescue_at',
        'rescue_courier_id',
        'rescue_method',
        'shadow_at',
        'shadow_courier_id',
        'shadow_gain_minutes',
        'since',
        'state',
        'temperature',
      ],
    },
    // 20261213050000 (package 65): a planned route changes its vehicle, courier and state; a
    // stop its order, state and (once done) its cleared drop-off point. DELETE for a deleted or
    // dissolved planned route and a stop moved off it.
    'dispatch.routes': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'courier_id',
        'done_at',
        'locked',
        'released_at',
        'started_at',
        'status',
        'vehicle',
        'version',
      ],
    },
    'dispatch.route_stops': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'delivery_version',
        'dropoff_lat',
        'dropoff_lng',
        'dropoff_seq',
        'pickup_seq',
        'state',
      ],
    },
    'dispatch.offers': { table: ['INSERT', 'SELECT'], columnUpdate: ['answered_at', 'status'] },
    'dispatch.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // 20261027050000 (handoff 35): DELETE for platform.inbox-retention.
    'dispatch.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // The tracking module (20261025060000): only the status, courier and end of a tracked
    // delivery change; breadcrumbs and links are never edited. DELETE is the retention job's.
    // 20261207054000 (package 54): the courier's first name changes with the courier; the order
    // reference is written once, on insert.
    'tracking.tracked_deliveries': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'courier_first_name',
        'courier_id',
        'delivery_version',
        'ended_at',
        'status',
        'updated_at',
        'vehicle',
        'version',
      ],
    },
    // 20261026060000: tracking's inbox for the delivery lifecycle subscribers, append-only.
    // 20261027050000 (handoff 35): DELETE for platform.inbox-retention.
    'tracking.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'tracking.breadcrumbs': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'tracking.links': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // The notifications module (20261025110000): only the retry state of a queued message and
    // the status, event types, secret version and rotation overlap of a subscription change
    // (20261026050000); the inbox is append-only.
    'notifications.webhook_subscriptions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'event_types',
        'previous_secret_valid_until',
        'secret_version',
        'status',
        'version',
      ],
    },
    // 20261027050000 (handoff 35): DELETE for platform.inbox-retention.
    'notifications.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'notifications.webhook_calls': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'dead_at',
        'last_error_code',
        'last_status_code',
        'next_attempt_at',
        'sent_at',
        'status',
      ],
    },
    // 20261027030000: courier push devices are registered and dropped, never changed.
    'notifications.push_devices': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'notifications.sms_messages': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'dead_at',
        'last_error_code',
        'next_attempt_at',
        'provider_message_id',
        'sent_at',
        'status',
      ],
    },
    // The fleet module (20261025050000): no row is deleted; a courier changes its standing, shift
    // and the terms an operator confirms, a vehicle its active flag, a document its review and
    // the expiry the operator confirmed; the outbox envelope is immutable. 20261026030000: a
    // courier's idle time and tax registration, and a vehicle's capacity an operator overrides.
    'fleet.couriers': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'cold_chain_capable',
        'employment_type',
        'forced_offline_at',
        'forced_offline_reason',
        'idle_since',
        'shift',
        'status',
        'tax_registered',
        'version',
      ],
    },
    'fleet.vehicles': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['active', 'max_volume_litres', 'max_weight_grams'],
    },
    'fleet.documents': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['expires_at', 'rejection_reason', 'reviewed_at', 'status'],
    },
    'fleet.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // 20261027010000: the jobs fleet follows from delivery's events (a job changes its courier,
    // its end and the applied version, and is never deleted), and fleet's append-only inbox.
    'fleet.courier_jobs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['assigned_at', 'courier_account_id', 'delivery_version', 'ended'],
    },
    // 20261027050000 (handoff 35): DELETE for platform.inbox-retention.
    'fleet.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // 20261213060000..060200 (handoff 66): shift plans (a shift is replaced in place and deleted
    // when removed), the performance read model and the courier messages (rows deleted only by
    // the daily fleet.purge-activity job), and the courier's forced-offline marks.
    'fleet.planned_shifts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['minutes', 'service_area_code', 'start_minute', 'vehicle_id', 'version'],
    },
    'fleet.shift_plan_weeks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'dirty', 'published_at', 'snapshot'],
    },
    'fleet.delivery_activity': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'assigned_at',
        'courier_account_id',
        'delivered_at',
        'drop_seconds',
        'failed_at',
        'on_time',
        'picked_up_at',
        'pickup_seconds',
        'promised_end',
        'revision',
        'status_version',
      ],
    },
    'fleet.offer_activity': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['outcome', 'outcome_at', 'sent_at'],
    },
    'fleet.demand_hours': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: ['bookings'] },
    'fleet.courier_messages': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // The payouts module (20261025100000): the ledger, delivery records, runs and handled
    // provider events are append-only; a line changes only its transfer state, an account only
    // whether it can be paid out.
    'payouts.ledger_entries': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'payouts.courier_deliveries': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'payouts.payout_runs': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'payouts.payout_lines': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'hold_reason',
        'last_error_code',
        'reversed_amount',
        'status',
        'transfer_id',
        'updated_at',
        'version',
      ],
    },
    'payouts.payout_accounts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['payouts_enabled', 'provider_state_at', 'updated_at'],
    },
    'payouts.provider_events': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // 20270101097000 (package 97): cash-outs; amounts, destination and courier never change.
    'payouts.instant_payouts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'last_error_code',
        'provider_payout_id',
        'status',
        'transfer_id',
        'updated_at',
        'version',
      ],
    },
    // 20261216100300: the pay boost an assignment carried, append-only; 20261216120400 records
    // every assignment, with or without a boost, still append-only.
    'payouts.assignment_boosts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // 20261026040000 (handoff 24): the payouts outbox and inbox, as every module's.
    'payouts.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // 20261027050000 (handoff 35): DELETE for platform.inbox-retention.
    'payouts.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // The agent hub (20261207060100, handoff 56): rates, sales and the outbox envelope are
    // append-only; the others change only the columns their state machines move.
    'agents.agents': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['payout_account_id', 'payout_ready', 'status', 'status_changed_at', 'version'],
    },
    'agents.agent_rates': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'agents.verification_codes': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'agent_id',
        'redeemed_at',
        'reservation_id',
        'reserved_until',
        'revoked_at',
        'revoked_by_account_id',
        'status',
        'version',
      ],
    },
    'agents.referrals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'commission_ends_at',
        'deliveries',
        'end_reason',
        'ended_at',
        'ended_by_account_id',
        'qualified_at',
        'version',
      ],
    },
    // Package 73: each paid delivery of a recruited driver, stored once.
    'agents.deliveries': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'agents.courier_activity': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'agents.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'agents.commission_lines': { table: ['INSERT', 'SELECT'], columnUpdate: ['statement_id'] },
    'agents.statements': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'approved_at',
        'approved_by_account_id',
        'paid_at',
        'paid_by_account_id',
        'payment_reference',
        'payout_error',
        'status',
        'version',
      ],
    },
    'agents.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'agents.threads': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'admin_read_at',
        'agent_read_at',
        'last_message_at',
        'open_flags',
        'unread_by_admin',
        'unread_by_agent',
      ],
    },
    'agents.messages': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'agents.flags': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'assignee_account_id',
        'resolution_note',
        'resolved_at',
        'status',
        'updated_at',
        'version',
      ],
    },
    // Billing (20261213070100): fee lines are append-only and only join a statement; a statement
    // changes in the columns its prepare and issue move; the inbox is purged by the retention job.
    'billing.fee_lines': { table: ['INSERT', 'SELECT'], columnUpdate: ['statement_id'] },
    'billing.statements': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'checkout_reported_count',
        'checkout_total',
        'gross',
        'issued_at',
        'issued_by',
        'line_count',
        'net',
        'prepared_at',
        'prepared_by',
        'status',
        'tax',
        'version',
      ],
    },
    'billing.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'billing.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Package 92: an incident changes only in its workflow columns; evidence and activity are
    // append-only; the inbox is purged by the retention job.
    'incidents.incidents': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'adjusted_at',
        'adjusted_by',
        'adjustment_amount',
        'adjustment_entry_id',
        'closed_at',
        'closed_by',
        'credit_amount',
        'credit_currency',
        'credit_decided_at',
        'credit_decided_by',
        'credit_id',
        'credit_proposed_by',
        'credit_status',
        'due_at',
        'owner_id',
        'resolution',
        'resolution_note',
        'resolved_at',
        'resolved_by',
        'status',
        'updated_at',
        'version',
      ],
    },
    'incidents.evidence': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'incidents.activity': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'incidents.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'incidents.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Handoff 90: masking sessions, chat, masked calls, reports and relays.
    'communications.sessions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'closes_at',
        'courier_account_id',
        'pool_number',
        'recipient_hash',
        'updated_at',
      ],
    },
    'communications.messages': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'communications.calls': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['code_used_at', 'duration_seconds', 'ended_at', 'provider_call_id', 'status'],
    },
    'communications.reports': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['note', 'resolved_at', 'status'],
    },
    'communications.relays': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['closed_at', 'note', 'status'],
    },
    'communications.code_failures': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'communications.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Package 104: key profiles are kept and only their scopes and limit change; idempotency
    // keys get their first answer once and are deleted when expired or freed.
    'merchant_api.key_profiles': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['requests_per_minute', 'scopes', 'updated_at', 'updated_by'],
    },
    'merchant_api.idempotency_keys': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['answer_body', 'answer_status', 'expires_at'],
    },
    // Package 91: courier safety. Alerts, check-ins, reports and zones are never deleted;
    // contacts and positions are deleted by the courier and the retention sweep.
    'safety.alerts': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'safety.check_ins': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'safety.reports': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'safety.zones': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'safety.contacts': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'safety.positions': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    // Package 71: reporting's read model; facts change by later events, courier pay is written once.
    'reporting.delivery_facts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'assigned_at',
        'cancel_reason',
        'cancelled_at',
        'cold_breach',
        'courier_account_id',
        'currency',
        'delivered_at',
        'delivery_version',
        'dispatch_opened_at',
        'dropoff_suburb',
        'failed_at',
        'failure_reason',
        'fee_amount',
        'mode',
        'number',
        'picked_up_at',
        'seller_name',
        'service_area_code',
        'status',
        'temperature',
        'updated_at',
        'vehicle',
        'window_end',
      ],
    },
    'reporting.dispatch_facts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['accepted_round', 'assign_method', 'exhausted', 'offers_sent', 'rounds'],
    },
    'reporting.courier_costs': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'reporting.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Handoff 100: forecasting's demand counts, kept forecasts and open shifts.
    'forecasting.demand': { table: ['INSERT', 'SELECT'], columnUpdate: ['cancelled'] },
    'forecasting.snapshots': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'forecasting.open_shifts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancelled_at', 'status', 'version'],
    },
    'forecasting.open_shift_claims': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'forecasting.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Package 69: a setting change is inserted once; only its decision moves.
    'settings.changes': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by',
        'decision_note',
        'effective_from',
        'status',
        'version',
      ],
    },
    // Package 94: address memory and geofence arrival.
    'places.places': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'access_code_sealed',
        'anchor_geocoded',
        'anchor_lat',
        'anchor_lng',
        'building',
        'entrance',
        'has_data_key',
        'parking',
        'pin_lat',
        'pin_lng',
        'pin_source',
        'sample_count',
        'updated_at',
        'version',
      ],
    },
    'places.notes': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['hidden_at'],
    },
    'places.pin_samples': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'places.stop_presence': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['courier_account_id', 'last_seen_at', 'since'],
    },
    'places.geofence_arrivals': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['applied', 'detected_at', 'manual_at', 'mode', 'undone_at'],
    },
    'places.place_revisions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['access_code_sealed'],
    },
    'places.inbox': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Handoff 99: integrity's signals, cases and observations; written once but for a case,
    // deleted by the retention purge.
    'integrity.signals': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'integrity.cases': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by',
        'decision',
        'last_signal_at',
        'photo_proof_until',
        'reason',
        'score',
        'signal_count',
        'status',
        'version',
      ],
    },
    'integrity.observations': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'integrity.inbox': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Prisma's own bookkeeping, owned by the migration role; nothing for the application.
    'public._prisma_migrations': { table: [], columnUpdate: [] },
  },
  extensions: {
    // Exclusion constraints on `=` of ids (sellers tax registration periods; V2 records later).
    btree_gist: 'extensions',
  },
  clusterExtensions: {
    // The geography columns and GiST indexes of delivery (20261024130000, 20261024150000).
    postgis: 'public',
  },
  securityDefinerFunctions: {},
};
