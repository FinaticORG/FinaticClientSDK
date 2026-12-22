/**
 * Order helpers the generated client cannot express: wire-value normalization, Event Contract
 * validation and the required idempotency key. `FinaticConnect.createAccountOrder` /
 * `modifyAccountOrder` / `cancelAccountOrder` call these, then the generated `orders.*` method.
 */

import type {
  AccountOrderCommandRequest,
  AccountOrderPayload,
} from '../contracts/instrument-descriptors';
import type { FinaticApiEnvironment } from '../config';

/** Per-call options of the order, risk-status and iterate helpers. */
export interface FinaticV1CallOptions {
  environment?: FinaticApiEnvironment;
}

export interface AccountScopedParams {
  accountId: string;
  limit?: number;
  /** Legacy offset pagination. Prefer `pageToken`; cannot be combined with it. */
  offset?: number;
  /** Keyset cursor: the previous response's `pageMeta(result).next_page_token`. */
  pageToken?: string;
}

export interface AccountOrderParams {
  accountId: string;
  orderId: string;
}

/** Order fills are offset-paged: `pageMeta(result).has_more` + `pageMeta(result).next_offset`. */
export interface AccountOrderFillsParams extends AccountOrderParams {
  /** Page size (API default 100, max 1000). */
  limit?: number;
  offset?: number;
}

/**
 * Browser-safe order payload input. OpenAPI Generator 7.22 emits the nullable
 * provider-native identifier as an empty interface under OpenAPI 3.1, so the
 * facade restores its API-defined string-or-integer wire type while preserving
 * provider-specific extension fields.
 */
export type AccountOrderPayloadInput = Omit<
  AccountOrderPayload,
  'finaticInstrumentId' | 'instrumentId'
> & {
  finaticInstrumentId?: string | null;
  instrumentId?: string | number | null;
};

export type AccountOrderCommandInput = Omit<AccountOrderCommandRequest, 'order'> & {
  order: AccountOrderPayloadInput;
};

/** Canonical write-side asset value for Event Contracts (public read enum: `EVENT_CONTRACT`). */
export const EVENT_CONTRACT_ORDER_ASSET_TYPE = 'event_contract';

/** Canonical lowercase asset types the order API accepts. This is the wire contract. */
export const ORDER_ASSET_TYPES = [
  'equity',
  'equity_option',
  'crypto',
  'future',
  'future_option',
  'forex',
  'bond',
  'cfd',
  'event_contract',
] as const;

export type OrderAssetType = (typeof ORDER_ASSET_TYPES)[number];

/**
 * Deprecated uppercase public names (`FDXAssetType` values) mapped to the canonical wire values.
 * `OPTION` maps to `equity_option`. Still accepted on input; never sent on the wire.
 */
export const ORDER_ASSET_TYPE_ALIASES: Readonly<Record<string, OrderAssetType>> = {
  EQUITY: 'equity',
  OPTION: 'equity_option',
  CRYPTO: 'crypto',
  FOREX: 'forex',
  FUTURE: 'future',
  FUTURE_OPTION: 'future_option',
  BOND: 'bond',
  CFD: 'cfd',
  EVENT_CONTRACT: 'event_contract',
};

/** Map an uppercase alias or canonical value to the canonical wire value, or `undefined`. */
export function toOrderAssetTypeWire(value: unknown): OrderAssetType | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  const alias = ORDER_ASSET_TYPE_ALIASES[trimmed.toUpperCase()];
  if (alias) {
    return alias;
  }
  const lower = trimmed.toLowerCase();
  return (ORDER_ASSET_TYPES as readonly string[]).includes(lower)
    ? (lower as OrderAssetType)
    : undefined;
}

/**
 * Validate `assetType` / `asset_type` on an order command and rewrite it to the canonical
 * lowercase wire value. Absent keys pass through; malformed or conflicting values throw.
 */
