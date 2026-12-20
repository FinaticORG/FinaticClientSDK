/**
 * Finatic Client SDK Configuration
 */

export interface SdkConfig {
  /** Named Finatic environment preset */
  environment: FinaticEnvironment;
  /** Account-first v1 API environment sent as X-Finatic-Environment */
  apiEnvironment: FinaticApiEnvironment;
  /**
   * True when `apiEnvironment` is only the `live` fallback (no `apiEnvironment` option,
   * FINATIC_API_ENVIRONMENT, API key or `sandbox` preset chose it). In that case
   * `X-Finatic-Environment` is not sent and the session decides the environment.
   */
  apiEnvironmentDefaulted?: boolean;

  /** Base URL for API requests */
  baseUrl: string;

  /** API key for authentication */
  apiKey?: string;

  /** Request timeout in milliseconds */
  timeout: number;

  /** Custom headers to include in all requests */
  headers: Record<string, string>;

  /**
   * Retries after the first attempt for idempotent requests (GET/HEAD/OPTIONS,
   * or writes that carry an Idempotency-Key) on 429/502/503/504 and network
   * errors. 0 disables retries. Default 3.
   */
  maxRetries?: number;

  /** Log level */
  logLevel: 'debug' | 'info' | 'warn' | 'error' | 'silent';

  /** Enable structured JSON logging */
  structuredLogging: boolean;

  /** Include request/response bodies in logs (debug only) */
  logRequestBody: boolean;
  logResponseBody: boolean;

  /** Log request IDs for tracing */
  logRequestId: boolean;

  /** Enable input validation */
  validationEnabled: boolean;

  /** Throw errors on validation failure (vs. log warnings) */
  validationStrict: boolean;

  /** Session storage key (localStorage/sessionStorage) */
  sessionStorageKey: string;

  /** Portal iframe configuration */
  portalConfig: {
    /**
     * @deprecated Ignored. The portal URL is returned by the Finatic API
     * (`portal_url`), so there is nothing to configure here.
     */
    baseUrl?: string;
    autoOpenOnError: boolean;
    iframeStyle: Record<string, string>;
  };
}

export type FinaticEnvironment = 'production' | 'staging' | 'development' | 'sandbox' | 'custom';
export type FinaticApiEnvironment = 'live' | 'sandbox';

export type SdkConfigOverrides = Partial<Omit<SdkConfig, 'portalConfig'>> & {
  portalConfig?: Partial<SdkConfig['portalConfig']> & {
    iframeStyle?: Record<string, string>;
  };
};

export interface FinaticEnvironmentPreset {
  baseUrl: string;
}

export const environmentPresets: Record<
  Exclude<FinaticEnvironment, 'custom'>,
  FinaticEnvironmentPreset
> = {
  production: {
    baseUrl: 'https://api.finatic.dev',
  },
  staging: {
    baseUrl: 'https://api-staging.finatic.dev',
  },
  development: {
    baseUrl: 'http://localhost:8000',
  },
  sandbox: {
    baseUrl: 'https://sandbox-api.finatic.dev',
  },
};

/**
 * Read an environment variable without assuming a Node global: a browser bundle (Vite, native ESM,
 * CDN) has no `process`, and importing this module must not throw there (COV20-88).
 */
function env(key: string): string | undefined {
  return typeof process !== 'undefined' ? process.env?.[key] : undefined;
}

