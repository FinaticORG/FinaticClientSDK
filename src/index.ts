/**
 * Main SDK entry point.
 *
 * Hand-authored exports compose ``src/openapi/`` (OpenAPI Generator output) with wrappers and utilities.
 *
 * Regenerate: ``make openapi-generate`` from the Finatic workspace root.
 */

// Re-export SDK wrappers/utilities/config
export * from './wrappers';
export * from './utils';
export * from './config';
export { SDK_HEADER_NAME, SDK_HEADER_VALUE, SDK_PACKAGE_NAME, SDK_VERSION } from './version';
export { AccountOrderSchemaResponseActionEnum, FDXAssetType } from './openapi/models';
export {
  EVENT_CONTRACT_ORDER_ASSET_TYPE,
  EventContractOrderValidationError,
  ORDER_ASSET_TYPES,
  ORDER_ASSET_TYPE_ALIASES,
  normalizeOrderAssetTypeBody,
  prepareEventContractOrderBody,
  toOrderAssetTypeWire,
} from './wrappers/v1';
export type { OrderAssetType } from './wrappers/v1';
export type {
  AccountOrderSchemaResponse,
  EventContractCapabilityResponse,
  FinaticAPIErrorResponse,
} from './openapi/models';

// Stable, browser-safe identity and account-resource contracts generated from
// Finatic production main at 9ebd10b3193fe4227110cec87ff96324332d3694
// (artifact SHA-256 c788d74954e3914f5ba228a3e1bea439a9020bc7cff1a8be0b5eaee479833021).
export type {
  AccountOrderCommandRequest,
  AccountOrderPayload,
  FDXBrokerOrder,
  FDXBrokerOrderCommandResult,
  FDXBrokerOrderEvent,
  FDXBrokerOrderFill,
  FDXBrokerPosition,
  FDXBrokerPositionLot,
  FDXBrokerPositionLotFill,
  FDXFutureInstrumentDetails,
  FDXInstrumentDescriptor,
  FDXOrderLeg,
} from './contracts/instrument-descriptors';
export {
  FDXBrokerOrderCommandResultActionEnum,
  FDXBrokerOrderCommandResultExecutionStrategyEnum,
  FDXFutureInstrumentDetailsIdentityQualityEnum,
  FDXInstrumentDescriptorVersionEnum,
  FDXOrderPositionIntent,
  FDXOrderSide,
  FDXPositionSide,
} from './openapi/models';

export { FinaticConnect } from './FinaticConnect';
export { RealtimeClient, RealtimeError } from './realtime';
export type {
  RealtimeClientOptions,
  RealtimeEvent,
  RealtimeEventType,
  RealtimeHandler,
  RealtimeMessage,
  RealtimeResumeGap,
  RealtimeSocket,
  RealtimeSocketConstructor,
  RealtimeStatus,
  RealtimeSubscribeOptions,
  RealtimeSubscription,
  RealtimeTicket,
} from './realtime';
export type { FinaticConnectOptions } from './FinaticConnectCore';
export { PORTAL_LIFECYCLE_SCHEMA_VERSION, isPortalLifecycleEventPayload } from './portal/PortalUI';
export type {
  KnownPortalEventName,
  PortalConnectorState,
  PortalEventArguments,
  PortalEventCallback,
  PortalEventName,
  PortalEventPayloadMap,
  PortalLifecycleEventPayload,
  PortalLifecycleSchemaVersion,
  PortalLifecycleStage,
} from './portal/PortalUI';

// Lossless decimals (COV15-04)
export {
  parseJsonLossless,
  stringifyJsonLossless,
  canonicalDecimal,
  isDecimalField,
  decimalFromNumber,
  decimalInput,
  type DecimalString,
} from './core/decimal';
