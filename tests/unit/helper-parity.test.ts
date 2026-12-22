import { FinaticConnect } from '../../src';
import { unwrapEnvelope } from '../../src/utils/envelope';
import { getConfig } from '../../src/config';
import {
  FinaticError,
  newIdempotencyKey,
  paginate,
  requireIdempotencyKey,
  toFinaticError,
} from '../../src/utils';
import { FinaticConnect as Client } from '../../src/FinaticConnectCore';

function ok(data: unknown = { success: { data: [], meta: null }, error: null }) {
  return { status: 200, headers: {}, data };
}

function httpError(status: number, data: unknown, headers: Record<string, string> = {}) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, headers, data },
  });
}

function makeBase(results: unknown[]): any {
  const queue = [...results];
  return {
    defaults: { headers: { common: {} } },
    request: jest.fn(async () => {
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return next;
    }),
  };
}

function wrapperFor(base: any) {
  return new Client({
    token: 'one-time',
    sdkConfig: { baseUrl: 'https://api.test', apiEnvironment: 'live', maxRetries: 0 } as never,
    axios: base,
  });
}

describe('typed error', () => {
  it('parses the API error envelope', async () => {
    const base = makeBase([
      httpError(409, {
        trace_id: 'trace-1',
        error: {
          type: 'conflict',
          code: 'ORDER_CONFLICT',
          message: 'Order already exists',
          status: 409,
          field: 'order.symbol',
          details: { reason: 'dup' },
        },
      }),
    ]);
    const failure = wrapperFor(base).positions.list('a');
    await expect(failure).rejects.toBeInstanceOf(FinaticError);
    await expect(failure).rejects.toMatchObject({
      status: 409,
      code: 'ORDER_CONFLICT',
      message: 'Order already exists',
      field: 'order.symbol',
      traceId: 'trace-1',
      details: { reason: 'dup' },
      category: 'CONFLICT',
    });
  });

  it('extracts field from details, fields[] and 422 detail[].loc in that order', () => {
    const field = (data: unknown) => toFinaticError(httpError(422, data)).field;
    expect(field({ error: { message: 'x', details: { field: 'a.b' } } })).toBe('a.b');
    expect(field({ error: { message: 'x', fields: [{ path: 'qty', message: 'bad' }] } })).toBe(
      'qty'
    );
    expect(field({ detail: [{ loc: ['body', 'order', 'qty'], msg: 'bad' }] })).toBe(
      'body.order.qty'
    );
    expect(field({ error: { message: 'x' } })).toBeUndefined();
  });

  it('surfaces non-envelope and network failures as the same type', async () => {
    const html = toFinaticError(httpError(502, '<html>bad gateway</html>'));
    expect(html).toBeInstanceOf(FinaticError);
    expect(html.status).toBe(502);
    expect(html.message).toContain('502');
    const network = toFinaticError(
      Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
    );
    expect(network).toBeInstanceOf(FinaticError);
    expect(network.status).toBeUndefined();
    expect(network.message).toBe('Network Error');
  });

  it('records Retry-After seconds', () => {
    expect(toFinaticError(httpError(429, {}, { 'retry-after': '7' })).retryAfter).toBe(7);
  });
});

describe('transport retries on typed calls', () => {
  it('retries a keyed order write on 503 and sends the Idempotency-Key', async () => {
    const base = makeBase([httpError(503, {}), ok({ success: { data: { id: 'o1' } } })]);
    const wrapper = new Client({
      token: 'one-time',
      sdkConfig: { baseUrl: 'https://api.test', apiEnvironment: 'live', maxRetries: 2 } as never,
      axios: base,
    });
    const sleep = jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void) => {
      fn();
      return 0 as never;
    }) as never);
    try {
      await wrapper.createAccountOrder({
        accountId: 'a',
        idempotencyKey: 'key-1',
        body: { order: { symbol: 'AAPL' } } as never,
      });
    } finally {
      sleep.mockRestore();
    }
    expect(base.request).toHaveBeenCalledTimes(2);
    expect(base.request.mock.calls[1][0].headers['Idempotency-Key']).toBe('key-1');
  });
});

