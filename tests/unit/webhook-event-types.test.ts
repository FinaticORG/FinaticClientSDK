import { FDXWebhookPayloadEventTypeEnum } from '../../src/openapi/models';

// Regenerated from FinaticAPI develop artifacts/openapi/finaticapi-v1.json.
const PUBLIC_EVENT_TYPES = [
  'account.grant.created',
  'account.grant.updated',
  'account.grant.revoked',
  'account.sync.started',
  'account.sync.succeeded',
  'account.sync.failed',
  'account.balance.updated',
  'account.position.updated',
  'account.transaction.created',
  'account.orders.updated',
  'account.transactions.updated',
  'order.created',
  'order.updated',
  'order.filled',
  'order.fill.created',
  'order.cancelled',
  'order.rejected',
  'connection.reauth.required',
  'user.merged',
];

describe('webhook event types match the public API contract', () => {
  it('payload enum lists every published event type', () => {
    expect(Object.values(FDXWebhookPayloadEventTypeEnum)).toEqual(PUBLIC_EVENT_TYPES);
  });

  it('does not promise account.risk.updated (not in the public contract)', () => {
    expect(Object.values(FDXWebhookPayloadEventTypeEnum)).not.toContain('account.risk.updated');
  });
});
