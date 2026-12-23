/**
 * Finatic Client SDK: browser bootstrap plus the generated API.
 *
 * Every API operation is the *generated* client, one property per group
 * (`finatic.orders.list(accountId)`, `finatic.accounts.list()`, ...). A call resolves to the
 * response data itself and throws {@link FinaticError} on failure; list results carry their paging
 * metadata (see `pageMeta`). This class adds only what the generated layer cannot express: the
 * session, portal, realtime, order and pagination helpers.
 */

import axios, { type AxiosInstance } from 'axios';
import { Configuration } from './openapi';
import { AccountGrantsApi } from './openapi/api/account-grants-api';
import { AccountsApi } from './openapi/api/accounts-api';
import { AnalyticsApi } from './openapi/api/analytics-api';
import { BalancesApi } from './openapi/api/balances-api';
import { FillsApi } from './openapi/api/fills-api';
import { HoldingsApi } from './openapi/api/holdings-api';
import { IntegrationsApi } from './openapi/api/integrations-api';
import { MarketDataApi } from './openapi/api/market-data-api';
import { OrdersApi } from './openapi/api/orders-api';
import { PortfolioApi } from './openapi/api/portfolio-api';
import { PositionsApi } from './openapi/api/positions-api';
import { CreateTicketPurposeEnum, RealtimeApi } from './openapi/api/realtime-api';
import { SessionApi } from './openapi/api/session-api';
import { TransactionsApi } from './openapi/api/transactions-api';
import type { AccountRiskStatusResponse } from './openapi/models/account-risk-status-response';
import type { FDXBrokerOrderCommandResult } from './contracts/instrument-descriptors';
import {
  SdkConfig,
  SdkConfigOverrides,
  getConfig,
  resolveApiEnvironmentDetailed,
  type FinaticApiEnvironment,
} from './config';
import { EventEmitter } from './utils/events';
import { PortalUI } from './portal/PortalUI';
import type { PortalEventCallback } from './portal/PortalUI';
import { getLogger } from './utils/logger';
import { buildPortalUrl, type PortalUrlParams } from './utils/url-utils';
import { generateRequestId } from './core/request-id';
import { FinaticError } from './utils/error-handling';
import { requireIdempotencyKey } from './utils/idempotency';
import { paginate } from './utils/pagination';
import { createFinaticTransport, DEFAULT_MAX_RETRIES } from './utils/transport';
import { RealtimeClient, type RealtimeClientOptions } from './realtime';
import type { RealtimeTicket } from './realtime/types';
import {
  normalizeOrderAssetTypeBody,
  prepareEventContractOrderBody,
  type AccountFillsParams,
  type AccountOrderCommandParams,
  type AccountOrderFillsParams,
  type AccountScopedParams,
  type CancelAccountOrderParams,
  type CreateAccountOrderCommandParams,
  type FinaticV1CallOptions,
} from './helpers/orders';
import { FeatureNotSupportedError, type AccountRiskStatus } from './helpers/risk';

type AccountResource = 'balances' | 'positions' | 'transactions' | 'orders';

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

export interface FinaticConnectOptions {
  token: string;
  sdkConfig?: SdkConfigOverrides;
  /** Test / advanced seam: the axios instance the transport is built on. The default is right for applications. */
  axios?: AxiosInstance;
}

export class FinaticConnect extends EventEmitter {
  private static instance: FinaticConnect | null = null;

  private config: Configuration;
  private sdkConfig: SdkConfig;
  private options: FinaticConnectOptions;
  private initUserId: string | undefined;
  private portalUI?: PortalUI;
  private realtimeClient?: RealtimeClient;
  private sessionId?: string;
  private companyId?: string;
  private csrfToken?: string;
  private userId?: string;

  // Generated operations, one reader per API group; all share one transport
  // (session headers, SDK header, retries, typed errors, envelope unwrapping).
  accounts!: AccountsApi;
  accountGrants!: AccountGrantsApi;
  balances!: BalancesApi;
  orders!: OrdersApi;
  fills!: FillsApi;
  positions!: PositionsApi;
  transactions!: TransactionsApi;
  holdings!: HoldingsApi;
  analytics!: AnalyticsApi;
  portfolio!: PortfolioApi;
  integrations!: IntegrationsApi;
  marketData!: MarketDataApi;
  session!: SessionApi;
  private realtimeApi!: RealtimeApi;

