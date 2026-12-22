/**
 * The SDK must never write token or session material to the console.
 * Runs FinaticConnect.init() with the most verbose log level and captures
 * every console method, then asserts no captured output contains the
 * one-time token, session id, CSRF token or user id (or any 8+ char slice).
 */

const ONE_TIME_TOKEN = 'ott_9f8e7d6c5b4a39281706f5e4d3c2b1a0SECRETTOKEN';
const SESSION_ID = 'sess_1234567890abcdefSECRETSESSION';
const CSRF_TOKEN = 'csrf_abcdef0123456789SECRETCSRF';
const USER_ID = 'user_0011223344556677SECRETUSER';
const SECRETS = [ONE_TIME_TOKEN, SESSION_ID, CSRF_TOKEN, USER_ID];
const METHODS = ['log', 'debug', 'info', 'warn', 'error', 'trace'] as const;

function serialize(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ''}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function leakedSecrets(output: string): string[] {
  const leaks: string[] = [];
  for (const secret of SECRETS) {
    for (let i = 0; i + 8 <= secret.length; i += 1) {
      if (output.includes(secret.slice(i, i + 8))) {
        leaks.push(secret);
        break;
      }
    }
  }
  return leaks;
}

describe('FinaticConnect.init() logging', () => {
  let captured: string[];
  let spies: jest.SpyInstance[];

  beforeEach(() => {
    captured = [];
    spies = METHODS.map((method) =>
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        captured.push(args.map(serialize).join(' '));
      })
    );
  });

  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
    jest.restoreAllMocks();
  });

  function loadSdk(sessionIdReturned: string | undefined) {
    let mod: typeof import('../../src/index') | undefined;
    let core: typeof import('../../src/FinaticConnectCore') | undefined;
    jest.isolateModules(() => {
      mod = require('../../src/index');
      core = require('../../src/FinaticConnectCore');
    });
    jest.spyOn(core!.FinaticConnect.prototype, 'startSession').mockImplementation(async function (
      this: any,
      token: string,
      userId?: string
    ) {
      expect(token).toBe(ONE_TIME_TOKEN);
      if (sessionIdReturned) {
        this.setSessionContext(sessionIdReturned, 'company_synthetic', CSRF_TOKEN);
      }
      if (userId) this.setUserId(userId);
      return { session_id: sessionIdReturned ?? '', company_id: 'company_synthetic' };
    });
    return mod!.FinaticConnect;
  }

  it('logs no token, session, CSRF or user material on success (debug level)', async () => {
    const FinaticConnect = loadSdk(SESSION_ID);
    const finatic = await FinaticConnect.init(ONE_TIME_TOKEN, USER_ID, { logLevel: 'debug' });
    expect(finatic.getSessionId()).toBe(SESSION_ID);
    // Sanity: debug logging is actually on, so the assertion below is meaningful.
    expect(captured.length).toBeGreaterThan(0);
    expect(leakedSecrets(captured.join('\n'))).toEqual([]);
    FinaticConnect.reset();
  });

  it('logs no token material when session start fails (debug level)', async () => {
    const FinaticConnect = loadSdk(undefined);
    await expect(
      FinaticConnect.init(ONE_TIME_TOKEN, USER_ID, { logLevel: 'debug' })
    ).rejects.toThrow();
    expect(captured.length).toBeGreaterThan(0);
    expect(leakedSecrets(captured.join('\n'))).toEqual([]);
    FinaticConnect.reset();
  });

  it('writes nothing to the console at the default log level', async () => {
    const FinaticConnect = loadSdk(SESSION_ID);
    await FinaticConnect.init(ONE_TIME_TOKEN, USER_ID);
    expect(captured).toEqual([]);
    FinaticConnect.reset();
  });
});
