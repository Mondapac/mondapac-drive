import { Controller, Get, Header, type MessageEvent, Param, Sse, SseSignal } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac-drive/shared-kernel';
import {
  concatMap,
  EMPTY,
  finalize,
  from,
  map,
  take,
  takeWhile,
  timer,
  type Observable,
} from 'rxjs';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import {
  ViewTrackingLink,
  type TrackingPageView,
} from '../application/use-cases/view-tracking-link.use-case';
import { isFinalPhase } from '../domain/tracking-link';
import { answer, fail } from './tracking-http';
import { StreamLimits } from './stream-limits';
import { TOKEN_PARAM } from './tracking.schemas';

/** A live channel closes after this long; the browser's EventSource reconnects by itself. */
const STREAM_MAX_SECONDS = 30 * 60;

function present(view: TrackingPageView) {
  if (view.courier === undefined) return view;
  return { ...view, courier: { ...view.courier, recordedAt: view.courier.recordedAt.toString() } };
}

/** The stream goes on while the delivery runs; a refusal or an outcome is its last event. */
const goesOn = (result: Result<TrackingPageView, { readonly code: string }>): boolean =>
  result.ok && !isFinalPhase(result.value.phase);

/**
 * The one code a stream ends with, whatever the refusal: a stream of an unknown link and of an
 * expired one read alike, so the public page relaying it is no token oracle (Hassan L1, 54).
 */
const STREAM_ENDED = 'tracking.link-unavailable';

function eventOf(result: Result<TrackingPageView, { readonly code: string }>): MessageEvent {
  return result.ok
    ? { type: 'view', data: present(result.value) }
    : { type: 'end', data: { code: STREAM_ENDED } };
}

/**
 * The customer's tracking page (apps/track, package 54). No login: the unguessable token is the
 * credential. It shows the phase and the order reference; from assignment the courier's first
 * name and vehicle; from pickup until drop-off the ETA and the courier's rounded position; once
 * the delivery has ended, its outcome only. An unknown or expired link answers a code and
 * nothing else. Read-only. Scoped to the request's Market (`x-market-id`, set by the tier in
 * front of the API) and its default rate limit, per client address (the track app signs it).
 */
@ApiTags('tracking')
// Anonymous: no @ReadsSession, so no credential is read and a bearer header is refused. The
// population is the merchant's (its recipients follow the link); a GET has no origin check.
@RoutePopulation('merchant')
@Controller('tracking')
export class TrackingLinkController {
  readonly #streams = new StreamLimits();

  constructor(private readonly viewLink: ViewTrackingLink) {}

  @Get('links/:token')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @ApiOperation({ summary: 'What a customer tracking link shows now' })
  async view(@Call() context: CallContext, @Param('token') token: string) {
    if (!TOKEN_PARAM.test(token)) throw fail(404, 'tracking.link-not-found');
    return present(answer(await this.viewLink.execute(context, { token })));
  }

  @Sse('links/:token/stream')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @ApiOperation({
    summary: 'Server-sent events of a tracking link',
    description:
      'A `view` event every few seconds (Market setting) while the delivery runs. The view ' +
      'of an ended delivery (phase delivered, not_delivered or cancelled) is the last event; ' +
      'when the link expires or is unknown, one `end` event with the code ' +
      '`tracking.link-unavailable`. Then the stream closes. At most ' +
      'three streams of one link are open at once (429 `tracking.too-many-streams`).',
  })
  stream(
    @Call() context: CallContext,
    @Param('token') token: string,
    @SseSignal() signal: AbortSignal,
  ): Observable<MessageEvent> {
    if (!TOKEN_PARAM.test(token)) throw fail(404, 'tracking.link-not-found');
    const release = this.#streams.acquire(token);
    if (release === undefined) {
      throw fail(429, 'tracking.too-many-streams', { retryAfterSeconds: 60 });
    }
    // The slot goes back when the request closes, however it closes, as on the dispatcher map
    // (handoff 26), and not only when Nest unsubscribes.
    signal.addEventListener('abort', release, { once: true });
    if (signal.aborted) {
      release();
      return EMPTY;
    }
    const everyMs = this.viewLink.refreshIntervalSeconds(context.market) * 1000;
    return timer(0, everyMs).pipe(
      take(Math.ceil((STREAM_MAX_SECONDS * 1000) / everyMs)),
      concatMap(() => from(this.viewLink.execute(context, { token }))),
      takeWhile(goesOn, true),
      map(eventOf),
      // Runs on completion and when the client disconnects (Nest unsubscribes on close).
      finalize(release),
    );
  }
}
