import { TEST_MARKETS } from '../test/support/test-config';
import { operatorIdentity } from './operator-identity';

// The entry file of the operator command `identity-admin` in the api image (package 52): loaded
// as `node dist/identity-admin.js` loads it, with Nest, the `.env` loader and the runner replaced.

jest.mock('./load-env-file', () => ({ loadEnvFile: jest.fn() }));
jest.mock('./check-database-role', () => ({ databaseAccepted: jest.fn() }));
jest.mock('./app.module', () => ({ AppModule: { register: jest.fn(() => 'module') } }));
jest.mock('@nestjs/core', () => ({
  ...jest.requireActual<object>('@nestjs/core'),
  NestFactory: { createApplicationContext: jest.fn() },
}));
jest.mock('./platform/operator/operator-command', () => ({
  ...jest.requireActual<object>('./platform/operator/operator-command'),
  runOperatorCommand: jest.fn(),
}));

/** Lets the entry's promise chains settle. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

interface Run {
  readonly exit: jest.SpyInstance;
  readonly stderr: jest.SpyInstance;
  readonly createContext: jest.Mock;
  readonly runOperatorCommand: jest.Mock;
  readonly close: jest.Mock;
}

async function run(
  argv: readonly string[],
  opts: { accepted?: boolean; outcome?: number } = {},
): Promise<Run> {
  const savedArgv = process.argv;
  const savedEnv = process.env;
  process.argv = ['node', 'dist/identity-admin.js', ...argv];
  process.env = {
    NODE_ENV: 'test',
    APP_ROLE: 'api',
    HOSTED_MARKETS: TEST_MARKETS.join(','),
    DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
  };
  const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const close = jest.fn(() => Promise.resolve());
  const context = { get: jest.fn(() => ({})), useLogger: jest.fn(), close };
  let createContext!: jest.Mock;
  let runOperatorCommand!: jest.Mock;
  try {
    jest.isolateModules(() => {
      createContext = jest.requireMock<{
        NestFactory: { createApplicationContext: jest.Mock };
      }>('@nestjs/core').NestFactory.createApplicationContext;
      createContext.mockReset().mockResolvedValue(context);
      jest
        .requireMock<{ databaseAccepted: jest.Mock }>('./check-database-role')
        .databaseAccepted.mockReset()
        .mockResolvedValue(opts.accepted ?? true);
      runOperatorCommand = jest.requireMock<{ runOperatorCommand: jest.Mock }>(
        './platform/operator/operator-command',
      ).runOperatorCommand;
      runOperatorCommand.mockReset().mockResolvedValue(opts.outcome ?? 0);
      // require, not import(): the dynamic import of this ESM-enabled Jest run does not go
      // through ts-jest's CJS output (as in main.spec.ts).
      jest.requireActual('./identity-admin');
    });
    for (let i = 0; i < 5; i += 1) await settle();
  } finally {
    process.argv = savedArgv;
    process.env = savedEnv;
  }
  return { exit, stderr, createContext, runOperatorCommand, close };
}

afterEach(() => jest.restoreAllMocks());

describe.each(TEST_MARKETS)('identity-admin entry for market %s', (market) => {
  it('refuses a usage error before building the application', async () => {
    const { exit, stderr, createContext } = await run(['first-admin', '--market', market]);
    expect(createContext).not.toHaveBeenCalled();
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('usage: identity-admin'));
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('refuses an unknown command', async () => {
    const { exit, createContext } = await run(['drop-everything', '--market', market]);
    expect(createContext).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('runs first-admin through the operator runner and exits with its code', async () => {
    const argv = ['first-admin', '--market', market, '--email', 'owner@example.test'];
    const { exit, runOperatorCommand, close } = await run(argv, { outcome: 2 });
    expect(runOperatorCommand).toHaveBeenCalledTimes(1);
    const [, commands, passedArgv, operator] = runOperatorCommand.mock.calls[0] as readonly [
      unknown,
      readonly { name: string }[],
      readonly string[],
      unknown,
    ];
    expect(commands.map((command) => command.name)).toEqual([
      'first-admin',
      'reset-admin-second-factor',
    ]);
    expect(passedArgv).toEqual(argv);
    expect(operator).toEqual({
      osUser: expect.any(String) as unknown,
      host: expect.any(String) as unknown,
    });
    expect(close).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(2);
  });

  it('refuses when the database self-check fails, without running the command', async () => {
    const argv = ['first-admin', '--market', market, '--email', 'owner@example.test'];
    const { exit, runOperatorCommand, close } = await run(argv, { accepted: false });
    expect(runOperatorCommand).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe('operatorIdentity', () => {
  const local = { osUser: 'node', host: 'c0ffee' };

  it('answers the container values when nothing is claimed', () => {
    expect(operatorIdentity({}, local)).toEqual(local);
  });

  it('puts the claimed user and host in front of the container values', () => {
    expect(
      operatorIdentity({ OPERATOR_OS_USER: 'kazem', OPERATOR_HOST: 'drive-vm-1' }, local),
    ).toEqual({
      osUser: 'kazem (claimed; container node)',
      host: 'drive-vm-1 (claimed; container c0ffee)',
    });
  });

  it('drops a claim with characters outside the allowed set', () => {
    expect(operatorIdentity({ OPERATOR_OS_USER: 'x"}\n{', OPERATOR_HOST: ' ' }, local)).toEqual(
      local,
    );
  });
});
