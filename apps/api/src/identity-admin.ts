import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { databaseAccepted } from './check-database-role';
import { loadEnvFile } from './load-env-file';
import { IDENTITY_OPERATOR_COMMANDS, IDENTITY_OPERATOR_USAGE } from './modules/identity';
import { failureLine } from './platform/audit/audit-verify-command';
import { InvalidConfigError, loadAppConfig } from './platform/config/app-config';
import {
  OPERATOR_COMMAND_EXIT,
  parseOperatorArguments,
  runOperatorCommand,
} from './platform/operator/operator-command';
import { DatabaseProbe } from './platform/persistence/database-probe';
import { operatorIdentity } from './operator-identity';

/**
 * The operator command `identity-admin <first-admin|reset-admin-second-factor> --market <id>
 * --email <address>` of the api image (identity design 7.4; docs/runbooks/deploy.md):
 *
 *   docker compose run --rm api node dist/identity-admin.js first-admin --market AU --email ...
 *
 * It loads the api's configuration (so `APP_ROLE` is required, with no default), builds the
 * same module graph, runs the start-up database self-checks, then the platform's operator
 * runner: the operator line (OS user, host, command, Market, correlation id; never the address)
 * goes to standard error, the external operator log until Kazem's sink exists, and one JSON
 * line of codes and ids to standard output. Inside a container the OS user is always `node` and
 * the host a container id, so the deploy runbook passes the operator's own user and host as
 * `OPERATOR_OS_USER` and `OPERATOR_HOST`; the line records them as claims, beside the container's
 * values (Hassan M2, package 52). Exit codes are the runner's: 0 done, 1 refused
 * (usage, an unhosted Market, a failed start), 2 declined by the use case (for example
 * `first-admin.exists`). No HTTP listener, no worker runtime.
 */
async function main(argv: readonly string[]): Promise<number> {
  // A usage error needs no database: answer it before building anything.
  if (!parseOperatorArguments(IDENTITY_OPERATOR_COMMANDS, argv).ok) {
    process.stderr.write(`${IDENTITY_OPERATOR_USAGE}\n`);
    return OPERATOR_COMMAND_EXIT.refused;
  }
  loadEnvFile();
  const config = loadAppConfig(process.env);
  const context = await NestFactory.createApplicationContext(AppModule.register({ config }), {
    bufferLogs: true,
  });
  try {
    const logger = context.get(Logger);
    context.useLogger(logger);
    if (!(await databaseAccepted(context.get(DatabaseProbe), logger))) {
      return OPERATOR_COMMAND_EXIT.refused;
    }
    return await runOperatorCommand(
      context,
      IDENTITY_OPERATOR_COMMANDS,
      argv,
      operatorIdentity(process.env),
      (line) => Promise.resolve(void process.stderr.write(`${line}\n`)),
      (line) => process.stdout.write(`${line}\n`),
      IDENTITY_OPERATOR_USAGE,
    );
  } finally {
    await context.close();
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    // A failed start. Only the configuration's own text is printed (it names variables, never
    // values); any other error prints its class and SQLSTATE only.
    process.stderr.write(
      `${error instanceof InvalidConfigError ? error.message : failureLine(error, 'the start failed')}\n`,
    );
    process.exit(OPERATOR_COMMAND_EXIT.refused);
  },
);