  constructor(options: FinaticConnectOptions) {
    super();
    this.options = options;
    this.sdkConfig = getConfig(options.sdkConfig);
    this.config = new Configuration({
      basePath: this.sdkConfig.baseUrl,
      baseOptions: { headers: this.sdkConfig.headers },
    });
    this.buildApis();
  }

  static async init(
    token: string,
    userId?: string,
    sdkConfig?: SdkConfigOverrides
  ): Promise<FinaticConnect> {
    // Leveled SDK logger (default level: error). Never log the one-time token,
    // session id, CSRF token, API keys or user ids: browser and device consoles
    // are readable by extensions, crash reporters and support screenshots.
    const logger = getLogger(getConfig(sdkConfig));

    logger.debug('FinaticConnect.init() called', {
      hasToken: !!token,
      hasUserId: !!userId,
      hasSdkConfig: !!sdkConfig,
    });

    try {
      const baseClass = FinaticConnect as unknown as { instance: FinaticConnect | null };

      if (baseClass.instance && !baseClass.instance.getSessionId()) {
        logger.debug('Clearing existing instance without sessionId');
        baseClass.instance = null;
      }

      // A different one-time token or user is a new sign-in: never keep serving the old session
      // while ignoring the arguments (COV20-86).
      if (
        baseClass.instance &&
        (baseClass.instance.options.token !== token || baseClass.instance.initUserId !== userId)
      ) {
        logger.debug('init() called with a different token or user; starting a new session');
        baseClass.instance = null;
      }

      let instance: FinaticConnect;

      if (!baseClass.instance) {
        logger.debug('Creating new FinaticConnect instance');
        const connectOptions: FinaticConnectOptions = {
          token,
          ...(sdkConfig !== undefined && { sdkConfig }),
        };

        instance = new FinaticConnect(connectOptions);
        instance.initUserId = userId;
        baseClass.instance = instance;

        logger.debug('Calling startSession() inside init() with provided token');
        await instance.startSession(token, userId);
        logger.debug('startSession() completed in init()');
      } else {
        logger.debug('Using existing FinaticConnect instance');
        instance = baseClass.instance;
        if (sdkConfig) {
          instance.configure(sdkConfig);
        }
      }

      const sessionId = instance.getSessionId();
      if (!sessionId) {
        const error = new Error(
          'Session initialization failed: startSession() did not return a session_id. ' +
            'Please check that the API endpoint returned a valid session response.'
        );
        logger.error('FinaticConnect.init() failed - no sessionId', error, {});
        throw error;
      }

      logger.debug('FinaticConnect.init() completed successfully');
      return instance;
    } catch (error) {
      if (error instanceof Error && error.message.includes('Session not initialized')) {
        throw Object.assign(
          new Error(
            `Failed to initialize Finatic session: ${error.message}. ` +
              'Please check the API response and ensure the one-time token is valid.'
          ),
          { cause: error }
        );
      }
      throw error;
    }
  }

  static reset(): void {
    (FinaticConnect as unknown as { instance: FinaticConnect | null }).instance = null;
  }

  /**
   * The API environment requests are sent to (`X-Finatic-Environment`):
   * explicit `apiEnvironment` > FINATIC_API_ENVIRONMENT > `fntc_sandbox_` key prefix > live.
   */
  environment(): 'live' | 'sandbox' {
    return this.sdkConfig.apiEnvironment;
  }

  getConfig(): SdkConfig {
    return {
      ...this.sdkConfig,
      headers: { ...this.sdkConfig.headers },
      portalConfig: {
        ...this.sdkConfig.portalConfig,
        iframeStyle: { ...this.sdkConfig.portalConfig.iframeStyle },
      },
    };
  }

