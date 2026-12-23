# Finatic Client SDK

Browser and React Native SDK for embedding Finatic Connect and account-first data into **your frontend or mobile app**. The company API key never belongs in this package. Your backend (Server SDK) mints a one-time token; the browser only receives that token.

## Install

```bash
npm install @finatic/client
```

## Create a client

The client authenticates with the one-time token your backend mints, never a company API key.
`init` starts the session and returns the client; `finatic.environment()` reports which API
environment requests go to.

```ts
import { FinaticConnect } from '@finatic/client';

const finatic = await FinaticConnect.init(oneTimeToken, undefined, {
  maxRetries: 3, // 0 disables retries
  timeout: 30000,
});
console.log(finatic.environment()); // 'live' | 'sandbox'
```

## Quick start

```ts
import { FinaticConnect, isPortalLifecycleEventPayload } from '@finatic/client';

const finatic = await FinaticConnect.init('one-time-token', undefined, {
  apiEnvironment: 'sandbox', // or 'live'
});

await finatic.openPortal({
  mode: 'dark',
  onSuccess: (userId) => {
    // OTP / session ready. The user has not necessarily granted an account yet.
    console.log('Portal user linked:', userId);
  },
  onEvent: async (eventName, payload) => {
    if (eventName !== 'account.grant.created') return;
    const grant = payload as { accountId?: string };
    const accounts = await finatic.accounts.list();
    console.log('Grant created for', grant.accountId, 'accounts', accounts);
  },
});
```

`openPortal` must use the **object** form to receive `onEvent`. The positional overload has no grant events.

The embedding app controls when Connect is dismissed. Call `closePortal()`
from host UI or after handling an optional portal event; repeated calls are
safe and do nothing when no portal is open:

```ts
await finatic.openPortal({
  onEvent: (eventName) => {
    if (eventName === 'account.grant.created') {
      finatic.closePortal();
    }
  },
  onClose: () => {
    // Runs once for either the portal close control or closePortal().
  },
});
```

### Portal authentication and connection readiness

`onSuccess(userId)` means the portal session authenticated. It does not mean a
broker connection exists or that connector data is ready. Connect schema v1
publishes those later transitions through the typed `portal.lifecycle` event:

```ts
await finatic.openPortal({
  onEvent: (eventName, payload) => {
    if (eventName !== 'portal.lifecycle' || !isPortalLifecycleEventPayload(payload)) return;

    switch (payload.stage) {
      case 'portal_authenticated':
        console.log('Portal authenticated', payload.userId);
        break;
      case 'broker_connection_created':
        console.log('Connection persisted', payload.connectionId);
        break;
      case 'push_agent_state_changed':
        // Only LIVE_DATA and STALE_LIVE_DATA can report dataReady: true.
        console.log(payload.state, payload.dataReady ?? 'not asserted');
        break;
    }
  },
});
```

The SDK accepts lifecycle messages only when they match schema version 1 and
the exported stage/state allowlists. Unsupported versions, malformed payloads,
unexpected fields (including secret-bearing fields), and invalid readiness
claims are dropped. Existing broad `(eventName: string, payload?: unknown)`
handlers remain assignable, and non-lifecycle events continue to be forwarded.

### Call shape

Every API operation is `finatic.<group>.<method>(...)`, and the same names exist in every Finatic SDK
(Node and Python use their own casing: `finatic.analytics.realized_pnl(account_id)`):

```ts
const accounts = await finatic.accounts.list();
const orders = await finatic.orders.list(accountId);
const fills = await finatic.orders.fills(accountId, orderId);
const positions = await finatic.positions.list(accountId);
const pnl = await finatic.analytics.realizedPnl(accountId);
```

A call resolves to the data itself (no envelope) and throws `FinaticError` on failure. Generated methods take their
required arguments positionally (path ids in path order, other required parameters, the required `body`)
followed by one options object for everything else (`{ limit, pageToken, idempotencyKey, xFinaticEnvironment, request }`;
`request` overrides the axios request). A list result also carries its paging metadata:
`pageMeta(orders)` returns `{ has_more, next_page_token, next_offset }` (`{}` when there is none).
Groups: `accounts`, `accountGrants`, `balances`, `orders`, `fills`, `positions`, `transactions`, `holdings`,
`analytics` (one account), `portfolio` (all readable accounts), `integrations`, `session`. Query-parameter enums
(`ValueHistoryGroupByEnum`, `OrderSchemaActionEnum`, ...) are exported from the package root. Upgrading from 2.x:
see [MIGRATION.md](MIGRATION.md).

### Exact instrument descriptors

