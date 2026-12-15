/**
 * Generic auto-pagination over any list call that returns the Finatic v1
 * envelope: rows in `success.data`, paging state in `success.meta`
 * (`has_more`, `next_page_token`, `next_offset`).
 */

import { FinaticError } from './error-handling';

/** Cursor handed to the page fetcher. Empty on the first call unless seeded. */
export interface PageCursor {
  /** Keyset mode: send as `pageToken`. */
  pageToken?: string | undefined;
  /** Offset mode: send as `offset`. */
  offset?: number | undefined;
}

/** Minimal envelope shape every generated list call returns. */
export interface PageResponse<Row> {
  trace_id?: string | undefined;
  success?: { data?: Row[] | null; meta?: Record<string, unknown> | null } | null | undefined;
  error?: Record<string, unknown> | null | undefined;
}

/**
 * Yield every row of a paged list call, lazily. `fetchPage` fetches one page from
 * ANY generated call using the cursor it is given. Token mode (`next_page_token`)
 * and offset mode (`next_offset`) are picked from the response meta. Stops when
 * `has_more` is false, the token is empty or repeated, or the offset does not
 * advance. An API error envelope on any page throws `FinaticError`.
 *
 * @example
 * ```typescript-client
 * for await (const fill of paginate((c) => finatic.v1.listAccountFills({ accountId, ...c }))) {
 *   console.log(fill);
 * }
 * ```
 */
export async function* paginate<Row = unknown>(
  fetchPage: (cursor: PageCursor) => Promise<PageResponse<Row>>,
  start: PageCursor = {}
): AsyncGenerator<Row, void, undefined> {
  let cursor: PageCursor = { ...start };
  const seenTokens = new Set<string>();
  if (cursor.pageToken) seenTokens.add(cursor.pageToken);

  for (;;) {
    const page = await fetchPage(cursor);
    if (page.error) {
      const code = typeof page.error['code'] === 'string' ? page.error['code'] : undefined;
      const message =
        typeof page.error['message'] === 'string' ? page.error['message'] : 'request failed';
      const status = typeof page.error['status'] === 'number' ? page.error['status'] : undefined;
      throw new FinaticError(message, status, page.trace_id, page, {
        message,
        ...(code ? { code } : {}),
        ...(page.trace_id ? { traceId: page.trace_id } : {}),
        details: page.error['details'],
      });
    }
    for (const row of page.success?.data ?? []) {
      yield row;
    }
    const meta = page.success?.meta;
    if (!meta?.['has_more']) return;

    const token = meta['next_page_token'];
    if (typeof token === 'string' && token.length > 0) {
      if (seenTokens.has(token)) return;
      seenTokens.add(token);
      cursor = { pageToken: token };
      continue;
    }
    const next = meta['next_offset'];
    // Missing or non-advancing offsets would loop forever; stop instead.
    if (typeof next !== 'number' || next <= (cursor.offset ?? 0)) return;
    cursor = { offset: next };
  }
}
