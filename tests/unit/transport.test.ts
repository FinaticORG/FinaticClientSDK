import {
  backoffDelay,
  createFinaticTransport,
  isRetryableRequest,
  parseRetryAfter,
} from '../../src/utils/transport';
import { SDK_HEADER_VALUE } from '../../src/version';
import { FinaticConnect } from '../../src/FinaticConnectCore';
import {
  CatalogEnvironment,
  FDXAccountGrantBatchRevokeConfirmationEnum,
  OrderSchemaActionEnum,
  ValueHistoryGroupByEnum,
} from '../../src/index';

function clientFor(base: any, sdkConfig: Record<string, unknown> = {}) {
  return new FinaticConnect({
    token: 'one-time',
    sdkConfig: { baseUrl: 'https://api.test', apiEnvironment: 'live', ...sdkConfig } as never,
    axios: base,
  });
}

function ok(data: unknown = { success: { data: [], meta: null }, error: null }) {
  return { status: 200, headers: {}, data };
}

function httpError(status: number, headers: Record<string, string> = {}) {
  return Object.assign(new Error(`HTTP ${status}`), {
    isAxiosError: true,
    response: { status, headers, data: { error: { code: 'X' } } },
  });
}

function networkError() {
  return Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' });
}

function makeBase(results: unknown[]): any {
  const queue = [...results];
  return {
    defaults: { headers: { common: {} } },
    request: jest.fn(async () => {
      const next = queue.shift();
      if (next instanceof Error) {
        throw next;
      }
      return next;
    }),
  };
}

function transport(base: any, maxRetries = 3) {
  const sleep = jest.fn(async (_ms: number) => undefined);
  const wrapped = createFinaticTransport(base, {
    maxRetries,
    sleep,
    random: () => 0.5,
    now: () => Date.parse('2026-12-12T00:00:00Z'),
  });
  return { wrapped, sleep };
}

describe('SDK identification header', () => {
  it('adds X-Finatic-SDK and keeps existing headers', async () => {
    const base = makeBase([ok()]);
    const { wrapped } = transport(base);
    await wrapped.request({ method: 'GET', url: '/x', headers: { 'x-request-id': 'r1' } });
    expect(base.request).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Finatic-SDK': SDK_HEADER_VALUE,
          'x-request-id': 'r1',
        }),
      })
    );
    expect(SDK_HEADER_VALUE).toMatch(/^@finatic\/client\/\d+\.\d+\.\d+/);
  });

  it('is sent by generated calls', async () => {
    const base = makeBase([ok()]);
    const wrapper = clientFor(base);
    await wrapper.positions.list({ accountId: 'acct_1' });
    expect(base.request.mock.calls[0][0].headers['X-Finatic-SDK']).toBe(SDK_HEADER_VALUE);
  });

  it('does not touch the caller axios instance', async () => {
    const base = makeBase([ok()]);
    const { wrapped } = transport(base);
    expect(wrapped.defaults).toBe(base.defaults);
    expect(wrapped.request).not.toBe(base.request);
  });
});

