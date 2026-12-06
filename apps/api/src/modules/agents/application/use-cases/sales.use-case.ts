import { Logger } from '@nestjs/common';
import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SALES_IMPORT } from '../../contracts/permissions';
import { salesImportedAudit } from '../../domain/audit-actions';
import {
  commissionOf,
  parseNetSale,
  saleFingerprint,
  type CommissionLine,
  type NetSale,
  type NetSaleInput,
  type SaleSource,
} from '../../domain/commission';
import { AgentsDomainError } from '../../domain/errors';
import { rateAt, sortedHistory } from '../../domain/rates';
import { referralAt } from '../../domain/referral';
import { adminOf } from '../callers';
import type { AgentsDependencies } from '../dependencies';
import { ACCESS_DENIED, refusingBrokenRules, type AgentsFailure } from '../failure';

/** What recording one fact did. */
export interface SaleRecorded {
  /** False: the same fact was recorded before; nothing changed. */
  readonly recorded: boolean;
  /** The commission line it made, when its shop was referred at the time. */
  readonly line: CommissionLine | null;
}

/**
 * Records one net-sales fact in one unit: stored once per id (the same content again is a
 * replay, other content `agents.sale-conflict`); when an agent's referral covered the shop at
 * the time the sale occurred, a commission line at that agent's rate then. A sale before the
 * agent's first rate (a referral dated before the join) takes the first rate.
 */
async function recordSale(
  deps: AgentsDependencies,
  context: CallContext,
  sale: NetSale,
  source: SaleSource,
): Promise<Result<SaleRecorded, AgentsFailure>> {
  const { market } = context;
  const contentHash = deps.secrets.contentHash(saleFingerprint(sale));
  return deps.unitOfWork.run<SaleRecorded, AgentsFailure>(market, async () => {
    const now = deps.clock.now();
    const stored = await deps.commissions.addSale(market, sale, {
      source,
      contentHash,
      receivedAt: now,
    });
    if (stored === 'same') return ok({ recorded: false, line: null });
    if (stored === 'clash') {
      return err({
        code: 'agents.sale-conflict',
        message: 'This id was recorded before with other content',
      });
    }
    const referral = referralAt(await deps.referrals.ofShop(market, sale.shopId), sale.occurredAt);
    if (referral === null) return ok({ recorded: true, line: null });
    const history = sortedHistory(
      (await deps.agents.ratesOf(market, [referral.agentId])).get(referral.agentId) ?? [],
    );
    const rate = rateAt(history, sale.occurredAt) ?? history[0] ?? null;
    if (rate === null) throw new Error('recordSale: an agent without a rate');
    const line: CommissionLine = {
      id: deps.ids.next<'CommissionLine'>(),
      saleId: sale.id,
      agentId: referral.agentId,
      referralId: referral.id,
      shopId: sale.shopId,
      orderId: sale.orderId,
      netSales: sale.netSales,
      rateBps: rate.rateBps,
      commission: commissionOf(sale.netSales, rate.rateBps),
      occurredAt: sale.occurredAt,
      recordedAt: now,
      statementId: null,
    };
    await deps.commissions.addLine(market, line);
    return ok({ recorded: true, line });
  });
}

export interface ReceiveNetSaleInput {
  readonly rawBody: Buffer;
  readonly timestamp?: string;
  readonly signature?: string;
  readonly eventId?: string;
}

/** The type the marketplace sends. */
export const NET_SALES_TYPE = 'marketplace.shop-net-sales.v1';

/**
 * The marketplace's net-sales webhook (`marketplace.shop-net-sales.v1`). Rule `anonymous`: the
 * HMAC signature over the raw bytes (Drive's own webhook format) is the authentication, and the
 * body is read only once it holds. `agents.webhook-disabled` when no shared secret is set.
 */
