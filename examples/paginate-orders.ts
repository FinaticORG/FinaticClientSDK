/**
 * Walk every order of an account with the built-in iterator, and every fill of
 * one order with `paginate`.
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
  for await (const order of finatic.v1.iterateAccountResource('orders', { accountId })) {
    console.log(order);
  }

  if (orderId) {
    for await (const fill of paginate((cursor) =>
      finatic.v1.listAccountFills({ accountId, ...cursor })
    )) {
      console.log(fill);
    }
  }
}