describe('retry policy', () => {
  it('retries GET on 503 then succeeds, with jittered backoff', async () => {
    const base = makeBase([httpError(503), httpError(502), ok()]);
    const { wrapped, sleep } = transport(base);
    const res = await wrapped.request({ method: 'GET', url: '/x' });
    expect(res.status).toBe(200);
    expect(base.request).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([250, 500]);
  });

  it('retries on network errors', async () => {
    const base = makeBase([networkError(), ok()]);
    const { wrapped } = transport(base);
    await expect(wrapped.request({ method: 'GET', url: '/x' })).resolves.toMatchObject({
      status: 200,
    });
    expect(base.request).toHaveBeenCalledTimes(2);
  });

  it('honors Retry-After seconds on 429', async () => {
    const base = makeBase([httpError(429, { 'retry-after': '2' }), ok()]);
    const { wrapped, sleep } = transport(base);
    await wrapped.request({ method: 'GET', url: '/x' });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('stops retrying when Retry-After exceeds 60s', async () => {
    const base = makeBase([httpError(429, { 'Retry-After': '120' }), ok()]);
    const { wrapped, sleep } = transport(base);
    await expect(wrapped.request({ method: 'GET', url: '/x' })).rejects.toThrow('HTTP 429');
    expect(sleep).not.toHaveBeenCalled();
    expect(base.request).toHaveBeenCalledTimes(1);
  });

  it('gives up after maxRetries and rethrows the last error', async () => {
    const base = makeBase([httpError(504), httpError(504), httpError(504)]);
    const { wrapped } = transport(base, 2);
    await expect(wrapped.request({ method: 'GET', url: '/x' })).rejects.toThrow('HTTP 504');
    expect(base.request).toHaveBeenCalledTimes(3);
  });

  it('does not retry other statuses', async () => {
    const base = makeBase([httpError(500), ok()]);
    const { wrapped } = transport(base);
    await expect(wrapped.request({ method: 'GET', url: '/x' })).rejects.toThrow('HTTP 500');
    expect(base.request).toHaveBeenCalledTimes(1);
  });

  it('never retries a POST without an Idempotency-Key', async () => {
    const base = makeBase([httpError(503), ok()]);
    const { wrapped } = transport(base);
    await expect(wrapped.request({ method: 'POST', url: '/x', data: '{}' })).rejects.toThrow(
      'HTTP 503'
    );
    expect(base.request).toHaveBeenCalledTimes(1);
  });

  it('retries POST and DELETE that carry an Idempotency-Key', async () => {
    for (const method of ['POST', 'DELETE']) {
      const base = makeBase([networkError(), ok()]);
      const { wrapped } = transport(base);
      await wrapped.request({ method, url: '/x', headers: { 'Idempotency-Key': 'k1' } });
      expect(base.request).toHaveBeenCalledTimes(2);
    }
  });

  it('does not retry cancellations', async () => {
    const cancel = Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' });
    const base = makeBase([cancel, ok()]);
    const { wrapped } = transport(base);
    await expect(wrapped.request({ method: 'GET', url: '/x' })).rejects.toThrow('canceled');
    expect(base.request).toHaveBeenCalledTimes(1);
  });

  it('maxRetries 0 disables retries', async () => {
    const base = makeBase([httpError(503), ok()]);
    const { wrapped } = transport(base, 0);
    await expect(wrapped.request({ method: 'GET', url: '/x' })).rejects.toThrow('HTTP 503');
  });

  it('retries a resolved retryable response when validateStatus accepts it', async () => {
    const base = makeBase([{ status: 503, headers: {}, data: {} }, ok()]);
    const { wrapped } = transport(base);
    await expect(wrapped.request({ method: 'GET', url: '/x' })).resolves.toMatchObject({
      status: 200,
    });
  });
});

describe('retry helpers', () => {
  it('classifies idempotent requests', () => {
    expect(isRetryableRequest('get', {})).toBe(true);
    expect(isRetryableRequest(undefined, {})).toBe(true);
    expect(isRetryableRequest('PATCH', { 'idempotency-key': ' ' })).toBe(false);
    expect(isRetryableRequest('PATCH', { 'idempotency-key': 'abc' })).toBe(true);
    expect(isRetryableRequest('CONNECT', { 'Idempotency-Key': 'abc' })).toBe(false);
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    const now = Date.parse('2026-12-12T00:00:00Z');
    expect(parseRetryAfter('3', now)).toBe(3000);
    expect(parseRetryAfter('Sat, 12 Dec 2026 00:00:05 GMT', now)).toBe(5000);
    expect(parseRetryAfter('Fri, 11 Dec 2026 00:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(undefined, now)).toBeUndefined();
  });

  it('caps backoff at 8s with full jitter', () => {
    expect(backoffDelay(0, () => 0.999)).toBe(499);
    expect(backoffDelay(10, () => 0.999)).toBe(7992);
    expect(backoffDelay(3, () => 0)).toBe(0);
  });
});

describe('order fills pagination', () => {
  it('walks offset pages and stops when has_more is false', async () => {
    const base = makeBase([
      ok({ success: { data: [{ id: 1 }, { id: 2 }], meta: { has_more: true, next_offset: 2 } } }),
      ok({ success: { data: [{ id: 3 }], meta: { has_more: false, next_offset: null } } }),
    ]);
    const wrapper = clientFor(base);
    const rows: unknown[] = [];
    for await (const row of wrapper.iterateAccountOrderFills({
      accountId: 'a',
      orderId: 'o',
      limit: 2,
    })) {
      rows.push(row);
    }
    expect(rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    const query = (i: number) =>
      Object.fromEntries(new URL(base.request.mock.calls[i][0].url).searchParams.entries());
    expect(query(0)).toEqual({ limit: '2' });
    expect(query(1)).toEqual({ limit: '2', offset: '2' });
  });

  it('throws PAGINATION_STALLED on a non-advancing offset, after the rows already read', async () => {
    const base = makeBase([
      ok({ success: { data: [{ id: 1 }], meta: { has_more: true, next_offset: 0 } } }),
    ]);
    const wrapper = clientFor(base);
    const rows: unknown[] = [];
    await expect(
      (async () => {
        for await (const row of wrapper.iterateAccountOrderFills({
          accountId: 'a',
          orderId: 'o',
        })) {
          rows.push(row);
        }
      })()
    ).rejects.toMatchObject({ code: 'PAGINATION_STALLED' });
    expect(rows).toHaveLength(1);
    expect(base.request).toHaveBeenCalledTimes(1);
  });

  it('throws on an API error envelope', async () => {
    const base = makeBase([ok({ success: null, error: { code: 'NOT_FOUND', message: 'nope' } })]);
    const wrapper = clientFor(base);
    const iterate = async () => {
      for await (const _row of wrapper.iterateAccountOrderFills({ accountId: 'a', orderId: 'o' })) {
        // drain
      }
    };
    await expect(iterate()).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'nope' });
  });
});

describe('portfolio, analytics, fills and catalog calls', () => {
  function wrapperFor(results: unknown[]) {
    const base = makeBase(results);
    const wrapper = clientFor(base);
    const call = (index: number) => {
      const request = base.request.mock.calls[index][0];
      const url = new URL(request.url);
      return {
        request,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
      };
    };
    return { wrapper, call };
  }

  it('calls history, allocation and realized P&L routes with their query', async () => {
    const { wrapper, call } = wrapperFor(Array.from({ length: 6 }, () => ok()));
    await wrapper.portfolio.valueHistory({
      startDate: '2026-01-01',
      groupBy: ValueHistoryGroupByEnum.Account,
    });
    await wrapper.analytics.valueHistory({ accountId: 'a', endDate: '2026-02-01' });
    await wrapper.portfolio.allocation({ asOf: '2026-03-01' });
    await wrapper.analytics.allocation({ accountId: 'a' });
    await wrapper.portfolio.realizedPnl({ startDate: '2026-01-01' });
    await wrapper.analytics.realizedPnl({ accountId: 'a' });
    expect(call(0)).toMatchObject({
      path: '/api/v1/accounts/history',
      query: { startDate: '2026-01-01', groupBy: ValueHistoryGroupByEnum.Account },
    });
    expect(call(1)).toMatchObject({
      path: '/api/v1/accounts/a/history',
      query: { endDate: '2026-02-01' },
    });
    expect(call(2)).toMatchObject({
      path: '/api/v1/accounts/allocation',
      query: { asOf: '2026-03-01' },
    });
    expect(call(3).path).toBe('/api/v1/accounts/a/allocation');
    expect(call(4).path).toBe('/api/v1/accounts/realized-pnl');
    expect(call(5).path).toBe('/api/v1/accounts/a/realized-pnl');
  });

  it('walks account fills by page token', async () => {
    const { wrapper, call } = wrapperFor([
      ok({ success: { data: [{ id: 1 }], meta: { has_more: true, next_page_token: 't1' } } }),
      ok({ success: { data: [{ id: 2 }], meta: { has_more: false, next_page_token: null } } }),
    ]);
    const rows: unknown[] = [];
    for await (const row of wrapper.iterateAccountFills({
      accountId: 'a',
      startDate: '2026-01-01T00:00:00Z',
      limit: 1,
    })) {
      rows.push(row);
    }
    expect(rows).toEqual([{ id: 1 }, { id: 2 }]);
    expect(call(0).path).toBe('/api/v1/accounts/a/fills');
    expect(call(0).query).toEqual({ startDate: '2026-01-01T00:00:00Z', limit: '1' });
    expect(call(1).query).toEqual({
      startDate: '2026-01-01T00:00:00Z',
      limit: '1',
      pageToken: 't1',
    });
  });

  it('batch revokes grants with an idempotency key and rejects a missing one', async () => {
    const { wrapper, call } = wrapperFor([ok()]);
    const body = {
      grantIds: ['g1'],
      declaredCount: 1,
      confirmation: FDXAccountGrantBatchRevokeConfirmationEnum.RevokeListedGrants,
    };
    await expect(
      wrapper.accountGrants.batchRevoke({ body, idempotencyKey: undefined as never })
    ).rejects.toThrow('idempotencyKey');
    await wrapper.accountGrants.batchRevoke({ body, idempotencyKey: 'k1' });
    const { request, path } = call(0);
    expect(request.method).toBe('POST');
    expect(path).toBe('/api/v1/account-grants/batch-revoke');
    expect(JSON.parse(request.data)).toEqual(body);
    expect(request.headers['Idempotency-Key']).toBe('k1');
  });

  it('reads the public catalog and a broker order schema', async () => {
    const { wrapper, call } = wrapperFor([ok(), ok()]);
    await wrapper.integrations.list({ environment: CatalogEnvironment.Sandbox });
    await wrapper.integrations.orderSchema({
      broker: 'alpaca',
      action: OrderSchemaActionEnum.Place,
      assetType: 'equity',
    });
    expect(call(0)).toMatchObject({
      path: '/api/v1/integrations',
      query: { environment: 'sandbox' },
    });
    expect(call(1)).toMatchObject({
      path: '/api/v1/integrations/alpaca/order-schema',
      query: { action: OrderSchemaActionEnum.Place, assetType: 'equity' },
    });
  });
});
