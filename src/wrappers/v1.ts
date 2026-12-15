import axios, { type AxiosInstance, type RawAxiosRequestConfig } from 'axios';
import { BASE_PATH } from '../openapi/base';
import { setApiKeyToObject } from '../openapi/common';
import { AccountGrantsApi } from '../openapi/api/account-grants-api';
import { AccountsApi } from '../openapi/api/accounts-api';
import { IntegrationsApi } from '../openapi/api/integrations-api';
import { SessionApi } from '../openapi/api/session-api';
import { UserLifecycleApi } from '../openapi/api/user-lifecycle-api';
import { WebhooksApi } from '../openapi/api/webhooks-api';
import type { Configuration } from '../openapi/configuration';
import {
  FinaticEnvironment,
  type FDXAccountGrantUpdate,
  type FDXWebhookSubscriptionCreate,
  type FDXWebhookSubscriptionUpdate,
} from '../openapi/models';
import type {
  AccountOrderCommandRequest,
  AccountOrderPayload,
  FDXBrokerOrder,
  FDXBrokerOrderCommandResult,
  FDXBrokerOrderEvent,
  FDXBrokerOrderFill,
  FDXBrokerPosition,
} from '../contracts/instrument-descriptors';
import type { FinaticApiEnvironment, SdkConfig } from '../config';
import {
  appendAssetTypesToURL,
  appendCapabilitiesToURL,
  appendBrokerFilterToURL,
  appendKindToURL,
  appendStageToURL,
  appendThemeToURL,
} from '../utils/url-utils';
import { generateRequestId } from '../utils/request-id';
import { createFinaticTransport, DEFAULT_MAX_RETRIES } from '../utils/transport';
import { unwrapAxiosResponse } from '../utils/response-utils';
import type { RealtimeTicket } from '../realtime/types';

export interface FinaticV1Response<T = unknown> {
  trace_id?: string;
  success?: {
    data: T;
    meta?: Record<string, unknown> | null;
  };
  error?: Record<string, unknown> | null;
  warning?: Array<Record<string, unknown>> | null;
}

/**
 * The integration behind this account does not provide the requested feature
 * (API answer `422 FEATURE_NOT_SUPPORTED`), e.g. account risk status on a broker
 * that does not report it. An explicit answer, never an empty or "normal" result.
 */
export class FeatureNotSupportedError extends Error {
  readonly code = 'FEATURE_NOT_SUPPORTED' as const;

  constructor(
    message: string,
    readonly info: {
      feature?: string | undefined;
      supportLevel?: string | undefined;
      notes?: string | undefined;
      accountId?: string | undefined;
      traceId?: string | undefined;
      error?: Record<string, unknown> | undefined;
    } = {}
  ) {
    super(message);
    this.name = 'FeatureNotSupportedError';
  }
}

/** Broker-reported risk / trading-restriction state for an account. */
export interface AccountRiskStatus {
  accountId: string;
  supportLevel: 'supported' | 'partial';
  supportNotes: string;
  /** `unknown` until the broker has reported a state; never `normal` by default. */
  status: 'normal' | 'restricted' | 'close_only' | 'liquidating' | 'blocked' | 'unknown';
  tradingAllowed: boolean | null;
  restrictions: string[];
  brokerStatus: string | null;
  reason: string | null;
  effectiveAt: string | null;
  observedAt: string | null;
}

export interface FinaticV1CallOptions {
  environment?: FinaticApiEnvironment;
}

export interface AccountScopedParams {
  accountId: string;
  limit?: number;
  /** Legacy offset pagination. Prefer `pageToken`; cannot be combined with it. */
  offset?: number;
  /** Keyset cursor: the previous response's `success.meta.next_page_token`. */
  pageToken?: string;
}

export interface AccountOrderParams {
  accountId: string;
  orderId: string;
}

/** Order fills are offset-paged: `success.meta.has_more` + `success.meta.next_offset`. */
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

export interface AccountOrderSchemaParams {
  accountId: string;
  action: 'place' | 'modify' | 'cancel';
  broker?: string;
}

export interface BrokerConnectionOffboardingParams {
  userId: string;
  accountId: string;
  idempotencyKey: string;
}

