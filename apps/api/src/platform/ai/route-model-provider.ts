import type { RouteKind } from './catalogue/route-catalogue';
import {
  ModelProviderError,
  type ModelCredentials,
  type ModelProvider,
  type ModelRequest,
  type ModelTurn,
} from './model-provider';

/**
 * The model provider bound in production (package 85): it hands each call to the adapter of the
 * catalogue row's route kind. An unknown route kind is refused (`client`) and calls nothing.
 */
export class RouteModelProvider implements ModelProvider {
  constructor(private readonly adapters: Readonly<Record<RouteKind, ModelProvider>>) {}

  call(
    credentials: ModelCredentials,
    request: ModelRequest,
    signal: AbortSignal,
  ): Promise<ModelTurn> {
    const adapter = Object.hasOwn(this.adapters, credentials.route)
      ? this.adapters[credentials.route as RouteKind]
      : undefined;
    if (adapter === undefined) return Promise.reject(new ModelProviderError('client'));
    return adapter.call(credentials, request, signal);
  }
}
