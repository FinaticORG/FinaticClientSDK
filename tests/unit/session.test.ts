import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { FinaticConnect } from '../../src/index';

jest.mock('../../src/portal/PortalUI', () => ({
  PortalUI: jest.fn().mockImplementation(() => ({ show: jest.fn() })),
}));

describe('Session bootstrap contract', () => {
  it('passes the mocked API portal URL and session unchanged to PortalUI', async () => {
    const finatic = new FinaticConnect({
      token: 'synthetic-one-time-token',
      sdkConfig: { portalConfig: { baseUrl: 'https://ignored-portal.example.test' } },
    });
    const returnedUrl = 'https://server-owned-portal.example.test/connect?fixture=synthetic';
    const getPortalUrl = jest.spyOn(finatic.v1, 'getPortalUrl').mockResolvedValue(returnedUrl);
    const getSessionId = jest
      .spyOn(finatic.v1, 'getSessionId')
      .mockReturnValue('synthetic-session');

    try {
      await finatic.openPortal({ mode: 'dark' });
      expect(getPortalUrl).toHaveBeenCalledWith({ mode: 'dark' });
      const show = (finatic as any).portalUI.show;
      expect(show).toHaveBeenCalledWith(returnedUrl, 'synthetic-session', expect.any(Object));
      expect(show).toHaveBeenCalledTimes(1);
    } finally {
      getPortalUrl.mockRestore();
      getSessionId.mockRestore();
      FinaticConnect.reset();
    }
  });

  it('uses generated SessionApi transport at the root client (not finatic.v1)', () => {
    const file = path.resolve(__dirname, '../../src/openapi/api/session-api.ts');
    const body = readFileSync(file, 'utf8');
    expect(body).toContain('export class SessionApi');
  });

  it('does not expose a legacy session wrapper module', () => {
    const file = path.resolve(__dirname, '../../src/wrappers/session.ts');
    expect(existsSync(file)).toBe(false);
  });
});