Account orders, order fills and events, positions, position lots, and lot fills expose the
API-generated `FDXInstrumentDescriptor` from the package root. Exact futures keep their full
contract identity (`MGCZ6` and `MGCG7` remain distinct); root-only symbols such as `MGC` are
marked with `future.identityQuality === 'ROOT_ONLY'`. Optional expiry, exchange, provider symbol,
and provenance fields stay absent when the API cannot verify them—the browser SDK does not infer
or normalize instrument identity.

```ts
import {
  FDXFutureInstrumentDetailsIdentityQualityEnum,
  type FDXBrokerPosition,
} from '@finatic/client';

const positions = await finatic.positions.list('account-id');
const position: FDXBrokerPosition | undefined = positions[0];

if (
  position?.instrument?.future?.identityQuality ===
  FDXFutureInstrumentDetailsIdentityQualityEnum.Exact
) {
  console.log(position.instrument.finaticInstrumentId, position.instrument.future.contractCode);
}

await finatic.createAccountOrder({
  accountId: 'account-id',
  idempotencyKey: crypto.randomUUID(),
  body: {
    order: {
      symbol: 'MGCZ6',
      finaticInstrumentId: 'fininst_mgcz6',
      instrumentId: 'provider-native-id',
    },
  },
});
```

Legacy symbol-only order bodies and existing flat identity fields remain supported. When both
identity fields are supplied, the API validates that they agree in the authorized account scope.

### Event Contract capability and order types

The package root exports `FDXAssetType.EventContract`, `EventContractCapabilityResponse`,
`AccountOrderSchemaResponse`, and `FinaticAPIErrorResponse` from the approved public OpenAPI
artifact. Capability axes are independent: provider offering and implementation evidence do not
imply public write enablement or account entitlement. Treat `publicEnabled !== true`,
`accountEntitled !== true`, or `closingOnly === true` as a reason not to submit an opening order.

```ts
import { FDXAssetType, type AccountOrderSchemaResponse } from '@finatic/client';

const schema: AccountOrderSchemaResponse = await finatic.orders.schemas('account-id', 'place');
const capability = schema.eventContract;

if (
  capability?.publicEnabled === true &&
  capability.accountEntitled === true &&
  capability.closingOnly !== true
) {
  await finatic.createAccountOrder({
    accountId: 'account-id',
    idempotencyKey: crypto.randomUUID(),
    body: {
      order: {
        assetType: FDXAssetType.EventContract, // sent as the canonical `event_contract`
        orderType: 'limit',
        action: 'buy',
        positionEffect: 'open', // required: `open` (buy) or `close` (sell)
        symbol: 'EVENT-SYMBOL',
        orderQty: '1', // decimal strings: exact digits, never a float
        price: '0.42',
      },
    },
  });
}
```

Order asset types: the API's lowercase canonical values are the wire contract (`equity`,
`equity_option`, `crypto`, `future`, `future_option`, `forex`, `bond`, `cfd`, `event_contract`).
`assetType` / `asset_type` on `createAccountOrder` and `modifyAccountOrder` accepts either the
canonical value or the uppercase `FDXAssetType` names (deprecated aliases, e.g. `OPTION` maps to
`equity_option`), and the SDK always sends the canonical lowercase value. Unknown values fail
locally instead of being omitted or mapped to equity. Types: `OrderAssetType`,
`ORDER_ASSET_TYPES`, `ORDER_ASSET_TYPE_ALIASES`. When both `assetType` and `asset_type` are
supplied, they must resolve to the same canonical value: equivalent aliases (for example,
`OPTION` and `equity_option`) are accepted and both fields are sent canonically. Conflicting
values fail locally before any request, even with explicit order intent. Caller input is not mutated.

Event Contract orders (`EVENT_CONTRACT` / `event_contract`) are sent as `event_contract` and
reject a missing `positionEffect` locally (`EventContractOrderValidationError`). Only own
`assetType` / `asset_type` and `positionEffect` / `position_effect` fields are considered;
inherited properties cannot select the asset, supply intent, or shadow an own snake-case field.
Authenticated Event Contract writes and public enablement still require provider/account
evidence; this SDK release does not claim them.

Call `FinaticConnect.reset()` before `init` when you need a new session boundary.

## Examples

Runnable, type-checked examples live in [`examples/`](examples/): [`quickstart.ts`](examples/quickstart.ts)
(init, open Connect, read accounts after a grant) and [`paginate-orders.ts`](examples/paginate-orders.ts)
(iterators and `paginate`). CI compiles them against the public surface, so they cannot rot.

## Token handoff

