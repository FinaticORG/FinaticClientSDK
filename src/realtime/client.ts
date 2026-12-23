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
import { MarketDataChannelManager } from './market-data';
import type {
  MarketDataHandler,
  MarketDataRefreshResult,
  MarketDataSubscribeOptions,
  MarketDataSubscription,
} from './market-data-types';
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
  private readonly marketData: MarketDataChannelManager;

  constructor(options: RealtimeClientOptions) {
    super(options, {
      ticketFailureStatus,
      noWebSocketMessage: 'No WebSocket implementation available',
    });
    this.marketData = new MarketDataChannelManager({
      getRefreshTicket: options.getMarketDataRefreshTicket,
      isReady: () => this.isReady(),
      send: (message) => this.sendFrame(message),
      ensureConnected: () => this.ensureConnected(),
      releaseIfIdle: () => this.releaseIfIdle(),
      emitError: (error) => this.emitError(error),
    });
  }

  /**
   * Stream quotes, trades and one-minute bars for the signed-in end user, on the same socket as events.
   * Market data has no replay: after a reconnect the SDK subscribes again and you get fresh snapshots.
   */
  subscribeMarketData(
    options: MarketDataSubscribeOptions,
    onFrame: MarketDataHandler
  ): MarketDataSubscription {
    return this.marketData.subscribe(options, onFrame);
  }

  /**
   * Renew market data entitlements now and re-check unavailable instruments: use it after a `pending`
   * answer (wait `details.retryAfter` first) or after the user connects a broker. The SDK already renews
   * before they expire.
   */
  refreshMarketData(): Promise<MarketDataRefreshResult> {
    return this.marketData.refresh();
  }

  protected override hasExtraDemand(): boolean {
    return this.marketData.active;
  }

  protected override onReadyFrame(frame: Record<string, unknown>): void {
    this.marketData.handleReady(frame);
  }

  protected override onOtherFrame(frame: Record<string, unknown>): void {
    this.marketData.handleFrame(frame);
  }

  protected override onErrorFrame(frame: Record<string, unknown>): string | undefined {
    return this.marketData.handleError(frame);
  }

  protected override onDisconnect(): void {
    this.marketData.handleDisconnect();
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