export interface BrokerConnectionOffboardingResult {
  operationId: string;
  userId: string;
  accountId: string;
  state: 'accepted' | 'completed';
  action: 'company_grants_revoked' | 'connection_deletion_started';
  revokedGrantCount: number;
  idempotentReplay: boolean;
}

type AccountResource = 'balances' | 'positions' | 'transactions' | 'orders';

export interface PortalUrlParams {
  theme?: string | { preset?: string; custom?: Record<string, unknown> };
  brokers?: string[];
  kind?: 'broker' | 'exchange';
  /** @deprecated Alias of `asset_classes`. */
  asset_types?: string[];
  asset_classes?: string[];
  /** Functional capabilities (e.g. orders, read_only); distinct from asset classes. */
  capabilities?: string[];
  stage?: ('production' | 'beta' | 'alpha')[];
  email?: string;
  mode?: 'light' | 'dark';
}

function readSessionField(
  data: Record<string, unknown> | null | undefined,
  keys: string[]
): string {
  if (!data) {
    return '';
  }
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string' && value) {
      return value;
    }
  }
  return '';
}

function extractFinaticData(
  response: FinaticV1Response | null | undefined
): Record<string, unknown> {
  if (!response) {
    throw new Error('Empty response from API');
  }
  if (response.error) {
    throw new Error(
      typeof response.error['message'] === 'string' ? response.error['message'] : 'Request failed'
    );
  }
  if (response.success?.data !== null && response.success?.data !== undefined) {
    if (typeof response.success.data === 'object') {
      return response.success.data as Record<string, unknown>;
    }
  }
  throw new Error('Invalid response structure from API');
}

/** Range query for account value history and realized P&L (YYYY-MM-DD, America/New_York). */
export interface AccountDateRangeParams {
  startDate?: string;
  endDate?: string;
}

export interface AccountsHistoryParams extends AccountDateRangeParams {
  /** Add one rollup per account or per end user. */
  groupBy?: 'account' | 'user';
}

export interface AccountsAllocationParams {
  /** Day to report (YYYY-MM-DD, America/New_York). */
  asOf?: string;
}

/** Account fills: keyset-paged by `pageToken`; `startDate` inclusive, `endDate` exclusive (ISO-8601). */
export interface AccountFillsParams {
  accountId: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  pageToken?: string;
}

export interface BatchRevokeAccountGrantsParams {
  body: { grantIds: string[]; declaredCount: number; confirmation: string };
  idempotencyKey: string;
}

export interface PublicOrderSchemaParams {
  broker: string;
  action?: 'place' | 'modify' | 'cancel';
  assetType?: string;
}

export class V1Wrapper {
  protected accountsApi: AccountsApi;
  protected accountGrantsApi: AccountGrantsApi;
  protected integrationsApi: IntegrationsApi;
  protected sessionApi: SessionApi;
  protected userLifecycleApi: UserLifecycleApi;
  protected webhooksApi: WebhooksApi;
  protected axiosInstance: AxiosInstance;
  protected config?: Configuration;
  protected sdkConfig?: SdkConfig;
  protected sessionId?: string;
  protected companyId?: string;
  protected csrfToken?: string;
  protected userId?: string;

  constructor(config?: Configuration, sdkConfig?: SdkConfig, axiosInstance: AxiosInstance = axios) {
    // All generated and hand-written calls go through this wrapped instance:
    // it adds `X-Finatic-SDK` and retries idempotent requests.
    axiosInstance = createFinaticTransport(axiosInstance, {
      maxRetries: sdkConfig?.maxRetries ?? DEFAULT_MAX_RETRIES,
    });
    this.axiosInstance = axiosInstance;
    this.accountsApi = new AccountsApi(config, undefined, axiosInstance);
    this.accountGrantsApi = new AccountGrantsApi(config, undefined, axiosInstance);
    this.integrationsApi = new IntegrationsApi(config, undefined, axiosInstance);
    this.sessionApi = new SessionApi(config, undefined, axiosInstance);
    this.userLifecycleApi = new UserLifecycleApi(config, undefined, axiosInstance);
    this.webhooksApi = new WebhooksApi(config, undefined, axiosInstance);
    if (config !== undefined) {
      this.config = config;
    }
    if (sdkConfig !== undefined) {
      this.sdkConfig = sdkConfig;
    }
  }