describe('idempotency keys', () => {
  it('rejects an empty key for place, modify and cancel before sending', () => {
    const base = makeBase([ok()]);
    const wrapper = wrapperFor(base);
    const body = { order: { symbol: 'AAPL' } } as never;
    expect(() => wrapper.createAccountOrder({ accountId: 'a', idempotencyKey: ' ', body })).toThrow(
      FinaticError
    );
    expect(() =>
      wrapper.modifyAccountOrder({ accountId: 'a', orderId: 'o', idempotencyKey: '', body })
    ).toThrow(/idempotencyKey/);
    expect(() =>
      wrapper.cancelAccountOrder({ accountId: 'a', orderId: 'o', idempotencyKey: '' })
    ).toThrow(/idempotencyKey/);
    expect(base.request).not.toHaveBeenCalled();
  });

  it('generates unique keys and passes valid ones through', () => {
    expect(newIdempotencyKey()).not.toBe(newIdempotencyKey());
    expect(requireIdempotencyKey('k', 'x')).toBe('k');
  });
});

describe('paginate', () => {
  // what a list call resolves to: the rows, with the page meta reachable via pageMeta()
  const page = (data: number[], meta: Record<string, unknown> | null) =>
    unwrapEnvelope({ success: { data, meta } }, 200) as number[];
  async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
    const out: T[] = [];
    for await (const row of it) out.push(row);
    return out;
  }

  it('walks token pages lazily', async () => {
    const seen: unknown[] = [];
    const pages = [
      page([1, 2], { has_more: true, next_page_token: 't1' }),
      page([3], { has_more: false }),
    ];
    const rows = await collect(
      paginate<number>(async (cursor) => {
        seen.push(cursor.pageToken);
        return pages.shift()!;
      })
    );
    expect(rows).toEqual([1, 2, 3]);
    expect(seen).toEqual([undefined, 't1']);
  });

  it('walks offset pages and throws PAGINATION_STALLED when the offset does not advance', async () => {
    const offsets: unknown[] = [];
    const pages = [
      page([1], { has_more: true, next_offset: 1 }),
      page([2], { has_more: true, next_offset: 1 }),
      page([3], { has_more: true, next_offset: 2 }),
    ];
    const rows: number[] = [];
    await expect(
      (async () => {
        for await (const row of paginate<number>(async (cursor) => {
          offsets.push(cursor.offset);
          return pages.shift()!;
        }))
          rows.push(row);
      })()
    ).rejects.toMatchObject({ code: 'PAGINATION_STALLED' });
    expect(rows).toEqual([1, 2]);
    expect(offsets).toEqual([undefined, 1]);
  });

  it('throws PAGINATION_STALLED on a repeated token', async () => {
    let calls = 0;
    const rows: number[] = [];
    await expect(
      (async () => {
        for await (const row of paginate<number>(async () => {
          calls += 1;
          return page([calls], { has_more: true, next_page_token: 'same' });
        }))
          rows.push(row);
      })()
    ).rejects.toMatchObject({ code: 'PAGINATION_STALLED' });
    expect(rows).toEqual([1, 2]);
  });

  it('throws the typed error when a later page fails', async () => {
    const pages: unknown[] = [
      page([1], { has_more: true, next_page_token: 't' }),
      { error: { code: 'BOOM', message: 'broke' }, trace_id: 'tr' },
    ];
    const seen: number[] = [];
    const run = async () => {
      for await (const row of paginate<number>(
        async () => unwrapEnvelope(pages.shift(), 200) as number[]
      ))
        seen.push(row);
    };
    await expect(run()).rejects.toMatchObject({ code: 'BOOM', traceId: 'tr' });
    expect(seen).toEqual([1]);
  });

  it('works for any generated list call through a closure', async () => {
    const base = makeBase([
      ok({ success: { data: [{ id: 1 }], meta: { has_more: true, next_page_token: 'n' } } }),
      ok({ success: { data: [{ id: 2 }], meta: { has_more: false } } }),
    ]);
    const wrapper = wrapperFor(base);
    const rows = await collect(
      paginate<{ id: number }>(
        (c) => wrapper.fills.list('a', { ...c }) as unknown as Promise<{ id: number }[]>
      )
    );
    expect(rows).toEqual([{ id: 1 }, { id: 2 }]);
    expect(String(base.request.mock.calls[1][0].url)).toContain('pageToken=n');
  });
});

describe('environment()', () => {
  const saved = process.env['FINATIC_API_ENVIRONMENT'];
  afterEach(() => {
    FinaticConnect.reset();
    if (saved === undefined) delete process.env['FINATIC_API_ENVIRONMENT'];
    else process.env['FINATIC_API_ENVIRONMENT'] = saved;
  });

  it('reports sandbox for a sandbox key, live for a live key, and honours an explicit override', () => {
    delete process.env['FINATIC_API_ENVIRONMENT'];
    const make = (sdkConfig: object) => new FinaticConnect({ token: 't', sdkConfig } as never);
    expect(make({ apiKey: 'fntc_sandbox_abc' }).environment()).toBe('sandbox');
    expect(make({ apiKey: 'fntc_live_abc' }).environment()).toBe('live');
    expect(make({ apiKey: 'fntc_sandbox_abc', apiEnvironment: 'live' }).environment()).toBe('live');
  });
});

