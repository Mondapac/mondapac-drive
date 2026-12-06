import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { answerDocumentPost } from './document-post.ts';

const at = (path: string): URL => new URL(path, 'http://internal:3002');
const panel = (): string => 'https://admin.example.com';

describe('a write sent to a page (issue #70)', () => {
  it('sends a no-JavaScript sign-in POST back to the page as a GET', () => {
    const response = answerDocumentPost('POST', at('/sign-in?notice=session-ended'), panel);
    expect(response?.status).toBe(303);
    expect(response?.headers.get('location')).toBe(
      'https://admin.example.com/sign-in?notice=session-ended',
    );
    expect(response?.headers.get('cache-control')).toBe('private, no-store');
  });

  it('answers every write method on a page, the agent portal included', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
      expect(answerDocumentPost(method, at('/agent/sign-in'), panel)?.status).toBe(303);
    }
  });

  it('answers 404 on a host that is not a panel host', () => {
    expect(answerDocumentPost('POST', at('/sign-in'), () => undefined)?.status).toBe(404);
  });

  it('lets reads through', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(answerDocumentPost(method, at('/sign-in'), panel)).toBeNull();
    }
  });

  it('lets the BFF relay take its writes', () => {
    expect(answerDocumentPost('POST', at('/api/identity/admin/session'), panel)).toBeNull();
    expect(answerDocumentPost('POST', at('/api'), panel)).toBeNull();
    expect(answerDocumentPost('POST', at('/apix'), panel)?.status).toBe(303);
  });
});

// Every form in the panel names its method, so a submit before hydration never becomes a GET
// that carries the fields in the URL. Only a search form may say method="get".
describe('panel forms', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : files(path);
      return path.endsWith('.tsx') ? [path] : [];
    });
  const forms = [...files(join(root, 'src')), ...files(join(root, 'app'))].flatMap((path) =>
    [...readFileSync(path, 'utf8').matchAll(/<form\b((?:[^>]|=>)*)>/g)].map((match) => ({
      path,
      attributes: match[1] ?? '',
    })),
  );

  it('finds the auth forms', () => {
    expect(forms.filter((form) => form.path.includes('/auth/')).length).toBeGreaterThanOrEqual(6);
  });

  it('all say method="post", or method="get" for a search', () => {
    const missing = forms.filter((form) => !/method="(post|get)"/.test(form.attributes));
    expect(missing.map((form) => form.path)).toEqual([]);
    const gets = forms.filter((form) => form.attributes.includes('method="get"'));
    for (const form of gets) expect(form.attributes).not.toMatch(/password|code/);
  });
});
