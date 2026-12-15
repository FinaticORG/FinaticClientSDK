import { getConfig, resolveApiEnvironment } from '../../src/config';
import { FinaticConnect } from '../../src';

describe('API environment inference from the key prefix', () => {
  const saved = process.env['FINATIC_API_ENVIRONMENT'];
  beforeEach(() => {
    delete process.env['FINATIC_API_ENVIRONMENT'];
  });
  afterAll(() => {
    if (saved === undefined) delete process.env['FINATIC_API_ENVIRONMENT'];
    else process.env['FINATIC_API_ENVIRONMENT'] = saved;
  });

  it('infers sandbox from a fntc_sandbox_ key and live otherwise', () => {
    expect(resolveApiEnvironment('fntc_sandbox_abc')).toBe('sandbox');
    expect(resolveApiEnvironment('fntc_live_abc')).toBe('live');
    expect(resolveApiEnvironment(undefined)).toBe('live');
    expect(resolveApiEnvironment(undefined, undefined, 'sandbox')).toBe('sandbox');
  });

  it('lets an explicit apiEnvironment or FINATIC_API_ENVIRONMENT override the prefix', () => {
    expect(resolveApiEnvironment('fntc_sandbox_abc', 'live')).toBe('live');
    expect(resolveApiEnvironment('fntc_live_abc', 'sandbox')).toBe('sandbox');
    process.env['FINATIC_API_ENVIRONMENT'] = 'live';
    expect(resolveApiEnvironment('fntc_sandbox_abc')).toBe('live');
  });

  it('applies the inferred environment in getConfig and configure()', () => {
    expect(getConfig({ apiKey: 'fntc_sandbox_abc' }).apiEnvironment).toBe('sandbox');
    expect(getConfig({ apiKey: 'fntc_sandbox_abc', apiEnvironment: 'live' }).apiEnvironment).toBe(
      'live'
    );
    const connect = new FinaticConnect({ token: 't' } as never);
    expect(connect.configure({ apiKey: 'fntc_sandbox_abc' }).apiEnvironment).toBe('sandbox');
    expect(
      connect.configure({ apiKey: 'fntc_sandbox_abc', apiEnvironment: 'live' }).apiEnvironment
    ).toBe('live');
  });
});
