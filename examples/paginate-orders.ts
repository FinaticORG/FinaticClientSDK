/**
 * Walk every order of an account with the built-in iterator, and every fill of
 * the account with `paginate` over `finatic.fills.list`. One page by hand:
 * `pageMeta(await finatic.orders.list({ accountId }))` gives `has_more` / `next_page_token`.
 *
 * Needs an initialised client for a user who has already granted the account
 * (see quickstart.ts).
 */
import { FinaticConnect, paginate } from '@finatic/client';

export async function printOrders(
  finatic: FinaticConnect,
  accountId: string,
  orderId?: string
): Promise<void> {
  for await (const order of finatic.iterateAccountResource('orders', { accountId })) {
    console.log(order);
  }

  if (orderId) {
    for await (const fill of paginate((cursor) => finatic.fills.list({ accountId, ...cursor }))) {
      console.log(fill);
    }
  }
}
