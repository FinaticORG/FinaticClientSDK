/**
 * Error handling utility (Phase 2A/2B).
 *
 * Generated - do not edit directly.
 */

import { AxiosError } from 'axios';
import { RETRYABLE_STATUSES } from './transport';

export interface ParsedFinaticError {
  type?: string;
  code?: string;
  message: string;
  traceId?: string;
  /** error.field, else error.details.field, else first error.fields[].path, else first 422 `detail[].loc`. */
  field?: string;
  /** Broad class of the failure (`error.category`, defaulted from the code or the HTTP status). */
  category?: string;
  /** Raw `error.details` map. */
  details?: any;
  fields?: Array<{ path: string; message: string; code?: string }>;
}

/**
 * The one error type thrown by every SDK call that fails. Built from the API
 * error envelope `{ error: { type, code, message, status, details }, trace_id }`;
 * network failures and non-JSON bodies surface as the same type with the
 * message and (when there is one) HTTP status.
 */
export class FinaticError extends AxiosError {
  /** HTTP status (same value as `statusCode`); undefined for network failures. */
  override status: number | undefined;
  /** The API error code (for example `ORDER_NOT_FOUND`). */
  override code: string | undefined;
  readonly field: string | undefined;
  readonly traceId: string | undefined;
  readonly details: any;
  readonly category: string | undefined;
  /** Retry-After from the response, in seconds, when the server sent one. */
  retryAfter: number | undefined;

  constructor(
    message: string,
    public statusCode?: number,
    public requestId?: string,
    public originalError?: any,
    public finatic?: ParsedFinaticError
  ) {
    // Extends AxiosError so code written against the earlier raw axios errors keeps working:
    // `err instanceof AxiosError`, `axios.isAxiosError(err)`, `err.isAxiosError`,
    // `err.response?.status`, `err.response?.data`, `err.config`, `err.request`.
    super(
      message,
      undefined,
      originalError?.config,
      originalError?.request,
      originalError?.response
    );
    this.name = 'FinaticError';
    this.status = statusCode;
    this.code = finatic?.code;
    this.field = finatic?.field;
    this.traceId = finatic?.traceId ?? requestId;
    this.details = finatic?.details;
    this.category = finatic?.category ?? finatic?.type;
    this.retryAfter = undefined;
  }

  /** True for the statuses the transport retries (429, 502, 503, 504): trying again later may succeed. */
  get retryable(): boolean {
    return this.status !== undefined && RETRYABLE_STATUSES.has(this.status);
  }
}

export class ApiError extends FinaticError {
  constructor(
    message: string,
    statusCode: number,
    requestId?: string,
    originalError?: any,
    finatic?: ParsedFinaticError
  ) {
    super(message, statusCode, requestId, originalError, finatic);
    this.name = 'ApiError';
  }
}

export class ValidationError extends FinaticError {
  constructor(
    message: string,
    requestId?: string,
    originalError?: any,
    finatic?: ParsedFinaticError
  ) {
    super(message, 422, requestId, originalError, finatic);
    this.name = 'ValidationError';
  }
}

function asText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function locOf(entry: any): string | undefined {
  if (Array.isArray(entry?.loc) && entry.loc.length > 0) return entry.loc.map(String).join('.');
  return undefined;
}

/**
 * The request field an error points at: error.field, else error.details.field, else the first
 * non-empty error.fields[].path, else error.details.errors[0].loc, else the first 422 `detail[].loc`
 * on the envelope (loc joined with ".").
 */
function extractField(err: any, data: any): string | undefined {
  const direct = asText(err?.field) ?? asText(err?.details?.field);
  if (direct) return direct;
  if (Array.isArray(err?.fields)) {
    for (const entry of err.fields) {
      const path = asText(entry?.path);
      if (path) return path;
    }
  }
  const fromDetails = Array.isArray(err?.details?.errors)
    ? locOf(err.details.errors[0])
    : undefined;
  if (fromDetails) return fromDetails;
  if (Array.isArray(data?.detail)) {
    for (const entry of data.detail) {
      const loc = locOf(entry);
      if (loc) return loc;
    }
  }
  return undefined;
}

const ERROR_CATEGORIES: ReadonlySet<string> = new Set([
  'AUTHENTICATION',
  'AUTHORIZATION',
  'VALIDATION',
  'RATE_LIMITED',
  'REAUTH_REQUIRED',
  'PROVIDER_ERROR',
  'CONFLICT',
  'NOT_FOUND',
  'INTERNAL',
]);
const LEGACY_CODE_CATEGORY: Readonly<Record<string, string>> = {
  AUTH_ERROR: 'AUTHENTICATION',
  ACCESS_DENIED: 'AUTHORIZATION',
  VALIDATION_ERROR: 'VALIDATION',
  SESSION_NOT_FOUND: 'NOT_FOUND',
  ACCOUNT_NOT_FOUND: 'NOT_FOUND',
};
const STATUS_CATEGORY: Readonly<Record<number, string>> = {
  401: 'AUTHENTICATION',
  403: 'AUTHORIZATION',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION',
  429: 'RATE_LIMITED',
};

/**
 * Stable category: the one the API sent, else the code when it is a category, else a legacy code, else
 * `error.type` upper-cased when it is a category, else a hint in the message, else the HTTP status.
 */