  private headers(options?: FinaticV1CallOptions): {
    headers: Record<string, string>;
    xFinaticEnvironment: FinaticApiEnvironment;
  } {
    return {
      xFinaticEnvironment: options?.environment ?? this.sdkConfig?.apiEnvironment ?? 'live',
      headers: {
        'x-request-id': generateRequestId(),
        ...(this.sessionId ? { 'x-session-id': this.sessionId } : {}),
        ...(this.companyId ? { 'x-company-id': this.companyId } : {}),
        ...(this.csrfToken ? { 'x-csrf-token': this.csrfToken } : {}),
      },
    };
  }

  private requestOptions(options?: FinaticV1CallOptions): {
    xFinaticEnvironment: FinaticApiEnvironment;
    axiosOptions: RawAxiosRequestConfig;
  } {
    const { xFinaticEnvironment, headers } = this.headers(options);
    return { xFinaticEnvironment, axiosOptions: { headers } };
  }

  private sessionEnvironment(): FinaticEnvironment {
    return this.sdkConfig?.apiEnvironment === 'sandbox'
      ? FinaticEnvironment.Sandbox
      : FinaticEnvironment.Live;
  }

  setSessionContext(sessionId: string, companyId: string, csrfToken: string): void {
    this.sessionId = sessionId;
    this.companyId = companyId;
    this.csrfToken = csrfToken;
  }

  getSessionId(): string | undefined {
    return this.sessionId;
  }

  getCompanyId(): string | undefined {
    return this.companyId;
  }

  getUserId(): string | undefined {
    return this.userId;
  }

  isAuthed(): boolean {
    return !!this.userId;
  }

  setUserId(userId: string): void {
    this.userId = userId;
  }

  getCsrfToken(): string | undefined {
    return this.csrfToken;
  }

  async startSession(
    oneTimeToken: string,
    userId?: string
  ): Promise<{ session_id: string; company_id: string }> {
    const axiosResponse = await this.sessionApi.finaticV1PostSessionStart({
      oneTimeToken,
      xFinaticEnvironment: this.sessionEnvironment(),
      ...(userId !== undefined ? { sessionStartRequest: { user_id: userId } } : {}),
    });
    const response = unwrapAxiosResponse<FinaticV1Response>(axiosResponse);
    const data = extractFinaticData(response);

    const sessionId = readSessionField(data, ['session_id', 'sessionId']);
    const companyId = readSessionField(data, ['company_id', 'companyId']);
    const responseUserId = readSessionField(data, ['user_id', 'userId']);
    const csrfToken = readSessionField(data, ['csrf_token', 'csrfToken']);

    if (sessionId && companyId) {
      this.setSessionContext(sessionId, companyId, csrfToken);
    }

    const finalUserId = responseUserId || userId;
    if (finalUserId) {
      this.userId = finalUserId;
    }

    return { session_id: sessionId, company_id: companyId };
  }

