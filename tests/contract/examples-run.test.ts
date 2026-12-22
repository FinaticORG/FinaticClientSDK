/**
 * Runs the examples against a scripted transport (no network): the calls they make must resolve to
 * data, walk pages and use the documented names.
 */
import { FinaticConnect } from '../../src/FinaticConnectCore';
import { printOrders } from '../../examples/paginate-orders';

function envelope(data: unknown, meta: unknown = null) {
  return {
    status: 200,
    headers: {},
    data: { trace_id: 't', success: { data, meta }, error: null },
  };
}

describe('examples/paginate-orders.ts', () => {
  it('walks every order and every fill through the documented calls', async () => {
    const replies = [
      envelope([{ id: 'o1' }], { has_more: true, next_page_token: 'p2' }),
      envelope([{ id: 'o2' }], { has_more: false, next_page_token: null }),
      envelope([{ id: 'f1' }], { has_more: false, next_page_token: null }),
    ];
    const axios = {
      defaults: { headers: { common: {} } },
      request: jest.fn(async () => replies.shift()),
    } as any;
    const finatic = new FinaticConnect({
      token: 'one-time',
      sdkConfig: { baseUrl: 'https://api.test', maxRetries: 0 } as never,
      axios,
    });
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await printOrders(finatic, 'acct_1', 'ord_1');
    } finally {
      log.mockRestore();
    }
    const urls = axios.request.mock.calls.map((call: any[]) => call[0].url as string);
    expect(urls).toEqual([
      'https://api.test/api/v1/accounts/acct_1/orders',
      'https://api.test/api/v1/accounts/acct_1/orders?pageToken=p2',
      'https://api.test/api/v1/accounts/acct_1/fills',
    ]);
  });
});
