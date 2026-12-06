// What a real pilot gets from outside the API, read in-process from the built application as the
// dev seed does (never in an image): the recipient's PIN and tracking link, which in production
// travel by SMS (Twilio), and the webhook calls the worker queued for a merchant. The commands
// run through the platform's operator runner as the Market's SYSTEM actor.
import { hostname, userInfo } from 'node:os';
import { requireApi } from './stack.mjs';

export async function openOperator() {
  requireApi('reflect-metadata');
  const { NestFactory } = requireApi('@nestjs/core');
  const { AppModule } = requireApi('./app.module.js');
  const { loadAppConfig } = requireApi('./platform/config/app-config.js');
  const { runOperatorCommand } = requireApi('./platform/operator/operator-command.js');
  const { DEV_SEED_COMMANDS } = requireApi('./dev-seed/dev-seed-commands.js');
  const { IssueTrackingLink } = requireApi('./modules/tracking/index.js');

  const commands = [
    ...DEV_SEED_COMMANDS.filter((command) => command.name === 'delivery-pin'),
    {
      name: 'tracking-link',
      flags: ['delivery'],
      async run(app, context, values) {
        const issued = await app
          .get(IssueTrackingLink, { strict: false })
          .execute(context, { deliveryId: values.delivery });
        return issued.ok
          ? { done: true, body: { outcome: 'link.issued', token: issued.value.token } }
          : { done: false, body: { outcome: String(issued.error?.code ?? 'refused') } };
      },
    },
  ];
  const config = loadAppConfig({ ...process.env, APP_ROLE: 'api', LOG_LEVEL: 'warn' });
  const app = await NestFactory.create(AppModule.register({ config }), { logger: false });
  await app.init();
  const identity = { osUser: userInfo().username, host: hostname() };

  async function run(argv) {
    let body = {};
    const exit = await runOperatorCommand(
      app,
      commands,
      argv,
      identity,
      async () => undefined,
      (line) => {
        body = line.startsWith('{') ? JSON.parse(line) : { outcome: line };
      },
      'operator: delivery-pin | tracking-link --market <id> --delivery <id>',
    );
    if (exit !== 0) throw new Error(`${argv[0]}: ${body.outcome}`);
    return body;
  }

  return {
    pin: async (market, delivery) =>
      (await run(['delivery-pin', '--market', market, '--delivery', delivery])).pin,
    trackingToken: async (market, delivery) =>
      (await run(['tracking-link', '--market', market, '--delivery', delivery])).token,
    close: () => app.close(),
  };
}
