import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { pino } from 'pino';
import ts from 'typescript';
import { LOG_REDACTION, PERSONAL_DATA_KEYS, REDACTED } from './log-redaction';
import { LOG_FORMATTERS, LOG_HOOKS, LOG_SERIALIZERS } from './log-serializers';

const SOURCE_ROOT = path.resolve(__dirname, '../..');
const LOG_METHODS = /^(log|warn|error|info|debug|fatal|verbose|trace)$/;
const PERSONAL = new Set<string>(PERSONAL_DATA_KEYS.map((key) => key.toLowerCase()));
/**
 * As a value, a bare `name` is a job's, an error's or a class's name far more often than a
 * person's, so a value named `name` is left to review; as a key it is still refused.
 */
const PERSONAL_VALUES = new Set([...PERSONAL].filter((key) => key !== 'name'));

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) return entry === 'generated' ? [] : sourceFiles(full);
    return full.endsWith('.ts') && !full.endsWith('.spec.ts') ? [full] : [];
  });
}

interface Finding {
  readonly at: string;
  readonly what: string;
}

/** Every key, shorthand and identifier a log call's arguments name, nested objects included. */
function personalDataIn(file: string, text = readFileSync(file, 'utf8')): Finding[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const findings: Finding[] = [];
  const at = (node: ts.Node) =>
    `${path.relative(SOURCE_ROOT, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const check = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        const name = property.name?.getText(source).replace(/['"]/g, '');
        if (name !== undefined && PERSONAL.has(name.toLowerCase())) {
          findings.push({ at: at(property), what: `key ${name}` });
        }
      }
    } else if (
      ts.isIdentifier(node) &&
      PERSONAL_VALUES.has(node.text.toLowerCase()) &&
      // A key was reported above; a property read (`account.email`) is a value.
      !(
        (ts.isPropertyAssignment(node.parent) || ts.isShorthandPropertyAssignment(node.parent)) &&
        node.parent.name === node
      )
    ) {
      findings.push({ at: at(node), what: `value ${node.text}` });
    }
    ts.forEachChild(node, check);
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      LOG_METHODS.test(node.expression.name.text) &&
      /logger/i.test(node.expression.expression.getText(source))
    ) {
      node.arguments.forEach(check);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

describe('log lines carry no personal data (handoff 58 item 4)', () => {
  const files = sourceFiles(SOURCE_ROOT);

  it('reads the whole source', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(
      files.some((file) => file.endsWith(path.join('platform', 'logging', 'logging.module.ts'))),
    ).toBe(true);
  });

  it('no log call names a personal-data key or value, in any module', () => {
    expect(files.flatMap((file) => personalDataIn(file))).toEqual([]);
  });

  it('finds such a key or value in a call, nested or shorthand', () => {
    const probe = path.join(SOURCE_ROOT, 'probe.ts');
    const text = [
      'logger.log({ msg: "x", recipient: { phone } });',
      'this.logger.warn({ msg: "y", deliveryId, email: account.email });',
      'this.#logger.error(`failed for ${address}`);',
      'other.log({ phone });',
    ].join('\n');

    expect(personalDataIn(probe, text).map((finding) => finding.what)).toEqual([
      'key phone',
      'key email',
      'value email',
      'value address',
    ]);
  });
});

describe('LOG_REDACTION', () => {
  function capture() {
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
        callback();
      },
    });
    const logger = pino(
      {
        serializers: LOG_SERIALIZERS,
        hooks: LOG_HOOKS,
        formatters: LOG_FORMATTERS,
        redact: LOG_REDACTION,
      },
      stream,
    );
    return { logger, lines };
  }

  it('censors a personal-data key at the top level and one level down', () => {
    const { logger, lines } = capture();
    const secret = 'Jane Citizen 0400 000 000';

    logger.info({
      msg: 'probe',
      deliveryId: 'd-1',
      phone: secret,
      recipient: { name: secret, address: secret, point: { lat: -27.47, lng: 153.02 } },
    });

    expect(lines[0]).toMatchObject({
      msg: 'probe',
      deliveryId: 'd-1',
      phone: REDACTED,
      recipient: { name: REDACTED, address: REDACTED, point: REDACTED },
    });
    expect(JSON.stringify(lines)).not.toContain(secret);
    expect(JSON.stringify(lines)).not.toContain('153.02');
  });

  it('keeps ids, codes and counts', () => {
    const { logger, lines } = capture();

    logger.info({ msg: 'probe', marketId: 'AU', count: 3, job: 'fleet.watch-stuck-jobs' });

    expect(lines[0]).toMatchObject({ marketId: 'AU', count: 3, job: 'fleet.watch-stuck-jobs' });
  });
});
