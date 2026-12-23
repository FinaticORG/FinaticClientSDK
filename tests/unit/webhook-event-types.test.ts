import { FDXWebhookPayloadEventTypeEnum } from '../../src/openapi/models';

// Regenerated from FinaticAPI develop artifacts/openapi/finaticapi-v1.json.
const PUBLIC_EVENT_TYPES = [
  'account.grant.created',
  'account.grant.updated',
  'account.grant.revoked',
  'account.sync.started',
  'account.sync.recent_ready',
  'account.sync.succeeded',
  'account.sync.failed',
  'account.balance.updated',
  'account.risk.updated',
  'account.position.updated',
  'account.transaction.created',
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

  it('publishes exactly the 19-event catalog (no summary events, includes account.risk.updated)', () => {
    const values = Object.values(FDXWebhookPayloadEventTypeEnum);
    expect(values).toHaveLength(19);
    expect(values).toContain('account.risk.updated');
    expect(values).not.toContain('account.orders.updated');
    expect(values).not.toContain('account.transactions.updated');
  });
});
