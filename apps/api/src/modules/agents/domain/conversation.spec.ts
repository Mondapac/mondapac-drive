import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { acknowledgeFlag, parseText, raiseFlag, resolveFlag, type Thread } from './conversation';
import { AgentsDomainError } from './errors';

const NOW = Temporal.Instant.from('2031-03-10T00:00:00Z');
const refusal = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof AgentsDomainError) return error.code;
    throw error;
  }
  throw new Error('expected a refusal');
};

describe('conversation text', () => {
  it('keeps plain text trimmed, line breaks included, within its bounds', () => {
    expect(parseText('  hello\r\nthere\t! ', 20, 'body')).toBe('hello\nthere\t!');
    expect(parseText('سلام', 4, 'body')).toBe('سلام');
    expect(parseText('ok 👍', 20, 'body')).toBe('ok 👍');
    for (const value of [
      '',
      '   ',
      'x'.repeat(21),
      'bell\u0007',
      'nul\u0000',
      'c1\u0085',
      'rtl\u202Eevil',
      'zero\u200Bwidth',
      'lone\uD800',
      42,
      null,
    ]) {
      expect(refusal(() => parseText(value, 20, 'body'))).toBe('validation.failed');
    }
  });
});

describe('issue flags', () => {
  const thread: Thread = {
    id: 'thread-1' as Id<'Thread'>,
    agentId: 'agent-1' as Id<'Agent'>,
    courierId: null,
    subject: 'Payout',
    startedBy: 'agent',
    startedByAccountId: 'account-1',
    createdAt: NOW,
    lastMessageAt: NOW,
    unreadByAdmin: 0,
    unreadByAgent: 0,
    openFlags: 0,
  };
  const flag = raiseFlag({
    id: 'flag-1' as Id<'Flag'>,
    thread,
    title: 'Missing commission',
    by: 'agent',
    byAccountId: 'account-1',
    now: NOW,
  });

  it('is raised open on its thread for its agent', () => {
    expect(flag).toEqual(
      expect.objectContaining({ status: 'open', threadId: 'thread-1', agentId: 'agent-1' }),
    );
  });

  it('is acknowledged only while open, keeping an assignee already named', () => {
    const later = NOW.add({ minutes: 5 });
    const taken = acknowledgeFlag(flag, 'admin-1', later);
    expect(taken).toEqual(
      expect.objectContaining({ status: 'acknowledged', assigneeAccountId: 'admin-1', version: 2 }),
    );
    expect(refusal(() => acknowledgeFlag(taken, null, later))).toBe('agents.flag-state');
  });

  it('is resolved once, from open or acknowledged', () => {
    const resolved = resolveFlag(flag, 'Fixed', NOW);
    expect(resolved).toEqual(
      expect.objectContaining({ status: 'resolved', resolvedAt: NOW, resolutionNote: 'Fixed' }),
    );
    expect(resolveFlag(acknowledgeFlag(flag, null, NOW), null, NOW).status).toBe('resolved');
    expect(refusal(() => resolveFlag(resolved, null, NOW))).toBe('agents.flag-state');
    expect(refusal(() => acknowledgeFlag(resolved, null, NOW))).toBe('agents.flag-state');
  });
});
