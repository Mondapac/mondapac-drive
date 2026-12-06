import { ApiProperty } from '@nestjs/swagger';

/** An agent's sign-in to the agent portal. */
export class AgentSignInRequest {
  @ApiProperty({ description: 'The sign-in address. Never logged or echoed.', maxLength: 254 })
  email!: string;

  @ApiProperty({ description: 'Never logged or echoed.' })
  password!: string;
}

/** The session is in the cookie `__Host-session-agent-<MARKET>`; the answer holds no token. */
export class AgentSignedIn {
  @ApiProperty({ enum: ['signed-in'] })
  code!: 'signed-in';

  @ApiProperty({ description: 'Send as x-csrf-token on every POST, PUT, PATCH and DELETE.' })
  csrfToken!: string;
}

/** The signed-in agent account, for the portal's header and its CSRF token. */
export class AgentSessionSummary {
  @ApiProperty({ format: 'uuid' })
  accountId!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ type: String, nullable: true })
  timezone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  locale!: string | null;

  @ApiProperty({ description: 'Send as x-csrf-token on every POST, PUT, PATCH and DELETE.' })
  csrfToken!: string;
}
