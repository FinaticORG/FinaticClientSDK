/**
 * Contract tests for stable public exports.
 */
import { FinaticConnect } from '../../src/index';

describe('public surface @finatic/client', () => {
  it('exports FinaticConnect', () => {
    expect(FinaticConnect).toBeDefined();
    expect(typeof FinaticConnect).toBe('function');
    expect(FinaticConnect.init).toBeDefined();
    expect(typeof FinaticConnect.init).toBe('function');
  });

  it('exposes the generated groups and the session/portal helpers on the client', () => {
    const sdk = new FinaticConnect({ token: 'test-token' } as any);
    expect('v1' in sdk).toBe(false);
    expect(typeof sdk.startSession).toBe('function');
    expect(typeof sdk.getPortalUrl).toBe('function');
    expect(typeof sdk.accounts.list).toBe('function');
    expect(typeof sdk.balances.list).toBe('function');
    expect(typeof sdk.positions.list).toBe('function');
    expect(typeof sdk.closePortal).toBe('function');
    expect(() => sdk.closePortal()).not.toThrow();
    const close = jest.fn();
    (sdk as any).portalUI = { close };
    sdk.closePortal();
    expect(close).toHaveBeenCalledTimes(1);
    expect(typeof sdk.getSessionId).toBe('function');
    expect(typeof sdk.isAuthed).toBe('function');
  });
});
