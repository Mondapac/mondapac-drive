// Prints the dev seed admin's current authenticator (TOTP) code, so a local panel sign-in needs no
// authenticator app. Reads the secret `pnpm dev:seed` wrote to .dev/seed/<MARKET>.json.
//
//   pnpm dev:totp [--market AU] [--watch] [--copy] [--file <seed json>]
//
// --watch prints a new code every 30 s until Ctrl+C; --copy puts each code on the clipboard
// (Windows `clip`, macOS `pbcopy`, Linux `wl-copy`/`xclip`). On Windows, double-click totp.cmd in
// the repository root (it runs --watch --copy). Development only: it refuses when NODE_ENV is
// production, never ships in an image (.dockerignore) and only reads the git-ignored seed file.
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const STEP_MS = 30_000;

/** RFC 6238 code of a base32 secret at a time (30 s steps, 6 digits, SHA-1). */
export function totp(secret, now = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.replace(/[\s=]+/g, '').toUpperCase()) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error('The TOTP secret is not base32');
    bits += value.toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / STEP_MS)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0xf;
  const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}

/** Whole seconds until the code at `now` expires (1..30). */
export function secondsLeft(now = Date.now()) {
  return Math.ceil((STEP_MS - (now % STEP_MS)) / 1000);
}

/** Parses the command line; a market code must be two to three capital letters. */
export function parseArgs(argv) {
  const options = { market: 'AU', watch: false, copy: false, file: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--watch') options.watch = true;
    else if (arg === '--copy') options.copy = true;
    else if (arg === '--market') options.market = String(argv[++i] ?? '').toUpperCase();
    else if (arg === '--file') options.file = argv[++i];
    else
      throw new Error(`Unknown option ${arg}. Use --market <M>, --watch, --copy, --file <path>.`);
  }
  if (!/^[A-Z]{2,3}$/.test(options.market)) throw new Error('--market needs a code such as AU');
  return options;
}

/** The admin part of a seed file, checked enough to give a clear error. */
export function readAdmin(file) {
  if (!existsSync(file)) {
    throw new Error(
      `${file} is missing. Seed first: run-local.cmd, or pnpm dev:seed --market <M>.`,
    );
  }
  const admin = JSON.parse(readFileSync(file, 'utf8')).admin;
  if (!admin?.totpSecret) throw new Error(`${file} has no admin.totpSecret`);
  return admin;
}

function copy(text) {
  const tools =
    process.platform === 'win32'
      ? [['clip', []]]
      : process.platform === 'darwin'
        ? [['pbcopy', []]]
        : [
            ['wl-copy', []],
            ['xclip', ['-selection', 'clipboard']],
          ];
  return tools.some(([command, args]) => spawnSync(command, args, { input: text }).status === 0);
}

function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('dev:totp is for local development only (NODE_ENV is production).');
    process.exit(2);
  }
  const options = parseArgs(process.argv.slice(2));
  const file = path.resolve(options.file ?? path.join(root, '.dev/seed', `${options.market}.json`));
  const admin = readAdmin(file);

  const where = file.startsWith(root + path.sep) ? path.relative(root, file) : file;
  console.log(`Market ${options.market}, from ${where}`);
  console.log(`  Email:    ${admin.email}`);
  console.log(`  Password: ${admin.password}`);
  let shown;
  const show = () => {
    const now = Date.now();
    const code = totp(admin.totpSecret, now);
    if (code === shown) return;
    shown = code;
    const copied = options.copy && copy(code) ? '  (copied)' : '';
    console.log(`  Code:     ${code}  valid ${secondsLeft(now)} s more${copied}`);
  };
  show();
  if (!options.watch) return;
  console.log('  A new code appears every 30 s. Ctrl+C to stop.');
  setInterval(show, 1000);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
