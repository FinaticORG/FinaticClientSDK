# FinaticClientSDK: architecture overview

Last verified against `develop` on 2026-12-20.

## Role in Finatic

Finatic is a multi-service broker aggregation platform (FinaticWeb on Vercel, FinaticAPI on ECS, FinaticBackground workers, FinaticCore library, Database on Supabase). This SDK is a language binding for the public `/v1` API. `@finatic/client` is the browser and React Native SDK for embedding Finatic Connect and reading account-first data in **your frontend**. The company API key never belongs here; your backend (a server SDK) mints a one-time token and the app only receives that token.

Shared by all SDKs and documented once: generation from the OpenAPI contract, auth, webhook signature scheme and release/publish flow. See the [FinaticORG/.github architecture doc](https://github.com/FinaticORG/.github/blob/develop/docs/ARCHITECTURE.md#shared-sdk-facts-single-home-sdk-repos-link-here).

## Generated vs handwritten

| Path | What it is | Hand-written |
|---|---|---|
| `src/openapi/` | Generated `typescript-axios` client from `spec/curated/client.json` | No |
| `src/FinaticConnect.ts`, `FinaticConnectCore.ts` | Public entry (`FinaticConnect.init`) and core runtime | Yes |
| `src/FinaticConnectCore.ts` | The client: one property per generated group (`finatic.orders.list`), plus the session, portal, realtime, order and pagination helpers | Yes |
| `src/helpers/` | Order normalization (asset-type wire values, Event Contract rules) and the account risk-status types | Yes |
| `src/utils/transport.ts`, `src/utils/envelope.ts` | The one shared transport: SDK header, session headers, retries, typed errors, and unwrapping the wire envelope to `success.data` (list results carry `pageMeta`) | Yes |
| `src/portal/PortalUI.ts` | Iframe portal: validates message origin; `portal-success`, `portal-close` (idempotent close) and `portal-event` messages | Yes |
| `src/react/` | React bindings | Yes |
| `src/realtime/` | Client-specific realtime adapter: binds the event types and the browser ticket-failure handling on top of the shared core, plus market data subscriptions (`market-data.ts`: md_add / md_remove / md_refresh, re-subscribe on reconnect) through the core's `protected` extension points | Yes |
| `src/core/` | Shared realtime client and decimal/enum/validation helpers: a byte-identical copy of `sdk-core-ts` (CI `core_ts.py check`), never edited here, so the adapter above cannot live inside it | No |
| `src/contracts/` | Contract types | Yes |

Generator: `typescript-axios` with one patched template (`scripts/templates/typescript-axios/apiInner.mustache`: operations return `Promise<Data>`, not `AxiosPromise`). Curation (`clean_names`, `unwrap_envelope`) names groups and methods from the shared `method-map.json` and makes each response schema the envelope's `success.data`; `helper_schemas_all_profiles` keeps schemas the hand-written helpers need.

## Modules and behavior

`FinaticConnect.init(oneTimeToken, undefined, options)` starts the session and returns the client; `finatic.openPortal({...})` opens hosted Connect with `onSuccess`, `onEvent`, `onClose`; `finatic.accounts.list()` and the other generated groups read account-first data. Options: `apiEnvironment` (`live`/`sandbox`), `timeout`, `maxRetries`. Env names read by the config: `FINATIC_API_URL`, `FINATIC_API_ENVIRONMENT`, `FINATIC_TIMEOUT`, `FINATIC_LOG_LEVEL`.

The client authenticates with a session created from a backend-issued, 90-second, single-use token (server SDK `getToken`). One-time tokens are opaque; a sandbox key yields a sandbox session. No webhook verification here: that is a server SDK concern.

## Testing

`npm test` (jest), `npm run test:types` (type tests and packed-types check), `npm run test:coverage -- --runInBand`, `npm run build`; `scripts/verify-packed-types.mjs` checks the packed tarball.

Coverage gate: `jest.config.cjs` `coverageThreshold.global` (statements 89, lines 90, functions 80, branches 80; measured 91.2 / 92.3 / 82.9 / 82.1) over hand-written `src/**` (generated `src/openapi/**` excluded). Raise it when coverage rises; never lower it to make a PR pass.

## Release

Registry: npm via OIDC trusted publishing, bound to the file name `publish.yml` (this repo differs from the others: rename both together). Version source: `package.json` (mirrors: `package-lock.json`, `src/version.ts`). Flow: shared doc.

## Links

- [README](../README.md), [CHANGELOG](../CHANGELOG.md)
- [FinaticORG/.github architecture doc](https://github.com/FinaticORG/.github/blob/develop/docs/ARCHITECTURE.md)
- Public docs: https://finatic.dev/docs

## Tests

Product tests are in `tests/` (`unit/`, `contract/`, `conformance/`, `types/`, `package-consumers/`, `integration/`). The offline regression test for the dependency workflow is in `.github/tests/workflows/`, not `tests/`.
