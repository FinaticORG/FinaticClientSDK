/**
 * Error handling utility (Phase 2A/2B).
 *
 * Generated - do not edit directly.
 */

import { AxiosError } from 'axios';

export interface ParsedFinaticError {
  type?: string;
  code?: string;
  message: string;
  traceId?: string;
  /** error.field, else error.details.field, else first error.fields[].path, else first 422 `detail[].loc`. */
  field?: string;
  /** Broad class of the failure (`error.type`/`error.category`). */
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

function extractField(err: any, data: any): string | undefined {
  const direct = asText(err?.field) ?? asText(err?.details?.field);
  if (direct) return direct;
  const first = Array.isArray(err?.fields) ? err.fields[0] : undefined;
  const fromFields = asText(first?.path);
  if (fromFields) return fromFields;
  const firstValidation = Array.isArray(err?.details?.errors) ? err.details.errors[0] : undefined;
  if (Array.isArray(firstValidation?.loc)) {
    const loc = firstValidation.loc.map(String).join('.');
    if (loc.length > 0) return loc;
  }
  const detail = Array.isArray(data?.detail) ? data.detail[0] : undefined;
  if (Array.isArray(detail?.loc)) {
    const loc = detail.loc.map(String).join('.');
    return loc.length > 0 ? loc : undefined;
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

/**
 * Convert any failed HTTP call (axios error or similar) to the typed error.
 * Cancellations are the caller's and should be rethrown untouched.
 */
export function toFinaticError(error: any, requestId?: string): FinaticError {
  if (error instanceof FinaticError) return error;
  const statusCode = error?.response?.status ?? error?.statusCode ?? error?.status;
  const finatic = extractFinaticError(error);
  const message =
    finatic?.message || error?.message || (statusCode ? `HTTP ${statusCode}` : 'Unknown error');
  const result = new FinaticError(
    message,
    typeof statusCode === 'number' ? statusCode : undefined,
    requestId,
    error,
    finatic
  );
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
  const finatic = extractFinaticError(error);
  const message = finatic?.message || error?.message || error?.toString() || 'Unknown error';

  if (statusCode === 422) {
    return new ValidationError(message, finatic?.traceId || requestId, error, finatic);
  } else if (statusCode && statusCode >= 400) {
    return new ApiError(message, statusCode, finatic?.traceId || requestId, error, finatic);
  }

  return new FinaticError(message, statusCode, finatic?.traceId || requestId, error, finatic);
}