  configure(sdkConfig: SdkConfigOverrides): SdkConfig {
    const mergedConfig: SdkConfig = {
      ...this.sdkConfig,
      ...sdkConfig,
      headers: {
        ...this.sdkConfig.headers,
        ...(sdkConfig.headers ?? {}),
      },
      portalConfig: {
        ...this.sdkConfig.portalConfig,
        ...(sdkConfig.portalConfig ?? {}),
        iframeStyle: {
          ...this.sdkConfig.portalConfig.iframeStyle,
          ...(sdkConfig.portalConfig?.iframeStyle ?? {}),
        },
      },
    };

    if (sdkConfig.environment) {
      const presetOverrides: SdkConfigOverrides = { ...mergedConfig };
      if (!Object.prototype.hasOwnProperty.call(sdkConfig, 'baseUrl')) {
        delete presetOverrides.baseUrl;
      }
      this.sdkConfig = getConfig(presetOverrides);
    } else {
      if (sdkConfig.apiEnvironment !== undefined) {
        mergedConfig.apiEnvironmentDefaulted = false;
      }
      if (sdkConfig.apiKey !== undefined && sdkConfig.apiEnvironment === undefined) {
        const resolved = resolveApiEnvironmentDetailed(sdkConfig.apiKey);
        mergedConfig.apiEnvironment = resolved.value;
        mergedConfig.apiEnvironmentDefaulted = resolved.defaulted;
      }
      this.sdkConfig = mergedConfig;
    }

    this.options = {
      ...this.options,
      sdkConfig: this.sdkConfig,
    };
    this.buildApis();
    this.emit('config:changed', this.getConfig());
    return this.getConfig();
  }

  /** (Re)build the shared transport and every generated reader; session state is kept. */
  private buildApis(): void {
    this.config = new Configuration({
      basePath: this.sdkConfig.baseUrl || 'https://api.finatic.dev',
      baseOptions: { headers: this.sdkConfig.headers },
    });

    // One wrapped axios instance behind every generated call: it adds `X-Finatic-SDK` and the
    // session headers, retries idempotent requests and resolves each call to the envelope's data.
    const http = createFinaticTransport(this.options.axios ?? axios, {
      maxRetries: this.sdkConfig.maxRetries ?? DEFAULT_MAX_RETRIES,
      unwrapEnvelope: true,
      defaultHeaders: () => this.sessionHeaders(),
    });
    const args = [this.config, undefined, http] as const;
    this.accounts = new AccountsApi(...args);
    this.accountGrants = new AccountGrantsApi(...args);
    this.balances = new BalancesApi(...args);
    this.orders = new OrdersApi(...args);
    this.fills = new FillsApi(...args);
    this.positions = new PositionsApi(...args);
    this.transactions = new TransactionsApi(...args);
    this.holdings = new HoldingsApi(...args);
    this.analytics = new AnalyticsApi(...args);
    this.portfolio = new PortfolioApi(...args);
    this.integrations = new IntegrationsApi(...args);
    this.marketData = new MarketDataApi(...args);
    this.session = new SessionApi(...args);
    this.realtimeApi = new RealtimeApi(...args);
  }

  /**
   * The `X-Finatic-Environment` value to send: an explicitly chosen `apiEnvironment` (option,
   * FINATIC_API_ENVIRONMENT, API key prefix). Undefined when nothing chose one, so the header is
   * omitted and the session decides (a sandbox session rejects a mismatching `live` header).
   */
  private apiEnvironmentHeader(): FinaticApiEnvironment | undefined {
    return this.sdkConfig.apiEnvironmentDefaulted ? undefined : this.sdkConfig.apiEnvironment;
  }

  private sessionHeaders(): Record<string, string> {
    const environment = this.apiEnvironmentHeader();
    return {
      'x-request-id': generateRequestId(),
      ...(this.sessionId ? { 'x-session-id': this.sessionId } : {}),
      ...(this.companyId ? { 'x-company-id': this.companyId } : {}),
      ...(this.csrfToken ? { 'x-csrf-token': this.csrfToken } : {}),
      ...(environment ? { 'X-Finatic-Environment': environment } : {}),
    };
  }

  // -- session ----------------------------------------------------------------------

