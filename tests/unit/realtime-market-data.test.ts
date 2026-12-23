import { FinaticConnect, RealtimeClient, type MarketDataInstrument } from '../../src';
import { MD_REFRESH_RETRY_MS } from '../../src/realtime/market-data';
import { Configuration } from '../../src/openapi/configuration';

class Sock {
  static instances: Sock[] = [];
  onopen: ((event: any) => void) | null = null;
  onmessage: ((event: any) => void) | null = null;
  onclose: ((event: any) => void) | null = null;
  sent: Array<Record<string, any>> = [];
  closed: number | undefined;
  constructor(readonly url: string) {
    Sock.instances.push(this);
  }
  send(data: string): void {
    const message = JSON.parse(data);
    if (message.type !== 'auth') this.sent.push(message);
  }
  close(code?: number): void {
    this.closed = code;
  }
  server(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  ready(expiresInSeconds: number | null = 900): void {
    this.onopen?.({});
    this.server({
      type: 'ready',
      heartbeatSeconds: 3600,
      latestSequence: 0,
      limits:
        expiresInSeconds === null
          ? {}
          : { marketData: { expiresAt: Math.floor(Date.now() / 1000) + expiresInSeconds } },
    });
  }
  /** Answer the latest message of a type. */
  ack(type: string, marketData: Record<string, unknown> = {}): void {
    const message = this.of(type).pop()!;
    this.server({
      type: 'ack',
      requestId: message['requestId'],
      subscriptionId: message['subscriptionId'],
      marketData,
    });
  }
  of(type: string): Array<Record<string, any>> {
    return this.sent.filter((m) => m['type'] === type);
  }
}

const socket = () => Sock.instances[Sock.instances.length - 1]!;
const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
const equity = (symbol: string): MarketDataInstrument => ({ symbol, assetType: 'equity' });
const many = (count: number) => Array.from({ length: count }, (_, i) => equity(`S${i}`));

function createClient() {
  const getTicket = jest.fn(async () => ({
    ticket: 't',
    url: 'wss://rt.test/ws',
    expiresAt: '',
  }));
  const getRefresh = jest.fn(async () => ({ ticket: 'refresh-ticket' }));
  const client = new RealtimeClient({
    getTicket,
    getMarketDataRefreshTicket: getRefresh,
    WebSocket: Sock as never,
  });
  const errors: any[] = [];
  client.onError((error) => errors.push(error));
  return { client, getTicket, getRefresh, errors };
}

async function open(instruments = [equity('AAPL')], expiresIn: number | null = 900) {
  const ctx = createClient();
  const onFrame = jest.fn();
  const sub = ctx.client.subscribeMarketData({ instruments }, onFrame);
  await tick();
  socket().ready(expiresIn);
  return { ...ctx, onFrame, sub, ws: socket() };
}

describe('RealtimeClient market data', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    Sock.instances = [];
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('subscribes with channels and source and surfaces the ack', async () => {
    const ctx = createClient();
    const onFrame = jest.fn();
    ctx.client.subscribeMarketData(
      { instruments: [{ instrumentId: 'i1' }], channels: ['bar.1m'], source: 'broker:alpaca:iex' },
      onFrame
    );
    await tick();
    socket().ready();
    expect(socket().of('subscribe')[0]).toMatchObject({
      subscriptionId: 'md1',
      marketData: {
        instruments: [{ instrumentId: 'i1' }],
        channels: ['bar.1m'],
        source: 'broker:alpaca:iex',
      },
    });
    const unavailable = [{ symbol: 'X', code: 'connection_required', message: 'm', docs: 'd' }];
    socket().ack('subscribe', { instruments: [], unavailable });
    expect(onFrame).toHaveBeenCalledWith({
      type: 'ack',
      subscriptionId: 'md1',
      marketData: { instruments: [], unavailable },
    });
  });

  it('delivers data and status frames, keeping decimals as strings', async () => {
    const { ws, onFrame } = await open();
    const quote = {
      type: 'market_data',
      subscriptionId: 'md1',
      channel: 'quote',
      bid: '189.4100',
      seq: 1,
    };
    const status = {
      type: 'market_data_status',
      subscriptionId: 'md1',
      state: 'unavailable',
      code: 'connection_required',
    };
    ws.server(quote);
    ws.server(status);
    ws.server({ type: 'market_data', subscriptionId: 'gone' });
    expect(onFrame.mock.calls.map(([frame]) => frame)).toEqual([quote, status]);
  });

  it('reports a throwing handler', async () => {
    const { ws, onFrame, errors } = await open();
    onFrame.mockImplementation(() => {
      throw new Error('boom');
    });
    ws.server({ type: 'market_data', subscriptionId: 'md1' });
    expect(errors[0]).toMatchObject({ code: 'handler_error', subscriptionId: 'md1' });
  });

  it('chunks more than 50 instruments: subscribe first, md_add after its ack', async () => {
    const { ws, sub } = await open(many(120));
    expect(ws.of('subscribe')[0]!['marketData'].instruments).toHaveLength(50);
    sub.add([equity('LATE')]);
    expect(ws.of('md_add')).toHaveLength(0);
    ws.ack('subscribe');
    await tick(2000);
    expect(ws.of('md_add').map((m) => m['instruments'].length)).toEqual([50, 21]);
  });

  it('chunks md_add and md_remove once active', async () => {
    const { ws, sub } = await open();
    ws.ack('subscribe');
    sub.add(many(60));
    sub.remove(many(51));
    await tick(2000);
    expect(ws.of('md_add').map((m) => m['instruments'].length)).toEqual([50, 10]);
    expect(ws.of('md_remove').map((m) => m['instruments'].length)).toEqual([50, 1]);
  });

  it('keeps each message under 4 KB', async () => {
    const long = Array.from({ length: 50 }, (_, i) => equity(`${'X'.repeat(100)}${i}`));
    const { ws } = await open(long);
    ws.ack('subscribe');
    await tick(2000);
    const messages = [...ws.of('subscribe'), ...ws.of('md_add')];
    expect(messages.length).toBeGreaterThan(1);
    messages.forEach((m) => expect(JSON.stringify(m).length).toBeLessThan(4096));
  });

  it('refreshes a minute before expiry and again from the new expiry', async () => {
    const { ws, getRefresh } = await open();
    ws.ack('subscribe');
    await tick(838_000);
    expect(getRefresh).not.toHaveBeenCalled();
    await tick(3_000);
    expect(ws.of('md_refresh')[0]).toMatchObject({ ticket: 'refresh-ticket' });
    ws.ack('md_refresh', { refreshed: true, expiresAt: Math.floor(Date.now() / 1000) + 900 });
    await tick(841_000);
    expect(ws.of('md_refresh')).toHaveLength(2);
  });

  it('retries a failed refresh and reports it', async () => {
    const { ws, getRefresh, errors } = await open([equity('AAPL')], 30);
    getRefresh.mockRejectedValueOnce(new Error('offline'));
    await tick();
    expect(errors[0]).toMatchObject({ code: 'md_refresh_failed', message: 'offline' });
    await tick(MD_REFRESH_RETRY_MS);
    expect(ws.of('md_refresh')).toHaveLength(1);
    ws.server({
      type: 'error',
      requestId: ws.of('md_refresh')[0]!['requestId'],
      code: 'invalid_refresh',
      message: 'Ticket is not valid',
    });
    await tick();
    expect(errors[1]).toMatchObject({ code: 'invalid_refresh' });
  });

  it('refreshMarketData() resolves with the answer and shares one in-flight request', async () => {
    const { client, ws } = await open();
    const first = client.refreshMarketData();
    const second = client.refreshMarketData();
    await tick();
    expect(ws.of('md_refresh')).toHaveLength(1);
    ws.ack('md_refresh', { refreshed: false });
    await expect(first).resolves.toEqual({ refreshed: false });
    await expect(second).resolves.toEqual({ refreshed: false });
  });

  it('refreshMarketData() rejects when not connected or the socket drops', async () => {
    const idle = createClient();
    await expect(idle.client.refreshMarketData()).rejects.toMatchObject({ code: 'not_connected' });
    const { client, ws } = await open();
    const sent = client.refreshMarketData();
    const rejected = expect(sent).rejects.toMatchObject({ code: 'not_connected' });
    await tick();
    ws.onclose?.({ code: 1011 });
    await rejected;
  });

  it('does not send a refresh ticket fetched for a socket that is gone', async () => {
    const { client, ws, getRefresh } = await open();
    let release!: (value: { ticket: string }) => void;
    getRefresh.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    const result = client.refreshMarketData();
    const rejected = expect(result).rejects.toMatchObject({ code: 'not_connected' });
    ws.onclose?.({ code: 1011 });
    release({ ticket: 'late' });
    await rejected;
  });

  it('rejects a manual refresh without a refresh ticket source', async () => {
    const client = new RealtimeClient({ getTicket: jest.fn() });
    await expect(client.refreshMarketData()).rejects.toMatchObject({ code: 'no_refresh_ticket' });
  });

  it('subscribes again after a reconnect with the current instruments', async () => {
    const { ws, sub } = await open([equity('AAPL'), { symbol: 'BTC/USD', assetType: 'crypto' }]);
    ws.ack('subscribe', {
      instruments: [{ instrumentId: 'id-aapl', symbol: 'AAPL', assetType: 'equity' }],
    });
    sub.add([equity('MSFT')]);
    sub.remove([{ instrumentId: 'id-aapl' }]);
    sub.remove([{ symbol: 'BTC-USD', assetType: 'crypto' }]);
    ws.onclose?.({ code: 1011 });
    sub.add([equity('TSLA')]);
    await tick(1000);
    const next = socket();
    expect(next).not.toBe(ws);
    next.ready();
    expect(next.of('subscribe')[0]!['marketData'].instruments).toEqual([
      equity('MSFT'),
      equity('TSLA'),
    ]);
    expect(next.of('resume')).toHaveLength(1);
  });

  it('removes an instrument added by id when its symbol is removed', async () => {
    const { ws, sub } = await open([{ instrumentId: 'id-aapl' }]);
    ws.ack('subscribe', {
      instruments: [{ instrumentId: 'id-aapl', symbol: 'AAPL', assetType: 'equity' }],
    });
    sub.remove([equity('aapl')]);
    ws.onclose?.({ code: 1011 });
    await tick(1000);
    socket().ready();
    expect(socket().of('subscribe')).toHaveLength(0);
    sub.add([equity('MSFT')]);
    expect(socket().of('subscribe')).toHaveLength(1);
  });

  it('surfaces a refused subscribe and subscribes again after a refresh', async () => {
    const { client, ws, sub, onFrame, errors } = await open(many(60), null);
    sub.remove([equity('S0')]);
    const refusal = { code: 'addon_required', message: 'No add-on', docs: 'd' };
    ws.server({ type: 'error', requestId: ws.of('subscribe')[0]!['requestId'], ...refusal });
    expect(onFrame).toHaveBeenCalledWith({ type: 'error', subscriptionId: 'md1', ...refusal });
    expect(errors[0]).toMatchObject({ code: 'addon_required', subscriptionId: 'md1' });
    const refreshed = client.refreshMarketData();
    await tick();
    ws.ack('md_refresh', { refreshed: true, expiresAt: Math.floor(Date.now() / 1000) + 900 });
    await refreshed;
    await tick(2000);
    expect(ws.of('subscribe')).toHaveLength(2);
    expect(ws.of('md_add')).toHaveLength(0);
  });

  it('shares the socket with event subscriptions and closes with the last of both', async () => {
    const { client, ws, sub, getRefresh } = await open();
    const events = client.subscribe({}, jest.fn());
    ws.ack('subscribe');
    sub.unsubscribe();
    sub.unsubscribe();
    sub.add([equity('MSFT')]);
    sub.remove([equity('MSFT')]);
    await tick(2000);
    expect(ws.of('unsubscribe')).toEqual([{ type: 'unsubscribe', subscriptionId: 'md1' }]);
    expect(ws.closed).toBeUndefined();
    await tick(900_000);
    expect(getRefresh).not.toHaveBeenCalled();

    const again = client.subscribeMarketData({ instruments: [equity('AAPL')] }, jest.fn());
    events.unsubscribe();
    expect(ws.closed).toBeUndefined();
    again.unsubscribe();
    expect(ws.closed).toBe(1000);
    expect(client.getStatus()).toBe('closed');
  });

  it('finatic.realtime() renews with an md_refresh ticket', async () => {
    const sdk = new FinaticConnect({ token: 'x' } as any);
    const createTicket = jest.fn(async (options: any) => ({
      ticket: options?.purpose ?? 'connect',
      url: 'wss://rt.test/ws',
      expires_at: '',
    }));
    (sdk as any).realtimeApi = { createTicket };
    (sdk as any).config = new Configuration();
    const client = sdk.realtime({ WebSocket: Sock as never });
    client.subscribeMarketData({ instruments: [equity('AAPL')] }, jest.fn());
    await tick();
    socket().ready();
    void client.refreshMarketData();
    await tick();
    expect(createTicket).toHaveBeenLastCalledWith({ purpose: 'md_refresh' });
    expect(socket().of('md_refresh')[0]).toMatchObject({ ticket: 'md_refresh' });
    createTicket.mockResolvedValueOnce({} as never);
    socket().ack('md_refresh', { refreshed: false });
    await tick();
    await expect(client.refreshMarketData()).rejects.toThrow('empty');
  });
});