export function normalizeOrderAssetTypeBody<B extends AccountOrderCommandInput>(body: B): B {
  const order = body.order as Record<string, unknown>;
  let next: Record<string, unknown> | undefined;
  let canonical: OrderAssetType | undefined;
  for (const key of ['assetType', 'asset_type']) {
    if (!Object.prototype.hasOwnProperty.call(order, key)) {
      continue;
    }
    const wire = toOrderAssetTypeWire(order[key]);
    if (wire === undefined) {
      throw new Error(
        `Invalid ${key}: ${String(order[key])}. Allowed values: ${ORDER_ASSET_TYPES.join(', ')} ` +
          `(deprecated uppercase aliases: ${Object.keys(ORDER_ASSET_TYPE_ALIASES).join(', ')})`
      );
    }
    if (canonical !== undefined && canonical !== wire) {
      throw new Error(
        'Conflicting assetType and asset_type: both must resolve to the same asset type.'
      );
    }
    canonical = wire;
    if (wire !== order[key]) {
      next = { ...(next ?? order), [key]: wire };
    }
  }
  return next ? { ...body, order: next as AccountOrderPayloadInput } : body;
}

/** Thrown before any request is sent when an Event Contract order lacks lifecycle intent. */
export class EventContractOrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EventContractOrderValidationError';
  }
}

/**
 * Serialize Event Contract orders as the order path expects.
 *
 * `FDXAssetType.EventContract` (`EVENT_CONTRACT`) is the public read value. The order command
 * path validates the canonical `event_contract`, so it is sent in that form. A missing or invalid
 * `positionEffect` fails locally, because it drives the lifecycle mapping and the closing-only
 * gate. Only own asset and intent fields are considered, matching serialized order data.
 * Bodies for other assets or without an own asset field are returned unchanged.
 */
export function prepareEventContractOrderBody<B extends AccountOrderCommandInput>(body: B): B {
  const order = body.order as Record<string, unknown>;
  const assetKey = Object.prototype.hasOwnProperty.call(order, 'assetType')
    ? 'assetType'
    : Object.prototype.hasOwnProperty.call(order, 'asset_type')
      ? 'asset_type'
      : undefined;
  if (assetKey === undefined) {
    return body;
  }
  const asset = order[assetKey];
  if (typeof asset !== 'string' || asset.trim().toLowerCase() !== EVENT_CONTRACT_ORDER_ASSET_TYPE) {
    return body;
  }
  const effectKey = Object.prototype.hasOwnProperty.call(order, 'positionEffect')
    ? 'positionEffect'
    : Object.prototype.hasOwnProperty.call(order, 'position_effect')
      ? 'position_effect'
      : undefined;
  const effect = effectKey === undefined ? undefined : order[effectKey];
  const normalizedEffect = typeof effect === 'string' ? effect.trim().toLowerCase() : '';
  if (effectKey === undefined || (normalizedEffect !== 'open' && normalizedEffect !== 'close')) {
    throw new EventContractOrderValidationError(
      'Event Contract orders require positionEffect "open" or "close"; no request was sent.'
    );
  }
  return {
    ...body,
    order: {
      ...order,
      [assetKey]: EVENT_CONTRACT_ORDER_ASSET_TYPE,
      [effectKey]: normalizedEffect,
    },
  };
}

export interface CreateAccountOrderCommandParams {
  accountId: string;
  body?: AccountOrderCommandInput;
  idempotencyKey: string;
}

export interface AccountOrderCommandParams extends AccountOrderParams {
  body?: AccountOrderCommandInput;
  idempotencyKey: string;
}

export interface CancelAccountOrderParams extends AccountOrderParams {
  idempotencyKey: string;
  broker?: string;
  /** @deprecated Ignored: paper and live orders need no confirmation. */
  paperTradeConfirmed?: boolean;
}

/** Account fills: keyset-paged by `pageToken`; `startDate` inclusive, `endDate` exclusive (ISO-8601). */
export interface AccountFillsParams {
  accountId: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  pageToken?: string;
}
