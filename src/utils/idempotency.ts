/**
 * Idempotency keys for order place/modify/cancel. The key is sent as
 * `Idempotency-Key`; it is also what lets the transport retry the write safely.
 */

import { FinaticError } from './error-handling';
import { generateRequestId } from '../core/request-id';

/** A fresh unique key (UUID v4). Reuse the same key when you retry the same order yourself. */
export function newIdempotencyKey(): string {
  return generateRequestId();
}

/** Reject a missing or blank key before anything is sent. */
export function requireIdempotencyKey(key: string | undefined | null, operation: string): string {
  if (typeof key !== 'string' || key.trim().length === 0) {
    throw new FinaticError(`idempotencyKey is required for ${operation}`);
  }
  return key;
}
