/**
 * COV15-04: the shared decimal vectors (tests/conformance/decimal.json) through every real decode
 * path this SDK has (REST response, realtime frame) and the order-body serialize path.
 * (The Client SDK does not verify webhooks; the Server SDK runs the webhook path.)
 * A vector that fails here is a bug in the SDK: money never passes through a binary float.
 */
import axios from 'axios';
import vectors from '../conformance/decimal.json';
import { RealtimeClient } from '../../src';
import { AccountsApi } from '../../src/openapi/api/accounts-api';
import { OrdersApi } from '../../src/openapi/api/orders-api';
import { Configuration } from '../../src/openapi/configuration';
import { createFinaticTransport } from '../../src/utils/transport';
import { canonicalDecimal, parseJsonLossless, stringifyJsonLossless } from '../../src/core/decimal';

interface ParseCase {
  name: string;
  json: string;
  field?: string;
  expect?: string;
  fields?: Record<string, string>;
  path?: Array<string | number>;
}

const CASES = vectors.parse as ParseCase[];

function expectations(c: ParseCase): Array<[Array<string | number>, string]> {
  if (c.fields) return Object.entries(c.fields).map(([k, v]) => [[k], v]);
  if (c.path) return [[c.path, c.expect!]];
  return [[[c.field!], c.expect!]];
}

function dig(root: unknown, path: Array<string | number>): unknown {
  return path.reduce<any>((node, key) => node?.[key], root);
}

function expectDecimal(actual: unknown, expected: string): void {
  expect(typeof actual).toBe('string'); // never a number
  expect(canonicalDecimal(actual as string)).toBe(canonicalDecimal(expected));
}

function check(c: ParseCase, root: unknown): void {
  for (const [path, value] of expectations(c)) expectDecimal(dig(root, path), value);
}

/** The generated API over a real axios whose adapter answers with raw response text. */
function api(reply: (config: { data?: unknown }) => string) {
  const sent: Array<{ data?: unknown }> = [];
  const instance = axios.create({
    adapter: async (config) => {
      sent.push(config);
      return { status: 200, statusText: 'OK', headers: {}, config, data: reply(config) };
    },
  });
  // the adapter hands back text; axios applies the request's transformResponse to it
  const transport = createFinaticTransport(instance, { maxRetries: 0, unwrapEnvelope: true });
  const configuration = new Configuration({});
  return {
    accounts: new AccountsApi(configuration, 'https://api.test', transport),
    orders: new OrdersApi(configuration, 'https://api.test', transport),
    sent,
  };
}

describe('decimal vectors: parser', () => {
  it.each(CASES)('$name', (c) => check(c, parseJsonLossless(c.json)));

  it('keeps ordinary numbers as numbers and leaves JSON strings alone', () => {
    const v = parseJsonLossless<Record<string, unknown>>(
      '{"sequence":42,"ratio":0.25,"clientOrderId":"1.50","tooPrecise":0.1000000000000000055511}'
    );
    expect(v).toMatchObject({ sequence: 42, ratio: 0.25, clientOrderId: '1.50' });
    expect(v['tooPrecise']).toBe('0.1000000000000000055511');
  });

  it('rejects invalid JSON like JSON.parse', () => {
    for (const bad of ['', '{', '{"a":}', '[1,]', '{"a":1}x', '{"a":01}', '{"a":1.}']) {
      expect(() => parseJsonLossless(bad)).toThrow(SyntaxError);
    }
  });
});

describe('decimal vectors: REST response', () => {
  it.each(CASES)('$name', async (c) => {
    const { accounts } = api(() => `{"success":{"data":${c.json}}}`);
    check(c, await accounts.list());
  });
});

describe('decimal vectors: realtime frame', () => {
  class FakeSocket {
    static last: FakeSocket;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    constructor(readonly url: string) {
      FakeSocket.last = this;
    }
    send(): void {}
    close(): void {}
  }
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it.each(CASES)('$name', async (c) => {
    const client = new RealtimeClient({
      getTicket: async () => ({ ticket: 'tk', url: 'wss://rt.test/ws', expiresAt: 'x' }),
      WebSocket: FakeSocket as never,
    });
    const received: unknown[] = [];
    client.subscribe({}, (m) => received.push(m.event));
    await flush();
    const socket = FakeSocket.last;
    socket.onmessage?.({
      data: '{"type":"ready","connectionId":"c1","subscriptions":[{"id":"s1"}],"heartbeatIntervalSeconds":30}',
    });
    socket.onmessage?.({
      data: `{"type":"event","sequence":1,"subscriptionId":"s1","event":{"eventId":"ev1","data":${c.json}}}`,
    });
    await flush();
    expect(received).toHaveLength(1);
    check(c, (received[0] as { data: unknown }).data);
    (client as unknown as { close(): void }).close();
  });
});

describe('decimal vectors: serialize', () => {
  it.each(vectors.serialize)('$name', async (c) => {
    const { orders, sent } = api(() => '{"success":{"data":{}}}');
    await orders.place({
      accountId: 'a1',
      idempotencyKey: 'k1',
      body: {
        order: { symbol: 'X', quantity: c.value, price: c.value, limitPrice: c.value },
      } as never,
    });
    const raw = String(sent[0]!.data);
    expect(raw).toContain(`"price":${c.expect_wire_number}`);
    expect(raw).toContain(`"quantity":${c.expect_wire_number}`);
    expectDecimal((parseJsonLossless(raw) as { order: { price: unknown } }).order.price, c.value);
  });

  it.each(vectors.serialize_float)('float $name', async (c) => {
    const { orders, sent } = api(() => '{"success":{"data":{}}}');
    await orders.place({
      accountId: 'a1',
      idempotencyKey: 'k1',
      body: {
        order: {
          symbol: 'X',
          quantity: Number(c.double),
          price: Number(c.double),
          orderQty: Number(c.double),
        },
      } as never,
    });
    const raw = String(sent[0]!.data);
    expect(raw).toContain(`"price":${c.expect_wire_number},`);
    expect(raw).toContain(`"quantity":${c.expect_wire_number},`);
    expect(raw).toContain(`"orderQty":${c.expect_wire_number}`);
  });

  it.each(vectors.serialize_float_reject)('rejects %s', (text) => {
    expect(() => stringifyJsonLossless({ price: Number(text) })).toThrow(TypeError);
  });

  it('legacy flat snake_case bodies and non-decimal strings', () => {
    const text = stringifyJsonLossless({ limit_price: '187.25', clientOrderId: '187.25', n: [1] });
    expect(text).toBe('{"limit_price":187.25,"clientOrderId":"187.25","n":[1]}');
  });
});
