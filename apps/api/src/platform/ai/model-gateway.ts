import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import type { ProviderSecret } from '../config/payment-provider';
import type { RouteKind, RouteRow } from './catalogue/route-catalogue';
import {
  MODEL_PROVIDER,
  ModelProviderError,
  type ModelProvider,
  type ModelRequest,
  type ModelTurn,
} from './model-provider';

/**
 * How one call on one route ended. `rate-limited`, `unavailable` (a server error or no answer)
 * and `timeout` let the plan move to the next route; `rejected` (the provider refused the request
 * itself) does not.
 */
export type ModelCall =
  | { readonly ok: true; readonly turn: ModelTurn }
  | { readonly ok: false; readonly failure: 'not-configured' }
  | {
      readonly ok: false;
      readonly failure: 'timeout' | 'unavailable' | 'rate-limited' | 'rejected';
    };

/**
 * The one model entry point (R7): it calls one catalogue route row with that route's server key;
 * the key never leaves this class (callers learn only whether a route has one).
 * `AI_KILL_SWITCH` makes every route not configured: nothing is called. Never called inside a
 * UnitOfWork: a slow provider must not hold a database transaction. A call is cut at its timeout.
 */
@Injectable()
export class ModelGateway {
  readonly #keys: Readonly<Record<RouteKind, ProviderSecret | null>>;
  readonly #killed: boolean;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(MODEL_PROVIDER) private readonly provider: ModelProvider,
  ) {
    this.#killed = config.aiModels.killSwitch;
    this.#keys = {
      'anthropic-api': config.aiModels.anthropicApiKey,
      'bedrock-mantle': config.aiModels.bedrockApiKey,
      'openai-api': config.aiModels.openAiApiKey,
      'gemini-api': config.aiModels.geminiApiKey,
    };
    if (this.#killed) {
      new Logger('ModelGateway').warn({
        msg: 'ai.kill-switch.set',
        detail: 'every AI capability is off',
      });
    }
  }

  /** `AI_KILL_SWITCH` is set: nothing is called. */
  killSwitchSet(): boolean {
    return this.#killed;
  }

  /** Whether the route's server key is set (the panel shows set or not, never the key). */
  routeKeyConfigured(route: RouteKind): boolean {
    return this.#keys[route] !== null;
  }

  /** Whether a call on the route can be sent now: no kill switch, and its key is set. */
  callable(route: RouteKind): boolean {
    return !this.#killed && this.routeKeyConfigured(route);
  }

  async complete(row: RouteRow, request: ModelRequest, timeoutMs: number): Promise<ModelCall> {
    const key = this.#keys[row.route];
    if (this.#killed || key === null) return { ok: false, failure: 'not-configured' };
    const credentials = {
      apiKey: key.reveal(),
      model: row.model,
      route: row.route,
      region: row.region,
    };
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    // The cut does not rely on the provider honouring the signal.
    const cut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new Error('timeout'));
      }, timeoutMs);
    });
    try {
      const turn = await Promise.race([
        this.provider.call(credentials, request, abort.signal),
        cut,
      ]);
      return { ok: true, turn };
    } catch (error) {
      if (abort.signal.aborted) return { ok: false, failure: 'timeout' };
      const kind = error instanceof ModelProviderError ? error.kind : 'network';
      return {
        ok: false,
        failure:
          kind === 'rate-limited' ? 'rate-limited' : kind === 'client' ? 'rejected' : 'unavailable',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