```ts
// Backend (@finatic/server-node) — keep FINATIC_API_KEY here
const token = await finatic.getToken();
// 90 seconds. Send token to the browser only.
```

Never set an API key in Vite/`NEXT_PUBLIC_` env vars for production.

## React Native

`@finatic/client` runs in React Native (Hermes) without React or DOM APIs. It has
no peer dependencies, so a plain `npm install @finatic/client` works in an RN
project (no `--legacy-peer-deps`).

The flow is the same as the browser: your backend creates the session and sends
the app a one-time token. The API key never ships in the app bundle.

`openPortal()` renders an iframe and only works on the web. On React Native, ask
for the portal URL and open it in the system browser (or an in-app browser such
as `expo-web-browser`):

```ts
import { Linking } from 'react-native';
import { FinaticConnect } from '@finatic/client';

// 1. Your backend calls the Server SDK and returns a one-time token.
const { token } = await fetch('https://your-backend.example.com/finatic/token').then((r) =>
  r.json()
);

// 2. Start the device session with the token.
const finatic = await FinaticConnect.init(token, undefined, { apiEnvironment: 'sandbox' });

// 3. Open Finatic Connect outside the app so the user can link a broker.
await Linking.openURL(await finatic.getPortalUrl({ mode: 'dark' }));

// 4. When the app is active again, read the linked accounts.
const accounts = await finatic.accounts.list();
```

