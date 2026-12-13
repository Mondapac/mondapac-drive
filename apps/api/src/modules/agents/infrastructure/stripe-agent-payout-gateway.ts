import { err, ok, Temporal, type Money, type Result } from '@mondapac-drive/shared-kernel';
import type { ProviderSecret } from '../../../platform/config/payment-provider';
import type { AgentPayoutGateway, PayoutRefusal } from '../application/ports';

// Stripe Connect for agents, on the same Stripe account and key as payouts' courier payouts
// (`STRIPE_SECRET_KEY`). Copied in shape from payouts' gateway, which other modules may not
// import; the two may move into a shared platform client later.

/** One HTTPS call to Stripe, and its answer. A GET has no body. */
export interface HttpRequest {
  readonly method: 'POST' | 'GET';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}
export interface HttpResponse {
  readonly status: number;
  readonly body: string;
}
/** Sends one request; throws on a network failure or a timeout. */
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

const API = 'https://api.stripe.com/v1';
const TIMEOUT_MS = 10_000;
const ID = /^[A-Za-z0-9_]{1,64}$/;

/** `fetch`, with a timeout and no redirects. */
export const fetchTransport: HttpTransport = async (request) => {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    ...(request.body === undefined ? {} : { body: request.body }),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: response.status, body: await response.text() };
};

/** Currencies whose amounts Stripe counts differently from ISO 4217 minor units. */
const UNSUPPORTED_CURRENCIES = new Set(['HUF', 'ISK', 'TWD', 'UGX']);

interface FormFields {
  readonly [key: string]: string | FormFields;
}

