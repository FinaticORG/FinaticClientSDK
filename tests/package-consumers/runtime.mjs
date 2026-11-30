import assert from 'node:assert/strict';
import {
  FDXAssetType,
  FDXOrderSide,
  FinaticConnect,
  getConfig,
  environmentPresets,
} from '@finatic/client';

assert.equal(FDXOrderSide.Buy, 'BUY');
assert.equal(FDXAssetType.EventContract, 'EVENT_CONTRACT');
assert.equal(typeof FinaticConnect, 'function');
assert.equal(getConfig({ environment: 'staging' }).baseUrl, 'https://api-staging.finatic.dev');
assert.equal(environmentPresets.staging.baseUrl, 'https://api-staging.finatic.dev');
assert.equal(
  getConfig({ environment: 'staging', portalConfig: { baseUrl: 'https://legacy.example.test' } })
    .portalConfig.baseUrl,
  'https://legacy.example.test'
);
