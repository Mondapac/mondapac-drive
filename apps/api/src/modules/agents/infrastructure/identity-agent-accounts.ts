import type { CallContext, Result } from '@mondapac-drive/shared-kernel';
import { ok } from '@mondapac-drive/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { AgentAccounts } from '../application/ports';

/** {@link AgentAccounts} over identity's public facade. */
export class IdentityAgentAccounts implements AgentAccounts {
  constructor(private readonly identity: IdentityFacade) {}

  async register(
    context: CallContext,
    input: {
      readonly codeId: string;
      readonly email: string;
      readonly displayName: string;
      readonly password: string;
    },
  ): Promise<
    Result<
      { readonly accountId: string },
      { readonly code: string; readonly [key: string]: unknown }
    >
  > {
    const result = await this.identity.registerAgentAccount(context, input);
    if (!result.ok) return result;
    return ok({ accountId: result.value.accountId });
  }

  async ownEmail(context: CallContext): Promise<string | null> {
    const result = await this.identity.ownEmail(context);
    return result.ok ? result.value : null;
  }

  async describe(
    context: CallContext,
    accountIds: readonly string[],
  ): Promise<Map<string, { readonly displayName: string; readonly email: string }>> {
    if (accountIds.length === 0) return new Map();
    const result = await this.identity.agentAccounts(context, accountIds);
    // An admin without identity.agent-account.view sees the agents without names.
    if (!result.ok) return new Map();
    return new Map(
      [...result.value].map(([id, view]) => [
        id,
        { displayName: view.displayName, email: view.email },
      ]),
    );
  }
}
