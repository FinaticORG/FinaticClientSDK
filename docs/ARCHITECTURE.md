# Architecture overview: FinaticClientSDK

Last verified against `develop` on 2026-12-20.

## Role in Finatic

Finatic is a multi-service broker aggregation platform: **FinaticWeb** (Vercel: dashboards and hosted Connect at `/connect`),
**FinaticAPI** (ECS: the public `/v1` REST API and its OpenAPI contract), **FinaticBackground** (ECS workers: polling, streams,
webhooks, MT ingest), **FinaticCore** (Python library: broker adapters and normalization) and **Database** (Supabase/Postgres).

`@finatic/client` is the browser and React Native SDK for embedding Finatic Connect and reading account-first data in **your frontend**. The company API key never belongs here; your backend (a server SDK) mints a one-time token and the app only receives that token.

## Generated vs handwritten

| Path | What it is | Hand-written |
|---|---|---|
| `src/openapi/` | Generated `typescript-axios` client from `spec/curated/client.json` | No |
| `src/FinaticConnect.ts`, `FinaticConnectCore.ts` | Public entry (`FinaticConnect.init`) and core runtime | Yes |
| `src/wrappers/v1.ts` | `finatic.v1.*` domain wrappers: retries, validation, response handling | Yes |
| `src/portal/PortalUI.ts` | Iframe portal: validates message origin; `portal-success`, `portal-close` (idempotent close) and `portal-event` messages | Yes |
| `src/react/` | React bindings | Yes |
| `src/realtime/`, `src/core/`, `src/contracts/` | Realtime client; decimal/enum/validation helpers (shared with the Node SDK through `sdk-core-ts`); contract types | Yes |

## Relationship to the API contract and regeneration

The contract is the FinaticAPI OpenAPI document, pinned (not fetched live) as `spec/finaticapi-v1.json` with its source commit and
SHA-256 in `spec/finaticapi-v1.provenance.json`.

1. FinaticAPI's `sdk-spec-dispatch.yml` dispatches `finatic-api-spec-updated` when the artifact changes.
2. `.github/workflows/spec-sync.yml` (thin caller of the shared `sdk-spec-sync.yml` in FinaticORG/.github) pulls the artifact,
   runs `scripts/generate.sh` and opens or updates the single `bot/spec-sync` PR into `develop` with auto-merge. Token name:
   `FINATIC_API_SPEC_TOKEN`.
3. `scripts/generate.sh` runs shared `curate_spec.py` (keeps only operations marked `x-sdk-audiences: sdk`, prunes unused schemas, and aborts
   if any credential-accepting route or model survives) into `spec/curated/client.json`, then OpenAPI Generator `7.18.0`
   (pinned Docker image, generator `typescript-axios`); `helper_schemas_all_profiles` keeps schemas the hand-written wrappers need.
4. `checks.yml` (shared `sdk-checks.yml`) fails a PR if regenerating produces any diff, so generated code is never hand-edited.
   `spec-lag.yml` opens a `spec-lag` issue if the SDK trails the API spec by more than 24 h.
Shared plumbing is in FinaticORG/.github `sdk-tooling/`; this repo keeps only `sdk-tooling.json`, `scripts/generate.sh` and a copy of `scripts/tooling.sh`.

## Main modules and behavior

`FinaticConnect.init(oneTimeToken, undefined, options)` starts the session and returns the client; `finatic.openPortal({...})` opens hosted Connect with `onSuccess`, `onEvent`, `onClose`; `finatic.v1.listAccounts(...)` and friends read account-first data. Options: `apiEnvironment` (`live`/`sandbox`), `timeout`, `maxRetries`. Env names read by the config: `FINATIC_API_URL`, `FINATIC_API_ENVIRONMENT`, `FINATIC_TIMEOUT`, `FINATIC_LOG_LEVEL`.

## Auth

The client authenticates with a session created from a backend-issued, 90-second, single-use token (server SDK `getToken`). One-time tokens are opaque; a sandbox key yields a sandbox session. No webhook verification here: that is a server SDK concern.

## Testing

`npm test` (jest), `npm run test:types` (type tests and packed-types check), `npm run test:coverage -- --runInBand`, `npm run build`; `scripts/verify-packed-types.mjs` checks the packed tarball.

## Release and publishing

Releases use the one shared flow (FinaticORG/.github `sdk-tooling/README.md`): `feature/*` -> `develop` -> human promotion PR -> `main`;
run *Prepare release* (opens `chore(release): vX.Y.Z`, rewrites the version source and its mirrors together); merge it, then tag the
merge commit `vX.Y.Z`. `release.yml` (shared `sdk-release.yml` through `publish.yml`) verifies tag, version mirrors and `main`, tests, builds, creates the GitHub release from
`CHANGELOG.md`, opens a develop sync PR, then runs the `publish` job: npm via OIDC trusted publishing, bound to the file name `publish.yml` (this repo differs from the others: rename both together). Version source: `package.json` (mirrors: `package-lock.json`, `src/version.ts`).

## Links

- Existing deeper doc: [architecture-and-runtime.md](architecture-and-runtime.md)
- [README](../README.md), [CHANGELOG](../CHANGELOG.md)
- [FinaticORG/.github `sdk-tooling/README.md`](https://github.com/FinaticORG/.github/blob/main/sdk-tooling/README.md): shared spec, drift, version and release tooling
- [FinaticORG/.github `sdk-conformance/`](https://github.com/FinaticORG/.github/tree/main/sdk-conformance): shared cross-language test vectors
- Public docs: https://finatic.dev/docs, API reference: https://finatic.dev/docs/api-reference

## Superseded

None found in `docs/architecture-and-runtime.md`.
