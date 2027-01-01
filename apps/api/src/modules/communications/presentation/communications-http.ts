import { HttpException } from '@nestjs/common';
import type { Result, Temporal } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { z, ZodError } from 'zod';
import type { CommunicationsFailure, ReportView } from '../application/use-cases/admin.use-case';
import type * as Wire from '../contracts/http';
import { statusAt, type Call } from '../domain/call';
import type { Message, Relay } from '../domain/chat';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.unauthenticated': 401,
  'access.denied': 403,
  'communications.webhook-signature-invalid': 403,
  'communications.delivery-not-found': 404,
  'communications.link-unavailable': 404,
  'communications.message-not-found': 404,
  'communications.report-not-found': 404,
  'communications.relay-not-found': 404,
  'communications.chat-closed': 409,
  'request.throttled': 429,
  'access.unavailable': 503,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** The value, or the refusal as its status and code; a 429 carries `Retry-After`. */
export function answer<T>(result: Result<T, CommunicationsFailure>, response?: Response): T {
  if (result.ok) return result.value;
  const { code, retryAfterSeconds } = result.error;
  if (retryAfterSeconds !== undefined) {
    response?.setHeader('Retry-After', String(retryAfterSeconds));
  }
  throw fail(
    STATUS[code] ?? 422,
    code,
    retryAfterSeconds === undefined ? undefined : { retryAfterSeconds },
  );
}

/** Parses a body or query with zod; a refusal names the fields and issues, never the values. */
export function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  try {
    return schema.parse(value ?? {});
  } catch (error) {
    if (error instanceof ZodError) {
      throw fail(400, 'validation.failed', {
        fields: error.issues
          .slice(0, 10)
          .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    throw error;
  }
}

const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

/** The reader's language: `lang`, else the first tag of `Accept-Language`. */
export function languageOf(lang: unknown, header?: string): string | undefined {
  const tag = typeof lang === 'string' ? lang : header?.split(',')[0]?.split(';')[0]?.trim();
  return tag !== undefined && LANGUAGE.test(tag) ? tag : undefined;
}

export const viewQuery = z.strictObject({ lang: z.string().max(35).optional() });
export const listQuery = z.strictObject({
  status: z.string().max(16).optional(),
  after: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
// The shape only; the use cases check the values against the Market's limits.
export const courierPostBody = z.strictObject({
  channel: z.string().max(20).optional(),
  body: z.string().max(4000).optional(),
  quickReply: z.number().int().min(0).max(100).optional(),
});
export const recipientPostBody = courierPostBody.omit({ channel: true });
export const dispatchPostBody = z.strictObject({ body: z.string().max(4000) });
export const reportBody = z.strictObject({ reason: z.string().max(1000) });
export const noteBody = z.strictObject({ note: z.string().max(2000).optional() });
export const emptyBody = z.strictObject({});

export function messageWire(message: Message, reader?: 'courier' | 'recipient'): Wire.ChatMessage {
  return {
    id: message.id,
    channel: message.channel,
    author: message.author,
    body: message.body,
    quickReply: message.quickReply,
    filtered: message.filtered,
    via: message.via,
    createdAt: message.createdAt.toString(),
    ...(reader === undefined ? {} : { mine: message.author === reader }),
  };
}

export const quickReplyWire = (list: readonly string[]): Wire.QuickReply[] =>
  list.map((text, index) => ({ index, text }));

export function relayWire(relay: Relay): Wire.RelayRequest {
  return {
    id: relay.id,
    deliveryId: relay.deliveryId,
    reason: relay.reason,
    status: relay.status,
    createdAt: relay.createdAt.toString(),
    closedAt: relay.closedAt?.toString() ?? null,
    note: relay.note,
  };
}

export function callWire(call: Call, now: Temporal.Instant): Wire.CallLogEntry {
  return {
    id: call.id,
    direction: call.direction,
    status: statusAt(call, now),
    requestedAt: call.requestedAt.toString(),
    endedAt: call.endedAt?.toString() ?? null,
    durationSeconds: call.durationSeconds,
  };
}

export function reportWire({ report, message }: ReportView): Wire.MessageReport {
  return {
    id: report.id,
    deliveryId: report.deliveryId,
    messageId: report.messageId,
    channel: message?.channel ?? 'recipient',
    reportedBy: report.reportedBy,
    reason: report.reason,
    body: message?.body ?? '',
    author: message?.author ?? 'system',
    status: report.status,
    createdAt: report.createdAt.toString(),
    resolvedAt: report.resolvedAt?.toString() ?? null,
    note: report.note,
  };
}