  /**
   * Redirect URL for Finatic Connect. Pair with `openPortal` in the browser SDK.
   *
   * @example
   * ```typescript-client
   * const portalUrl = await finatic.v1.getPortalUrl({ mode: 'dark' });
   * ```
   */
  async getPortalUrl(params?: PortalUrlParams): Promise<string> {
    if (!this.sessionId) {
      throw new Error('Session not initialized. Call v1.startSession() first.');
    }

    const axiosResponse = await this.sessionApi.finaticV1GetSessionPortal(
      {
        sessionId: this.sessionId,
        xFinaticEnvironment: this.sessionEnvironment(),
      },
      { headers: { 'x-session-id': this.sessionId } }
    );

    const response = unwrapAxiosResponse<FinaticV1Response>(axiosResponse);
    const data = extractFinaticData(response);

    let portalUrl = readSessionField(data, ['portal_url', 'portalUrl']);
    if (!portalUrl) {
      throw new Error('Invalid portal URL response: missing portal_url');
    }

    try {
      new URL(portalUrl);
    } catch {
      throw new Error(
        'Invalid portal URL received from API (URL withheld: it carries session material)'
      );
    }

    const { theme, brokers, kind, asset_types, asset_classes, capabilities, stage, email, mode } =
      params || {};
    if (theme) {
      portalUrl = appendThemeToURL(portalUrl, theme);
    }
    if (brokers) {
      portalUrl = appendBrokerFilterToURL(portalUrl, brokers);
    }
    if (kind) {
      portalUrl = appendKindToURL(portalUrl, kind);
    }
    portalUrl = appendAssetTypesToURL(portalUrl, [
      ...(asset_types ?? []),
      ...(asset_classes ?? []),
    ]);
    portalUrl = appendCapabilitiesToURL(portalUrl, capabilities);
    if (stage && stage.length > 0) {
      portalUrl = appendStageToURL(portalUrl, stage);
    }
    if (email) {
      const url = new URL(portalUrl);
      url.searchParams.set('email', email);
      portalUrl = url.toString();
    }
    if (mode) {
      const url = new URL(portalUrl);
      url.searchParams.set('mode', mode);
      portalUrl = url.toString();
    }

    // Tell Connect which origin embeds the iframe so postMessage is not '*'.
    // Works for arbitrary partner hosts without a Vercel allowlist.
    if (typeof window !== 'undefined' && window.location?.origin) {
      const portalUrlWithParent = new URL(portalUrl);
      if (!portalUrlWithParent.searchParams.has('parent_origin')) {
        portalUrlWithParent.searchParams.set('parent_origin', window.location.origin);
        portalUrl = portalUrlWithParent.toString();
      }
    }

    return portalUrl;
  }

  async getSessionUser(): Promise<{ user_id: string; company_id: string }> {
    if (!this.sessionId) {
      throw new Error('Session not initialized. Call v1.startSession() first.');
    }

    const axiosResponse = await this.sessionApi.finaticV1GetSessionSessionIdUser({
      sessionId: this.sessionId,
      xSessionId: this.sessionId,
      xFinaticEnvironment: this.sessionEnvironment(),
    });

    const response = unwrapAxiosResponse<FinaticV1Response>(axiosResponse);
    const data = extractFinaticData(response);
    const resolvedUserId = readSessionField(data, ['user_id', 'userId']);

    if (resolvedUserId) {
      this.userId = resolvedUserId;
    }

    return {
      user_id: resolvedUserId,
      company_id: this.companyId || '',
    };
  }

  private async unwrap<T>(call: Promise<unknown>): Promise<FinaticV1Response<T>> {
    return unwrapAxiosResponse(await call) as FinaticV1Response<T>;
  }