Realtime events work on React Native: the SDK uses the platform `WebSocket`
(see [Realtime (beta)](#realtime-beta)); the React hook works there too.

Portal events (`onEvent`, `portal.lifecycle`) are delivered over `postMessage`
to the iframe host, so they are not available on React Native. Refresh with
`listAccounts()` when the app returns to the foreground, or have your backend
listen for the `account.grant.created` webhook.

### Babel plugin for React Native 0.81

The SDK depends on zod v4, whose ESM build uses `export * as ns from '...'`.
The React Native 0.81 Babel preset does not transform that syntax, and Metro
fails with a syntax error. Add the plugin once:

```bash
npm install --save-dev @babel/plugin-transform-export-namespace-from
```

```js
// babel.config.js
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: ['@babel/plugin-transform-export-namespace-from'],
};
```

## Realtime (beta)

> **Beta.** Realtime is rolling out and may not be enabled on every environment yet.

`finatic.realtime()` streams [market data](#market-data) and the same events that webhooks deliver (the exact
webhook body, `schemaVersion: "v1"`) over one WebSocket, without a server of
yours in the loop. A connection only receives events for the signed-in end
user and the accounts that user granted to your company. Orders and every
other action stay on the REST API.

```ts
const subscription = finatic.realtime().subscribe(
  { events: ['order.filled', 'order.cancelled'], accounts: [accountId] }, // both optional: omitted = all
  ({ sequence, subscriptionId, event }) => {
    console.log(event.eventType, event.accountId, event.data);
  }
);

subscription.unsubscribe();
```

- One socket per client instance: it opens on the first `subscribe()` and closes
  when the last subscription is removed. Each connect fetches a fresh one-time
  ticket with the normal session headers; the session id is never put in a URL.
- Reconnects use exponential backoff with full jitter (0.5 s to 30 s). After a
  reconnect the SDK re-subscribes and resumes from the last processed
  `sequence`. Delivery is at-least-once; the SDK drops repeated `eventId`s per
  subscription.
- Close `4400` and `4403` are not retried (`4403`: no granted account left, run
  Connect again); the status becomes `error` and `getError()` has the reason.
- `onResumeGap` fires when missed events cannot be replayed. Live delivery
  continues; reload accounts, balances, positions and orders through REST.
- Use realtime for live screens in your app. Your backend keeps webhooks for
  durable, retried delivery, and REST for the first load and for recovery after
  a gap. Webhooks and realtime can run together: dedupe on `eventId`.

```ts
const realtime = finatic.realtime();
realtime.onStatusChange((status, error) => console.log(status, error)); // idle | connecting | open | reconnecting | closed | error
realtime.onResumeGap((gap) => refreshFromRest());
realtime.onError((error) => console.warn(error.code, error.message)); // server error frames, handler exceptions
```

The SDK uses the global `WebSocket` (browsers, React Native). On Node, pass a
constructor the first time you call `realtime()`:

```ts
import WebSocket from 'ws';
const realtime = finatic.realtime({ WebSocket });
```

### Market data

Quotes, trades and one-minute bars stream over the same socket. Your company
needs the market data add-on; sandbox sessions get no market data. See
[Streaming market data](https://finatic.dev/docs/market-data) for coverage,
limits and reason codes.

```ts
const prices = finatic.realtime().subscribeMarketData(
  {
    instruments: [
      { symbol: 'AAPL', assetType: 'equity' },
      { symbol: 'BTC-USD', assetType: 'crypto' },
    ], // or { instrumentId }
    channels: ['quote', 'trade'], // also 'bar.1m'; default quote and trade
  },
  (frame) => {
    switch (frame.type) {
      case 'market_data':
        if (frame.channel === 'quote') console.log(frame.symbol, frame.bid, frame.ask);
        break;
      case 'market_data_status': // live, stale, source_changed, unavailable
        console.log(frame.symbol, frame.state, frame.code, frame.message);
        break;
      case 'ack': // what started and what did not
        frame.marketData.unavailable?.forEach((u) => console.log(u.symbol, u.code, u.docs));
        break;
      case 'error': // the whole message was refused, e.g. no add-on
        console.warn(frame.code, frame.message, frame.docs);
        break;
    }
  }
);

prices.add([{ symbol: 'MSFT', assetType: 'equity' }]);
prices.remove([{ symbol: 'AAPL', assetType: 'equity' }]);
prices.unsubscribe();
```

- Prices and sizes are decimal strings. Pass any number of instruments; the SDK
  sends them 50 per message, so expect one `ack` per message.
- The SDK renews the 15 minute entitlements before they expire. Call
  `finatic.realtime().refreshMarketData()` after a `pending` answer (wait
  `details.retryAfter` seconds first) or after the user connects a broker.
- Market data has no replay. After a reconnect the SDK subscribes again and you
  get fresh snapshots (`snapshot: true`, `seq` restarts).

### React

```tsx
import { useFinaticRealtime } from '@finatic/client/react';

function Orders({ finatic }) {
  const { status } = useFinaticRealtime(
    finatic, // a FinaticConnect instance, or null until the session is ready
    { events: ['order.filled'], onResumeGap: () => refetch() },
    ({ event }) => setLastFill(event)
  );
  return <span>{status}</span>;
}
```

The hook unsubscribes on unmount and only resubscribes when `finatic`, `events`
or `accounts` change, so an inline handler is fine. `react` (17 or newer) is an
optional peer dependency used only by the `@finatic/client/react` entry point.

## Migrating from beta

| Beta route family                     | v1 replacement                                                    |
| ------------------------------------- | ----------------------------------------------------------------- |
| `/api/beta/session/init`              | Backend `finatic.getToken()` / `session/init`                     |
| `/api/beta/session/start`             | `FinaticConnect.init(oneTimeToken)`                               |
| `/api/beta/session/portal`            | `finatic.openPortal(...)` or backend `finatic.getPortalUrl()`     |
| `/api/beta/brokers/data/accounts`     | `finatic.accounts.list()`                                         |
| `/api/beta/brokers/data/balances`     | `finatic.balances.list(accountId)`                                |
| `/api/beta/brokers/data/positions`    | `finatic.positions.list(accountId)`                               |
| `/api/beta/brokers/data/orders`       | `finatic.orders.list(accountId)`                                  |
| `/api/beta/brokers/data/transactions` | `finatic.transactions.list(accountId)`                            |
| `/api/beta/brokers/orders`            | `finatic.createAccountOrder({ accountId, body, idempotencyKey })` |
| `/api/beta/brokers/connections`       | `finatic.accounts.list()` plus `finatic.accountGrants.list()`     |

Connect owns portal institution/auth/consent UX. Those flows are not published methods on the client. Position lots are not exposed — use `finatic.positions.list`. Do not pass beta `connectionId` as `{accountId}`.

## Paginate

Account lists (`balances.list`, `positions.list`, `transactions.list`, `orders.list`)
are keyset-paged: pass the previous result's `pageMeta(result).next_page_token` as
`pageToken`, or let the iterator walk every page. Order fills are offset-paged.

```ts
for await (const order of finatic.iterateAccountResource('orders', { accountId })) {
  console.log(order);
}
for await (const fill of finatic.iterateAccountOrderFills({ accountId, orderId })) {
  console.log(fill);
}
```

Iterators throw `FinaticError` if a page returns an API error and stop when `has_more` is false.

`paginate` does the same for any list call: give it a function that fetches one page
with the cursor it is handed (`pageToken` for keyset lists, `offset` for offset lists).
It yields rows lazily and stops on `has_more: false`. `has_more` with an empty, missing or
repeated token, or an offset that does not advance, throws a `FinaticError` with code
`PAGINATION_STALLED` after the rows already read, so a truncated list never looks complete.

```ts
import { paginate } from '@finatic/client';

for await (const fill of paginate((cursor) => finatic.fills.list(accountId, { ...cursor }))) {
  console.log(fill);
}
```

## Errors and retries

Idempotent requests are retried on HTTP 429, 502, 503, 504 and network errors:
GET/HEAD/OPTIONS always, and POST/PUT/PATCH/DELETE only when they carry an
`Idempotency-Key` (order commands require one). Writes without a key are never
retried. Backoff is exponential with full jitter (500 ms base, 8 s cap) and a
`Retry-After` header is honored up to 60 s; a longer wait returns the response
instead. Requests cancelled through an `AbortSignal` are not retried.

```ts
await FinaticConnect.init(token, undefined, { maxRetries: 5 }); // 0 disables retries
```

Every failed call throws one `FinaticError`, parsed from the API error envelope:
`status`, `code`, `message`, `field`, `traceId`, `details`, and `retryAfter` (seconds)
when the server sent one. Network failures and non-JSON bodies use the same type with
the message and, when there was a response, its status. Cancellations are rethrown as is.

```ts
import { FinaticError } from '@finatic/client';

try {
  await finatic.accounts.list();
} catch (error) {
  if (error instanceof FinaticError) {
    console.error(error.status, error.code, error.field, error.traceId, error.message);
  }
}
```

## Place an order (idempotency key)

Placing, modifying and cancelling an order each need an `idempotencyKey`. It is sent as
`Idempotency-Key`, an empty key is rejected before anything is sent, and it is what lets
the retry layer safely retry the write. Reuse the same key when you retry the same order.

```ts
import { newIdempotencyKey } from '@finatic/client';

const idempotencyKey = newIdempotencyKey();
const order = {
  symbol: 'AAPL',
  assetType: 'equity',
  orderType: 'market',
  action: 'buy',
  orderQty: '1', // money, price and quantity are decimal strings
  timeInForce: 'day',
}; // the fields each account accepts: finatic.orders.schemas(accountId, 'place')
await finatic.createAccountOrder({ accountId, idempotencyKey, body: { order } });
await finatic.cancelAccountOrder({ accountId, orderId, idempotencyKey: newIdempotencyKey() });
```

### Decimals

Money, price, quantity, balance, fee and rate fields are decimal **strings** (`"0.1000000000000000055511"`),
never `number`: a double rounds anything past about 15 significant digits. REST responses and realtime
events keep the exact digits. Order bodies take decimal strings (`price: '187.25'`) and send their exact
digits as a JSON number. A native `number` is still accepted for compatibility and is sent as its shortest
round-trip digits (`0.1` is sent as `0.1`); `NaN`/`Infinity` throw. Do arithmetic with a decimal library (`decimal.js`, `big.js`), not `Number`.
If you parse JSON yourself, use `parseJsonLossless`, not `JSON.parse`.

## Verify a webhook

Webhooks are verified on your server with the Server SDK; this client package never sees
webhook secrets. To react to the same events in a browser or app, use Realtime below.

## SDK identification

Every request sends `X-Finatic-SDK: @finatic/client/<version>` alongside the
existing headers, so Finatic can see which SDK versions are in use. It carries
no user data. The SDK wraps the axios instance it uses and never mutates yours.

## Sandbox vs live

Precedence: explicit `apiEnvironment` option, then the `FINATIC_API_ENVIRONMENT` variable, then a `fntc_sandbox_` key prefix (when an API key is configured), then live. `finatic.environment()` returns what was resolved. When nothing chose an environment, `X-Finatic-Environment` is not sent and the session decides (a sandbox session stays sandbox), so a client created from a sandbox one-time token needs no environment option.

`apiEnvironment` is `live` | `sandbox` (`X-Finatic-Environment`) and selects the API data mode, not the API host. URL presets (`environment: 'staging' | 'production' | ...`) select the API host separately. The staging API preset is `https://api-staging.finatic.dev`. An explicit `baseUrl` overrides the preset, including when passed with `environment: 'staging'` to construction or `configure`.

`openPortal()` always navigates to the URL returned by the API; that URL also determines the trusted portal message origin. Environment presets no longer carry a portal URL, and `FINATIC_PORTAL_URL` is no longer read. `portalConfig.baseUrl` remains an optional, deprecated field so existing callers still compile, but it is ignored for portal navigation and message origin. Other portal configuration members are unchanged.

## Common commands

| Task  | Command         |
| ----- | --------------- |
| Build | `npm run build` |
| Test  | `npm test`      |
| Lint  | `npm run lint`  |

## Supported brokers

Which integrations can read data, place orders, and for which asset classes. Generated from the live Finatic catalog
by [`broker_matrix.py`](https://github.com/FinaticORG/finatic-skills/blob/main/scripts/broker_matrix.py); a scheduled
workflow opens a pull request when it changes.

<!-- broker-matrix:start -->
<!-- Generated by scripts/broker_matrix.py from the live Finatic catalog. Do not edit by hand. -->

122 integrations, generated from the public catalog at [`https://api.finatic.dev/api/v1/integrations`](https://api.finatic.dev/api/v1/integrations). Each name links to its page on [finatic.dev/integrations](https://finatic.dev/integrations).

**Read**: account data (accounts, balances, positions, orders, transactions; exact resources vary by integration). **Trade**: placing orders through Finatic. In the asset columns, _Trade_ means orders can be placed for that asset class and _Read_ means holdings and orders sync but cannot be placed through Finatic. **Status**: Stable, Beta, or Alpha release stage.

| Broker                                                                           | Type            | Read | Trade   | Stocks | Options | Futures | Forex/CFD | Crypto | Auth        | Status |
| -------------------------------------------------------------------------------- | --------------- | ---- | ------- | ------ | ------- | ------- | --------- | ------ | ----------- | ------ |
| [Alpaca](https://finatic.dev/integrations/alpaca)                                | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | Trade  | OAuth       | Stable |
| [eToro](https://finatic.dev/integrations/etoro)                                  | Broker          | Yes  | Yes     | Trade  | —       | —       | Trade     | Trade  | OAuth       | Stable |
| [Interactive Brokers](https://finatic.dev/integrations/interactive_brokers)      | Broker          | Yes  | —       | Read   | Read    | —       | Read      | —      | API key     | Stable |
| [MetaTrader 4](https://finatic.dev/integrations/mt4)                             | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | Terminal EA | Stable |
| [MetaTrader 5](https://finatic.dev/integrations/mt5)                             | Broker          | Yes  | Yes     | Trade  | —       | Trade   | Trade     | Trade  | Terminal EA | Stable |
| [NinjaTrader](https://finatic.dev/integrations/ninja_trader)                     | Broker          | Yes  | Yes     | —      | Read    | Trade   | Trade     | —      | OAuth       | Stable |
| [Public](https://finatic.dev/integrations/public)                                | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | Trade  | OAuth       | Stable |
| [Rithmic](https://finatic.dev/integrations/rithmic)                              | Broker          | Yes  | Yes     | —      | —       | Trade   | —         | —      | Login       | Stable |
| [Robinhood](https://finatic.dev/integrations/robinhood)                          | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | Trade  | Login       | Stable |
| [tastytrade](https://finatic.dev/integrations/tasty_trade)                       | Broker          | Yes  | Yes     | Trade  | Trade   | Trade   | —         | Read   | OAuth       | Stable |
| [TradeLocker](https://finatic.dev/integrations/tradelocker)                      | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | Login       | Stable |
| [TradeStation](https://finatic.dev/integrations/tradestation)                    | Broker          | Yes  | Yes     | Trade  | Trade   | Trade   | —         | —      | OAuth       | Stable |
| [Trading 212](https://finatic.dev/integrations/trading212)                       | Broker          | Yes  | Yes     | Trade  | —       | —       | —         | —      | API key     | Stable |
| [Webull](https://finatic.dev/integrations/webull)                                | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | —      | OAuth       | Stable |
| [Aark Digital](https://finatic.dev/integrations/aark_digital)                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Beta   |
| [Aries](https://finatic.dev/integrations/aries)                                  | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | —      | OAuth       | Beta   |
| [Capital.com](https://finatic.dev/integrations/capital_com)                      | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | API key     | Beta   |
| [cTrader](https://finatic.dev/integrations/ctrader)                              | Broker          | Yes  | Partial | —      | —       | —       | Trade     | —      | OAuth       | Beta   |
| [Gains Network gTrade](https://finatic.dev/integrations/gains_network_gtrade)    | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [GMX](https://finatic.dev/integrations/gmx_synthetics)                           | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [Hyperliquid](https://finatic.dev/integrations/hyperliquid)                      | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [OANDA](https://finatic.dev/integrations/oanda)                                  | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | API key     | Beta   |
| [Storm Trade](https://finatic.dev/integrations/storm_trade)                      | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [Veranta (formerly Avantis)](https://finatic.dev/integrations/avantis)           | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [Alp](https://finatic.dev/integrations/alp)                                      | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [ApeX Omni](https://finatic.dev/integrations/apex_omni)                          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Arkham](https://finatic.dev/integrations/arkham)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Ascendex](https://finatic.dev/integrations/ascendex)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Aster (Perpetuals DEX)](https://finatic.dev/integrations/aster)                 | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [B2TRADER](https://finatic.dev/integrations/b2trader)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Backpack](https://finatic.dev/integrations/backpack)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bequant](https://finatic.dev/integrations/bequant)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bigone](https://finatic.dev/integrations/bigone)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Binance COIN-M Futures](https://finatic.dev/integrations/binancecoinm)          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Binance Spot](https://finatic.dev/integrations/binance)                         | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Binance USD-M Futures](https://finatic.dev/integrations/binanceusdm)            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Binance.US](https://finatic.dev/integrations/binanceus)                         | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Bingx](https://finatic.dev/integrations/bingx)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bit2Me](https://finatic.dev/integrations/bit2me)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Bitbns](https://finatic.dev/integrations/bitbns)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitfinex](https://finatic.dev/integrations/bitfinex)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitflyer](https://finatic.dev/integrations/bitflyer)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitget](https://finatic.dev/integrations/bitget)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [BitMEX](https://finatic.dev/integrations/bitmex)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitopro](https://finatic.dev/integrations/bitopro)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitrue](https://finatic.dev/integrations/bitrue)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitso](https://finatic.dev/integrations/bitso)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitstamp](https://finatic.dev/integrations/bitstamp)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitteam](https://finatic.dev/integrations/bitteam)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bittrade](https://finatic.dev/integrations/bittrade)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitvavo](https://finatic.dev/integrations/bitvavo)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Blockchaincom](https://finatic.dev/integrations/blockchaincom)                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Blofin](https://finatic.dev/integrations/blofin)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Brex](https://finatic.dev/integrations/brex)                                    | Bank            | Yes  | —       | —      | —       | —       | —         | —      | API key     | Alpha  |
| [BTC Markets](https://finatic.dev/integrations/btcmarkets)                       | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Bydfi](https://finatic.dev/integrations/bydfi)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [CEX.IO](https://finatic.dev/integrations/cex)                                   | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Charles Schwab](https://finatic.dev/integrations/schwab)                        | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | —      | OAuth       | Alpha  |
| [Coinbase](https://finatic.dev/integrations/coinbase_ccxt)                       | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coinbase Exchange (Pro API)](https://finatic.dev/integrations/coinbaseexchange) | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coinbase International](https://finatic.dev/integrations/coinbaseinternational) | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coincatch](https://finatic.dev/integrations/coincatch)                          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coincheck](https://finatic.dev/integrations/coincheck)                          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coinmate](https://finatic.dev/integrations/coinmate)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coinsph](https://finatic.dev/integrations/coinsph)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Crypto.com Exchange](https://finatic.dev/integrations/cryptocom)                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Currencycloud](https://finatic.dev/integrations/currencycloud)                  | Bank            | Yes  | —       | —      | —       | —       | —         | —      | API key     | Alpha  |
| [Deepcoin](https://finatic.dev/integrations/deepcoin)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Defx (Perps DEX)](https://finatic.dev/integrations/defx)                        | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [DEGIRO](https://finatic.dev/integrations/degiro)                                | Broker          | Yes  | Yes     | Trade  | —       | —       | —         | —      | Login       | Alpha  |
| [Delta Exchange](https://finatic.dev/integrations/delta)                         | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Deribit](https://finatic.dev/integrations/deribit)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Derive (Options & Perps)](https://finatic.dev/integrations/derive)              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [DigiFinex](https://finatic.dev/integrations/digifinex)                          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Dukascopy](https://finatic.dev/integrations/dukascopy_jforex)                   | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | Login       | Alpha  |
| [dYdX](https://finatic.dev/integrations/dydx)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Exmo](https://finatic.dev/integrations/exmo)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Fmfwio](https://finatic.dev/integrations/fmfwio)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Foxbit](https://finatic.dev/integrations/foxbit)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [FXCM](https://finatic.dev/integrations/fxcm)                                    | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | Login       | Alpha  |
| [Gate](https://finatic.dev/integrations/gate)                                    | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Gemini](https://finatic.dev/integrations/gemini_ccxt)                           | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Hargreaves Lansdown](https://finatic.dev/integrations/hargreaves_lansdown)      | Broker          | Yes  | —       | —      | —       | —       | —         | —      | Login       | Alpha  |
| [HashKey Global](https://finatic.dev/integrations/hashkey)                       | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Hibachi](https://finatic.dev/integrations/hibachi)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Hitbtc](https://finatic.dev/integrations/hitbtc)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Hollaex](https://finatic.dev/integrations/hollaex)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [HTX (Huobi)](https://finatic.dev/integrations/htx)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [IG Group](https://finatic.dev/integrations/ig_group)                            | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | API key     | Alpha  |
| [Increase](https://finatic.dev/integrations/increase_api)                        | Bank            | Yes  | —       | —      | —       | —       | —         | —      | API key     | Alpha  |
| [INDODAX](https://finatic.dev/integrations/indodax)                              | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Korbit](https://finatic.dev/integrations/korbit)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Kraken](https://finatic.dev/integrations/kraken_ccxt)                           | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [KuCoin](https://finatic.dev/integrations/kucoin)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Kucoinfutures](https://finatic.dev/integrations/kucoinfutures)                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Latoken](https://finatic.dev/integrations/latoken)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Luno](https://finatic.dev/integrations/luno)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Mexc](https://finatic.dev/integrations/mexc)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Mode Trade (L2 Perps)](https://finatic.dev/integrations/modetrade)              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [moomoo](https://finatic.dev/integrations/moomoo)                                | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | —      | OAuth       | Alpha  |
| [Myokx](https://finatic.dev/integrations/myokx)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [NDAX](https://finatic.dev/integrations/ndax)                                    | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Novadax](https://finatic.dev/integrations/novadax)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [OKX](https://finatic.dev/integrations/okx)                                      | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Okxus](https://finatic.dev/integrations/okxus)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Oxfun](https://finatic.dev/integrations/oxfun)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Paradex](https://finatic.dev/integrations/paradex)                              | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [PayPal](https://finatic.dev/integrations/paypal_rest_api)                       | Bank            | Yes  | —       | —      | —       | —       | —         | —      | API key     | Alpha  |
| [Phemex](https://finatic.dev/integrations/phemex)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Poloniex](https://finatic.dev/integrations/poloniex)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [RixTrade](https://finatic.dev/integrations/rixtrade)                            | Broker          | Yes  | Yes     | —      | Trade   | —       | —         | —      | API key     | Alpha  |
| [Timex](https://finatic.dev/integrations/timex)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Tokocrypto](https://finatic.dev/integrations/tokocrypto)                        | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Toobit](https://finatic.dev/integrations/toobit)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Trade Republic](https://finatic.dev/integrations/trade_republic)                | Broker          | Yes  | Yes     | Trade  | —       | —       | —         | —      | Login       | Alpha  |
| [Upbit](https://finatic.dev/integrations/upbit)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Wealthsimple](https://finatic.dev/integrations/wealthsimple)                    | Broker          | Yes  | Yes     | Trade  | —       | —       | —         | —      | Login       | Alpha  |
| [Whitebit](https://finatic.dev/integrations/whitebit)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [WOO X](https://finatic.dev/integrations/woo)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [WOO X Pro](https://finatic.dev/integrations/woofipro)                           | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [XT.com](https://finatic.dev/integrations/xt)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Zonda](https://finatic.dev/integrations/zonda)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |

Plus 432 broker-branded entries that reuse a connector listed above, such as MetaTrader brokers. They are listed on [finatic.dev/integrations](https://finatic.dev/integrations).
<!-- broker-matrix:end -->

## Documentation

This README is the Client SDK contract. Fetch the rest before writing a full integration:

- Quick start: [https://finatic.dev/docs/quick-start/quick-start](https://finatic.dev/docs/quick-start/quick-start)
- Node backend README: [https://github.com/FinaticORG/FinaticServerSDK-Node/blob/develop/README.md](https://github.com/FinaticORG/FinaticServerSDK-Node/blob/develop/README.md)
- Python backend README: [https://github.com/FinaticORG/FinaticServerSDK-Python/blob/develop/README.md](https://github.com/FinaticORG/FinaticServerSDK-Python/blob/develop/README.md)
- Embed Connect: [https://finatic.dev/docs/quick-start/portal-configuration](https://finatic.dev/docs/quick-start/portal-configuration)
- Demo apps: [https://github.com/FinaticORG/FinaticDemoApps/blob/develop/README.md](https://github.com/FinaticORG/FinaticDemoApps/blob/develop/README.md)
- API reference: [https://finatic.dev/docs/api-reference](https://finatic.dev/docs/api-reference)
- OpenAPI: [https://finatic.dev/openapi.json](https://finatic.dev/openapi.json)
- Agent index: [https://finatic.dev/llms.txt](https://finatic.dev/llms.txt)
- Agent notes: [https://finatic.dev/AGENTS.md](https://finatic.dev/AGENTS.md)

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE).
The license covers this SDK only; use of the Finatic API and service is subject
to Finatic's terms of service.
