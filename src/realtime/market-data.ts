/**
 * Market data subscriptions on the realtime socket: subscribe / md_add / md_remove, entitlement refresh
 * (md_refresh) and re-subscribe after a reconnect (market data has no replay or resume).
 */

import { RealtimeError, type RealtimeTicket } from '../core/realtime/types';
import type {
  MarketDataFrame,
  MarketDataHandler,
  MarketDataInstrument,
  MarketDataRefreshResult,
  MarketDataSubscribeOptions,
  MarketDataSubscription,
} from './market-data-types';

/** Server limit on instruments per message. */
const MAX_INSTRUMENTS_PER_MESSAGE = 50;
/** Keeps a message under the server's 4 KB, with room for the envelope. */
const MAX_INSTRUMENT_BYTES_PER_MESSAGE = 3_600;
/** Refresh this long before the entitlements expire. */
export const MD_REFRESH_LEAD_MS = 60_000;
/** Entitlements last 15 minutes; a client clock running behind must not push the refresh past that. */
export const MD_REFRESH_MAX_DELAY_MS = 14 * 60_000;
/** Floor between a successful refresh and the next one (a client clock running ahead). */
const MD_REFRESH_MIN_DELAY_MS = 60_000;
export const MD_REFRESH_RETRY_MS = 30_000;

/** What the market data layer needs from the realtime client that owns the socket. */
export interface MarketDataHost {
  getRefreshTicket?: (() => Promise<Pick<RealtimeTicket, 'ticket'>>) | undefined;
  isReady(): boolean;
  send(message: Record<string, unknown>): void;
  ensureConnected(): void;
  releaseIfIdle(): boolean;
  emitError(error: RealtimeError): void;
}

interface Subscription {
  id: string;
  options: MarketDataSubscribeOptions;
  handler: MarketDataHandler;
  /** Every instrument the app wants, by key: what a reconnect subscribes again. */
  wanted: Map<string, MarketDataInstrument>;
  /** `idle`: not on the server. `pending`: `subscribe` sent, no answer yet. */
  phase: 'idle' | 'pending' | 'active';
  /** Instruments waiting for the `subscribe` answer before they go as `md_add`. */
  queued: MarketDataInstrument[];
}

type Request =
  | { kind: 'subscribe' | 'change'; subscriptionId: string }
  | {
      kind: 'refresh';
      resolve: (result: MarketDataRefreshResult) => void;
      reject: (error: RealtimeError) => void;
    };

/** `BTC/USD`, `BTC-USD` and `BTCUSD` name one instrument on the server. */
const symbolKey = (symbol: string, assetType: string): string =>
  `s:${assetType}:${symbol.toUpperCase().replace(/[-/_]/g, '')}`;

const instrumentKey = (instrument: MarketDataInstrument): string =>
  instrument.instrumentId !== undefined
    ? `id:${instrument.instrumentId}`
    : symbolKey(instrument.symbol, instrument.assetType);

