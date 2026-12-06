// Prints the PostgreSQL SCRAM-SHA-256 verifier of a password read from standard input, so the
// production bootstrap can set role passwords without the plaintext ever reaching the server,
// its logs or a command line (Hassan M1, package 52). Same format as libpq's
// PQencryptPasswordConn: SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>.
//
//   printf %s "$password" | node deploy/scripts/scram-verifier.mjs
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

const ITERATIONS = 4096;

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const password = Buffer.concat(chunks)
  .toString('utf8')
  .replace(/\r?\n$/, '');
if (password.length < 24) {
  process.stderr.write('scram-verifier: the password on standard input is shorter than 24\n');
  process.exit(1);
}

const salt = randomBytes(16);
const salted = pbkdf2Sync(password.normalize('NFKC'), salt, ITERATIONS, 32, 'sha256');
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
const storedKey = createHash('sha256').update(hmac(salted, 'Client Key')).digest();
const serverKey = hmac(salted, 'Server Key');

process.stdout.write(
  `SCRAM-SHA-256$${ITERATIONS}:${salt.toString('base64')}$` +
    `${storedKey.toString('base64')}:${serverKey.toString('base64')}\n`,
);
