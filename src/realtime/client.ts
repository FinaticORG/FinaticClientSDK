/**
 * Realtime WebSocket client: one shared socket per Finatic client instance.
 *
 * The client itself is shared with the other TypeScript SDK (src/core/realtime/client.ts); this adapter
 * binds the event types and passes what is specific to the browser SDK: how a failed ticket request exposes
 * its HTTP status (`FinaticError` / axios) and the no-WebSocket message. Uses only the global `WebSocket`
 * (or an injected constructor) and timers, so it runs in browsers and React Native.
 */

import axios from 'axios';

import { RealtimeClientCore } from '../core/realtime/client';
import { FinaticError } from '../utils/error-handling';
import type {
  RealtimeClientOptions,
  RealtimeEvent,
  RealtimeEventType,
  RealtimeHandler,
  RealtimeSubscribeOptions,
  RealtimeSubscription,
} from './types';

export {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  MAX_MISSED_PONGS,
  PING_INTERVAL_MS,
} from '../core/realtime/client';

/** HTTP status behind a failed ticket request (`FinaticError` or axios error). */
function ticketFailureStatus(error: unknown): number | undefined {
  return error instanceof FinaticError
    ? error.status
    : axios.isAxiosError(error)
      ? error.response?.status
      : undefined;
}

/** See the file comment. Get one with `finatic.realtime()`. */
export class RealtimeClient extends RealtimeClientCore<RealtimeEvent, RealtimeEventType> {
  constructor(options: RealtimeClientOptions) {
    super(options, {
      ticketFailureStatus,
      noWebSocketMessage: 'No WebSocket implementation available',
    });
  }

  /**
   * Subscribe to events for the signed-in end user. `events` and `accounts`
   * are optional filters (omitted = all). Opens the socket if it is not open.
   */
  override subscribe(
    options: RealtimeSubscribeOptions,
    handler: RealtimeHandler
  ): RealtimeSubscription {
    return super.subscribe(options, handler);
  }
}
