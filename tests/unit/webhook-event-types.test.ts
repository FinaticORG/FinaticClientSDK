import {
  FDXWebhookPayloadEventTypeEnum,
  FDXWebhookSubscriptionCreateEventTypesEnum,
  FDXWebhookSubscriptionUpdateEventTypesEnum,
} from '../../src/openapi/models';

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
  it.each([
    ['payload', FDXWebhookPayloadEventTypeEnum],
    ['subscription create', FDXWebhookSubscriptionCreateEventTypesEnum],
    ['subscription update', FDXWebhookSubscriptionUpdateEventTypesEnum],
  ])('%s enum lists every published event type', (_name, values) => {
    expect(Object.values(values)).toEqual(PUBLIC_EVENT_TYPES);
  });

  it('does not promise account.risk.updated (not in the public contract)', () => {
    expect(Object.values(FDXWebhookPayloadEventTypeEnum)).not.toContain('account.risk.updated');
  });
});
