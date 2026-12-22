import { AxiosError } from 'axios';
import WebSocket from 'ws';

import { FinaticConnect, RealtimeClient } from '../../src';
import { Configuration } from '../../src/openapi/configuration';

export class FakeSocket {
  static instances: FakeSocket[] = [];
  onopen: ((event: any) => void) | null = null;
  onmessage: ((event: any) => void) | null = null;
  onclose: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  sent: Array<Record<string, any>> = [];
  /** The ticket auth message (first message after open), kept apart from protocol frames. */
  auth: Array<Record<string, any>> = [];
  closed: number | undefined;

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  send(data: string): void {
    const message = JSON.parse(data);
    (message.type === 'auth' ? this.auth : this.sent).push(message);
  }

  close(code?: number): void {
    this.closed = code;
  }

  serverSend(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  serverClose(code: number): void {
    this.onclose?.({ code });
  }

  ready(latestSequence = 100): void {
    this.onopen?.({});
    this.serverSend({ type: 'ready', heartbeatSeconds: 30, latestSequence });
  }
}

const orderEvent = (eventId: string, eventType = 'order.filled') => ({
  schemaVersion: 'v1',
  eventId,
  eventType,
  environment: 'live',
  companyAccountId: 'co',
  accountId: 'acct_1',
  resource: {},
  data: {},
});

const eventFrame = (sequence: number, subscriptionId: string, eventId: string) => ({
  type: 'event',
  sequence,
  subscriptionId,
  event: orderEvent(eventId),
});

const lastSocket = () => FakeSocket.instances[FakeSocket.instances.length - 1]!;
const sentOfType = (socket: FakeSocket, type: string) =>
  socket.sent.filter((m) => m['type'] === type);
const settle = () => jest.advanceTimersByTimeAsync(0);

function createClient() {
  let n = 0;
  const getTicket = jest.fn(async () => ({
    ticket: `ticket-${++n}`,
    url: 'wss://realtime.test/v1/stream',
    expiresAt: '2026-12-13T00:00:30Z',
  }));
  const client = new RealtimeClient({ getTicket, WebSocket: FakeSocket });
  return { client, getTicket };
}

async function openClient() {
  const ctx = createClient();
  const handler = jest.fn();
  const sub = ctx.client.subscribe({ events: ['order.filled'], accounts: ['acct_1'] }, handler);
  await settle();
  const socket = lastSocket();
  socket.ready();
  return { ...ctx, handler, sub, socket };
}

describe('RealtimeClient', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    FakeSocket.instances = [];
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('opens lazily, puts only the ticket in the URL and sends subscribe with wire names', async () => {
    const { client, getTicket } = createClient();
    expect(client.getStatus()).toBe('idle');
    expect(getTicket).not.toHaveBeenCalled();

    const statuses: string[] = [];
    client.onStatusChange((s) => statuses.push(s));
    client.subscribe({ events: ['order.filled'], accounts: ['acct_1'] }, jest.fn());
    client.subscribe({}, jest.fn());
    await settle();

    expect(FakeSocket.instances).toHaveLength(1);
    const socket = lastSocket();
    // The ticket is never in the URL; it is the first message once open.
    expect(socket.url).toBe('wss://realtime.test/v1/stream');
    expect(socket.sent).toHaveLength(0);
    expect(socket.auth).toHaveLength(0);

    socket.ready();
    expect(socket.auth).toEqual([{ type: 'auth', ticket: 'ticket-1' }]);
    expect(statuses).toEqual(['connecting', 'open']);
    expect(socket.sent).toEqual([
      {
        type: 'subscribe',
        requestId: 's1',
        subscriptionId: 's1',
        eventTypes: ['order.filled'],
        accountIds: ['acct_1'],
      },
      { type: 'subscribe', requestId: 's2', subscriptionId: 's2' },
    ]);
  });

  it('delivers events to the matching subscription only', async () => {
    const { client } = createClient();
    const first = jest.fn();
    const second = jest.fn();
    client.subscribe({}, first);
    client.subscribe({}, second);
    await settle();
    const socket = lastSocket();
    socket.ready();

    socket.serverSend({ type: 'ack', requestId: 's1', subscriptionId: 's1' });
    socket.serverSend(eventFrame(101, 's2', 'e1'));

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith({
      sequence: 101,
      subscriptionId: 's2',
      event: orderEvent('e1'),
    });
  });

  it('shares one socket and closes it with the last unsubscribe', async () => {
    const { client } = createClient();
    const a = client.subscribe({}, jest.fn());
    const b = client.subscribe({}, jest.fn());
    await settle();
    const socket = lastSocket();
    socket.ready();

    a.unsubscribe();
    a.unsubscribe();
    expect(sentOfType(socket, 'unsubscribe')).toEqual([
      { type: 'unsubscribe', subscriptionId: 's1' },
    ]);
    expect(client.getStatus()).toBe('open');

    b.unsubscribe();
    expect(socket.closed).toBe(1000);
    expect(client.getStatus()).toBe('closed');
    expect(FakeSocket.instances).toHaveLength(1);

    client.subscribe({}, jest.fn());
    await settle();
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('subscribes immediately when the socket is already open', async () => {
    const { client, socket } = await openClient();
    client.subscribe({ events: ['order.created'] }, jest.fn());
    expect(sentOfType(socket, 'subscribe')[1]).toMatchObject({
      subscriptionId: 's2',
      eventTypes: ['order.created'],
    });
  });

  it('drops duplicate eventIds per subscription but not across subscriptions', async () => {
    const { client } = createClient();
    const first = jest.fn();
    const second = jest.fn();
    client.subscribe({}, first);
    client.subscribe({}, second);
    await settle();
    const socket = lastSocket();
    socket.ready();

    socket.serverSend(eventFrame(101, 's1', 'e1'));
    socket.serverSend(eventFrame(101, 's2', 'e1'));
    socket.serverSend(eventFrame(101, 's1', 'e1'));

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('reconnects with a new ticket, re-subscribes, then resumes from the last sequence', async () => {
    const { client, getTicket, handler, socket } = await openClient();
    socket.serverSend(eventFrame(105, 's1', 'e1'));
    expect(handler).toHaveBeenCalledTimes(1);

    const statuses: string[] = [];
    client.onStatusChange((s) => statuses.push(s));
    socket.serverClose(1011);
    expect(statuses).toEqual(['reconnecting']);
    expect(FakeSocket.instances).toHaveLength(1);

    // Full jitter: random 0.5 * 500 ms ceiling on the first attempt.
    await jest.advanceTimersByTimeAsync(250);
    expect(getTicket).toHaveBeenCalledTimes(2);
    const next = lastSocket();
    expect(next.url).not.toContain('ticket');
    next.ready(200);
    expect(next.auth).toEqual([{ type: 'auth', ticket: 'ticket-2' }]);

    expect(next.sent.map((m) => m['type'])).toEqual(['subscribe', 'resume']);
    expect(next.sent[1]).toEqual({ type: 'resume', fromSequence: 105 });
    expect(statuses).toEqual(['reconnecting', 'open']);

    // Replay overlap is deduped.
    next.serverSend(eventFrame(105, 's1', 'e1'));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('resumes from the sequence at first connect when no event arrived yet', async () => {
    const { socket } = await openClient();
    socket.serverClose(1001);
    await jest.advanceTimersByTimeAsync(500);
    lastSocket().ready(150);
    expect(sentOfType(lastSocket(), 'resume')).toEqual([{ type: 'resume', fromSequence: 100 }]);
  });

  it('backs off exponentially with full jitter, capped at 30 s', async () => {
    const { getTicket, socket } = await openClient();
    getTicket.mockRejectedValue(new Error('network down'));
    (Math.random as jest.Mock).mockReturnValue(1);
    socket.serverClose(1006);

    await jest.advanceTimersByTimeAsync(499);
    expect(getTicket).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(getTicket).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(998);
    expect(getTicket).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(2);
    expect(getTicket).toHaveBeenCalledTimes(3);

    await jest.advanceTimersByTimeAsync(10 * 60_000);
    const calls = getTicket.mock.calls.length;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(getTicket.mock.calls.length).toBeGreaterThan(calls);
  });

  it.each([4401, 4410])('fetches a new ticket immediately on %i', async (code) => {
    const { getTicket, socket } = await openClient();
    socket.serverClose(code);
    await settle();
    expect(getTicket).toHaveBeenCalledTimes(2);
    expect(lastSocket().url).not.toContain('ticket');
    lastSocket().ready();
    expect(lastSocket().auth).toEqual([{ type: 'auth', ticket: 'ticket-2' }]);
  });

  it('backs off when 4401 repeats before the connection becomes ready', async () => {
    const { getTicket, socket } = await openClient();
    socket.serverClose(4401);
    await settle();
    lastSocket().serverClose(4401);
    await settle();
    expect(getTicket).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(500);
    expect(getTicket).toHaveBeenCalledTimes(3);
  });

  it('backs off on 4429', async () => {
    const { getTicket, socket } = await openClient();
    socket.serverClose(4429);
    await settle();
    expect(getTicket).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(250);
    expect(getTicket).toHaveBeenCalledTimes(2);
  });

  it.each([4400, 4403])('does not retry on %i and surfaces an error state', async (code) => {
    const { client, getTicket, socket } = await openClient();
    const listener = jest.fn();
    client.onStatusChange(listener);
    socket.serverClose(code);
    await jest.advanceTimersByTimeAsync(120_000);

    expect(getTicket).toHaveBeenCalledTimes(1);
    expect(client.getStatus()).toBe('error');
    expect(client.getError()?.code).toBe(code);
    expect(listener).toHaveBeenCalledWith('error', client.getError());
  });

  it('retries from the error state when the app subscribes again', async () => {
    const { client, getTicket, socket } = await openClient();
    socket.serverClose(4403);
    client.subscribe({}, jest.fn());
    await settle();
    expect(getTicket).toHaveBeenCalledTimes(2);
  });

  it('stops on an authorization failure from the ticket route but retries on 503', async () => {
    const { client, getTicket } = createClient();
    const http = (status: number) =>
      new AxiosError('failed', undefined, undefined, undefined, { status } as any);
    getTicket.mockRejectedValueOnce(http(503));
    client.subscribe({}, jest.fn());
    await settle();
    expect(client.getStatus()).toBe('reconnecting');
    getTicket.mockRejectedValueOnce(http(401));
    await jest.advanceTimersByTimeAsync(250);
    expect(client.getStatus()).toBe('error');
    expect(client.getError()?.code).toBe(401);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(getTicket).toHaveBeenCalledTimes(2);
  });

  it('emits a refresh-via-REST signal on resume_gap and keeps delivering', async () => {
    const { client, handler, socket } = await openClient();
    const gap = jest.fn();
    client.onResumeGap(gap);
    socket.serverSend({
      type: 'resume_gap',
      fromSequence: 10,
      earliestSequence: 50,
      latestSequence: 120,
      action: 'refresh_via_rest',
    });
    expect(gap).toHaveBeenCalledWith({
      action: 'refresh_via_rest',
      fromSequence: 10,
      earliestSequence: 50,
      latestSequence: 120,
    });
    socket.serverSend(eventFrame(121, 's1', 'e9'));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('reports server errors and removes a rejected subscription', async () => {
    const { client, socket } = await openClient();
    const onError = jest.fn();
    client.onError(onError);
    socket.serverSend({
      type: 'error',
      requestId: 's1',
      code: 'invalid_subscription',
      message: 'bad',
    });
    expect(onError.mock.calls[0][0]).toMatchObject({
      code: 'invalid_subscription',
      subscriptionId: 's1',
    });
    expect(client.getStatus()).toBe('closed');
  });

  it('keeps the socket alive when a handler throws and reports it', async () => {
    const { client, handler, socket } = await openClient();
    const onError = jest.fn();
    client.onError(onError);
    handler.mockImplementation(() => {
      throw new Error('boom');
    });
    socket.serverSend(eventFrame(101, 's1', 'e1'));
    expect(onError.mock.calls[0][0]).toMatchObject({ code: 'handler_error', message: 'boom' });
    expect(client.getStatus()).toBe('open');
  });

  it('pings every 30 s and stays connected while pongs arrive', async () => {
    const { client, getTicket, socket } = await openClient();
    for (let i = 1; i <= 4; i++) {
      await jest.advanceTimersByTimeAsync(30_000);
      expect(sentOfType(socket, 'ping')).toHaveLength(i);
      socket.serverSend({ type: 'pong' });
    }
    expect(client.getStatus()).toBe('open');
    expect(getTicket).toHaveBeenCalledTimes(1);
  });

  it('reconnects after two missed pongs', async () => {
    const { client, getTicket, socket } = await openClient();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(sentOfType(socket, 'ping')).toHaveLength(2);
    expect(client.getStatus()).toBe('open');

    await jest.advanceTimersByTimeAsync(30_000);
    expect(client.getStatus()).toBe('reconnecting');
    expect(socket.closed).toBeDefined();
    await jest.advanceTimersByTimeAsync(250);
    expect(getTicket).toHaveBeenCalledTimes(2);
  });

  it('uses the default heartbeat for 0 and never pings in a tight loop', async () => {
    const { socket } = await openClient();
    socket.serverSend({ type: 'ready', heartbeatSeconds: 0, latestSequence: 1 });
    await jest.advanceTimersByTimeAsync(29_999);
    expect(sentOfType(socket, 'ping')).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(1);
    expect(sentOfType(socket, 'ping')).toHaveLength(1);
  });

  it('delivers events without a string eventId instead of dropping them as duplicates', async () => {
    const { socket, handler } = await openClient();
    for (const sequence of [101, 102]) {
      socket.serverSend({
        type: 'event',
        sequence,
        subscriptionId: 's1',
        event: { eventType: 'order.filled' },
      });
    }
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('sets a socket error handler so an erroring ws-like socket cannot crash the process', async () => {
    const { client, socket } = await openClient();
    expect(typeof socket.onerror).toBe('function');
    expect(() => socket.onerror?.({ message: 'ECONNREFUSED' })).not.toThrow();
    socket.serverClose(1006);
    expect(client.getStatus()).toBe('reconnecting');
  });

  it('keeps the error handler on a dropped socket', async () => {
    const { sub, socket } = await openClient();
    sub.unsubscribe();
    expect(() => socket.onerror?.({})).not.toThrow();
  });

  it('refuses a ws:// ticket URL except for localhost', async () => {
    const make = (url: string) => {
      const client = new RealtimeClient({
        getTicket: async () => ({ ticket: 't', url, expiresAt: '' }),
        WebSocket: FakeSocket,
      });
      client.subscribe({}, jest.fn());
      return client;
    };
    const remote = make('ws://evil.test/ws');
    await settle();
    expect(FakeSocket.instances).toHaveLength(0);
    expect(remote.getStatus()).toBe('error');
    make('ws://localhost:8080/ws');
    await settle();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('redacts the ticket from a socket constructor error', async () => {
    class Throwing {
      constructor(url: string) {
        throw new SyntaxError(`Invalid URL: ${url}`);
      }
    }
    const client = new RealtimeClient({
      getTicket: async () => ({ ticket: 'secret1', url: 'wss://x/ws', expiresAt: '' }),
      WebSocket: Throwing as never,
    });
    client.subscribe({}, jest.fn());
    await settle();
    expect(client.getStatus()).toBe('error');
    expect(client.getError()?.message).not.toContain('secret1');
    expect(client.getError()?.message).toContain('[redacted]');
  });

  it('ignores a ticket that resolves after the last unsubscribe', async () => {
    const { client } = createClient();
    client.subscribe({}, jest.fn()).unsubscribe();
    await settle();
    expect(FakeSocket.instances).toHaveLength(0);
    expect(client.getStatus()).toBe('closed');
  });

  it('errors when no WebSocket implementation exists', async () => {
    const client = new RealtimeClient({
      getTicket: async () => ({ ticket: 't', url: 'wss://x', expiresAt: '' }),
    });
    const original = (globalThis as any).WebSocket;
    delete (globalThis as any).WebSocket;
    try {
      client.subscribe({}, jest.fn());
      await settle();
      expect(client.getError()?.code).toBe('no_websocket');
    } finally {
      (globalThis as any).WebSocket = original;
    }
  });
});

describe('realtime ticket and FinaticConnect.realtime()', () => {
  function axiosLike(data: unknown) {
    return {
      defaults: { headers: { common: {} } },
      interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
      request: jest.fn(async (config) => ({ config, data })),
    } as any;
  }

  it('posts to the ticket route with the session headers', async () => {
    const axios = axiosLike({
      trace_id: 't',
      success: {
        data: { ticket: 'jws', url: 'wss://realtime.test/v1/stream', expires_at: 'soon' },
      },
      error: null,
    });
    const v1 = new FinaticConnect({
      token: 'one-time',
      sdkConfig: { baseUrl: 'https://api.test', apiEnvironment: 'sandbox' } as never,
      axios,
    });
    v1.setSessionContext('session_1', 'company_1', 'csrf_1');

    await expect((v1 as any).createRealtimeTicket()).resolves.toEqual({
      ticket: 'jws',
      url: 'wss://realtime.test/v1/stream',
      expiresAt: 'soon',
    });
    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'https://api.test/api/v1/realtime/ticket',
        headers: expect.objectContaining({
          'X-Finatic-Environment': 'sandbox',
          'x-session-id': 'session_1',
          'x-company-id': 'company_1',
          'x-csrf-token': 'csrf_1',
        }),
      })
    );
  });

  it('rejects an empty ticket response', async () => {
    const v1 = new FinaticConnect({
      token: 'one-time',
      axios: axiosLike({ error: { message: 'no user' } }),
    });
    await expect((v1 as any).createRealtimeTicket()).rejects.toThrow('no user');
  });

  it('shares one client per instance and fetches tickets through the client', async () => {
    const sdk = new FinaticConnect({ token: 'one-time' });
    expect(sdk.realtime({ WebSocket: FakeSocket })).toBe(sdk.realtime());
    const createRealtimeTicket = jest
      .spyOn(sdk as any, 'createRealtimeTicket')
      .mockResolvedValue({ ticket: 't', url: 'wss://realtime.test/v1/stream', expiresAt: '' });
    FakeSocket.instances = [];
    sdk.realtime().subscribe({}, jest.fn());
    await new Promise((resolve) => setImmediate(resolve));
    expect(createRealtimeTicket).toHaveBeenCalledTimes(1);
    expect(FakeSocket.instances).toHaveLength(1);
    sdk.realtime().subscribe({}, jest.fn());
  });
});

describe('realtime with a real ws socket', () => {
  it('survives a refused connection and reconnects instead of crashing the process', async () => {
    jest.useRealTimers();
    const client = new RealtimeClient({
      getTicket: async () => ({ ticket: 'tk', url: 'ws://127.0.0.1:1/ws', expiresAt: '' }),
      WebSocket: WebSocket as never,
    });
    const statuses: string[] = [];
    client.onStatusChange((s) => statuses.push(s));
    const sub = client.subscribe({}, jest.fn());
    await new Promise((resolve) => setTimeout(resolve, 1500));
    sub.unsubscribe();
    expect(statuses).toContain('reconnecting');
  });
});