export class ReceiveNetSale extends UseCase<ReceiveNetSaleInput, SaleRecorded, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.receive-net-sale',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('ReceiveNetSale');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReceiveNetSaleInput,
  ): Promise<Result<SaleRecorded, AgentsFailure>> {
    const result = await this.receive(context, input);
    this.#logger.log({
      msg: 'agents.net-sale',
      outcome: result.ok ? (result.value.recorded ? 'recorded' : 'duplicate') : result.error.code,
      ...(result.ok && result.value.line !== null ? { lineId: result.value.line.id } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private receive(
    context: CallContext,
    input: ReceiveNetSaleInput,
  ): Promise<Result<SaleRecorded, AgentsFailure>> {
    const deps = this.deps;
    const now = deps.clock.now();
    const verdict = deps.webhook.verify(
      input.rawBody,
      {
        ...(input.timestamp === undefined ? {} : { timestamp: input.timestamp }),
        ...(input.signature === undefined ? {} : { signature: input.signature }),
      },
      now,
    );
    if (verdict === 'disabled') return Promise.resolve(err({ code: 'agents.webhook-disabled' }));
    if (verdict === 'invalid') {
      return Promise.resolve(err({ code: 'webhook.signature-invalid' }));
    }
    let body: unknown;
    try {
      body = JSON.parse(input.rawBody.toString('utf8'));
    } catch {
      return Promise.resolve(err({ code: 'validation.failed', message: 'Not JSON' }));
    }
    return refusingBrokenRules(() => {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        throw new AgentsDomainError('validation.failed', 'The body is not an object');
      }
      const fact = body as Record<string, unknown>;
      if (fact.type !== NET_SALES_TYPE) {
        throw new AgentsDomainError('validation.failed', `type must be ${NET_SALES_TYPE}`);
      }
      // The signature covers the body, not the x-market-id header: the body names its Market,
      // so a signed fact replayed to another Market is refused (Hassan M1).
      if (fact.market !== context.market.marketId) {
        return Promise.resolve(err({ code: 'webhook.signature-invalid' }));
      }
      if (input.eventId !== undefined && input.eventId !== fact.id) {
        throw new AgentsDomainError('validation.failed', 'Drive-Event-Id must equal id');
      }
      const known = new Set([
        'id',
        'type',
        'market',
        'shopId',
        'orderId',
        'period',
        'netSales',
        'occurredAt',
      ]);
      if (Object.keys(fact).some((key) => !known.has(key))) {
        throw new AgentsDomainError('validation.failed', 'The body has an unknown field');
      }
      const net = fact.netSales as { amount?: unknown; currency?: unknown } | null | undefined;
      const settings = deps.settings.get(context.market.marketId);
      const sale = parseNetSale(
        {
          id: fact.id,
          shopId: fact.shopId,
          orderId: fact.orderId,
          period: fact.period,
          netAmount: net?.amount,
          currency: net?.currency,
          occurredAt: fact.occurredAt,
        },
        settings.currency,
        now,
      );
      return recordSale(deps, context, sale, 'webhook');
    });
  }
}

/** The header every import starts with. */
export const IMPORT_HEADER = 'id,shopId,orderId,netSalesMinor,currency,occurredAt';
/** The most rows one import takes (the JSON body limit is 64 KiB). */
export const MAX_IMPORT_ROWS = 1000;

export interface ImportResult {
  readonly recorded: number;
  readonly duplicates: number;
  readonly rejected: readonly { readonly row: number; readonly code: string }[];
}

/**
 * An admin imports shops' net sales while the marketplace feed is not live: a CSV of seller
 * orders with the header {@link IMPORT_HEADER} (no quoting; ids hold no comma). Each row goes
 * through the webhook's rules in a unit of its own; a bad row is reported by number and code and
 * the others are kept. Rule `permissions [agents.sales.import]` (protected). Audited with the
 * counts.
 */
export class ImportNetSales extends UseCase<
  { readonly csv: unknown },
  ImportResult,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.import-net-sales',
    rule: { kind: 'permissions', allOf: [SALES_IMPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly csv: unknown },
  ): Promise<Result<ImportResult, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return err(ACCESS_DENIED);
    const deps = this.deps;
    const { market } = context;
    const settings = deps.settings.get(market.marketId);
    if (typeof input.csv !== 'string') {
      return err({ code: 'validation.failed', message: 'csv must be text' });
    }
    const lines = input.csv.replace(/\r\n/g, '\n').split('\n');
    while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
    if (lines[0]?.trim() !== IMPORT_HEADER) {
      return err({ code: 'validation.failed', message: `The first line must be ${IMPORT_HEADER}` });
    }
    const rows = lines.slice(1);
    if (rows.length === 0 || rows.length > MAX_IMPORT_ROWS) {
      return err({
        code: 'validation.failed',
        message: `An import holds 1 to ${MAX_IMPORT_ROWS} rows`,
      });
    }
    let recorded = 0;
    let duplicates = 0;
    const rejected: { row: number; code: string }[] = [];
    for (const [index, text] of rows.entries()) {
      const row = index + 2;
      const cells = text.split(',').map((cell) => cell.trim());
      if (cells.length !== 6) {
        rejected.push({ row, code: 'validation.failed' });
        continue;
      }
      const [id, shopId, orderId, netAmount, currency, occurredAt] = cells;
      const fact: NetSaleInput = { id, shopId, orderId, netAmount, currency, occurredAt };
      const outcome = await refusingBrokenRules(() =>
        recordSale(
          deps,
          context,
          parseNetSale(fact, settings.currency, deps.clock.now()),
          'import',
        ),
      );
      if (!outcome.ok) rejected.push({ row, code: outcome.error.code });
      else if (outcome.value.recorded) recorded += 1;
      else duplicates += 1;
    }
    const result: ImportResult = { recorded, duplicates, rejected };
    await deps.unitOfWork.run(market, async () => {
      await deps.audit.record(
        context,
        salesImportedAudit.entry(admin as never, {
          after: { recorded, duplicates, rejected: rejected.length },
        }),
      );
      return ok(undefined);
    });
    return ok(result);
  }
}