  setSessionContext(sessionId: string, companyId: string, csrfToken?: string): void {
    this.sessionId = sessionId;
    this.companyId = companyId;
    if (csrfToken !== undefined) {
      this.csrfToken = csrfToken;
    }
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

  /** Start the session with the one-time token (`init()` does this for you). */
  async startSession(
    oneTimeToken: string,
    userId?: string
  ): Promise<{ session_id: string; company_id: string }> {
    const data = (await this.session.start(
      oneTimeToken,
      userId !== undefined ? { body: { user_id: userId } } : undefined
    )) as unknown as Record<string, unknown>;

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
   * const portalUrl = await finatic.getPortalUrl({ mode: 'dark' });
   * ```
   */
  async getPortalUrl(params?: PortalUrlParams): Promise<string> {
    if (!this.sessionId) {
      throw new Error('Session not initialized. Call startSession() first.');
    }
    const data = (await this.session.portalUrl(this.sessionId)) as unknown as Record<
      string,
      unknown
    >;

    let portalUrl = readSessionField(data, ['portal_url', 'portalUrl']);
    if (!portalUrl) {
      throw new Error('Invalid portal URL response: missing portal_url');
    }

    portalUrl = buildPortalUrl(portalUrl, params);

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

  /** User of the current session; remembers the user id. */
  async getSessionUser(): Promise<{ user_id: string; company_id: string }> {
    if (!this.sessionId) {
      throw new Error('Session not initialized. Call startSession() first.');
    }
    const data = (await this.session.user(this.sessionId)) as unknown as Record<string, unknown>;
    const resolvedUserId = readSessionField(data, ['user_id', 'userId']);

    if (resolvedUserId) {
      this.userId = resolvedUserId;
    }

    return {
      user_id: resolvedUserId,
      company_id: this.companyId || '',
    };
  }

  /** One-time WebSocket ticket for `realtime()` (beta; valid for 30 seconds). */
  private async createRealtimeTicket(): Promise<RealtimeTicket> {
    const data = await this.realtimeApi.createTicket({});
    const ticket = (data as { ticket?: string }).ticket;
    const url = (data as { url?: string }).url;
    if (!ticket || !url) {
      throw new Error('Realtime ticket response was empty');
    }
    return { ticket, url, expiresAt: (data as { expires_at: string }).expires_at };
  }

  /** Ticket that renews market data entitlements on an open realtime socket. */
  private async createMarketDataRefreshTicket(): Promise<Pick<RealtimeTicket, 'ticket'>> {
    const data = await this.realtimeApi.createTicket({
      purpose: CreateTicketPurposeEnum.MdRefresh,
    });
    const ticket = (data as { ticket?: string }).ticket;
    if (!ticket) {
      throw new Error('Realtime ticket response was empty');
    }
    return { ticket };
  }

  // -- orders -----------------------------------------------------------------------

  /** Place an order: validates and normalizes the body, requires an idempotency key. */
  createAccountOrder(
    params: CreateAccountOrderCommandParams,
    options?: FinaticV1CallOptions
  ): Promise<FDXBrokerOrderCommandResult> {
    if (!params.body) {
      throw new Error('createAccountOrder requires a body');
    }
    requireIdempotencyKey(params.idempotencyKey, 'createAccountOrder');
    const body = prepareEventContractOrderBody(normalizeOrderAssetTypeBody(params.body));
    return this.orders.place(params.accountId, body as never, {
      idempotencyKey: params.idempotencyKey,
      ...(options?.environment ? { xFinaticEnvironment: options.environment } : {}),
    }) as Promise<FDXBrokerOrderCommandResult>;
  }

  modifyAccountOrder(
    params: AccountOrderCommandParams,
    options?: FinaticV1CallOptions
  ): Promise<FDXBrokerOrderCommandResult> {
    if (!params.body) {
      throw new Error('modifyAccountOrder requires a body');
    }
    requireIdempotencyKey(params.idempotencyKey, 'modifyAccountOrder');
    const body = normalizeOrderAssetTypeBody(params.body);
    return this.orders.modify(params.accountId, params.orderId, body as never, {
      idempotencyKey: params.idempotencyKey,
      ...(options?.environment ? { xFinaticEnvironment: options.environment } : {}),
    }) as Promise<FDXBrokerOrderCommandResult>;
  }

  cancelAccountOrder(
    params: CancelAccountOrderParams,
    options?: FinaticV1CallOptions
  ): Promise<FDXBrokerOrderCommandResult> {
    requireIdempotencyKey(params.idempotencyKey, 'cancelAccountOrder');
    return this.orders.cancel(params.accountId, params.orderId, {
      idempotencyKey: params.idempotencyKey,
      ...(params.broker !== undefined ? { broker: params.broker } : {}),
      ...(options?.environment ? { xFinaticEnvironment: options.environment } : {}),
    }) as Promise<FDXBrokerOrderCommandResult>;
  }

  /**
   * Broker-reported risk / trading-restriction state for one account. Throws
   * `FeatureNotSupportedError` when the integration does not provide it (see the catalog's
   * `capabilities.accountRiskStatus`).
   */
  async getAccountRiskStatus(
    params: { accountId: string },
    options?: FinaticV1CallOptions
  ): Promise<AccountRiskStatus> {
    try {
      const status: AccountRiskStatusResponse = await this.accounts.riskStatus(
        params.accountId,
        options?.environment ? { xFinaticEnvironment: options.environment } : undefined
      );
      return status as unknown as AccountRiskStatus;
    } catch (error) {
      const failure =
        error instanceof FinaticError && error.code === 'FEATURE_NOT_SUPPORTED' ? error : undefined;
      if (failure) {
        const details = (failure.details ?? {}) as Record<string, unknown>;
        const text = (value: unknown): string | undefined =>
          typeof value === 'string' ? value : undefined;
        throw new FeatureNotSupportedError(failure.message || 'Feature not supported', {
          feature: text(details['feature']),
          supportLevel: text(details['support_level']),
          notes: text(details['notes']),
          accountId: text(details['account_id']) ?? params.accountId,
          traceId: failure.traceId,
          error: (failure.originalError?.response?.data?.error ?? undefined) as
            Record<string, unknown> | undefined,
        });
      }
      throw error;
    }
  }

  // -- pagination -------------------------------------------------------------------

  /**
   * Iterate every fill of one order using offset pagination. Throws on an API error.
   *
   * @example
   * ```typescript-client
   * for await (const fill of finatic.iterateAccountOrderFills({ accountId, orderId })) {
   *   console.log(fill);
   * }
   * ```
   */
  async *iterateAccountOrderFills<Row = unknown>(
    params: AccountOrderFillsParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    yield* paginate<Row>(
      (cursor) =>
        this.orders.fills(params.accountId, params.orderId, {
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(cursor.offset !== undefined ? { offset: cursor.offset } : {}),
          ...(options?.environment ? { xFinaticEnvironment: options.environment } : {}),
        }) as Promise<Row[]>,
      { offset: params.offset }
    );
  }

  /**
   * Iterate every fill of an account using keyset pagination. Throws on an API error.
   *
   * @example
   * ```typescript-client
   * for await (const fill of finatic.iterateAccountFills({ accountId })) {
   *   console.log(fill);
   * }
   * ```
   */
  async *iterateAccountFills<Row = unknown>(
    params: AccountFillsParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    yield* paginate<Row>(
      (cursor) =>
        this.fills.list(params.accountId, {
          ...omitAccountId(params),
          ...(cursor.pageToken !== undefined ? { pageToken: cursor.pageToken } : {}),
          ...(options?.environment ? { xFinaticEnvironment: options.environment } : {}),
        }) as Promise<Row[]>,
      { pageToken: params.pageToken }
    );
  }

  /**
   * Iterate every row of balances, positions, transactions, or orders using keyset
   * pagination. Throws on an API error.
   *
   * @example
   * ```typescript-client
   * for await (const order of finatic.iterateAccountResource('orders', { accountId })) {
   *   console.log(order);
   * }
   * ```
   */
  async *iterateAccountResource<Row = unknown>(
    resource: AccountResource,
    params: Omit<AccountScopedParams, 'offset'>,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    const list = {
      balances: this.balances.list,
      positions: this.positions.list,
      transactions: this.transactions.list,
      orders: this.orders.list,
    }[resource].bind(this[resource]) as (accountId: string, options: object) => Promise<Row[]>;
    yield* paginate<Row>(
      (cursor) =>
        list(params.accountId, {
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(cursor.pageToken !== undefined ? { pageToken: cursor.pageToken } : {}),
          ...(options?.environment ? { xFinaticEnvironment: options.environment } : {}),
        }),
      { pageToken: params.pageToken }
    );
  }

  /**
   * The realtime client (beta: rolling out, may not be enabled on every
   * environment yet): one shared WebSocket per instance, opened by the first
   * `subscribe()` and closed with the last `unsubscribe()`. Pass `WebSocket` on
   * the first call to inject a constructor (Node, tests).
   */
  realtime(options?: Pick<RealtimeClientOptions, 'WebSocket'>): RealtimeClient {
    this.realtimeClient ??= new RealtimeClient({
      ...options,
      getTicket: () => this.createRealtimeTicket(),
      getMarketDataRefreshTicket: () => this.createMarketDataRefreshTicket(),
    });
    return this.realtimeClient;
  }

  /**
   * Dismisses the active Connect portal, if one is open.
   *
   * This uses the same callback and cleanup path as the portal close control.
   */
  closePortal(): void {
    this.portalUI?.close();
  }

  async openPortal(options?: {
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
    onSuccess?: (userId: string) => void;
    onError?: (error: Error) => void;
    onClose?: () => void;
    onEvent?: PortalEventCallback;
  }): Promise<void>;
  async openPortal(
    params?: {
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
    },
    onSuccess?: (userId: string) => void,
    onError?: (error: Error) => void,
    onClose?: () => void
  ): Promise<void>;
  async openPortal(
    optionsOrParams?:
      | {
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
          onSuccess?: (userId: string) => void;
          onError?: (error: Error) => void;
          onClose?: () => void;
          onEvent?: PortalEventCallback;
        }
      | {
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
        },
    onSuccess?: (userId: string) => void,
    onError?: (error: Error) => void,
    onClose?: () => void
  ): Promise<void> {
    if (!this.getSessionId()) {
      throw new Error('Session not initialized. Call FinaticConnect.init() first.');
    }

    const isNewPattern = typeof onSuccess !== 'function';

    let params:
      | {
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
      | undefined;
    let successCallback: ((userId: string) => void) | undefined;
    let errorCallback: ((error: Error) => void) | undefined;
    let closeCallback: (() => void) | undefined;
    let eventCallback: PortalEventCallback | undefined;

    if (isNewPattern) {
      const options = (optionsOrParams || {}) as {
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
        onSuccess?: (userId: string) => void;
        onError?: (error: Error) => void;
        onClose?: () => void;
        onEvent?: PortalEventCallback;
      };
      const {
        onSuccess: optOnSuccess,
        onError: optOnError,
        onClose: optOnClose,
        onEvent: optOnEvent,
        ...portalParams
      } = options;
      params = portalParams;
      successCallback = optOnSuccess;
      errorCallback = optOnError;
      closeCallback = optOnClose;
      eventCallback = optOnEvent;
    } else {
      params = optionsOrParams as
        | {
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
        | undefined;
      successCallback = onSuccess;
      errorCallback = onError;
      closeCallback = onClose;
    }

    const portalUrl = await this.getPortalUrl(params);

    if (!this.portalUI) {
      this.portalUI = new PortalUI(this.sdkConfig.baseUrl || 'https://api.finatic.dev');
    }

    const sessionId = this.getSessionId()!;
    this.portalUI.show(portalUrl, sessionId, {
      onSuccess: (resolvedUserId: string) => {
        this.setUserId(resolvedUserId);
        this.emit('portal:success', resolvedUserId);
        successCallback?.(resolvedUserId);
      },
      onError: (error: Error) => {
        this.emit('portal:error', error);
        errorCallback?.(error);
      },
      onClose: () => {
        this.emit('portal:close');
        closeCallback?.();
      },
      onEvent: (eventName, payload) => {
        this.emit('portal:event', eventName, payload);
        eventCallback?.(eventName, payload);
      },
    });
  }
}

/** Everything but `accountId`: the remaining params travel as the call's options object. */
function omitAccountId<T extends { accountId: string }>(params: T): Omit<T, 'accountId'> {
  const rest: Partial<T> = { ...params };
  delete rest.accountId;
  return rest as Omit<T, 'accountId'>;
}
