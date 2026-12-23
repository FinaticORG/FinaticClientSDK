/**
 * Main SDK entry point.
 *
 * Hand-authored exports compose ``src/openapi/`` (OpenAPI Generator output) with helpers and utilities.
 *
 * Regenerate: ``make openapi-generate`` from the Finatic workspace root.
 */

// Re-export helpers/utilities/config
export * from './helpers';
export * from './utils';
export * from './config';
export { SDK_HEADER_NAME, SDK_HEADER_VALUE, SDK_PACKAGE_NAME, SDK_VERSION } from './version';
export {
  AccountOrderSchemaResponseActionEnum,
  CatalogEnvironment,
  FDXAccountGrantBatchRevokeConfirmationEnum,
  FDXAssetType,
} from './openapi/models';
// Query-parameter enums of the generated operations (`finatic.portfolio.valueHistory({ groupBy })`).
export { OrderSchemaActionEnum } from './openapi/api/integrations-api';
export {
  AllocationAccountModeEnum,
  BehaviorAccountModeEnum,
  ConcentrationAccountModeEnum,
  RealizedPnlAccountModeEnum,
  RiskAdjustedAccountModeEnum,
  ValueHistoryAccountModeEnum,
  ValueHistoryGroupByEnum,
} from './openapi/api/portfolio-api';
export {
  EVENT_CONTRACT_ORDER_ASSET_TYPE,
  EventContractOrderValidationError,
  ORDER_ASSET_TYPES,
  ORDER_ASSET_TYPE_ALIASES,
  normalizeOrderAssetTypeBody,
  prepareEventContractOrderBody,
  toOrderAssetTypeWire,
} from './helpers/orders';
export type { OrderAssetType } from './helpers/orders';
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
  MarketDataAckFrame,
  MarketDataAssetType,
  MarketDataBarFrame,
  MarketDataChannel,
  MarketDataErrorFrame,
  MarketDataFrame,
  MarketDataFrameMeta,
  MarketDataHandler,
  MarketDataInstrument,
  MarketDataQuoteFrame,
  MarketDataRefreshResult,
  MarketDataRefusal,
  MarketDataStartedInstrument,
  MarketDataStatusFrame,
  MarketDataSubscribeOptions,
  MarketDataSubscription,
  MarketDataTradeFrame,
  MarketDataUnavailableInstrument,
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