export const defaultConfig: SdkConfig = {
  environment: 'production',
  apiEnvironment: env('FINATIC_API_ENVIRONMENT') === 'sandbox' ? 'sandbox' : 'live',
  apiEnvironmentDefaulted: !['sandbox', 'live'].includes(env('FINATIC_API_ENVIRONMENT') ?? ''),
  baseUrl: env('FINATIC_API_URL') || 'https://api.finatic.dev',
  timeout: parseInt(env('FINATIC_TIMEOUT') || '30000', 10),
  headers: {},
  maxRetries: 3,
  logLevel: (env('FINATIC_LOG_LEVEL') || 'error') as SdkConfig['logLevel'],
  structuredLogging: env('FINATIC_STRUCTURED_LOGGING') === 'true',
  logRequestBody: env('FINATIC_LOG_REQUEST_BODY') === 'true',
  logResponseBody: env('FINATIC_LOG_RESPONSE_BODY') === 'true',
  logRequestId: env('FINATIC_LOG_REQUEST_ID') !== 'false',
  validationEnabled: env('FINATIC_VALIDATION_ENABLED') !== 'false',
  validationStrict: env('FINATIC_VALIDATION_STRICT') === 'true',
  sessionStorageKey: 'finatic_session',
  portalConfig: {
    autoOpenOnError: env('FINATIC_PORTAL_AUTO_OPEN') !== 'false',
    iframeStyle: {
      border: 'none',
      width: '100%',
      height: '100%',
    },
  },
};

function applyEnvironmentPreset(config: SdkConfig, overrides?: SdkConfigOverrides): SdkConfig {
  if (!overrides?.environment) {
    return config;
  }

  const environment = overrides?.environment ?? config.environment;
  const preset = environment !== 'custom' ? environmentPresets[environment] : undefined;

  if (!preset) {
    return { ...config, environment };
  }

  return {
    ...config,
    environment,
    baseUrl: overrides?.baseUrl ?? preset.baseUrl,
  };
}

/**
 * Environment implied by an API key prefix (`fntc_sandbox_` keys are sandbox).
 * Precedence: explicit `apiEnvironment` > `FINATIC_API_ENVIRONMENT` > key prefix >
 * the `sandbox` environment preset > live. Switching between sandbox and live
 * therefore only needs a different key.
 */
export function resolveApiEnvironment(
  apiKey: string | undefined,
  explicit?: FinaticApiEnvironment,
  presetEnvironment?: FinaticEnvironment
): FinaticApiEnvironment {
  return resolveApiEnvironmentDetailed(apiKey, explicit, presetEnvironment).value;
}

/** Like `resolveApiEnvironment`, also reporting whether the value is just the `live` fallback. */
export function resolveApiEnvironmentDetailed(
  apiKey: string | undefined,
  explicit?: FinaticApiEnvironment,
  presetEnvironment?: FinaticEnvironment
): { value: FinaticApiEnvironment; defaulted: boolean } {
  if (explicit) return { value: explicit, defaulted: false };
  const fromEnv = env('FINATIC_API_ENVIRONMENT');
  if (fromEnv === 'sandbox' || fromEnv === 'live') return { value: fromEnv, defaulted: false };
  if (apiKey?.startsWith('fntc_sandbox_')) return { value: 'sandbox', defaulted: false };
  if (apiKey) return { value: 'live', defaulted: false };
  if (presetEnvironment === 'sandbox') return { value: 'sandbox', defaulted: false };
  return { value: 'live', defaulted: true };
}

export function getConfig(overrides?: SdkConfigOverrides): SdkConfig {
  const config: SdkConfig = applyEnvironmentPreset({ ...defaultConfig }, overrides);

  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (value !== undefined) {
        if (key === 'portalConfig') {
          config.portalConfig = {
            ...config.portalConfig,
            ...(value as Partial<SdkConfig['portalConfig']>),
            iframeStyle: {
              ...config.portalConfig.iframeStyle,
              ...((value as Partial<SdkConfig['portalConfig']>).iframeStyle ?? {}),
            },
          };
        } else {
          (config as any)[key] = value;
        }
      }
    }
  }

  // A carried-over defaulted value (from configure()) is not an explicit choice.
  const explicit = overrides?.apiEnvironmentDefaulted ? undefined : overrides?.apiEnvironment;
  const resolved = resolveApiEnvironmentDetailed(config.apiKey, explicit, config.environment);
  config.apiEnvironment = resolved.value;
  config.apiEnvironmentDefaulted = resolved.defaulted;

  return config;
}
