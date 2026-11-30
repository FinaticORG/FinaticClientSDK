import {
  FDXAssetType,
  FDXOrderSide,
  type EventContractCapabilityResponse,
  type FDXOrderLeg,
  type SdkConfig,
  type SdkConfigOverrides,
  type FinaticEnvironmentPreset,
  environmentPresets,
  getConfig,
} from '@finatic/client';

const commonJsOrderLeg: FDXOrderLeg = {
  assetType: 'FUTURE',
  legIndex: 0,
  quantity: 1,
  securityId: 'MGCZ6',
  securityIdType: 'SYMBOL',
  side: FDXOrderSide.Buy,
};

void commonJsOrderLeg;
declare const eventContractCapability: EventContractCapabilityResponse;
void eventContractCapability;
void FDXAssetType.EventContract;

// Config types stay importable; the deprecated optional portal URL is still accepted and writable.
const stagingPreset: FinaticEnvironmentPreset = { baseUrl: environmentPresets.staging.baseUrl };
const legacyOverrides: SdkConfigOverrides = {
  environment: 'staging',
  baseUrl: stagingPreset.baseUrl,
  portalConfig: { baseUrl: 'https://legacy-portal.example.test' },
};
const legacyConfig: SdkConfig = getConfig(legacyOverrides);
const legacyPortalUrl: string | undefined = legacyConfig.portalConfig.baseUrl;
legacyConfig.portalConfig.baseUrl = legacyPortalUrl;
void legacyConfig;
