/**
 * Hand-written transport layer wrapped around the axios instance that the
 * generated OpenAPI clients use. Every generated call goes through
 * `axios.request(...)`, so overriding `request` is the single choke point for:
 *
 * - SDK identification: `X-Finatic-SDK: @finatic/client/<version>`.
 * - Retries of idempotent requests on 429/502/503/504 and network errors,
 *   honouring Retry-After.
 * - One typed error (`FinaticError`) for every failed call.
 */

import type { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';

import { parseJsonLossless } from '../core/decimal';
import { toFinaticError } from './error-handling';
import { unwrapEnvelope } from './envelope';
import { SDK_HEADER_NAME, SDK_HEADER_VALUE } from '../version';

export const DEFAULT_MAX_RETRIES = 3;
export const RETRY_BASE_DELAY_MS = 500;
export const RETRY_MAX_BACKOFF_MS = 8_000;
/** A Retry-After longer than this ends retrying; the response is returned as is. */
export const RETRY_AFTER_MAX_MS = 60_000;

export const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const ALWAYS_IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const KEYED_IDEMPOTENT_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface FinaticTransportOptions {
  /** Retries after the first attempt. 0 disables retries. Default 3. */
  maxRetries?: number;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected for tests; returns a number in [0, 1). */
  random?: () => number;
  /** Injected for tests; epoch milliseconds. */
  now?: () => number;
  /**
   * Resolve each call to the envelope's `success.data` (list results carry `meta`, see
   * `pageMeta`) and throw `FinaticError` for an envelope that carries `error`. Off by default.
   */
  unwrapEnvelope?: boolean;
  /** Headers added to every request unless the call already set them (session id, request id, environment). */
  defaultHeaders?: () => Record<string, string>;
}

type HeaderBag = Record<string, unknown>;

function plainHeaders(headers: unknown): HeaderBag {
  if (!headers || typeof headers !== 'object') {
    return {};
  }
  const maybeJson = (headers as { toJSON?: () => HeaderBag }).toJSON;
  if (typeof maybeJson === 'function') {
    return { ...maybeJson.call(headers) };
  }
  return { ...(headers as HeaderBag) };
}

function headerValue(headers: HeaderBag, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted && value !== undefined && value !== null) {
      return String(value);
    }
  }
  return undefined;
}

/** True when the request may be sent again without risking a duplicate effect. */
export function isRetryableRequest(method: string | undefined, headers: HeaderBag): boolean {
  const verb = (method ?? 'GET').toUpperCase();
  if (ALWAYS_IDEMPOTENT_METHODS.has(verb)) {
    return true;
  }
  if (KEYED_IDEMPOTENT_METHODS.has(verb)) {
    const key = headerValue(headers, 'idempotency-key');
    return key !== undefined && key.trim().length > 0;
  }
  return false;
}

/** Milliseconds to wait from a Retry-After value (delta-seconds or HTTP-date). */
export function parseRetryAfter(value: unknown, now: number = Date.now()): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const text = String(value).trim();
  if (text.length === 0) {
    return undefined;
  }
  if (/^\d+(\.\d+)?$/.test(text)) {
    return Math.round(Number(text) * 1000);
  }
  const at = Date.parse(text);
  if (Number.isNaN(at)) {
    return undefined;
  }
  return Math.max(0, at - now);
}

/** Full-jitter exponential backoff for retry number `attempt` (0-based). */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(RETRY_MAX_BACKOFF_MS, RETRY_BASE_DELAY_MS * 2 ** attempt);
  return Math.floor(random() * ceiling);
}

interface ErrorLike {
  code?: string;
  name?: string;
  response?: AxiosResponse;
  __CANCEL__?: boolean;
}

function isCancellation(error: ErrorLike): boolean {
  return (
    error.__CANCEL__ === true ||
    error.code === 'ERR_CANCELED' ||
    error.name === 'CanceledError' ||
    error.name === 'AbortError'
  );
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Response parser: money, price and quantity stay exact decimal strings (the default JSON.parse would
 * round them through a double; COV15-04). Like axios, a body that is not JSON is returned as is.
 */
function parseDecimalSafe(data: unknown): unknown {
  if (typeof data !== 'string') {
    return data;
  }
  try {
    return parseJsonLossless(data);
  } catch {
    return data;
  }
}

/**
 * Wrap an axios instance so every request carries the SDK header and
 * idempotent requests are retried. The original instance is not mutated
 * (no global interceptors), and all other members are inherited.
 */
export function createFinaticTransport(
  instance: AxiosInstance,
  options: FinaticTransportOptions = {}
): AxiosInstance {
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? DEFAULT_MAX_RETRIES));
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;

  const request = async <T = unknown, R = AxiosResponse<T>>(
    config: AxiosRequestConfig
  ): Promise<R> => {
    const callHeaders = plainHeaders(config.headers);
    const added: Record<string, string> = {};
    for (const [name, value] of Object.entries(options.defaultHeaders?.() ?? {})) {
      if (headerValue(callHeaders, name) === undefined) {
        added[name] = value;
      }
    }
    const headers = { ...added, ...callHeaders, [SDK_HEADER_NAME]: SDK_HEADER_VALUE };
    const sendConfig: AxiosRequestConfig = {
      transformResponse: [parseDecimalSafe],
      ...config,
      headers: headers as never,
    };
    const retryable = maxRetries > 0 && isRetryableRequest(config.method, headers);

    for (let attempt = 0; ; attempt += 1) {
      let response: AxiosResponse | undefined;
      let failure: unknown;
      try {
        response = (await instance.request(sendConfig)) as AxiosResponse;
      } catch (error) {
        failure = error;
        response = (error as ErrorLike | undefined)?.response;
      }

      const canRetry =
        retryable && attempt < maxRetries && !(config.signal as AbortSignal | undefined)?.aborted;
      let delay: number | undefined;
      if (canRetry) {
        if (response) {
          if (RETRYABLE_STATUSES.has(response.status)) {
            const retryAfter = parseRetryAfter(
              headerValue(plainHeaders(response.headers), 'retry-after'),
              now()
            );
            if (retryAfter === undefined) {
              delay = backoffDelay(attempt, random);
            } else if (retryAfter <= RETRY_AFTER_MAX_MS) {
              delay = retryAfter;
            }
          }
        } else if (failure !== undefined && !isCancellation((failure ?? {}) as ErrorLike)) {
          // No response at all: connection refused/reset, DNS, timeout.
          delay = backoffDelay(attempt, random);
        }
      }

      if (delay === undefined) {
        if (failure !== undefined) {
          throw isCancellation((failure ?? {}) as ErrorLike) ? failure : toFinaticError(failure);
        }
        if (options.unwrapEnvelope && response) {
          return unwrapEnvelope(response.data, response.status) as R;
        }
        return response as R;
      }
      await sleep(delay);
    }
  };

  const transport = Object.create(instance) as AxiosInstance;
  (transport as { request: typeof request }).request = request;
  return transport;
}