export function normalizeCategory(
  err: { category?: unknown; code?: unknown; type?: unknown; message?: unknown } | undefined,
  status?: number
): string {
  const given = asText(err?.category);
  if (given && ERROR_CATEGORIES.has(given)) return given;
  const code = asText(err?.code);
  if (code && ERROR_CATEGORIES.has(code)) return code;
  if (code && LEGACY_CODE_CATEGORY[code]) return LEGACY_CODE_CATEGORY[code]!;
  const type = asText(err?.type)?.toUpperCase();
  if (type && ERROR_CATEGORIES.has(type)) return type;
  const message = typeof err?.message === 'string' ? err.message.toLowerCase() : '';
  if (message.includes('reauth') || message.includes('re-authoriz')) return 'REAUTH_REQUIRED';
  if (message.includes('provider') || message.includes('broker')) return 'PROVIDER_ERROR';
  return (status !== undefined ? STATUS_CATEGORY[status] : undefined) ?? 'INTERNAL';
}

function headerOf(headers: any, names: string[]): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  for (const name of names) {
    const viaGet = typeof headers.get === 'function' ? headers.get(name) : undefined;
    if (typeof viaGet === 'string' && viaGet) return viaGet;
  }
  const wanted = names.map((n) => n.toLowerCase());
  for (const [key, value] of Object.entries(headers)) {
    if (wanted.includes(key.toLowerCase()) && typeof value === 'string' && value) return value;
  }
  return undefined;
}

export function extractFinaticError(error: any): ParsedFinaticError | undefined {
  const data = error?.response?.data ?? error?.data;
  if (!data || typeof data !== 'object') return undefined;
  const err = data.error && typeof data.error === 'object' ? data.error : data;
  const meta = data.meta || {};
  const message =
    asText(err?.message) ??
    asText(data?.message) ??
    (typeof data.detail === 'string' ? data.detail : asText(data.detail?.[0]?.msg)) ??
    asText(error?.message);
  const traceId = asText(data.trace_id) ?? asText(err?.trace_id) ?? asText(meta?.trace_id);
  if (!message && !data.error && !data.detail) return undefined;
  const field = extractField(err, data);
  return {
    type: err?.type,
    code: err?.code,
    message: message || 'Unknown error',
    ...(traceId ? { traceId } : {}),
    ...(field ? { field } : {}),
    ...((asText(err?.category) ?? asText(err?.type))
      ? { category: (asText(err?.category) ?? asText(err?.type)) as string }
      : {}),
    details: err?.details,
    fields: Array.isArray(err?.fields)
      ? err.fields.map((f: any) => ({
          path: String(f.path || ''),
          message: String(f.message || ''),
          code: f.code,
        }))
      : undefined,
  };
}

/** The parsed error with the stable defaults every SDK shares: category, code, trace id. */
function withDefaults(
  error: any,
  statusCode: number | undefined,
  finatic: ParsedFinaticError | undefined
): ParsedFinaticError | undefined {
  if (!finatic && statusCode === undefined) return undefined;
  const base: ParsedFinaticError = finatic ?? { message: error?.message || `HTTP ${statusCode}` };
  const category = normalizeCategory(base, statusCode);
  const traceId =
    base.traceId ?? headerOf(error?.response?.headers, ['x-trace-id', 'x-request-id']);
  return {
    ...base,
    category,
    code: asText(base.code) ?? category,
    ...(traceId ? { traceId } : {}),
  };
}

/**
 * Convert any failed HTTP call (axios error or similar) to the typed error.
 * Cancellations are the caller's and should be rethrown untouched.
 */
export function toFinaticError(error: any, requestId?: string): FinaticError {
  if (error instanceof FinaticError) return error;
  const statusCode = error?.response?.status ?? error?.statusCode ?? error?.status;
  const status = typeof statusCode === 'number' ? statusCode : undefined;
  const finatic = withDefaults(error, status, extractFinaticError(error));
  const message =
    finatic?.message || error?.message || (statusCode ? `HTTP ${statusCode}` : 'Unknown error');
  const result = new FinaticError(message, status, requestId, error, finatic);
  const raw = error?.response?.headers;
  const header =
    raw && typeof raw === 'object'
      ? ((typeof raw.get === 'function' ? raw.get('retry-after') : undefined) ??
        Object.entries(raw).find(([k]) => k.toLowerCase() === 'retry-after')?.[1])
      : undefined;
  if (header !== undefined && header !== null && /^\d+(\.\d+)?$/.test(String(header).trim())) {
    result.retryAfter = Number(header);
  }
  return result;
}

/**
 * Handle and transform errors from API calls.
 */
export function handleError(error: any, requestId?: string): Error {
  const statusCode = error?.response?.status || error?.statusCode || error?.status;
  const finatic = withDefaults(error, statusCode || undefined, extractFinaticError(error));
  const message = finatic?.message || error?.message || error?.toString() || 'Unknown error';

  if (statusCode === 422) {
    return new ValidationError(message, finatic?.traceId || requestId, error, finatic);
  } else if (statusCode && statusCode >= 400) {
    return new ApiError(message, statusCode, finatic?.traceId || requestId, error, finatic);
  }

  return new FinaticError(message, statusCode, finatic?.traceId || requestId, error, finatic);
}
