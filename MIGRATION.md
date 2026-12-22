# Migrating from 2.x to 3.0

3.0 gives every generated operation the same call shape in every Finatic SDK (client, Node, Python):
`finatic.<group>.<method>(...)`. The names come from one rename map
(`FinaticORG/.github` `sdk-conformance/method-map.json`) and a conformance test in each SDK fails CI when a
group or method is missing or named differently. There is no hand-written wrapper layer for API operations
any more: `finatic.v1` (the `V1Wrapper` class) is gone, and each operation is the generated method.

## What changed in shape

| 2.x                                                                                                                    | 3.0                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finatic.v1.<method>(...)`                                                                                             | `finatic.<group>.<method>(...)` for API operations; `finatic.<helper>(...)` for session / portal / order / pagination / realtime helpers                                                                             |
| resolves to the wire envelope `{ trace_id, success: { data, meta }, error, warning }`; you read `result.success?.data` | resolves to the data itself: `const accounts = await finatic.accounts.list()`                                                                                                                                        |
| `result.success?.meta?.next_page_token`                                                                                | `pageMeta(result).next_page_token` (list results are arrays that also carry a non-enumerable `meta`; `pageMeta` returns `{}` when there is none)                                                                     |
| `result.warning`                                                                                                       | `resultWarnings(result)` returns the API's non-fatal warnings (`[]` when none)                                                                                                                                       |
| a response with neither `success` nor `error`                                                                          | throws `FinaticError` (status as received)                                                                                                                                                                           |
| an `error` envelope on a 2xx answer was returned to you                                                                | it throws `FinaticError` (as every non-2xx answer already did)                                                                                                                                                       |
| positional ids and ad-hoc options (`getAccount('acct')`, `listAccounts({ includeSyncStatus })`)                        | required arguments positionally, then one options object: `finatic.accounts.get('acct')`, `finatic.orders.place(accountId, body, { idempotencyKey })`; request bodies are always `body`                              |
| per-call `options.environment`                                                                                         | `xFinaticEnvironment` in the options object (the order, risk and iterate helpers still take `{ environment }`)                                                                                                       |
| `<T>` generics on every call (`listPositions<T>`)                                                                      | the generated response types                                                                                                                                                                                         |
| string-literal enum values (`groupBy: 'account'`)                                                                      | the generated enums, exported from the package root: `ValueHistoryGroupByEnum.Account`, `OrderSchemaActionEnum.Place`, `CatalogEnvironment.Sandbox`, `FDXAccountGrantBatchRevokeConfirmationEnum.RevokeListedGrants` |
| `FinaticV1Response`, `V1Wrapper`, `AccountOrderSchemaParams`                                                           | removed                                                                                                                                                                                                              |
| `iterateAccountResource` returned silently on a repeated page token                                                    | the iterators use `paginate`: a stalled cursor throws `FinaticError` with code `PAGINATION_STALLED` after the rows already read (the shared pagination rule)                                                         |
| `batchRevokeAccountGrants` rejected a blank `idempotencyKey` locally                                                   | `accountGrants.batchRevoke(body, { idempotencyKey })`: the key is required by the type and sent as `Idempotency-Key`                                                                                                 |

Helpers keep their names, now on `finatic` itself: `startSession`, `getPortalUrl`, `getSessionUser`,
`getSessionId` / `getCompanyId` / `getUserId` / `isAuthed` / `setUserId` / `setSessionContext`, `realtime`,
`createAccountOrder` / `modifyAccountOrder` / `cancelAccountOrder` (asset-type normalization, Event Contract
validation, idempotency key), `getAccountRiskStatus` (still throws `FeatureNotSupportedError`),
`iterateAccountResource` / `iterateAccountOrderFills` / `iterateAccountFills`, and `paginate`.

Removed because the generated method does the same: `getAccountSyncStatus` (use `accounts.get`) and the four
server-only stubs `createSession`, `getSession`, `createPortalLink`, `getSessionSyncStatus` (they only threw;
use a server SDK).

## Method table

| 2.x (`finatic.v1.…`)                                                                                       | 3.0                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `listAccounts(params?)`                                                                                    | `finatic.accounts.list()` (the API defines no query parameters on this route)                                           |
| `getAccount(id)`                                                                                           | `finatic.accounts.get(accountId)`                                                                                       |
| `getAccountRiskStatus({ accountId })`                                                                      | `finatic.getAccountRiskStatus({ accountId })` (helper; the generated call is `finatic.accounts.riskStatus(accountId)`)  |
| `getAccountSyncStatus(id)`                                                                                 | `finatic.accounts.get(accountId)`: the old method was the same call; sync state is the account's `syncStatus` field     |
| `listBalances({ accountId, ... })`                                                                         | `finatic.balances.list(accountId, { ... })`                                                                             |
| `listPositions({ accountId, ... })`                                                                        | `finatic.positions.list(accountId, { ... })`                                                                            |
| `listTransactions({ accountId, ... })`                                                                     | `finatic.transactions.list(accountId, { ... })`                                                                         |
| `listOrders({ accountId, ... })`                                                                           | `finatic.orders.list(accountId, { ... })`                                                                               |
| `getAccountOrder({ accountId, orderId })`                                                                  | `finatic.orders.get(accountId, orderId)`                                                                                |
| `getAccountOrderFills({ accountId, orderId, limit, offset })`                                              | `finatic.orders.fills(accountId, orderId, { limit, offset })`                                                           |
| `getAccountOrderEvents({ accountId, orderId })`                                                            | `finatic.orders.events(accountId, orderId)`                                                                             |
| `getAccountOrderSchema({ accountId, action })`                                                             | `finatic.orders.schemas(accountId, action)`                                                                             |
| `createAccountOrder({ accountId, body, idempotencyKey })`                                                  | `finatic.createAccountOrder(...)` (same params; generated: `finatic.orders.place(accountId, body, { idempotencyKey })`) |
| `modifyAccountOrder({ accountId, orderId, body, idempotencyKey })`                                         | `finatic.modifyAccountOrder(...)` (generated: `finatic.orders.modify(...)`)                                             |
| `cancelAccountOrder({ accountId, orderId, idempotencyKey, broker })`                                       | `finatic.cancelAccountOrder(...)` (generated: `finatic.orders.cancel(...)`)                                             |
| `listAccountFills({ accountId, startDate, endDate, limit, pageToken })`                                    | `finatic.fills.list(accountId, { ... })`                                                                                |
| `getAccountsValueHistory(params)`                                                                          | `finatic.portfolio.valueHistory({ ...params })`                                                                         |
| `getAccountValueHistory({ accountId, ... })`                                                               | `finatic.analytics.valueHistory(accountId, { ... })`                                                                    |
| `getAccountsAllocation(params)`                                                                            | `finatic.portfolio.allocation(params)`                                                                                  |
| `getAccountAllocation({ accountId, ... })`                                                                 | `finatic.analytics.allocation(accountId, { ... })`                                                                      |
| `getAccountsRealizedPnl(params)`                                                                           | `finatic.portfolio.realizedPnl(params)`                                                                                 |
| `getAccountRealizedPnl({ accountId, ... })`                                                                | `finatic.analytics.realizedPnl(accountId, { ... })`                                                                     |
| `listAccountGrants()`                                                                                      | `finatic.accountGrants.list()`                                                                                          |
| `getAccountGrant(grantId)`                                                                                 | `finatic.accountGrants.get(grantId)`                                                                                    |
| `updateAccountGrant(grantId, body)`                                                                        | `finatic.accountGrants.update(grantId, body)`                                                                           |
| `revokeAccountGrant(grantId)`                                                                              | `finatic.accountGrants.revoke(grantId)`                                                                                 |
| `batchRevokeAccountGrants({ body, idempotencyKey })`                                                       | `finatic.accountGrants.batchRevoke(body, { idempotencyKey })`                                                           |
| `listIntegrations({ environment })`                                                                        | `finatic.integrations.list({ environment })`                                                                            |
| `getPublicOrderSchema({ broker, action, assetType })`                                                      | `finatic.integrations.orderSchema(broker, { action, assetType })`                                                       |
| `startSession(token, userId?)`                                                                             | `finatic.startSession(token, userId?)` (helper; generated: `finatic.session.start(oneTimeToken, { body })`)             |
| `getPortalUrl(params?)`                                                                                    | `finatic.getPortalUrl(params?)` (helper; generated: `finatic.session.portalUrl(sessionId)`)                             |
| `getSessionUser()`                                                                                         | `finatic.getSessionUser()` (helper; generated: `finatic.session.user(sessionId)`)                                       |
| `createRealtimeTicket()`                                                                                   | internal to `finatic.realtime()` (generated group stays private)                                                        |
| `iterateAccountResource` / `iterateAccountOrderFills` / `iterateAccountFills`                              | same names on `finatic`                                                                                                 |
| `getSessionId()` / `getCompanyId()` / `getUserId()` / `isAuthed()` / `setUserId()` / `setSessionContext()` | same names on `finatic`                                                                                                 |

New in 3.0 (generated, never wrapped in 2.x):

| Call                                                                                           | Route                                 |
| ---------------------------------------------------------------------------------------------- | ------------------------------------- |
| `finatic.holdings.list(accountId)`, `finatic.holdings.changes(accountId, from, { to })`        | account holdings and holdings changes |
| `finatic.analytics.behavior`, `.concentration`, `.riskAdjusted` (one account)                  | per-account analytics                 |
| `finatic.portfolio.behavior`, `.concentration`, `.riskAdjusted` (all readable accounts)        | portfolio analytics                   |
| `finatic.positions.exercise(accountId, positionId, { idempotencyKey })`, `.doNotExercise(...)` | option exercise instructions          |

## Types

Generated models are unchanged except that the envelope models (`*Envelope`, `*Payload`, `PageMeta`) are no
longer generated: a call's response type is the data type. Read paging metadata with `pageMeta(result)` (type
`PageMeta`).

## Argument shape (every method)

Required path ids come first, in path order, then other required parameters, then the required request
body; everything else (query parameters, paging, `idempotencyKey`, `xFinaticEnvironment`, an optional
body, and `request` for axios overrides) is one trailing options object. The options object is required
only where the API requires an `Idempotency-Key` (orders place/modify/cancel, positions exercise, grant
batch revoke, user offboarding). The same rule holds in the Node and Python SDKs (Python passes the
options as keyword arguments). `tests/conformance/method-map.json` lists each operation's `positional`
arguments.
