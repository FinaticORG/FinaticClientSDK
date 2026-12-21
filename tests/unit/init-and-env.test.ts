import { FinaticConnect } from '../../src/FinaticConnectCore';
import { V1Wrapper } from '../../src/wrappers/v1';
import { readFileSync } from 'fs';
import path from 'path';

describe('FinaticConnect.init with a different token or user (COV20-86)', () => {
  afterEach(() => {
    FinaticConnect.reset();
    jest.restoreAllMocks();
  });

  it('starts a new session when the token or user changes, reuses when identical', async () => {
    let n = 0;
    const start = jest
      .spyOn(V1Wrapper.prototype, 'startSession')
      .mockImplementation(async function (this: V1Wrapper) {
        n += 1;
        jest.spyOn(this, 'getSessionId').mockReturnValue(`sess-${n}`);
        return {} as never;
      });

    const first = await FinaticConnect.init('tok-a', 'user-1');
    expect(await FinaticConnect.init('tok-a', 'user-1')).toBe(first);
    expect(start).toHaveBeenCalledTimes(1);

    const second = await FinaticConnect.init('tok-b', 'user-1');
    expect(second).not.toBe(first);
    expect(start).toHaveBeenCalledTimes(2);

    const third = await FinaticConnect.init('tok-b', 'user-2');
    expect(third).not.toBe(second);
    expect(start).toHaveBeenCalledTimes(3);
  });
});

describe('config reads env without assuming process (COV20-88)', () => {
  it('has no bare process.env reads and no API key in the browser config', () => {
    const text = readFileSync(path.resolve(__dirname, '../../src/config.ts'), 'utf8');
    const unguarded = text
      .split('\n')
      .filter((l) => /process\.env/.test(l) && !/typeof process/.test(l));
    expect(unguarded).toEqual([]);
    expect(text).not.toContain('FINATIC_API_KEY');
  });

  it('imports and resolves defaults when process is undefined', () => {
    const realProcess = globalThis.process;
    jest.isolateModules(() => {
      (globalThis as any).process = undefined;
      try {
        const cfg = require('../../src/config');
        expect(cfg.defaultConfig.baseUrl).toBe('https://api.finatic.dev');
        expect(cfg.resolveApiEnvironmentDetailed(undefined).value).toBe('live');
      } finally {
        (globalThis as any).process = realProcess;
      }
    });
  });
});
