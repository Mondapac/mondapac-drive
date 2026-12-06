import { hostname, userInfo } from 'node:os';
import type { OperatorIdentity } from './platform/operator/operator-command';

// Who runs an operator command from a container (identity-admin.ts). Inside one the OS user is
// always `node` and the host a container id, so the deploy runbook passes the operator's own user
// and host as `OPERATOR_OS_USER` and `OPERATOR_HOST`. They are claims, not proof: the operator
// line records them beside the container's values (Hassan M2, package 52).

/** A claimed name: letters, digits and `._@-` only, 1 to 64 characters; anything else is dropped. */
const CLAIM = /^[A-Za-z0-9._@-]{1,64}$/;

/** The container's own user and host, with the operator's claimed ones in front when given. */
export function operatorIdentity(
  env: NodeJS.ProcessEnv,
  local: { osUser: string; host: string } = { osUser: userInfo().username, host: hostname() },
): OperatorIdentity {
  const claim = (value: string | undefined, own: string) => {
    const text = value?.trim() ?? '';
    return CLAIM.test(text) ? `${text} (claimed; container ${own})` : own;
  };
  return {
    osUser: claim(env.OPERATOR_OS_USER, local.osUser),
    host: claim(env.OPERATOR_HOST, local.host),
  };
}
