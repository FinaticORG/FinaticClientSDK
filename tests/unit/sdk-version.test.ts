import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SDK_HEADER_VALUE, SDK_PACKAGE_NAME, SDK_VERSION } from '../../src/version';

describe('SDK version constant', () => {
  it('matches package.json (run scripts/sync-sdk-version.mjs on drift)', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8'));
    expect(SDK_PACKAGE_NAME).toBe(pkg.name);
    expect(SDK_VERSION).toBe(pkg.version);
    expect(SDK_HEADER_VALUE).toBe(`${pkg.name}/${pkg.version}`);
  });
});
