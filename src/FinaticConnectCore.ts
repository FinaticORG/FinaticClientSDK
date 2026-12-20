/**
 * Finatic Client SDK — browser bootstrap over ``finatic.v1``.
 *
 * All versioned API methods live on {@link V1Wrapper} via ``finatic.v1``.
 */

import { Configuration } from './openapi';
import { SdkConfig, SdkConfigOverrides, getConfig, resolveApiEnvironmentDetailed } from './config';
import { EventEmitter } from './utils/events';
import { PortalUI } from './portal/PortalUI';
import type { PortalEventCallback } from './portal/PortalUI';
import { getLogger, type Logger } from './utils/logger';
import { V1Wrapper } from './wrappers/v1';
import { RealtimeClient, type RealtimeClientOptions } from './realtime';

export interface FinaticConnectOptions {
  token: string;
  sdkConfig?: SdkConfigOverrides;
}

export class FinaticConnect extends EventEmitter {
  private static instance: FinaticConnect | null = null;

  private config: Configuration;
  private sdkConfig: SdkConfig;
  private options: FinaticConnectOptions;
  private initUserId: string | undefined;
  private portalUI?: PortalUI;
  private logger: Logger;
  private realtimeClient?: RealtimeClient;
  public v1: V1Wrapper;

  constructor(options: FinaticConnectOptions) {
    super();
    this.options = options;
    this.sdkConfig = getConfig(options.sdkConfig);
    this.config = new Configuration({
      basePath: this.sdkConfig.baseUrl,
      baseOptions: { headers: this.sdkConfig.headers },
    });
    this.logger = getLogger(this.sdkConfig);
    this.v1 = new V1Wrapper(this.config, this.sdkConfig);
    this.rebuildClients();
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

      if (baseClass.instance && !baseClass.instance.v1.getSessionId()) {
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

        logger.debug('Calling v1.startSession() inside init() with provided token');
        await instance.v1.startSession(token, userId);
        logger.debug('v1.startSession() completed in init()');
      } else {
        logger.debug('Using existing FinaticConnect instance');
        instance = baseClass.instance;
        if (sdkConfig) {
          instance.configure(sdkConfig);
        }
      }

      const sessionId = instance.v1.getSessionId();
      if (!sessionId) {
        const error = new Error(
          'Session initialization failed: v1.startSession() did not return a session_id. ' +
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
    this.rebuildClients();
    this.emit('config:changed', this.getConfig());
    return this.getConfig();
  }

  private rebuildClients(): void {
    this.config = new Configuration({
      basePath: this.sdkConfig.baseUrl || 'https://api.finatic.dev',
      baseOptions: { headers: this.sdkConfig.headers },
    });

    try {
      this.logger = getLogger(this.sdkConfig);
    } catch {
      this.logger = console;
    }

    const previousSessionId = this.v1.getSessionId();
    const previousCompanyId = this.v1.getCompanyId();
    const previousCsrfToken = this.v1.getCsrfToken();
    const previousUserId = this.v1.getUserId();

    this.v1 = new V1Wrapper(this.config, this.sdkConfig);

    if (previousSessionId && previousCompanyId) {
      this.v1.setSessionContext(previousSessionId, previousCompanyId, previousCsrfToken || '');
    }
    if (previousUserId) {
      this.v1.setUserId(previousUserId);
    }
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
      getTicket: () => this.v1.createRealtimeTicket(),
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
    if (!this.v1.getSessionId()) {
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

    const portalUrl = await this.v1.getPortalUrl(params);

    if (!this.portalUI) {
      this.portalUI = new PortalUI(this.sdkConfig.baseUrl || 'https://api.finatic.dev');
    }

    const sessionId = this.v1.getSessionId()!;
    this.portalUI.show(portalUrl, sessionId, {
      onSuccess: (resolvedUserId: string) => {
        this.v1.setUserId(resolvedUserId);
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