  /**
   * Session-authenticated request for v1 routes the generated client does not
   * expose yet. Same URL rule and headers as the generated request functions.
   */
  private async sessionRequest(
    method: 'GET' | 'POST',
    path: string,
    options?: FinaticV1CallOptions,
    request: { data?: unknown; headers?: Record<string, string> } = {}
  ): Promise<unknown> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    const sessionHeaders: Record<string, string> = {};
    await setApiKeyToObject(sessionHeaders, 'x-session-id', this.config);
    return this.axiosInstance.request({
      method,
      ...(this.config?.baseOptions ?? {}),
      ...axiosOptions,
      ...(request.data !== undefined ? { data: request.data } : {}),
      url: (this.axiosInstance.defaults.baseURL ? '' : (this.config?.basePath ?? BASE_PATH)) + path,
      headers: {
        ...sessionHeaders,
        'X-Finatic-Environment': xFinaticEnvironment,
        ...(this.config?.baseOptions?.headers ?? {}),
        ...(axiosOptions.headers ?? {}),
        ...(request.headers ?? {}),
      },
    });
  }

  /**
   * One-time WebSocket ticket for `finatic.realtime()` (beta; valid for 30
   * seconds).
   * Uses the same session headers as the account routes.
   */
  async createRealtimeTicket(options?: FinaticV1CallOptions): Promise<RealtimeTicket> {
    const response = await this.unwrap<{ ticket: string; url: string; expires_at: string }>(
      this.sessionRequest('POST', '/api/v1/realtime/ticket', options)
    );
    const data = response.success?.data;
    if (!data?.ticket || !data.url) {
      throw new Error(
        typeof response.error?.['message'] === 'string'
          ? response.error['message']
          : 'Realtime ticket response was empty'
      );
    }
    return { ticket: data.ticket, url: data.url, expiresAt: data.expires_at };
  }

  private serverOnlySessionRoute(routeName: string): never {
    throw new Error(
      `${routeName} is server-only in the v1 API because it requires a company API key. ` +
        'Create sessions and portal links from a backend/server SDK flow, then initialize ' +
        'the browser Client SDK with the returned one-time token.'
    );
  }

  createSession<T = unknown>(
    _body: unknown,
    _options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.serverOnlySessionRoute('finatic.v1.createSession');
  }

  getSession<T = unknown>(
    _sessionId: string,
    _options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.serverOnlySessionRoute('finatic.v1.getSession');
  }

  createPortalLink<T = unknown>(
    _sessionId: string,
    _body?: unknown,
    _options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.serverOnlySessionRoute('finatic.v1.createPortalLink');
  }

  getSessionSyncStatus<T = unknown>(
    _sessionId: string,
    _options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.serverOnlySessionRoute('finatic.v1.getSessionSyncStatus');
  }

  /**
   * List granted financial accounts. Client envelope is `{ success, error, warning }`.
   *
   * @example
   * ```typescript-client
   * const result = await finatic.v1.listAccounts();
   * if (result.success) {
   *   console.log(result.success.data);
   * }
   * ```
   */
  listAccounts<T = unknown>(
    params: { limit?: number; offset?: number; includeSyncStatus?: boolean } = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccounts(
        { xFinaticEnvironment },
        Object.keys(params).length > 0 ? { ...axiosOptions, params } : axiosOptions
      )
    );
  }

  getAccount<T = unknown>(
    accountId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountId(
        { accountId, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /**
   * Broker-reported risk / trading-restriction state for one account
   * (`GET /api/v1/accounts/{accountId}/risk-status`).
   *
   * Throws `FeatureNotSupportedError` when the integration does not provide it
   * (see the catalog's `capabilities.accountRiskStatus`). Built on the shared
   * request helpers until the generated client includes the operation.
   *
   * @example
   * ```typescript-client
   * try {
   *   const result = await finatic.v1.getAccountRiskStatus({ accountId: 'acct_123' });
   *   console.log(result.success?.data.status);
   * } catch (error) {
   *   if (error instanceof FeatureNotSupportedError) console.log(error.info.notes);
   * }
   * ```
   */
  async getAccountRiskStatus(
    params: { accountId: string },
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<AccountRiskStatus>> {
    const request = this.sessionRequest(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/risk-status`,
      options
    );
    try {
      return await this.unwrap<AccountRiskStatus>(request);
    } catch (error) {
      const body = axios.isAxiosError(error)
        ? (error.response?.data as
            { error?: Record<string, unknown> | null; trace_id?: string } | undefined)
        : undefined;
      const failure = body?.error;
      if (failure && failure['code'] === 'FEATURE_NOT_SUPPORTED') {
        const details = (failure['details'] ?? {}) as Record<string, unknown>;
        const text = (value: unknown): string | undefined =>
          typeof value === 'string' ? value : undefined;
        throw new FeatureNotSupportedError(text(failure['message']) ?? 'Feature not supported', {
          feature: text(details['feature']),
          supportLevel: text(details['support_level']),
          notes: text(details['notes']),
          accountId: text(details['account_id']) ?? params.accountId,
          traceId: body?.trace_id,
          error: failure,
        });
      }
      throw error;
    }
  }

  getAccountSyncStatus<T = unknown>(
    accountId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.getAccount<T>(accountId, options);
  }

  listBalances<T = unknown>(
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdBalances(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /**
   * Positions for one financial account (`accountId` from listAccounts or a grant event).
   *
   * @example
   * ```typescript-client
   * const result = await finatic.v1.listPositions({ accountId: 'acct_123' });
   * if (result.success) {
   *   console.log(result.success.data);
   * }
   * ```
   */
  listPositions<T = FDXBrokerPosition[]>(
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdPositions(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  listTransactions<T = unknown>(
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdTransactions(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  listOrders<T = FDXBrokerOrder[]>(
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdOrders(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  getAccountOrder<T = FDXBrokerOrder>(
    params: AccountOrderParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdOrdersOrderId(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  getAccountOrderFills<T = FDXBrokerOrderFill[]>(
    params: AccountOrderFillsParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    const { limit, offset, ...orderParams } = params;
    // limit/offset are sent through axios until the generated client exposes them.
    const query = {
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
    };
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdOrdersOrderIdFills(
        { ...orderParams, xFinaticEnvironment },
        Object.keys(query).length > 0 ? { ...axiosOptions, params: query } : axiosOptions
      )
    );
  }

  /**
   * Iterate every fill of one order using offset pagination. Throws if any
   * page returns an API error.
   *
   * @example
   * ```typescript-client
   * for await (const fill of finatic.v1.iterateAccountOrderFills({ accountId, orderId })) {
   *   console.log(fill);
   * }
   * ```
   */
  async *iterateAccountOrderFills<Row = FDXBrokerOrderFill>(
    params: AccountOrderFillsParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    let offset = params.offset;
    for (;;) {
      const page = await this.getAccountOrderFills<Row[]>(
        {
          accountId: params.accountId,
          orderId: params.orderId,
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(offset !== undefined ? { offset } : {}),
        },
        options
      );
      if (page.error) {
        const code = String(page.error['code'] ?? 'ERROR');
        const message = String(page.error['message'] ?? 'request failed');
        throw new Error(`Listing order fills failed: ${code}: ${message}`);
      }
      for (const row of page.success?.data ?? []) {
        yield row;
      }
      const meta = page.success?.meta;
      const next = meta?.['next_offset'];
      if (!meta?.['has_more'] || typeof next !== 'number' || next <= (offset ?? 0)) {
        // Missing or non-advancing offsets would loop forever; stop instead.
        return;
      }
      offset = next;
    }
  }

  /**
   * GET /api/v1/accounts/history: value over time of every readable account, per currency.
   *
   * @example
   * ```typescript-client
   * const history = await finatic.v1.getAccountsValueHistory({ startDate: '2026-01-01' });
   * ```
   */
  getAccountsValueHistory<T = unknown>(
    params: AccountsHistoryParams = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsHistory(
        { ...params, groupBy: params.groupBy as never, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /** GET /api/v1/accounts/{accountId}/history: value over time of one account. */
  getAccountValueHistory<T = unknown>(
    params: { accountId: string } & AccountDateRangeParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdHistory(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /** GET /api/v1/accounts/allocation: allocation and concentration of every readable account. */
  getAccountsAllocation<T = unknown>(
    params: AccountsAllocationParams = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAllocation(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /** GET /api/v1/accounts/{accountId}/allocation */
  getAccountAllocation<T = unknown>(
    params: { accountId: string } & AccountsAllocationParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdAllocation(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /** GET /api/v1/accounts/realized-pnl: FIFO realized P&L and trade statistics of every readable account. */
  getAccountsRealizedPnl<T = unknown>(
    params: AccountDateRangeParams = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsRealizedPnl(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /** GET /api/v1/accounts/{accountId}/realized-pnl */
  getAccountRealizedPnl<T = unknown>(
    params: { accountId: string } & AccountDateRangeParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdRealizedPnl(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /**
   * GET /api/v1/accounts/{accountId}/fills: every execution on the account, newest first
   * (see iterateAccountFills to walk all pages).
   */
  listAccountFills<T = FDXBrokerOrderFill[]>(
    params: AccountFillsParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdFills(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /**
   * Iterate every fill of an account using keyset pagination. Throws on an API error.
   *
   * @example
   * ```typescript-client
   * for await (const fill of finatic.v1.iterateAccountFills({ accountId })) {
   *   console.log(fill);
   * }
   * ```
   */
  async *iterateAccountFills<Row = FDXBrokerOrderFill>(
    params: AccountFillsParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    let pageToken = params.pageToken;
    for (;;) {
      const page = await this.listAccountFills<Row[]>(
        { ...params, ...(pageToken !== undefined ? { pageToken } : {}) },
        options
      );
      if (page.error) {
        const code = String(page.error['code'] ?? 'ERROR');
        const message = String(page.error['message'] ?? 'request failed');
        throw new Error(`Listing account fills failed: ${code}: ${message}`);
      }
      for (const row of page.success?.data ?? []) {
        yield row;
      }
      const meta = page.success?.meta;
      const next = meta?.['next_page_token'];
      if (
        !meta?.['has_more'] ||
        typeof next !== 'string' ||
        next.length === 0 ||
        next === pageToken
      ) {
        return;
      }
      pageToken = next;
    }
  }

  /** POST /api/v1/account-grants/batch-revoke: revoke several grants at once (confirmation required). */
  async batchRevokeAccountGrants<T = unknown>(
    params: BatchRevokeAccountGrantsParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    if (!params.idempotencyKey || params.idempotencyKey.trim().length === 0) {
      throw new Error('idempotencyKey is required for batchRevokeAccountGrants');
    }
    return this.unwrap<T>(
      this.sessionRequest('POST', '/api/v1/account-grants/batch-revoke', options, {
        data: params.body,
        headers: { 'Idempotency-Key': params.idempotencyKey },
      })
    );
  }

  /** GET /api/v1/integrations: public integration catalog (no session needed). */
  listIntegrations<T = unknown>(
    params: { environment?: 'live' | 'sandbox' } = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.integrationsApi.finaticV1GetIntegrations(
        { environment: params.environment as never },
        axiosOptions
      )
    );
  }

  /** GET /api/v1/integrations/{broker}/order-schema: broker order schema from the public catalog. */
  getPublicOrderSchema<T = unknown>(
    params: PublicOrderSchemaParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.integrationsApi.finaticV1GetIntegrationsBrokerOrderSchema(
        { broker: params.broker, action: params.action as never, assetType: params.assetType },
        axiosOptions
      )
    );
  }

  getAccountOrderEvents<T = FDXBrokerOrderEvent[]>(
    params: AccountOrderParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdOrdersOrderIdEvents(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  getAccountOrderSchema<T = unknown>(
    params: AccountOrderSchemaParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdOrderSchemas(
        { ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  createAccountOrder<T = FDXBrokerOrderCommandResult>(
    params: CreateAccountOrderCommandParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    if (!params.body) {
      throw new Error('createAccountOrder requires a body');
    }
    const body = prepareEventContractOrderBody(normalizeOrderAssetTypeBody(params.body));
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1PostAccountsAccountIdOrders(
        {
          accountId: params.accountId,
          idempotencyKey: params.idempotencyKey,
          accountOrderCommandRequest: body,
          xFinaticEnvironment,
        },
        axiosOptions
      )
    );
  }

  modifyAccountOrder<T = FDXBrokerOrderCommandResult>(
    params: AccountOrderCommandParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    if (!params.body) {
      throw new Error('modifyAccountOrder requires a body');
    }
    const body = normalizeOrderAssetTypeBody(params.body);
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1PatchAccountsAccountIdOrdersOrderId(
        {
          accountId: params.accountId,
          orderId: params.orderId,
          idempotencyKey: params.idempotencyKey,
          accountOrderCommandRequest: body,
          xFinaticEnvironment,
        },
        axiosOptions
      )
    );
  }

  cancelAccountOrder<T = FDXBrokerOrderCommandResult>(
    params: CancelAccountOrderParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1DeleteAccountsAccountIdOrdersOrderId(
        {
          accountId: params.accountId,
          orderId: params.orderId,
          idempotencyKey: params.idempotencyKey,
          ...(params.broker !== undefined ? { broker: params.broker } : {}),
          xFinaticEnvironment,
        },
        axiosOptions
      )
    );
  }

  listAccountGrants<T = unknown>(options?: FinaticV1CallOptions): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountGrantsApi.finaticV1GetAccountGrants({ xFinaticEnvironment }, axiosOptions)
    );
  }

  getAccountGrant<T = unknown>(
    grantId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountGrantsApi.finaticV1GetAccountGrantsGrantId(
        { grantId, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  updateAccountGrant<T = unknown>(
    grantId: string,
    body: unknown,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountGrantsApi.finaticV1PatchAccountGrantsGrantId(
        { grantId, fDXAccountGrantUpdate: body as FDXAccountGrantUpdate, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  revokeAccountGrant<T = unknown>(
    grantId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountGrantsApi.finaticV1PostAccountGrantsGrantIdRevoke(
        { grantId, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  offboardBrokerConnection<T = BrokerConnectionOffboardingResult>(
    params: BrokerConnectionOffboardingParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.userLifecycleApi.finaticV1PostUsersUserIdBrokerConnectionsOffboarding(
        {
          userId: params.userId,
          idempotencyKey: params.idempotencyKey,
          brokerConnectionOffboardingRequest: { accountId: params.accountId },
          xFinaticEnvironment,
        },
        axiosOptions
      )
    );
  }

  getWebhookCatalog<T = unknown>(options?: FinaticV1CallOptions): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.webhooksApi.finaticV1GetWebhooksCatalog({ xFinaticEnvironment }, axiosOptions)
    );
  }

  getWebhookPayloadSchema<T = unknown>(
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.webhooksApi.finaticV1GetWebhooksPayloadSchema({ xFinaticEnvironment }, axiosOptions)
    );
  }

  listWebhookSubscriptions<T = unknown>(
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.webhooksApi.finaticV1GetWebhooksSubscriptions({ xFinaticEnvironment }, axiosOptions)
    );
  }

  createWebhookSubscription<T = unknown>(
    body: unknown,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.webhooksApi.finaticV1PostWebhooksSubscriptions(
        {
          fDXWebhookSubscriptionCreate: body as FDXWebhookSubscriptionCreate,
          xFinaticEnvironment,
        },
        axiosOptions
      )
    );
  }

  updateWebhookSubscription<T = unknown>(
    subscriptionId: string,
    body: unknown,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.webhooksApi.finaticV1PatchWebhooksSubscriptionsSubscriptionId(
        {
          subscriptionId,
          fDXWebhookSubscriptionUpdate: body as FDXWebhookSubscriptionUpdate,
          xFinaticEnvironment,
        },
        axiosOptions
      )
    );
  }

  revokeWebhookSubscription<T = unknown>(
    subscriptionId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.webhooksApi.finaticV1PostWebhooksSubscriptionsSubscriptionIdRevoke(
        { subscriptionId, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  private listAccountResource<T>(
    resource: AccountResource,
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const { xFinaticEnvironment, axiosOptions } = this.requestOptions(options);
    return this.unwrap<T>(
      this.accountsApi.finaticV1GetAccountsAccountIdResource(
        { resource, ...params, xFinaticEnvironment },
        axiosOptions
      )
    );
  }

  /**
   * Iterate every row of balances, positions, transactions, or orders using
   * keyset pagination. Throws if any page returns an API error.
   *
   * @example
   * ```typescript-client
   * for await (const order of finatic.v1.iterateAccountResource('orders', { accountId })) {
   *   console.log(order);
   * }
   * ```
   */
  async *iterateAccountResource<Row = unknown>(
    resource: AccountResource,
    params: Omit<AccountScopedParams, 'offset'>,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    let pageToken = params.pageToken;
    for (;;) {
      const page = await this.listAccountResource<Row[]>(
        resource,
        {
          accountId: params.accountId,
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(pageToken !== undefined ? { pageToken } : {}),
        },
        options
      );
      if (page.error) {
        const code = String(page.error['code'] ?? 'ERROR');
        const message = String(page.error['message'] ?? 'request failed');
        throw new Error(`Listing ${resource} failed: ${code}: ${message}`);
      }
      for (const row of page.success?.data ?? []) {
        yield row;
      }
      const meta = page.success?.meta;
      const next = meta?.['next_page_token'];
      if (!meta?.['has_more'] || typeof next !== 'string' || next.length === 0) {
        return;
      }
      if (next === pageToken) {
        // A repeated token would loop forever; stop instead.
        return;
      }
      pageToken = next;
    }
  }
}
