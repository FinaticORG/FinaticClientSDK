import type { FDXWebhookPayload, FDXWebhookPayloadEventTypeEnum } from '../openapi/models';

/** Event types delivered over realtime: the public webhook catalog. */
export type RealtimeEventType = `${FDXWebhookPayloadEventTypeEnum}`;

/** The exact webhook body for the event (`schemaVersion: "v1"`). */
export type RealtimeEvent = FDXWebhookPayload;

export type RealtimeStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'error';

export interface RealtimeSubscribeOptions {
  /** Event types to receive. Omitted = all. Sent as `eventTypes`. */
  events?: RealtimeEventType[];
  /** Granted account ids to receive events for. Omitted = all granted. Sent as `accountIds`. */
  accounts?: string[];
}

export interface RealtimeMessage {
  /** Position in your scope's event stream; strictly increasing, with gaps. */
  sequence: number;
  subscriptionId: string;
  event: RealtimeEvent;
}

export type RealtimeHandler = (message: RealtimeMessage) => void;

export interface RealtimeSubscription {
  readonly id: string;
  unsubscribe(): void;
}

/**
 * The server could not replay everything since the last processed sequence.
 * Live delivery continues; reload accounts, balances, positions and orders
 * through the REST API.
 */
export interface RealtimeResumeGap {
  action: 'refresh_via_rest';
  fromSequence: number;
  earliestSequence: number;
  latestSequence: number;
}

/** Failure reported by the realtime client (fatal close, server error frame). */
export class RealtimeError extends Error {
  constructor(
    message: string,
    readonly code?: string | number,
    readonly subscriptionId?: string
  ) {
    super(message);
    this.name = 'RealtimeError';
  }
}

export interface RealtimeTicket {
  ticket: string;
  url: string;
  expiresAt: string;
}

/** The subset of the WebSocket API the client uses (browser, React Native, `ws`). */
export interface RealtimeSocket {
  // Event params are `any` so the DOM `WebSocket` type is assignable.
  onmessage: ((event: any) => void) | null;
  onclose: ((event: any) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type RealtimeSocketConstructor = new (url: string) => RealtimeSocket;

export interface RealtimeClientOptions {
  /** Fetches a fresh one-time ticket; called on every connect. */
  getTicket: () => Promise<RealtimeTicket>;
  /** WebSocket constructor. Defaults to the global `WebSocket`; inject one on Node. */
  WebSocket?: RealtimeSocketConstructor;
}
