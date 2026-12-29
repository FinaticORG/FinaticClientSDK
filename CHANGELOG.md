# Changelog

## 3.7.0

### Features

- **spec:** regenerate from FinaticAPI 685fb72d5c0c

## 3.6.0

### Features

- **spec:** regenerate from FinaticAPI 6de5e3eb6fa5

### Fixes

- **spec:** accept a null order leg quantity (#332)

### Other changes

- **deps-dev:** bump semver from 6.3.1 to 6.3.2 (#239)
- **deps:** bump axios from 1.20.0 to 1.22.0 (#308)

## 3.5.0

### Features

- **spec:** regenerate from FinaticAPI 215568a28029
- **spec:** regenerate from FinaticAPI eb5941eb6a24

## 3.4.0

### Features

- **spec:** regenerate from FinaticAPI 83e5ca10f0e2

## 3.3.0

### Features

- **realtime:** market data streaming in the browser and React Native SDK (#305)

## 3.2.0

### Features

- **spec:** regenerate from FinaticAPI d3de7052fb65 (#299)

### Fixes

- **tests:** update integration smoke to 3.x call shape; typecheck tests/integration

## 3.1.0

### Other changes

- **changelog:** file shipped notes under 3.0.0; add market data (#289)
- **changelog:** mark portal URL preset removal as BREAKING
- re-pin sdk-tooling to 2fbe51f (#288)
- approve the bot PR's held runs from the broker-matrix workflow
- one-shot workflow to deprecate @finatic/client@2.0.0 (#286)

## 3.0.0

### Breaking changes

- clean call shape (finatic.orders.list, data returned directly) (#279)

### Other changes

- **integration:** seed sandbox company key in account_api_keys (#2668)
- Fix npm publish tarball path and add republish dispatch (#278)

### Notes

### Breaking changes

- **clean call shape:** every operation is `finatic.<group>.<method>(...)` (`finatic.orders.list(accountId)`,
  `finatic.analytics.realizedPnl(accountId)`), named by the one rename map shared with the Node and Python SDKs.
  Calls resolve to the data itself, not the envelope; errors still throw `FinaticError`; list results carry
  their paging metadata, read with `pageMeta(result)`. `finatic.v1` / `V1Wrapper` are removed; session, portal,
  order, risk-status, realtime and pagination helpers moved to `finatic`. See MIGRATION.md.
- argument shape (the same in every SDK): required ids and the required body are positional (`orders.place(accountId, body, { idempotencyKey })`, `orders.fills(accountId, orderId)`), everything else is one trailing options object; `tests/unit/call-shape.test.ts` checks each method against the map's `positional` list.
- the generated layer uses one patched `typescript-axios` template (`Promise<Data>` instead of `AxiosPromise`).

## 2.0.0

### Breaking changes

- lossless decimals for REST, realtime and order bodies (COV15-04) (#262)
- **realtime:** run the client against the shared protocol simulator; earliestSequence is nullable (SDK-F5 / SDK-CL15) (#258)
- **sdk:** generate from the sdk-curated client spec (x-sdk-audiences=sdk, pruned components)

### Features

- **spec:** regenerate from FinaticAPI 4c04e6b51d19 (#272)
- **spec:** regenerate from FinaticAPI 18aca0457a39
- **spec:** regenerate from FinaticAPI 8c5baeb53037
- **spec:** regenerate from FinaticAPI a48f378d79fa (#247)
- **spec:** regenerate from FinaticAPI 60f1d6f0f2dc (#246)
- **spec:** regenerate from FinaticAPI 8924fc98946d (#237)
- **spec:** regenerate from FinaticAPI 331e51abaa99 (#235)
- **spec:** regenerate from FinaticAPI ab8847b886e3 (#234)

### Fixes

- **openapi:** explicit return type on createRequestFunction (plain tsc --noEmit: TS2527) (#264)
- **webhooks:** 18-event catalog (drop summary events, add account.risk.updated) (#251)
- **client:** init() with a new token starts a new session; env read guarded; jest timeout (COV20-86, 88, 187) (#263)
- **realtime:** socket onerror and edge cases (COV20-84/181) (#261)
- **ci:** generate.sh falls back to /tmp when the local scratch dir is absent
- **sdk:** drop credential-accepting owner-portal brokers/connect from generated surface

### Other changes

- Sync main into develop before release (12-21) (#273)
- refresh broker matrix from the live catalog
- re-pin shared .github workflows to main d0e7a15 (#270)
- cover EventEmitter and logger; raise coverage gate to 89/90/80/80 (#269)
- move workflow regression test out of the product-test namespace (#268)
- **conformance:** shared pagination vectors (SDK-CL8) (#267)
- architecture overview, how we work, docs checklist (#266)
- coverage floor just under current actual (COV-22) (#265)
- ticket as first auth message, not in the URL (OUT-20) (#256)
- **ci:** re-pin sdk-tooling to .github 6ba4153 (realtime conformance, gitleaks test-data allowlist) (#260)
- shared TypeScript core in src/core (pure move; SDK-F6 / SDK-CL14) (#259)
- SDK-F10: compile-checked examples for the JS client (quickstart, pagination)
- check the conformance vector copy in CI (conformance_dir) (#255)
- **conformance:** shared cross-SDK vectors + fixes (portal, error normalization) (#254)
- **tooling:** shared sdk-tooling, thin workflows, one release system (#253)
- the API contract is the one owner of this SDK's surface (#252)
- **spec-sync:** regenerate only when the FinaticAPI spec hash changed (#241)
- bring broker-matrix workflow fix (FIN-18385) to main
- **broker-matrix:** dispatch CI on the bot branch and enable auto-merge

### Notes

- **BREAKING (pagination):** `paginate` and the `iterate*` helpers throw `FinaticError` with code `PAGINATION_STALLED` when `has_more` is true but the next token is missing, empty or repeated, or `next_offset` does not advance. They used to stop silently with a truncated list. Same code in every Finatic SDK (shared `pagination.json` vectors).
- **BREAKING (decimals, COV15-04):** money, price, quantity, balance, fee and rate fields never pass through a binary float. Generated model fields that were `number` for these values (for example `FDXOrderLeg.quantity`, `limitPrice`, `FDXBrokerOrder.commission`, balance amounts, analytics PnL and value fields) are now `string` holding the exact digits; the decimal field list is `DECIMAL_FIELDS` in `src/core/decimal.ts`. REST responses (the SDK transport parses the raw text with `parseJsonLossless`) and realtime frames keep `0.1000000000000000055511` and `12345678901234567.89` intact; a number a double cannot hold exactly is also returned as a string. Order bodies accept decimal strings and write their exact digits as JSON numbers (`stringifyJsonLossless`); nothing converts through `Number`. New exports in the shared core: `parseJsonLossless`, `stringifyJsonLossless`, `canonicalDecimal`, `isDecimalField`, `DecimalString`. The empty union models (`Cashbalance`, `Commission`, `Units`, `Price`, `Quantity`, ...) are gone: their fields are `string | null`. Callers that did arithmetic on these fields must parse the string with a decimal library. The next release is a breaking (major) version.
- **Feature (decimals, COV15-04):** order bodies also accept a native `number` (float) for compatibility: it is converted with its shortest round-trip digits (`0.1` -> `0.1`, `1e-7` -> `0.0000001`, `5` -> `5`) and sent as an exact JSON number, never its binary expansion; `NaN`/`Infinity` throw `TypeError`. New exports `decimalFromNumber` and `decimalInput`. Not breaking. The decimal field list is generated from the shared `decimal.json` (`.github` `sdk-tooling/decimal_fields.py`).

- **BREAKING (realtime):** the resume-gap `earliestSequence` is typed `number | null` (the server sends null when it holds no events). TypeScript code that does arithmetic on it must narrow first. The next release is a breaking (major) version for typed callers.

### Notes

#### Breaking changes

- The generated layer now follows the same rule as every other Finatic SDK: `scripts/curate_spec.py` keeps only operations whose `x-sdk-audiences` contains `sdk` and, for this browser/mobile package, drops every operation that needs the company API key; components are pruned to what the kept operations reference. This package never accepted a company API key, so these `v1` methods could not authenticate and are removed: `offboardBrokerConnection`, `getWebhookCatalog`, `getWebhookPayloadSchema`, `listWebhookSubscriptions`, `createWebhookSubscription`, `updateWebhookSubscription`, `revokeWebhookSubscription`. Use the Server SDK from your backend for these. No credential-accepting model (`BrokerConnectionRequest`, hosted-MT credentials) is generated any more.

## 1.5.1 (2026-12-15)

### Fixes

- **sdk:** keep helper layer backward compatible and let the session pick the environment

### Notes

#### Bug fixes

- A sandbox session no longer fails with `VALIDATION_ERROR` when the client is created without an environment option. `X-Finatic-Environment` is now sent only when the environment was chosen explicitly (`apiEnvironment` option, `FINATIC_API_ENVIRONMENT`, an API key prefix, or the `sandbox` preset); otherwise it is omitted and the session decides. Explicit settings behave as before. Code that relied on the implicit `live` header still gets live sessions, because a live session is live without it.
- `FinaticError.field` is now filled from `error.details.errors[0].loc` (for example `assetType`) when the API reports validation problems there.

#### Breaking changes

- Failed calls throw `FinaticError`, which extends `AxiosError`: `instanceof AxiosError`, `axios.isAxiosError`, `err.response?.status` and `err.response?.data` keep working. The one difference: `err.code` is now the API error code (for example `ORDER_NOT_FOUND`) rather than axios's `ERR_BAD_REQUEST`; use `err.response?.status` or `err.status` for the HTTP status. This shipped in 1.5.0.

## 1.5.0 (2026-12-15)

### Features

- **sdk:** typed FinaticError, generic paginate, idempotency key guard, environment()

## 1.4.0 (2026-12-15)

### Features

- **spec:** regenerate from FinaticAPI 3c69819a995e

## 1.3.0

### Features

- **facade:** new v1 methods `getAccountsValueHistory`, `getAccountValueHistory`, `getAccountsAllocation`, `getAccountAllocation`, `getAccountsRealizedPnl`, `getAccountRealizedPnl`, `listAccountFills` (and `iterateAccountFills`), `batchRevokeAccountGrants`, `listIntegrations` and `getPublicOrderSchema` (#211)

## 1.2.0 (2026-12-15)

### Features

- **spec:** regenerate from FinaticAPI 6e52f604; infer environment from the API key
- **sdk:** realtime WebSocket events and React hook (#201)
- **sdk:** X-Finatic-SDK header, safe retries, fills pagination, real changelogs (#193)
- **v1:** pageToken support and iterateAccountResource for account lists
- **v1:** getAccountRiskStatus with a typed FeatureNotSupportedError (#168)

### Fixes

- **ci:** carry inert dependency workflow repair to staging
- **ci:** remove unconditional dependency auto-enable (#199)
- **sdk:** stop logging token material, drop React peer deps, document React Native (#196)
- correct staging API preset to api-staging.finatic.dev
- **v1:** ignore inherited order asset and intent aliases
- **v1:** reject conflicting order asset aliases
- **v1:** send canonical lowercase order asset types, keep uppercase aliases (#176) (#177)
- send Event Contract orders as event_contract with explicit intent (#175)
- preserve asset filters while adding functional capability filters (#173)
- **v1:** expose wire trace_id instead of _id on FinaticV1Response
- **v1:** stop iterating when the next page token repeats

### Other changes

- **realtime:** label realtime as beta and complete the TSDoc on the realtime exports (#202)
- license the SDK under Apache-2.0
- **changelog:** note the Apache-2.0 license
- generated broker matrix in README (#194)
- remove portal.finatic.dev presets and FINATIC_PORTAL_URL
- **deps-dev:** bump cross-spawn from 7.0.6 to 7.1.2 (#187)
- run CI on develop/staging pushes so lane heads get exact-SHA checks
- revert incidental yarn.lock churn

### Notes

- Regenerated from FinaticAPI 6e52f604 (`scripts/generate-openapi.sh`, spec pinned
  in `spec/`): standard error envelope, order-schema fixes, history partial fields,
  `user.merged` webhook event, and generated clients for account allocation,
  value history, realized P&L, account fills and the public order schema.
  `paperTradeConfirmed` is deprecated and no longer sent on cancel.
- `apiEnvironment` is inferred from `apiKey` (`fntc_sandbox_` keys use the
  sandbox environment, everything else live); an explicit `apiEnvironment` or
  `FINATIC_API_ENVIRONMENT` still wins, and `environment: 'sandbox'` now implies
  the sandbox API environment.
- Realtime events over WebSocket (beta: rolling out, may not be enabled on every
  environment yet): `finatic.realtime().subscribe({ events,
  accounts }, handler)` delivers the same events as webhooks for the signed-in
  end user. One shared socket per client, a fresh ticket per connect,
  reconnect with backoff and `resume`, dedupe on `eventId`, a heartbeat, a
  status listener and a `resume_gap` signal. New `finatic.v1.createRealtimeTicket()`.
  Works in browsers and React Native (global `WebSocket`; inject a constructor
  on Node).
- New `@finatic/client/react` entry point with `useFinaticRealtime`. `react`
  (17 or newer) is an optional peer dependency used only by that entry point.
- Licensed under the Apache License, Version 2.0 (was a proprietary license
  that forbade publishing to package registries). Adds a NOTICE file.
- Every request now sends `X-Finatic-SDK: @finatic/client/<version>` so Finatic
  can see which SDK versions are in use. The header is added by a wrapped axios
  instance; the caller's axios instance is never mutated.
- Idempotent requests (GET/HEAD/OPTIONS, and POST/PUT/PATCH/DELETE carrying an
  `Idempotency-Key`) are retried on 429/502/503/504 and network errors with
  full-jitter exponential backoff (500 ms base, 8 s cap), honoring
  `Retry-After` up to 60 s. Configure with `sdkConfig.maxRetries` (default 3,
  `0` disables). Writes without an idempotency key are never retried.
- `getAccountOrderFills` accepts `limit`/`offset`, and the new
  `iterateAccountOrderFills` async iterator walks every page.
- The release workflow now writes changelog entries grouped from
  conventional commits (`scripts/release-changelog.cjs`) instead of
  "Release from <sha>".
- Regenerate the webhook models from the current FinaticAPI contract: the
  payload and subscription event-type enums now include `order.fill.created`,
  `account.orders.updated` and `account.transactions.updated`, and the payload
  `data` is typed as the grouped sync summary (including
  `completionEvidence`). Models follow the API's closed schemas: the
  catch-all index signatures and the stale `_id` field are gone.
- develop now carries the published version (1.1.7), and the release workflow
  merges each version bump back into develop as well as main.

## 1.1.7 (2026-11-28)

### Features

- **v1:** `getAccountRiskStatus` with a typed `FeatureNotSupportedError` (#168, #170)
- **v1:** `pageToken` support and `iterateAccountResource` for account lists (#170)

### Fixes

- **v1:** expose the wire `trace_id` instead of `_id` on `FinaticV1Response` (#170)
- **v1:** stop iterating when the next page token repeats (#170)

### Other changes

- **security:** enforce the patched axios floor for consumers (#154)
- **security:** raise the patched zod floor (#160)
- **deps:** bump follow-redirects to 1.16.2 (#159, #165)

## 1.1.6

- Release from 86bb07346100edc83c96ddcc699c22768fdd2a1c.

## 1.1.5

- Release from bb06c842f9902763dbf127b709b1481b2f961ee8.

## 1.1.4

- Release from 2328aafcce2a364212f068c72837a433d03e481b.

## 1.1.3

- Release from b22dc5df721088ed2f9cd611866ea15c02ec5e09.

## 1.1.2

- Release from 716f54d1f795c7c3aefd0a02f92cecf2624ad46d.

## 1.1.1

- Release from 7b57d7559284702505fe233159ea4c3c5e73c298.

## 1.1.0

- Release from 371e0f89be8d5c35e3d85100370cbe2489c010dd.

## 1.0.1

- Release from 7ae30c729bf87fb25a84646dea773121e3b9e212.

## Unreleased

- Added the `account.sync.recent_ready` webhook event type.
- Added the `marketData` group for market data: availability, connection availability, bars and quotes.

## 3.0.0

- Corrected the staging API preset to `https://api-staging.finatic.dev` for new and reconfigured clients; explicit API URL overrides and the independent `live`/`sandbox` data mode remain unchanged.
- **BREAKING** Removed the unused portal URL from environment presets and the `FINATIC_PORTAL_URL` default; `portalConfig.baseUrl` is now optional and deprecated. Portal navigation and the trusted message origin always come from the API-returned portal URL. Code that read `environmentPresets.*.portalBaseUrl` must stop doing so.

- Regenerated the browser Client SDK from the immutable Finatic production contract at `main@9ebd10b3193fe4227110cec87ff96324332d3694`, sourced from FinaticAPI PR #870 at `b55f9b1dcddd51a0401a4eb969bf99530c4205f3`, and OpenAPI artifact SHA-256 `c788d74954e3914f5ba228a3e1bea439a9020bc7cff1a8be0b5eaee479833021`; exported the complete public asset enum and Event Contract capability, account-order schema, result, and public error types, preserved provider-native `event_contract` payloads, and added fail-closed public asset validation.
- Added API-generated exact instrument descriptors and concrete order, fill, event, position, lot, and lot-fill types at the package root; typed account order placement now supports canonical `finaticInstrumentId` alongside provider-native `instrumentId`. Generated from FinaticAPI PR #748 head `82fba8df3ee811771bca705542ef6e0ce92850ad` with OpenAPI Generator 7.22.0 (artifact SHA-256 `5c450a4e43aaad1e0f30d0bf0705183b0b882c86308ff78d9ff05cf2bde8054f`).
- Published the CommonJS runtime bundle as `.cjs` and added packed-package ESM/CommonJS runtime smoke tests for the public enum and `FinaticConnect` exports.
- Added the FinaticConnect PR #535 schema-v1 `portal.lifecycle` type contract, guard-based payload narrowing, and fail-closed runtime validation that separates portal authentication, persisted broker connections, and connector/data readiness while preserving broad callback compatibility.
- Added optional `openPortal({ onEvent })` handling for structured account-grant lifecycle events without changing authentication or close behavior.
- Added account-first v1 API and wrapper surface pinned to FinaticAPI PR #174 head `969cccc50b44cd8c701f47dddf8cb3b95c9b8f6e`, including explicit account resource routes, portal discovered-account binding with optional sync-status inclusion, session sync-status polling, and FDX consent creation.
- Added session sync-status polling for the current account-first API contract.
- Added `apiEnvironment: 'live' | 'sandbox'` configuration support for `X-Finatic-Environment`.
- Kept beta connection-first wrappers importable while documenting `finatic.v1` as the browser-safe path for new workflows.
- Added beta-to-v1 migration notes tied to FinaticAPI PR #174 beta migration metadata.
- Guarded API-key-owned v1 session routes from the browser-safe wrapper; create sessions and portal links through backend/server SDK flows.
- Added portal-audience v1 wrapper coverage for token exchange, OAuth completion, user link, institutions, auth attempts, discovered accounts, grant creation, and completion.
