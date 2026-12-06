// Starts the built API and worker (apps/api/dist/main) as two processes, as the one-VM stack runs
// them, with the edge setting that lets one machine play many clients: 127.0.0.1 is the edge, and
// each simulated phone sends its own address in the edge header. Refuses to start unless the
// database and Redis are local and the database name ends in _dev or _test (the dev seed's guard).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pause } from './http.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const API_DIST = path.join(ROOT, 'apps/api/dist');
export const requireApi = createRequire(path.join(API_DIST, 'main.js'));

export const EDGE_ENV = {
  EDGE_CIDRS: '127.0.0.1/32,::1/128',
  EDGE_CLIENT_ADDRESS_HEADER: 'x-drive-edge-client',
};

/** The dev seed's own refusal (NODE_ENV, database name, local hosts); null when allowed. */
export function localRefusal(env = process.env) {
  const { devSeedRefusal } = requireApi('./dev-seed/guard.js');
  return devSeedRefusal(env);
}

function child(role, env, logs) {
  const proc = spawn(process.execPath, [path.join(API_DIST, 'main.js')], {
    cwd: ROOT,
    env: { ...process.env, ...env, APP_ROLE: role },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = [];
  for (const stream of [proc.stdout, proc.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      for (const line of chunk.split('\n')) if (line) lines.push(line);
      if (lines.length > 20_000) lines.splice(0, lines.length - 20_000);
      if (logs) process.stderr.write(chunk.replace(/^/gm, `[${role}] `));
    });
  }
  return { proc, lines };
}

/**
 * @param {{ port?: number, env?: Record<string,string>, logs?: boolean, workers?: number }} [options]
 */
export async function startStack(options = {}) {
  const port = options.port ?? 3190;
  // The worker refuses a LOG_LEVEL above info (its heartbeat is an info line).
  const env = { ...EDGE_ENV, ...options.env, LOG_LEVEL: 'info', PORT: String(port) };
  const api = child('api', env, options.logs);
  const workers = Array.from({ length: options.workers ?? 1 }, () =>
    child('worker', env, options.logs),
  );
  const baseUrl = `http://127.0.0.1:${port}`;
  const stop = async () => {
    for (const { proc } of [api, ...workers]) proc.kill('SIGTERM');
    await pause(500);
  };
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const dead = [api, ...workers].find(({ proc }) => proc.exitCode !== null);
    if (dead !== undefined) {
      await stop();
      throw new Error(`a process exited: ${dead.lines.slice(-5).join('\n')}`);
    }
    try {
      const ready = await fetch(`${baseUrl}/health/ready`);
      if (ready.ok) break;
    } catch {
      // not listening yet
    }
    await pause(500);
    if (attempt === 119) {
      await stop();
      throw new Error('the api did not become ready');
    }
  }
  return { baseUrl, api, workers, stop };
}