function chunk(instruments: MarketDataInstrument[]): MarketDataInstrument[][] {
  const chunks: MarketDataInstrument[][] = [];
  let current: MarketDataInstrument[] = [];
  let bytes = 0;
  for (const instrument of instruments) {
    const size = JSON.stringify(instrument).length + 1;
    if (
      current.length === MAX_INSTRUMENTS_PER_MESSAGE ||
      (current.length > 0 && bytes + size > MAX_INSTRUMENT_BYTES_PER_MESSAGE)
    ) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(instrument);
    bytes += size;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

export class MarketDataChannelManager {
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly requests = new Map<string, Request>();
  /** instrumentId -> symbol key, learned from answers, so either form removes the other. */
  private readonly aliases = new Map<string, string>();
  private nextSubscriptionId = 1;
  private nextRequestId = 1;
  private expiresAt: number | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshing: Promise<MarketDataRefreshResult> | null = null;
  /** Bumped on every disconnect: a refresh ticket fetched for an older socket is not sent. */
  private connectionEpoch = 0;

  constructor(private readonly host: MarketDataHost) {}

  get active(): boolean {
    return this.subscriptions.size > 0;
  }

  subscribe(
    options: MarketDataSubscribeOptions,
    handler: MarketDataHandler
  ): MarketDataSubscription {
    const id = `md${this.nextSubscriptionId++}`;
    const subscription: Subscription = {
      id,
      options,
      handler,
      wanted: new Map(options.instruments.map((item) => [instrumentKey(item), item])),
      phase: 'idle',
      queued: [],
    };
    this.subscriptions.set(id, subscription);
    if (this.host.isReady()) {
      this.register(subscription);
      if (!this.refreshTimer) {
        this.scheduleFromExpiry(0);
      }
    } else {
      this.host.ensureConnected();
    }
    return {
      id,
      add: (instruments) => this.add(id, instruments),
      remove: (instruments) => this.remove(id, instruments),
      unsubscribe: () => this.unsubscribe(id),
    };
  }

  refresh(): Promise<MarketDataRefreshResult> {
    this.refreshing ??= this.sendRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private add(id: string, instruments: MarketDataInstrument[]): void {
    const subscription = this.subscriptions.get(id);
    if (!subscription) {
      return;
    }
    instruments.forEach((item) => subscription.wanted.set(instrumentKey(item), item));
    if (!this.host.isReady()) {
      return;
    }
    if (subscription.phase === 'idle') {
      this.register(subscription);
    } else if (subscription.phase === 'pending') {
      subscription.queued.push(...instruments);
    } else {
      this.change(subscription, 'md_add', instruments);
    }
  }

  private remove(id: string, instruments: MarketDataInstrument[]): void {
    const subscription = this.subscriptions.get(id);
    if (!subscription) {
      return;
    }
    const keys = new Set<string>();
    for (const item of instruments) {
      const key = instrumentKey(item);
      keys.add(key);
      const alias = this.aliases.get(key);
      if (alias) {
        keys.add(alias);
      }
      this.aliases.forEach((target, source) => {
        if (target === key) {
          keys.add(source);
        }
      });
    }
    keys.forEach((key) => subscription.wanted.delete(key));
    subscription.queued = subscription.queued.filter((item) => !keys.has(instrumentKey(item)));
    if (this.host.isReady() && subscription.phase !== 'idle') {
      this.change(subscription, 'md_remove', instruments);
    }
  }

  private unsubscribe(id: string): void {
    const subscription = this.subscriptions.get(id);
    if (!subscription) {
      return;
    }
    this.subscriptions.delete(id);
    if (!this.active) {
      this.stopRefreshTimer();
    }
    if (!this.host.releaseIfIdle() && this.host.isReady() && subscription.phase !== 'idle') {
      this.host.send({ type: 'unsubscribe', subscriptionId: id });
    }
  }

  private request(request: Request): string {
    const requestId = `md-r${this.nextRequestId++}`;
    this.requests.set(requestId, request);
    return requestId;
  }

  /** Send `subscribe` with the first chunk; the rest follows once the server has accepted it. */
  private register(subscription: Subscription): void {
    const [first, ...rest] = chunk([...subscription.wanted.values()]);
    if (!first) {
      return;
    }
    subscription.phase = 'pending';
    subscription.queued = rest.flat();
    const { channels, source } = subscription.options;
    this.host.send({
      type: 'subscribe',
      requestId: this.request({ kind: 'subscribe', subscriptionId: subscription.id }),
      subscriptionId: subscription.id,
      marketData: {
        instruments: first,
        ...(channels && { channels }),
        ...(source && { source }),
      },
    });
  }

  private change(
    subscription: Subscription,
    type: 'md_add' | 'md_remove',
    instruments: MarketDataInstrument[]
  ): void {
    for (const part of chunk(instruments)) {
      this.host.send({
        type,
        requestId: this.request({ kind: 'change', subscriptionId: subscription.id }),
        subscriptionId: subscription.id,
        instruments: part,
      });
    }
  }

  // -- server frames ---------------------------------------------------------------

  handleReady(frame: Record<string, unknown>): void {
    const limits = frame['limits'] as { marketData?: { expiresAt?: unknown } } | undefined;
    this.setExpiry(limits?.marketData?.expiresAt);
    this.subscriptions.forEach((subscription) => this.register(subscription));
    this.scheduleFromExpiry(0);
  }

  handleFrame(frame: Record<string, unknown>): void {
    if (frame['type'] === 'ack') {
      this.handleAck(frame);
    } else if (frame['type'] === 'market_data' || frame['type'] === 'market_data_status') {
      this.deliver(String(frame['subscriptionId']), frame as unknown as MarketDataFrame);
    }
  }

  /** Returns the subscription id when the failed request was a market data one. */
  handleError(frame: Record<string, unknown>): string | undefined {
    const requestId = String(frame['requestId']);
    const request = this.requests.get(requestId);
    if (!request) {
      return undefined;
    }
    this.requests.delete(requestId);
    const code = String(frame['code']);
    const message = String(frame['message'] ?? code);
    if (request.kind === 'refresh') {
      request.reject(new RealtimeError(message, code));
      return undefined;
    }
    const subscription = this.subscriptions.get(request.subscriptionId);
    if (subscription && request.kind === 'subscribe') {
      // Not registered: the next refresh, add or reconnect subscribes again.
      subscription.phase = 'idle';
      subscription.queued = [];
    }
    const refusal: Record<string, unknown> = {
      ...frame,
      subscriptionId: request.subscriptionId,
      message,
    };
    delete refusal['requestId'];
    this.deliver(request.subscriptionId, refusal as unknown as MarketDataFrame);
    return request.subscriptionId;
  }

  handleDisconnect(): void {
    this.connectionEpoch++;
    this.stopRefreshTimer();
    this.expiresAt = undefined;
    this.subscriptions.forEach((subscription) => {
      subscription.phase = 'idle';
      subscription.queued = [];
    });
    const pending = [...this.requests.values()];
    this.requests.clear();
    pending.forEach((request) => {
      if (request.kind === 'refresh') {
        request.reject(new RealtimeError('Realtime connection lost', 'not_connected'));
      }
    });
  }

  private handleAck(frame: Record<string, unknown>): void {
    const requestId = String(frame['requestId']);
    const request = this.requests.get(requestId);
    if (!request) {
      return;
    }
    this.requests.delete(requestId);
    const marketData = (frame['marketData'] ?? {}) as Record<string, unknown>;
    if (request.kind === 'refresh') {
      const refreshed = marketData['refreshed'] === true;
      this.setExpiry(refreshed ? marketData['expiresAt'] : undefined);
      this.stopRefreshTimer();
      this.scheduleFromExpiry(MD_REFRESH_MIN_DELAY_MS);
      if (refreshed) {
        this.subscriptions.forEach((subscription) => {
          if (subscription.phase === 'idle') {
            this.register(subscription);
          }
        });
      }
      request.resolve({
        refreshed,
        ...(this.expiresAt !== undefined && { expiresAt: this.expiresAt }),
      });
      return;
    }
    const subscription = this.subscriptions.get(request.subscriptionId);
    if (!subscription) {
      return;
    }
    this.learnAliases(marketData);
    if (request.kind === 'subscribe') {
      subscription.phase = 'active';
      const queued = subscription.queued;
      subscription.queued = [];
      this.change(subscription, 'md_add', queued);
    }
    this.deliver(subscription.id, {
      type: 'ack',
      subscriptionId: subscription.id,
      marketData,
    });
  }

  private learnAliases(marketData: Record<string, unknown>): void {
    for (const list of [marketData['instruments'], marketData['unavailable']]) {
      if (!Array.isArray(list)) {
        continue;
      }
      for (const item of list as Array<Record<string, unknown>>) {
        const { instrumentId, symbol, assetType } = item;
        if (
          typeof instrumentId === 'string' &&
          typeof symbol === 'string' &&
          typeof assetType === 'string'
        ) {
          this.aliases.set(`id:${instrumentId}`, symbolKey(symbol, assetType));
        }
      }
    }
  }

  private deliver(subscriptionId: string, frame: MarketDataFrame): void {
    const subscription = this.subscriptions.get(subscriptionId);
    if (!subscription) {
      return;
    }
    try {
      subscription.handler(frame);
    } catch (error) {
      this.host.emitError(
        new RealtimeError(
          error instanceof Error ? error.message : 'Market data handler threw',
          'handler_error',
          subscription.id
        )
      );
    }
  }

  // -- entitlement refresh -----------------------------------------------------------

  private async sendRefresh(): Promise<MarketDataRefreshResult> {
    const notConnected = () =>
      new RealtimeError('Realtime is not connected: subscribe first', 'not_connected');
    const getTicket = this.host.getRefreshTicket;
    if (!getTicket) {
      throw new RealtimeError('No market data refresh ticket source', 'no_refresh_ticket');
    }
    if (!this.host.isReady()) {
      throw notConnected();
    }
    const epoch = this.connectionEpoch;
    const { ticket } = await getTicket();
    if (epoch !== this.connectionEpoch) {
      throw notConnected();
    }
    return new Promise((resolve, reject) => {
      const requestId = this.request({ kind: 'refresh', resolve, reject });
      this.host.send({ type: 'md_refresh', requestId, ticket });
    });
  }

  /** `expiresAt` is Unix seconds; absent when the session has no market data. */
  private setExpiry(value: unknown): void {
    const seconds = Number(value);
    this.expiresAt = Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  }

  private scheduleFromExpiry(minDelayMs: number): void {
    if (this.expiresAt === undefined) {
      return;
    }
    const delay = this.expiresAt * 1000 - Date.now() - MD_REFRESH_LEAD_MS;
    this.scheduleRefresh(Math.min(Math.max(delay, minDelayMs), MD_REFRESH_MAX_DELAY_MS));
  }

  private scheduleRefresh(delayMs: number): void {
    this.stopRefreshTimer();
    if (!this.active || !this.host.getRefreshTicket) {
      return;
    }
    const epoch = this.connectionEpoch;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refresh().catch((error: unknown) => {
        // A lost connection gets fresh entitlements with its next ticket.
        if (epoch !== this.connectionEpoch) {
          return;
        }
        this.host.emitError(
          error instanceof RealtimeError
            ? error
            : new RealtimeError(
                error instanceof Error ? error.message : 'Market data refresh failed',
                'md_refresh_failed'
              )
        );
        this.scheduleRefresh(MD_REFRESH_RETRY_MS);
      });
    }, delayMs);
  }

  private stopRefreshTimer(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }
}
