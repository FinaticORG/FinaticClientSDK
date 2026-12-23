/**
 * Market data frames of the realtime WebSocket (protocol: https://finatic.dev/docs/market-data). Market data is
 * a browser SDK addition on top of the shared realtime client. Prices and sizes are decimal strings.
 */

import type { DecimalString } from '../core/decimal';
import type { RealtimeSubscription } from '../core/realtime/types';

export type MarketDataChannel = 'quote' | 'trade' | 'bar.1m';

/** Asset type names of the market data API (other strings are passed through). */
export type MarketDataAssetType =
  'equity' | 'crypto' | 'forex' | 'future' | 'equity_option' | 'cfd' | (string & {});

/** An instrument to stream: by symbol and asset type, or by Finatic instrument id. */
export type MarketDataInstrument =
  | { symbol: string; assetType: MarketDataAssetType; instrumentId?: never }
  | { instrumentId: string; symbol?: never; assetType?: never };

export interface MarketDataSubscribeOptions {
  /** Any number; the SDK sends them 50 per message. */
  instruments: MarketDataInstrument[];
  /** Default `quote` and `trade`. */
  channels?: MarketDataChannel[];
  /** Pin one source, for example `broker:alpaca:iex`. */
  source?: string;
}

/** Where a price came from. */
export interface MarketDataFrameMeta {
  source: string;
  feed: string;
  delayMs: number;
  /** Set on a snapshot older than the stale threshold. */
  stale?: boolean;
}

interface MarketDataFrameBase {
  type: 'market_data';
  subscriptionId: string;
  instrumentId: string;
  symbol: string;
  /** Source time and server receive time (ISO 8601). */
  ts?: string;
  receivedAt?: string;
  /** Counts the frames of one instrument and channel in this subscription; restarts after a reconnect. */
  seq: number;
  /** True for the last known value sent when the instrument is added. */
  snapshot: boolean;
  meta: MarketDataFrameMeta;
}

export interface MarketDataQuoteFrame extends MarketDataFrameBase {
  channel: 'quote';
  bid?: DecimalString | null;
  bidSize?: DecimalString | null;
  ask?: DecimalString | null;
  askSize?: DecimalString | null;
  last?: DecimalString | null;
  lastSize?: DecimalString | null;
}

export interface MarketDataTradeFrame extends MarketDataFrameBase {
  channel: 'trade';
  price?: DecimalString | null;
  size?: DecimalString | null;
  side?: string | null;
  tradeId?: string | null;
}

export interface MarketDataBarFrame extends MarketDataFrameBase {
  channel: 'bar.1m';
  barStart?: string;
  open?: DecimalString | null;
  high?: DecimalString | null;
  low?: DecimalString | null;
  close?: DecimalString | null;
  volume?: DecimalString | null;
  complete?: boolean;
}

/** Why something is not available. */
export interface MarketDataRefusal {
  code: string;
  message: string;
  docs: string;
  details?: Record<string, unknown>;
}

/** A change that is not a price. */
export interface MarketDataStatusFrame extends Partial<MarketDataRefusal> {
  type: 'market_data_status';
  subscriptionId: string;
  instrumentId: string;
  symbol: string;
  state: 'live' | 'stale' | 'source_changed' | 'unavailable';
  meta?: MarketDataFrameMeta;
}

export interface MarketDataStartedInstrument {
  instrumentId: string;
  symbol: string;
  assetType: string;
  channels: MarketDataChannel[];
  meta: MarketDataFrameMeta;
}

export interface MarketDataUnavailableInstrument extends MarketDataRefusal {
  symbol?: string;
  assetType?: string;
  instrumentId?: string;
}

/** Answer to one message: what started and what did not, or how many instruments were removed. */
export interface MarketDataAckFrame {
  type: 'ack';
  subscriptionId: string;
  marketData: {
    instruments?: MarketDataStartedInstrument[];
    unavailable?: MarketDataUnavailableInstrument[];
    removed?: number;
  };
}

/** A whole message was refused (for example the company has no market data add-on). Also sent to `onError`. */
export interface MarketDataErrorFrame extends Partial<MarketDataRefusal> {
  type: 'error';
  subscriptionId: string;
  code: string;
  message: string;
}

export type MarketDataFrame =
  | MarketDataQuoteFrame
  | MarketDataTradeFrame
  | MarketDataBarFrame
  | MarketDataStatusFrame
  | MarketDataAckFrame
  | MarketDataErrorFrame;

export type MarketDataHandler = (frame: MarketDataFrame) => void;

/** Returned by `subscribeMarketData()`. */
export interface MarketDataSubscription extends RealtimeSubscription {
  /** Stream more instruments, on this subscription's channels. */
  add(instruments: MarketDataInstrument[]): void;
  /** Stop streaming some instruments; the subscription stays open. */
  remove(instruments: MarketDataInstrument[]): void;
}

/** Answer to `refreshMarketData()`. `refreshed: false` means the session no longer has market data. */
export interface MarketDataRefreshResult {
  refreshed: boolean;
  /** When the renewed entitlements expire (Unix seconds). */
  expiresAt?: number;
}
