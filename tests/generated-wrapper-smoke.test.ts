import { FinaticConnect } from '../src/FinaticConnectCore';

describe('client smoke coverage', () => {
  it('constructs FinaticConnect with generated groups and no legacy wrapper or broker methods', () => {
    const sdk = new FinaticConnect({ basePath: 'http://localhost' } as any);
    expect('v1' in sdk).toBe(false);
    expect(typeof sdk.startSession).toBe('function');
    expect(typeof sdk.getPortalUrl).toBe('function');
    expect(typeof sdk.balances.list).toBe('function');
    expect(typeof sdk.orders.list).toBe('function');
    expect('getBrokerConnections' in sdk).toBe(false);
  });
});
