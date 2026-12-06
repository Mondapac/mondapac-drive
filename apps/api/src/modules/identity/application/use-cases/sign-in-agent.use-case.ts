import { err } from '@mondapac-drive/shared-kernel';
import type { CallContext, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseEmailAddress } from '../../domain/email-address';
import { MAX_PASSWORD_BYTES } from '../../domain/password-policy';
import type { FieldProblem } from '../field-problem';
import {
  SignInFlow,
  type SignInClient,
  type SignInDependencies,
  type SignedIn,
  type SignInRefusal,
} from '../sign-in/sign-in-flow';

export interface SignInAgentInput {
  readonly email: string;
  readonly password: string;
  readonly client: SignInClient;
}

/** A new agent session. The controller puts the token in the session cookie, never the body. */
export type SignInAgentOutput = SignedIn;

export type SignInAgentFailure =
  { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] } | SignInRefusal;

/**
 * An agent's (marketer's) sign-in to the agent portal in the panel app (Drive, handoff 56): the
 * courier's password flow of identity design 6.3 in {@link SignInFlow}, with a session of
 * transport `cookie`. Rule `anonymous`. No second factor yet: the portal shows an agent's own
 * shops and commission and moves no money (a follow-up for the security review).
 *
 * An unknown address, a wrong password, and another population or Market all answer
 * `credentials.invalid`.
 */
export class SignInAgent extends UseCase<SignInAgentInput, SignInAgentOutput, SignInAgentFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-in-agent',
    rule: { kind: 'anonymous' },
  };

  readonly #flow: SignInFlow;

  constructor(gate: UseCaseGate, deps: SignInDependencies) {
    super(gate);
    this.#flow = new SignInFlow('agent', deps);
  }

  protected async handle(
    context: CallContext,
    input: SignInAgentInput,
  ): Promise<Result<SignInAgentOutput, SignInAgentFailure>> {
    const email = parseEmailAddress(input.email);
    if (!email.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    }
    if (Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
      return err({ code: 'validation.failed', fields: [{ path: 'password', code: 'length' }] });
    }
    return this.#flow.run(context, email.value, input.password, input.client);
  }
}