function form(fields: FormFields, params = new URLSearchParams(), prefix = ''): string {
  for (const [key, value] of Object.entries(fields)) {
    const name = prefix === '' ? key : `${prefix}[${key}]`;
    if (typeof value === 'string') params.append(name, value);
    else form(value, params, name);
  }
  return params.toString();
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Stripe's error code or type, never its message (it may echo input). */
function refusalOf(response: HttpResponse): PayoutRefusal {
  const error = parseJson(response.body)?.error as Record<string, unknown> | undefined;
  const raw = typeof error?.code === 'string' ? error.code : error?.type;
  const code = typeof raw === 'string' && /^[a-z0-9_]{1,48}$/.test(raw) ? raw : 'unknown';
  const transient =
    response.status === 429 ||
    response.status >= 500 ||
    response.status === 409 ||
    code === 'idempotency_error';
  return { code: `stripe.${code}`, transient };
}

const malformed = (): Result<never, PayoutRefusal> =>
  err({ code: 'stripe.malformed-answer', transient: true });

/**
 * {@link AgentPayoutGateway} on Stripe Connect: Express accounts, onboarding links, the
 * account's `payouts_enabled`, and transfers from the platform balance with a transfer group.
 * Nothing but ids and amounts is sent or kept: Stripe collects the agent's identity and bank
 * details on its own pages.
 */
export class StripeAgentPayoutGateway implements AgentPayoutGateway {
  readonly enabled = true;

  constructor(
    private readonly secretKey: ProviderSecret,
    private readonly transport: HttpTransport = fetchTransport,
  ) {}

  async createAccount(request: {
    readonly country: string;
    readonly idempotencyKey: string;
    readonly metadata: Readonly<Record<string, string>>;
  }): Promise<Result<{ readonly accountId: string }, PayoutRefusal>> {
    const answer = await this.send(
      'POST',
      '/accounts',
      form({
        type: 'express',
        country: request.country,
        capabilities: { transfers: { requested: 'true' } },
        metadata: request.metadata,
      }),
      request.idempotencyKey,
    );
    if (!answer.ok) return answer;
    const id = answer.value.id;
    return typeof id === 'string' && ID.test(id) ? ok({ accountId: id }) : malformed();
  }

  async createOnboardingLink(request: {
    readonly accountId: string;
    readonly returnUrl: string;
    readonly refreshUrl: string;
  }): Promise<
    Result<{ readonly url: string; readonly expiresAt: Temporal.Instant }, PayoutRefusal>
  > {
    const answer = await this.send(
      'POST',
      '/account_links',
      form({
        account: request.accountId,
        type: 'account_onboarding',
        return_url: request.returnUrl,
        refresh_url: request.refreshUrl,
      }),
    );
    if (!answer.ok) return answer;
    const { url, expires_at: expiresAt } = answer.value;
    if (
      typeof url !== 'string' ||
      !url.startsWith('https://connect.stripe.com/') ||
      typeof expiresAt !== 'number' ||
      !Number.isSafeInteger(expiresAt)
    ) {
      return malformed();
    }
    return ok({ url, expiresAt: Temporal.Instant.fromEpochMilliseconds(expiresAt * 1000) });
  }

  async accountReady(accountId: string): Promise<Result<boolean, PayoutRefusal>> {
    if (!ID.test(accountId)) return err({ code: 'stripe.invalid-account', transient: false });
    const answer = await this.send('GET', `/accounts/${accountId}`);
    if (!answer.ok) return answer;
    const enabled = answer.value.payouts_enabled;
    const transfers = (answer.value.capabilities as Record<string, unknown> | undefined)?.transfers;
    if (typeof enabled !== 'boolean') return malformed();
    return ok(enabled && (transfers === undefined || transfers === 'active'));
  }

  async createTransfer(request: {
    readonly amount: Money;
    readonly destination: string;
    readonly group: string;
    readonly idempotencyKey: string;
    readonly metadata: Readonly<Record<string, string>>;
  }): Promise<Result<{ readonly transferId: string }, PayoutRefusal>> {
    if (UNSUPPORTED_CURRENCIES.has(request.amount.currency) || request.amount.amount <= 0n) {
      return err({ code: 'stripe.unsupported-amount', transient: false });
    }
    const answer = await this.send(
      'POST',
      '/transfers',
      form({
        amount: request.amount.amount.toString(),
        currency: request.amount.currency.toLowerCase(),
        destination: request.destination,
        transfer_group: request.group,
        metadata: request.metadata,
      }),
      request.idempotencyKey,
    );
    if (!answer.ok) return answer;
    const id = answer.value.id;
    return typeof id === 'string' && ID.test(id) ? ok({ transferId: id }) : malformed();
  }

  async transfersOfGroup(group: string): Promise<Result<readonly string[], PayoutRefusal>> {
    const query = new URLSearchParams({ transfer_group: group, limit: '10' });
    const answer = await this.send('GET', `/transfers?${query.toString()}`);
    if (!answer.ok) return answer;
    const { data } = answer.value;
    if (!Array.isArray(data)) return malformed();
    const ids: string[] = [];
    for (const item of data as unknown[]) {
      const id = typeof item === 'object' && item !== null ? (item as { id?: unknown }).id : null;
      if (typeof id !== 'string' || !ID.test(id)) return malformed();
      ids.push(id);
    }
    return ok(ids);
  }

  private async send(
    method: 'POST' | 'GET',
    path: string,
    body?: string,
    idempotencyKey?: string,
  ): Promise<Result<Record<string, unknown>, PayoutRefusal>> {
    let response: HttpResponse;
    try {
      response = await this.transport({
        method,
        url: `${API}${path}`,
        headers: {
          authorization: `Bearer ${this.secretKey.reveal()}`,
          ...(body === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded' }),
          ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
        },
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      return err({ code: 'stripe.unreachable', transient: true });
    }
    if (response.status < 200 || response.status >= 300) return err(refusalOf(response));
    const answer = parseJson(response.body);
    return answer === undefined ? malformed() : ok(answer);
  }
}

/** The gateway of a deployment without a Stripe key: it sends nothing. */
export class DisabledAgentPayoutGateway implements AgentPayoutGateway {
  readonly enabled = false;

  private refuse() {
    return Promise.resolve(err({ code: 'agents.payouts-disabled', transient: false }));
  }

  createAccount() {
    return this.refuse();
  }

  createOnboardingLink() {
    return this.refuse();
  }

  accountReady() {
    return this.refuse();
  }

  createTransfer() {
    return this.refuse();
  }

  transfersOfGroup() {
    return this.refuse();
  }
}
