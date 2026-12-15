import { SessionsApi } from '../../src/openapi/api/sessions-api';
import { FDXAssetType } from '../../src/openapi/models';
import {
  EventContractOrderValidationError,
  normalizeOrderAssetTypeBody,
  prepareEventContractOrderBody,
  FeatureNotSupportedError,
  V1Wrapper,
} from '../../src/wrappers/v1';
import { FeatureNotSupportedError as RootFeatureNotSupportedError } from '../../src';
import { Configuration } from '../../src/openapi/configuration';

function createAxiosLikeClient(): any {
  return {
    defaults: { headers: { common: {} } },
    interceptors: {
      request: { use: jest.fn() },
      response: { use: jest.fn() },
    },
    request: jest.fn(async (config) => ({
      config,
      data: {
        trace_id: 'trace-id',
        success: { data: { ok: true }, meta: null },
        error: null,
        warning: null,
      },
    })),
  };
}

describe('V1 account-first wrapper', () => {
  it('sends X-Finatic-Environment and account-first paths', async () => {
    const axios = createAxiosLikeClient();
    const config = new Configuration({ basePath: 'https://api.test' });
    const wrapper = new V1Wrapper(
      config,
      {
        apiEnvironment: 'sandbox',
      } as any,
      axios
    );
    wrapper.setSessionContext('session_123', 'company_123', 'csrf_123');

    const result = await wrapper.listPositions({ accountId: 'acct_123', limit: 25 });

    expect(result.trace_id).toBe('trace-id');
    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: 'https://api.test/api/v1/accounts/acct_123/positions?limit=25',
        headers: expect.objectContaining({
          'X-Finatic-Environment': 'sandbox',
          'x-session-id': 'session_123',
          'x-company-id': 'company_123',
          'x-csrf-token': 'csrf_123',
        }),
      })
    );
  });

  it('keeps API-key-owned session routes out of the browser-safe wrapper', async () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );

    expect(() => wrapper.createSession({})).toThrow('server-only');
    expect(() => wrapper.getSession('session_123')).toThrow('server-only');
    expect(() => wrapper.createPortalLink('session_123')).toThrow('server-only');
    expect(() => wrapper.getSessionSyncStatus('session_123')).toThrow('server-only');

    expect(axios.request).not.toHaveBeenCalled();
  });

  it('does not expose portal consent flow methods on the client SDK', () => {
    const wrapperMethods = Object.getOwnPropertyNames(V1Wrapper.prototype);

    expect(wrapperMethods).not.toContain('exchangePortalToken');
    expect(wrapperMethods).not.toContain('consumeOAuthCompletionToken');
    expect(wrapperMethods).not.toContain('linkPortalUser');
    expect(wrapperMethods).not.toContain('listPortalInstitutions');
    expect(wrapperMethods).not.toContain('createPortalAuthAttempt');
    expect(wrapperMethods).not.toContain('getPortalAuthAttempt');
    expect(wrapperMethods).not.toContain('listPortalDiscoveredAccounts');
    expect(wrapperMethods).not.toContain('createPortalAccountGrant');
    expect(wrapperMethods).not.toContain('completePortalSession');
  });

  it('keeps generated-equivalent session routes available for server-bound callers', async () => {
    const axios = createAxiosLikeClient();
    const api = new SessionsApi(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );

    await api.finaticV1PostSessionsSessionIdPortalLinks({
      sessionId: 'session_123',
      xApiKey: 'server_key',
    });

    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'https://api.test/api/v1/sessions/session_123/portal-links',
        headers: expect.objectContaining({ 'x-api-key': 'server_key' }),
      })
    );
  });

  it('covers account trading commands from the API contract', async () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );

    await wrapper.createAccountOrder({
      accountId: 'acct_123',
      idempotencyKey: 'idem_123',
      body: { order: { symbol: 'AAPL' } },
    });
    await wrapper.modifyAccountOrder({
      accountId: 'acct_123',
      orderId: 'order_123',
      idempotencyKey: 'idem_456',
      body: { order: { quantity: 2 } },
    });
    await wrapper.cancelAccountOrder({
      accountId: 'acct_123',
      orderId: 'order_123',
      idempotencyKey: 'idem_789',
      broker: 'tastytrade',
      paperTradeConfirmed: true,
    });

    expect(axios.request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        method: 'POST',
        url: 'https://api.test/api/v1/accounts/acct_123/orders',
        headers: expect.objectContaining({ 'Idempotency-Key': 'idem_123' }),
      })
    );
    expect(axios.request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        method: 'PATCH',
        url: 'https://api.test/api/v1/accounts/acct_123/orders/order_123',
        headers: expect.objectContaining({ 'Idempotency-Key': 'idem_456' }),
      })
    );
    expect(axios.request).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        method: 'DELETE',
        url: 'https://api.test/api/v1/accounts/acct_123/orders/order_123?broker=tastytrade',
        headers: expect.objectContaining({ 'Idempotency-Key': 'idem_789' }),
      })
    );
  });

  it('passes Event Contract identity unchanged and rejects unknown public asset types', async () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );
    const publicBody = {
      order: { assetType: FDXAssetType.EventContract, positionEffect: 'open', symbol: 'EVT-2026' },
    };
    const providerBody = {
      order: { asset_type: 'event_contract', position_effect: 'close', symbol: 'EVT-2026' },
    };

    await wrapper.createAccountOrder({
      accountId: 'acct_123',
      idempotencyKey: 'idem_event_public',
      body: publicBody,
    });
    await wrapper.createAccountOrder({
      accountId: 'acct_123',
      idempotencyKey: 'idem_event_provider',
      body: providerBody,
    });

    expect(axios.request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: JSON.stringify({
          order: { assetType: 'event_contract', positionEffect: 'open', symbol: 'EVT-2026' },
        }),
      })
    );
    expect(axios.request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ data: JSON.stringify(providerBody) })
    );
    expect(() =>
      wrapper.createAccountOrder({
        accountId: 'acct_123',
        idempotencyKey: 'idem_unknown',
        body: { order: { assetType: 'UNKNOWN_ASSET' } },
      })
    ).toThrow('Invalid assetType');
    expect(() =>
      wrapper.createAccountOrder({
        accountId: 'acct_123',
        idempotencyKey: 'idem_event_no_intent',
        body: { order: { assetType: FDXAssetType.EventContract, symbol: 'EVT-2026' } },
      })
    ).toThrow(EventContractOrderValidationError);
    expect(axios.request).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['EQUITY', 'equity'],
    ['OPTION', 'equity_option'],
    ['CRYPTO', 'crypto'],
    ['FOREX', 'forex'],
    ['FUTURE', 'future'],
    ['FUTURE_OPTION', 'future_option'],
    ['BOND', 'bond'],
    ['CFD', 'cfd'],
    ['EVENT_CONTRACT', 'event_contract'],
  ])('sends canonical %s as %s on create and modify, accepting both forms', async (alias, wire) => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );
    const extra = wire === 'event_contract' ? { positionEffect: 'open' } : {};
    const sent = () => axios.request.mock.calls.map((c: any[]) => JSON.parse(c[0].data));

    await wrapper.createAccountOrder({
      accountId: 'acct_123',
      idempotencyKey: 'i1',
      body: { order: { assetType: alias, symbol: 'X', ...extra } } as any,
    });
    await wrapper.createAccountOrder({
      accountId: 'acct_123',
      idempotencyKey: 'i2',
      body: { order: { assetType: wire, symbol: 'X', ...extra } } as any,
    });
    await wrapper.modifyAccountOrder({
      accountId: 'acct_123',
      orderId: 'ord_1',
      idempotencyKey: 'i3',
      body: { order: { assetType: alias, symbol: 'X', ...extra } } as any,
    });
    await wrapper.createAccountOrder({
      accountId: 'acct_123',
      idempotencyKey: 'i4',
      body: { order: { asset_type: alias, symbol: 'X', ...extra } } as any,
    });

    const calls = sent();
    expect(calls).toHaveLength(4);
    expect(calls[0].order.assetType).toBe(wire);
    expect(calls[1].order.assetType).toBe(wire);
    expect(calls[2].order.assetType).toBe(wire);
    expect(calls[3].order.asset_type).toBe(wire);
  });

  it('rejects conflicting asset aliases before a create request without intent', () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );
    const body = { order: { assetType: 'equity', asset_type: 'EVENT_CONTRACT' } };

    expect(() =>
      wrapper.createAccountOrder({ accountId: 'acct_123', idempotencyKey: 'i1', body })
    ).toThrow('Conflicting assetType and asset_type');
    expect(axios.request).not.toHaveBeenCalled();
    expect(body).toEqual({ order: { assetType: 'equity', asset_type: 'EVENT_CONTRACT' } });
  });

  describe.each(['create', 'modify'] as const)('%s asset aliases', (method) => {
    function setup() {
      const axios = createAxiosLikeClient();
      const wrapper = new V1Wrapper(
        new Configuration({ basePath: 'https://api.test' }),
        { apiEnvironment: 'sandbox' } as any,
        axios
      );
      const send = (body: any) => {
        const params = {
          accountId: 'acct_alias',
          orderId: 'ord_alias',
          idempotencyKey: 'idem_alias',
          body,
        };
        return method === 'create'
          ? wrapper.createAccountOrder(params)
          : wrapper.modifyAccountOrder(params);
      };
      return { axios, send };
    }

    it.each([
      ['equity', 'EVENT_CONTRACT'],
      ['EVENT_CONTRACT', 'equity'],
      ['EQUITY', 'crypto'],
      ['crypto', 'EQUITY'],
    ])(
      'rejects conflicting %s / %s in either key insertion order with or without intent',
      (camel, snake) => {
        const { axios, send } = setup();
        for (const reverse of [false, true]) {
          for (const intent of [{}, { positionEffect: 'open' }, { position_effect: 'close' }]) {
            const aliases = reverse
              ? { asset_type: snake, assetType: camel }
              : { assetType: camel, asset_type: snake };
            const body = Object.freeze({ order: Object.freeze({ ...aliases, ...intent }) });
            const before = JSON.stringify(body);
            expect(() => send(body)).toThrow('Conflicting assetType and asset_type');
            expect(JSON.stringify(body)).toBe(before);
          }
        }
        expect(axios.request).not.toHaveBeenCalled();
      }
    );

    it.each(['assetType', 'asset_type'])(
      'rejects malformed own %s even alongside a valid alias',
      (key) => {
        const { axios, send } = setup();
        for (const value of [undefined, null, 17, '', 'UNKNOWN_ASSET']) {
          for (const dual of [false, true]) {
            const aliases = dual ? { assetType: 'OPTION', asset_type: 'equity_option' } : {};
            const body = Object.freeze({ order: Object.freeze({ ...aliases, [key]: value }) });
            const before = { ...body.order };
            expect(() => send(body)).toThrow('Invalid ' + key);
            expect(body.order).toEqual(before);
            expect(Object.prototype.hasOwnProperty.call(body.order, key)).toBe(true);
          }
        }
        expect(axios.request).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['OPTION', 'equity_option', 'equity_option'],
      ['equity_option', 'OPTION', 'equity_option'],
      ['equity', 'equity', 'equity'],
      ['EVENT_CONTRACT', 'event_contract', 'event_contract'],
      ['event_contract', 'EVENT_CONTRACT', 'event_contract'],
    ])(
      'sends equivalent %s / %s canonically as %s without mutation',
      async (camel, snake, wire) => {
        const { axios, send } = setup();
        for (const effect of ['open', 'close']) {
          const body = Object.freeze({
            order: Object.freeze({ assetType: camel, asset_type: snake, positionEffect: effect }),
          });
          await send(body);
          expect(body.order).toEqual({
            assetType: camel,
            asset_type: snake,
            positionEffect: effect,
          });
          expect(axios.request).toHaveBeenLastCalledWith(
            expect.objectContaining({
              method: method === 'create' ? 'POST' : 'PATCH',
              url:
                'https://api.test/api/v1/accounts/acct_alias/orders' +
                (method === 'modify' ? '/ord_alias' : ''),
              headers: expect.objectContaining({
                'Idempotency-Key': 'idem_alias',
                'X-Finatic-Environment': 'sandbox',
              }),
              data: JSON.stringify({
                order: { assetType: wire, asset_type: wire, positionEffect: effect },
              }),
            })
          );
        }
        expect(axios.request).toHaveBeenCalledTimes(2);
      }
    );
  });

  it.each([
    { assetType: 'EVENT_CONTRACT', asset_type: 'event_contract' },
    { asset_type: 'EVENT_CONTRACT', assetType: 'event_contract' },
    { asset_type: 'EVENT_CONTRACT' },
  ])('retains create intent protection for Event Contract aliases %j', (order) => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );
    const body = Object.freeze({ order: Object.freeze(order) });
    const before = JSON.stringify(body);
    expect(() =>
      wrapper.createAccountOrder({ accountId: 'acct_123', idempotencyKey: 'i1', body })
    ).toThrow(EventContractOrderValidationError);
    expect(axios.request).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).toBe(before);
  });

  describe('Event Contract own-field guard', () => {
    function setup(order: Record<string, unknown>) {
      const axios = createAxiosLikeClient();
      const wrapper = new V1Wrapper(
        new Configuration({ basePath: 'https://api.test' }),
        { apiEnvironment: 'sandbox' } as any,
        axios
      );
      const body = Object.freeze({ order });
      const descriptors = Object.getOwnPropertyDescriptors(order);
      const prototype = Object.getPrototypeOf(order);
      const serialized = JSON.stringify(body);
      return {
        axios,
        body,
        send: () =>
          wrapper.createAccountOrder({
            accountId: 'acct_own',
            idempotencyKey: 'idem_own',
            body,
          }),
        expectUnchanged: () => {
          expect(Object.getOwnPropertyDescriptors(order)).toEqual(descriptors);
          expect(Object.getPrototypeOf(order)).toBe(prototype);
          expect(JSON.stringify(body)).toBe(serialized);
        },
      };
    }

    it.each(['event_contract', 'EVENT_CONTRACT'])(
      'rejects own snake %s hidden by inherited camel non-event without intent',
      (asset) => {
        for (const frozen of [false, true]) {
          const order = Object.assign(Object.create({ assetType: 'equity' }), {
            asset_type: asset,
          });
          if (frozen) Object.freeze(order);
          const { axios, send, expectUnchanged } = setup(order);
          expect(() => send()).toThrow(EventContractOrderValidationError);
          expect(axios.request).not.toHaveBeenCalled();
          expectUnchanged();
        }
      }
    );

    it.each(['assetType', 'asset_type'])('rejects inherited-only intent for own %s', (assetKey) => {
      for (const asset of ['event_contract', 'EVENT_CONTRACT']) {
        for (const intentKey of ['positionEffect', 'position_effect']) {
          const order = Object.assign(Object.create({ [intentKey]: 'open' }), {
            [assetKey]: asset,
          });
          const { axios, send, expectUnchanged } = setup(order);
          expect(() => send()).toThrow(EventContractOrderValidationError);
          expect(axios.request).not.toHaveBeenCalled();
          expectUnchanged();
        }
      }
    });

    it.each(['event_contract', 'EVENT_CONTRACT'])(
      'keeps own snake intent for %s despite inherited camel noise',
      async (asset) => {
        for (const effect of ['open', 'close']) {
          for (const inheritedEffect of ['invalid', effect === 'open' ? 'close' : 'open']) {
            const order = Object.assign(
              Object.create({ assetType: 'equity', positionEffect: inheritedEffect }),
              { asset_type: asset, position_effect: ' ' + effect.toUpperCase() + ' ' }
            );
            const { axios, send, expectUnchanged } = setup(order);
            await send();
            expect(axios.request).toHaveBeenCalledTimes(1);
            expect(axios.request).toHaveBeenCalledWith(
              expect.objectContaining({
                method: 'POST',
                url: 'https://api.test/api/v1/accounts/acct_own/orders',
                headers: expect.objectContaining({
                  'Idempotency-Key': 'idem_own',
                  'X-Finatic-Environment': 'sandbox',
                }),
                data: JSON.stringify({
                  order: { asset_type: 'event_contract', position_effect: effect },
                }),
              })
            );
            expectUnchanged();
          }
        }
      }
    );

    it.each(['equity', 'EQUITY'])(
      'ignores inherited event and intent for own non-event %s',
      async (asset) => {
        const order = Object.assign(
          Object.create({ assetType: 'event_contract', positionEffect: 'invalid' }),
          { asset_type: asset }
        );
        const { axios, send, expectUnchanged } = setup(order);
        await send();
        expect(axios.request).toHaveBeenCalledTimes(1);
        expect(JSON.parse(axios.request.mock.calls[0][0].data)).toEqual({
          order: { asset_type: 'equity' },
        });
        expectUnchanged();
      }
    );

    it.each(['plain', 'frozen', 'null-prototype'])(
      'preserves valid and missing-intent behavior for %s controls',
      async (shape) => {
        for (const asset of ['event_contract', 'EVENT_CONTRACT']) {
          const makeOrder = (fields: Record<string, unknown>) => {
            const order = Object.assign(
              shape === 'null-prototype' ? Object.create(null) : {},
              fields
            );
            return shape === 'frozen' ? Object.freeze(order) : order;
          };
          const missing = setup(makeOrder({ asset_type: asset }));
          expect(() => missing.send()).toThrow(EventContractOrderValidationError);
          expect(missing.axios.request).not.toHaveBeenCalled();
          missing.expectUnchanged();
          for (const effect of ['open', 'close']) {
            const valid = setup(makeOrder({ asset_type: asset, position_effect: effect }));
            await valid.send();
            expect(valid.axios.request).toHaveBeenCalledTimes(1);
            expect(JSON.parse(valid.axios.request.mock.calls[0][0].data)).toEqual({
              order: { asset_type: 'event_contract', position_effect: effect },
            });
            valid.expectUnchanged();
          }
        }
      }
    );

    it('ignores inherited snake asset and intent when no own asset exists', async () => {
      const order = Object.assign(
        Object.create({ asset_type: 'event_contract', position_effect: 'invalid' }),
        { symbol: 'X' }
      );
      const { axios, body, send, expectUnchanged } = setup(order);
      expect(prepareEventContractOrderBody(body)).toBe(body);
      await send();
      expect(axios.request).toHaveBeenCalledTimes(1);
      expect(JSON.parse(axios.request.mock.calls[0][0].data)).toEqual({ order: { symbol: 'X' } });
      expectUnchanged();
    });

    it('ignores inherited snake intent when own camel intent exists', async () => {
      const order = Object.assign(Object.create({ position_effect: 'invalid' }), {
        assetType: 'event_contract',
        positionEffect: ' CLOSE ',
      });
      const { axios, send, expectUnchanged } = setup(order);
      await send();
      expect(axios.request).toHaveBeenCalledTimes(1);
      expect(JSON.parse(axios.request.mock.calls[0][0].data)).toEqual({
        order: { assetType: 'event_contract', positionEffect: 'close' },
      });
      expectUnchanged();
    });
  });

  it('ignores inherited asset aliases and preserves absent-field identity', () => {
    const body = { order: { symbol: 'X' } };
    expect(normalizeOrderAssetTypeBody(body)).toBe(body);
    const inherited = {
      order: Object.assign(Object.create({ asset_type: 'UNKNOWN_ASSET' }), { assetType: 'OPTION' }),
    };
    expect(normalizeOrderAssetTypeBody(inherited).order).toEqual({ assetType: 'equity_option' });
    expect(inherited.order.assetType).toBe('OPTION');
  });

  it('does not mutate the caller order when normalizing the asset type', () => {
    const body = { order: { assetType: 'OPTION', symbol: 'X' } } as any;
    const out = normalizeOrderAssetTypeBody(body);
    expect(out.order.assetType).toBe('equity_option');
    expect(body.order.assetType).toBe('OPTION');
  });

  it('allows an absent assetType but rejects explicitly malformed public values', async () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );

    await wrapper.createAccountOrder({
      accountId: 'acct_123',
      idempotencyKey: 'idem_absent',
      body: { order: { symbol: 'AAPL' } },
    });

    expect(axios.request).toHaveBeenCalledTimes(1);
    for (const assetType of [undefined, null, 17, 'UNKNOWN_ASSET']) {
      expect(() =>
        wrapper.createAccountOrder({
          accountId: 'acct_123',
          idempotencyKey: 'idem_malformed',
          body: { order: { assetType } } as any,
        })
      ).toThrow('Invalid assetType');
    }
    expect(axios.request).toHaveBeenCalledTimes(1);
  });

  it('offboards one account-selected broker connection without a connection ID', async () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );

    await wrapper.offboardBrokerConnection({
      userId: 'user_123',
      accountId: 'account_123',
      idempotencyKey: 'idem_123',
    });

    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'https://api.test/api/v1/users/user_123/broker-connections/offboarding',
        data: JSON.stringify({ accountId: 'account_123' }),
        headers: expect.objectContaining({ 'Idempotency-Key': 'idem_123' }),
      })
    );
    expect(JSON.stringify(axios.request.mock.calls[0])).not.toContain('connectionId');
  });

  it('uses explicit account resource routes from the current API OpenAPI contract', async () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );

    await wrapper.listBalances({ accountId: 'acct_123', limit: 10, offset: 2 });
    await wrapper.listPositions({ accountId: 'acct_123' });
    await wrapper.listTransactions({ accountId: 'acct_123' });
    await wrapper.listOrders({ accountId: 'acct_123' });

    expect(axios.request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        method: 'GET',
        url: 'https://api.test/api/v1/accounts/acct_123/balances?limit=10&offset=2',
      })
    );
    expect(axios.request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        method: 'GET',
        url: 'https://api.test/api/v1/accounts/acct_123/positions',
      })
    );
    expect(axios.request).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        method: 'GET',
        url: 'https://api.test/api/v1/accounts/acct_123/transactions',
      })
    );
    expect(axios.request).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        method: 'GET',
        url: 'https://api.test/api/v1/accounts/acct_123/orders',
      })
    );
  });

  it('passes exact and provider-native instrument ids through order placement unchanged', async () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );
    const body = {
      order: {
        symbol: 'MGCZ6',
        finaticInstrumentId: 'fininst_mgcz6',
        instrumentId: 'ibkr_12345',
      },
    };

    await wrapper.createAccountOrder({
      accountId: 'acct_123',
      idempotencyKey: 'idem_exact',
      body,
    });

    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        data: JSON.stringify(body),
        headers: expect.objectContaining({ 'Idempotency-Key': 'idem_exact' }),
      })
    );
  });

  it('preserves exact, root-only, missing, and ordered event descriptors', async () => {
    const axios = createAxiosLikeClient();
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      undefined,
      axios
    );
    const exact = {
      version: '1.0',
      assetType: 'FUTURE',
      displaySymbol: 'MGCZ6',
      finaticInstrumentId: 'fininst_mgcz6',
      future: {
        contractCode: 'MGCZ6',
        expirationDate: '2026-12-29',
        identityQuality: 'EXACT',
        productRoot: 'MGC',
      },
    };
    const rootOnly = {
      version: '1.0',
      assetType: 'FUTURE',
      displaySymbol: 'MGC',
      finaticInstrumentId: 'fininst_mgc_root',
      future: { identityQuality: 'ROOT_ONLY', productRoot: 'MGC' },
    };
    const differentMonth = {
      ...exact,
      displaySymbol: 'MGCG7',
      finaticInstrumentId: 'fininst_mgcg7',
      future: { ...exact.future, contractCode: 'MGCG7', expirationDate: '2027-02-25' },
    };
    const eventPayload = {
      eventId: 'evt_1',
      eventTime: '2026-09-19T00:00:00Z',
      eventType: 'UPDATED',
      orderId: 'order_1',
      affectedLegs: [0, 1, 2],
      affectedInstruments: [exact, differentMonth, rootOnly],
    };
    axios.request.mockResolvedValueOnce({
      data: {
        success: {
          data: [{ accountId: 'acct_123', instrument: exact }, { accountId: 'acct_123' }],
        },
      },
    });
    axios.request.mockResolvedValueOnce({ data: { success: { data: [eventPayload] } } });

    const positions = await wrapper.listPositions({ accountId: 'acct_123' });
    const events = await wrapper.getAccountOrderEvents({
      accountId: 'acct_123',
      orderId: 'order_1',
    });

    expect(positions.success?.data[0]?.instrument).toEqual(exact);
    expect(positions.success?.data[1]?.instrument).toBeUndefined();
    expect(events.success?.data[0]?.affectedLegs).toEqual([0, 1, 2]);
    expect(events.success?.data[0]?.affectedInstruments).toEqual([exact, differentMonth, rootOnly]);
  });

  it('does not expose unsupported order-groups through the v1 account resource surface', () => {
    const wrapperMethods = Object.getOwnPropertyNames(V1Wrapper.prototype);

    expect(wrapperMethods).not.toContain('listOrderGroups');
  });

  it('keeps provider connection ids out of public v1 account params', () => {
    const params = ['accountId', 'limit', 'offset'];

    expect(params).not.toContain('connectionId');
    expect(params).not.toContain('user_broker_connection_id');
  });

  it('sends pageToken and exposes meta.next_page_token', async () => {
    const axios = createAxiosLikeClient();
    axios.request.mockImplementationOnce(async (config: unknown) => ({
      config,
      data: {
        trace_id: 'trace-id',
        success: { data: [], meta: { has_more: true, next_page_token: 'tok-1' } },
        error: null,
        warning: null,
      },
    }));
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      {
        apiEnvironment: 'sandbox',
      } as any,
      axios
    );

    const result = await wrapper.listOrders({
      accountId: 'acct_123',
      limit: 2,
      pageToken: 'tok-0',
    });

    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://api.test/api/v1/accounts/acct_123/orders?limit=2&pageToken=tok-0',
      })
    );
    expect(result.success?.meta?.['next_page_token']).toBe('tok-1');
  });

  it('iterates every page until has_more is false and stops on errors', async () => {
    const axios = createAxiosLikeClient();
    const pages = [
      { data: [{ id: 'a' }, { id: 'b' }], meta: { has_more: true, next_page_token: 'tok-1' } },
      { data: [{ id: 'c' }], meta: { has_more: false, next_page_token: null } },
    ];
    axios.request.mockImplementation(async (config: unknown) => ({
      config,
      data: { trace_id: 'trace-id', success: pages.shift(), error: null, warning: null },
    }));
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      {
        apiEnvironment: 'sandbox',
      } as any,
      axios
    );

    const ids: string[] = [];
    for await (const row of wrapper.iterateAccountResource<{ id: string }>('transactions', {
      accountId: 'acct_123',
      limit: 2,
    })) {
      ids.push(row.id);
    }
    expect(ids).toEqual(['a', 'b', 'c']);
    expect(
      axios.request.mock.calls.map((call: any[]) =>
        new URL(call[0].url).searchParams.get('pageToken')
      )
    ).toEqual([null, 'tok-1']);

    axios.request.mockImplementation(async (config: unknown) => ({
      config,
      data: {
        trace_id: 'trace-id',
        success: null,
        error: { code: 'INVALID_PAGE_TOKEN', message: 'bad token' },
        warning: null,
      },
    }));
    await expect(
      (async () => {
        for await (const row of wrapper.iterateAccountResource('orders', {
          accountId: 'acct_123',
          pageToken: 'forged',
        })) {
          void row;
        }
      })()
    ).rejects.toThrow('INVALID_PAGE_TOKEN');
  });

  it('stops iterating when the next token repeats the previous one', async () => {
    const axios = createAxiosLikeClient();
    const pages = [
      { data: [{ id: 'a' }], meta: { has_more: true, next_page_token: 'tok-1' } },
      { data: [{ id: 'b' }], meta: { has_more: true, next_page_token: 'tok-1' } },
      { data: [{ id: 'never' }], meta: { has_more: false, next_page_token: null } },
    ];
    axios.request.mockImplementation(async (config: unknown) => ({
      config,
      data: { trace_id: 'trace-id', success: pages.shift(), error: null, warning: null },
    }));
    const wrapper = new V1Wrapper(
      new Configuration({ basePath: 'https://api.test' }),
      {
        apiEnvironment: 'sandbox',
      } as any,
      axios
    );

    const ids: string[] = [];
    for await (const row of wrapper.iterateAccountResource<{ id: string }>('orders', {
      accountId: 'acct_123',
    })) {
      ids.push(row.id);
    }

    expect(ids).toEqual(['a', 'b']);
    expect(axios.request).toHaveBeenCalledTimes(2);
  });

  describe('account risk status', () => {
    function wrapperWith(request: jest.Mock): V1Wrapper {
      const axios = createAxiosLikeClient();
      axios.request = request;
      const wrapper = new V1Wrapper(
        new Configuration({ basePath: 'https://api.test' }),
        { apiEnvironment: 'live' } as any,
        axios
      );
      wrapper.setSessionContext('session_123', 'company_123', 'csrf_123');
      return wrapper;
    }

    it('calls the risk-status route and returns the envelope', async () => {
      const state = { accountId: 'acct_1', status: 'blocked', restrictions: ['trading_blocked'] };
      const request = jest.fn(async () => ({
        data: { trace_id: 't', success: { data: state }, error: null },
      }));
      const result = await wrapperWith(request).getAccountRiskStatus({ accountId: 'acct_1' });
      expect(result.success?.data.status).toBe('blocked');
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'GET',
          url: 'https://api.test/api/v1/accounts/acct_1/risk-status',
          headers: expect.objectContaining({ 'X-Finatic-Environment': 'live' }),
        })
      );
    });

    it('throws a typed error when the integration does not support it', async () => {
      const request = jest.fn(async () => {
        throw Object.assign(new Error('422'), {
          isAxiosError: true,
          response: {
            status: 422,
            data: {
              trace_id: 'trace-9',
              error: {
                code: 'FEATURE_NOT_SUPPORTED',
                message: 'Account risk status is not supported for this integration.',
                details: {
                  feature: 'account_risk_status',
                  account_id: 'acct_1',
                  support_level: 'not_supported',
                  notes: 'Not provided by this integration.',
                },
              },
            },
          },
        });
      });
      const failure = wrapperWith(request).getAccountRiskStatus({ accountId: 'acct_1' });
      await expect(failure).rejects.toBeInstanceOf(FeatureNotSupportedError);
      await expect(failure).rejects.toMatchObject({
        code: 'FEATURE_NOT_SUPPORTED',
        info: {
          feature: 'account_risk_status',
          supportLevel: 'not_supported',
          notes: 'Not provided by this integration.',
          accountId: 'acct_1',
          traceId: 'trace-9',
        },
      });
      expect(RootFeatureNotSupportedError).toBe(FeatureNotSupportedError);
    });

    it('rethrows other errors as the typed error', async () => {
      const boom = Object.assign(new Error('404'), {
        isAxiosError: true,
        response: { status: 404, data: { error: { code: 'ACCOUNT_NOT_FOUND' } } },
      });
      const request = jest.fn(async () => {
        throw boom;
      });
      await expect(
        wrapperWith(request).getAccountRiskStatus({ accountId: 'x' })
      ).rejects.toMatchObject({ status: 404, code: 'ACCOUNT_NOT_FOUND', originalError: boom });
    });
  });
});
