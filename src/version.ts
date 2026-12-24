/**
 * SDK identity sent as `X-Finatic-SDK: <name>/<version>` on every API request.
 *
 * Kept in sync with package.json: `scripts/sync-sdk-version.mjs` rewrites this
 * file during the release flow, and `tests/unit/sdk-version.test.ts` fails if
 * the two drift.
 */
export const SDK_PACKAGE_NAME = '@finatic/client';
export const SDK_VERSION = '3.4.0';
export const SDK_HEADER_NAME = 'X-Finatic-SDK';
export const SDK_HEADER_VALUE = `${SDK_PACKAGE_NAME}/${SDK_VERSION}`;