describe('axios compatibility of FinaticError', () => {
  it('still looks like the AxiosError earlier versions threw', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const axiosLib = require('axios');
    const base = makeBase([
      httpError(404, { trace_id: 't1', error: { code: 'ORDER_NOT_FOUND', message: 'nope' } }),
    ]);
    let caught: any;
    try {
      await wrapperFor(base).positions.list('a');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(FinaticError);
    expect(caught).toBeInstanceOf(axiosLib.AxiosError);
    expect(axiosLib.isAxiosError(caught)).toBe(true);
    expect(caught.isAxiosError).toBe(true);
    expect(caught.response?.status).toBe(404);
    expect(caught.response?.data.error.code).toBe('ORDER_NOT_FOUND');
    expect(caught.code).toBe('ORDER_NOT_FOUND');
    expect(caught.traceId).toBe('t1');
  });
});

describe('field extraction from details.errors', () => {
  it('uses the first details.errors[].loc', () => {
    const err = toFinaticError({
      response: {
        status: 422,
        headers: {},
        data: {
          trace_id: 't1',
          error: {
            type: 'VALIDATION',
            code: 'VALIDATION_ERROR',
            message: 'Invalid order payload for broker: assetType: Field required',
            status: 422,
            details: { errors: [{ type: 'missing', loc: ['assetType'], msg: 'Field required' }] },
          },
        },
      },
    });
    expect(err.field).toBe('assetType');
    expect(err.traceId).toBe('t1');
    expect(err.status).toBe(422);
  });
});

describe('X-Finatic-Environment header', () => {
  const saved = process.env['FINATIC_API_ENVIRONMENT'];
  beforeEach(() => {
    delete process.env['FINATIC_API_ENVIRONMENT'];
  });
  afterAll(() => {
    if (saved === undefined) delete process.env['FINATIC_API_ENVIRONMENT'];
    else process.env['FINATIC_API_ENVIRONMENT'] = saved;
  });

  async function headerFor(sdkConfig: any, options?: any): Promise<unknown> {
    const base = makeBase([ok()]);
    const wrapper = new Client({
      token: 'one-time',
      sdkConfig: { baseUrl: 'https://api.test', maxRetries: 0, ...sdkConfig },
      axios: base,
    });
    await wrapper.accounts.list(
      options?.environment ? { xFinaticEnvironment: options.environment } : {}
    );
    const sent = base.request.mock.calls[0][0].headers ?? {};
    return sent['X-Finatic-Environment'];
  }

  it('is omitted when nothing chose an environment (session decides)', async () => {
    expect(await headerFor(getConfig({ baseUrl: 'https://api.test' }))).toBeUndefined();
  });

  it('is sent when explicit, from an env var, from an API key or per call', async () => {
    expect(await headerFor(getConfig({ apiEnvironment: 'sandbox' }))).toBe('sandbox');
    expect(await headerFor(getConfig({ apiEnvironment: 'live' }))).toBe('live');
    expect(await headerFor(getConfig({ apiKey: 'fntc_sandbox_abc' }))).toBe('sandbox');
    expect(await headerFor(getConfig({ apiKey: 'fntc_live_abc' }))).toBe('live');
    expect(await headerFor(getConfig({ environment: 'sandbox' }))).toBe('sandbox');
    expect(await headerFor(getConfig({}), { environment: 'sandbox' })).toBe('sandbox');
    process.env['FINATIC_API_ENVIRONMENT'] = 'sandbox';
    expect(await headerFor(getConfig({}))).toBe('sandbox');
  });

  it('is omitted on session start when not explicit, and sent when explicit', async () => {
    const start = async (sdkConfig: any) => {
      const base = makeBase([
        ok({ success: { data: { session_id: 's', company_id: 'c' } }, error: null }),
      ]);
      const wrapper = new Client({
        token: 'one-time',
        sdkConfig: { baseUrl: 'https://api.test', maxRetries: 0, ...sdkConfig },
        axios: base,
      });
      await wrapper.startSession('tok');
      return (base.request.mock.calls[0][0].headers ?? {})['X-Finatic-Environment'];
    };
    expect(await start(getConfig({}))).toBeUndefined();
    expect(await start(getConfig({ apiEnvironment: 'sandbox' }))).toBe('sandbox');
  });
});
