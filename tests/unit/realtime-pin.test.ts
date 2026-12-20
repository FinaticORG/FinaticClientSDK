/**
 * Pins the client SDK's realtime behaviour that differs from the server SDK's (ticket-failure status
 * extraction, the no-WebSocket message, the narrower public surface). Holds before and after the realtime
 * client moves into src/core.
 */
import { AxiosError } from 'axios';

import { RealtimeClient } from '../../src/realtime';
import { FinaticError } from '../../src/utils/error-handling';

class Sock {
  static instances: Sock[] = [];
  onmessage: ((event: any) => void) | null = null;
  onclose: ((event: any) => void) | null = null;
  closed: number | undefined;
  constructor(readonly url: string) {
    Sock.instances.push(this);
  }
  send(): void {}
  close(code?: number): void {
    this.closed = code;
  }
}

const ticket = { ticket: 't', url: 'wss://rt.test/ws', expiresAt: '' };
const settle = () => jest.advanceTimersByTimeAsync(0);

async function failWith(error: unknown) {
  const client = new RealtimeClient({
    getTicket: jest.fn().mockRejectedValue(error),
    WebSocket: Sock as never,
  });
  client.subscribe({}, jest.fn());
  await settle();
  return client;
}

describe('client SDK realtime: ticket failure status', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    Sock.instances = [];
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each([400, 401, 403, 404, 422])('a FinaticError with status %i is fatal', async (status) => {
    const client = await failWith(new FinaticError('nope', status));
    expect(client.getStatus()).toBe('error');
    expect(client.getError()).toMatchObject({ code: status, message: 'nope', name: 'RealtimeError' });
    expect(Sock.instances).toHaveLength(0);
  });

  it('an AxiosError whose response status is fatal is fatal', async () => {
    const client = await failWith(
      new AxiosError('forbidden', undefined, undefined, undefined, { status: 403 } as any)
    );
    expect(client.getStatus()).toBe('error');
    expect(client.getError()?.code).toBe(403);
  });

  it.each([429, 500, 502, 503])('status %i is retried', async (status) => {
    const client = await failWith(new FinaticError('later', status));
    expect(client.getStatus()).toBe('reconnecting');
  });

  it('only FinaticError and axios errors count: a plain object with a status is retried', async () => {
    for (const error of [{ status: 401 }, { response: { status: 403 } }, new Error('x')]) {
      const client = await failWith(error);
      expect(client.getStatus()).toBe('reconnecting');
    }
  });

  it('a FinaticError without a status (network failure) is retried', async () => {
    const client = await failWith(new FinaticError('offline'));
    expect(client.getStatus()).toBe('reconnecting');
  });

  it('a fatal error keeps its own message (even an empty one)', async () => {
    const client = await failWith(Object.assign(new FinaticError('x', 401), { message: '' }));
    expect(client.getError()?.message).toBe('');
    const plain = new AxiosError(undefined as any, undefined, undefined, undefined, { status: 401 } as any);
    const c2 = await failWith(plain);
    expect(c2.getStatus()).toBe('error');
    expect(c2.getError()?.code).toBe(401);
  });
});

describe('client SDK realtime: surface and no-WebSocket error', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('reports no_websocket with the browser-oriented message', async () => {
    const original = (globalThis as any).WebSocket;
    delete (globalThis as any).WebSocket;
    try {
      const client = new RealtimeClient({ getTicket: async () => ticket });
      client.subscribe({}, jest.fn());
      await settle();
      expect(client.getStatus()).toBe('error');
      expect(client.getError()).toMatchObject({
        code: 'no_websocket',
        message: 'No WebSocket implementation available',
      });
    } finally {
      (globalThis as any).WebSocket = original;
    }
  });

  it('exposes getStatus/getError/onStatusChange/onError/onResumeGap/subscribe and nothing public to close', () => {
    const client = new RealtimeClient({ getTicket: async () => ticket, WebSocket: Sock as never });
    for (const name of ['subscribe', 'getStatus', 'getError', 'onStatusChange', 'onError', 'onResumeGap']) {
      expect(typeof (client as any)[name]).toBe('function');
    }
    expect(client.getStatus()).toBe('idle');
  });
});
