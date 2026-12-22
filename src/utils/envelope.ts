/**
 * The Finatic v1 wire envelope is `{ success: { data, meta }, error, trace_id, warning }`.
 * Every SDK call resolves to `success.data` (the transport unwraps it) and throws
 * {@link FinaticError} when the envelope carries an error, so callers never see the envelope.
 *
 * Paging metadata stays reachable: a list result is an array that also carries a non-enumerable
 * `meta` property (`has_more`, `next_page_token`, `next_offset`); read it with {@link pageMeta}.
 * Non-fatal API warnings travel the same way; read them with {@link resultWarnings}.
 */

import { FinaticError } from './error-handling';

/** Paging metadata of a list result. */
export interface PageMeta {
  has_more?: boolean;
  /** Pass as `pageToken` to fetch the next page; null on the last page. */
  next_page_token?: string | null;
  /** Offset mode only. */
  next_offset?: number | null;
  offset?: number;
  limit?: number;
  [key: string]: unknown;
}

function isEnvelope(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    ('success' in value || ('error' in value && typeof value['error'] === 'object'))
  );
}

/** Envelope -> `success.data` (list results carry `meta`); throws FinaticError on `error`. */
export function unwrapEnvelope(body: unknown, status?: number): unknown {
  if (!isEnvelope(body)) {
    return body;
  }
  const error = body['error'];
  const traceId = typeof body['trace_id'] === 'string' ? body['trace_id'] : undefined;
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const message = typeof record['message'] === 'string' ? record['message'] : 'request failed';
    const code = typeof record['code'] === 'string' ? record['code'] : undefined;
    throw new FinaticError(message, status, traceId, body, {
      message,
      ...(code ? { code } : {}),
      ...(traceId ? { traceId } : {}),
      details: record['details'],
    });
  }
  const success = body['success'] as { data?: unknown; meta?: unknown } | null | undefined;
  if (success === undefined || success === null) {
    throw new FinaticError('Response carried neither success nor error', status, traceId, body);
  }
  const data = success.data;
  const meta = success.meta;
  if (Array.isArray(data) && meta && typeof meta === 'object') {
    Object.defineProperty(data, 'meta', { value: meta, enumerable: false, configurable: true });
  }
  const warning = body['warning'];
  if (Array.isArray(warning) && warning.length > 0 && data !== null && typeof data === 'object') {
    Object.defineProperty(data, 'warnings', {
      value: warning,
      enumerable: false,
      configurable: true,
    });
  }
  return data;
}

/** Paging metadata of a list result; `{}` when it has none. */
export function pageMeta(result: unknown): PageMeta {
  const meta = (result as { meta?: unknown } | null | undefined)?.meta;
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as PageMeta) : {};
}

/** Non-fatal warnings the API attached to a result; `[]` when none. */
export function resultWarnings(result: unknown): unknown[] {
  const warnings = (result as { warnings?: unknown } | null | undefined)?.warnings;
  return Array.isArray(warnings) ? warnings : [];
}
