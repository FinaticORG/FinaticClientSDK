import { FinaticConnect, getConfig, environmentPresets } from '../src/index';

describe('SDK environment configuration', () => {
  afterEach(() => {
    FinaticConnect.reset();
  });

  it('resolves named environment presets', () => {
    const config = getConfig({ environment: 'staging' });

    expect(config.environment).toBe('staging');
    expect(config.baseUrl).toBe('https://api-staging.finatic.dev');
    expect(config.portalConfig.baseUrl).toBeUndefined();
  });

  it('corrects only the staging API host and leaves other API hosts unchanged', () => {
    expect(environmentPresets).toEqual({
      production: { baseUrl: 'https://api.finatic.dev' },
      staging: { baseUrl: 'https://api-staging.finatic.dev' },
      development: { baseUrl: 'http://localhost:8000' },
      sandbox: { baseUrl: 'https://sandbox-api.finatic.dev' },
    });
  });

  it('constructs a staging client with the corrected API base', () => {
    const finatic = new FinaticConnect({
      token: 'synthetic-one-time-token',
      sdkConfig: { environment: 'staging', apiEnvironment: 'sandbox' },
    });

    expect(finatic.getConfig().baseUrl).toBe('https://api-staging.finatic.dev');
    expect((finatic as any).config.basePath).toBe('https://api-staging.finatic.dev');
    expect(finatic.getConfig().apiEnvironment).toBe('sandbox');
  });

  it('rebuilds production clients for staging while preserving headers and snapshots', () => {
    const finatic = new FinaticConnect({
      token: 'synthetic-one-time-token',
      sdkConfig: { environment: 'production', headers: { 'x-existing': 'kept' } },
    });
    const previousClient = finatic.orders;
    const previousConfig = finatic.getConfig();
    expect((finatic as any).config.basePath).toBe('https://api.finatic.dev');

    const updated = finatic.configure({ environment: 'staging', headers: { 'x-new': 'added' } });

    expect(updated.baseUrl).toBe('https://api-staging.finatic.dev');
    expect((finatic as any).config.basePath).toBe('https://api-staging.finatic.dev');
    expect(finatic.orders).not.toBe(previousClient);
    expect(updated.headers).toEqual({ 'x-existing': 'kept', 'x-new': 'added' });
    expect(updated.apiEnvironment).toBe(previousConfig.apiEnvironment);
    expect(previousConfig.baseUrl).toBe('https://api.finatic.dev');
    updated.headers['x-existing'] = 'mutated';
    updated.portalConfig.baseUrl = 'https://mutated.example.test';
    expect(finatic.getConfig().headers['x-existing']).toBe('kept');
    expect(finatic.getConfig().portalConfig.baseUrl).toBeUndefined();
  });

  it('honors explicit API overrides with staging at construction and reconfiguration', () => {
    const baseUrl = 'https://custom-api.example.test';
    expect(getConfig({ environment: 'staging', baseUrl }).baseUrl).toBe(baseUrl);
    const finatic = new FinaticConnect({
      token: 'synthetic-one-time-token',
      sdkConfig: { environment: 'staging', baseUrl },
    });
    expect((finatic as any).config.basePath).toBe(baseUrl);
    finatic.configure({ environment: 'production' });
    const updated = finatic.configure({ environment: 'staging', baseUrl });
    expect(updated.baseUrl).toBe(baseUrl);
    expect((finatic as any).config.basePath).toBe(baseUrl);
  });

  it('still accepts the deprecated portal URL without dropping other portal configuration', () => {
    const portalConfig = {
      baseUrl: 'https://legacy-portal.example.test',
      autoOpenOnError: false,
      iframeStyle: { height: '75vh' },
    };
    expect(getConfig({ environment: 'staging', portalConfig }).portalConfig).toEqual({
      ...portalConfig,
      iframeStyle: { border: 'none', width: '100%', height: '75vh' },
    });
    const finatic = new FinaticConnect({
      token: 'synthetic-one-time-token',
      sdkConfig: { environment: 'staging', portalConfig },
    });
    expect(finatic.getConfig().portalConfig.baseUrl).toBe(portalConfig.baseUrl);
    expect((finatic as any).config.basePath).toBe('https://api-staging.finatic.dev');
  });

  it('keeps explicit custom URLs when environment is custom', () => {
    const config = getConfig({
      environment: 'custom',
      baseUrl: 'https://api.example.test',
      portalConfig: { baseUrl: 'https://portal.example.test' },
    });

    expect(config.environment).toBe('custom');
    expect(config.baseUrl).toBe('https://api.example.test');
    expect(config.portalConfig.baseUrl).toBe('https://portal.example.test');
  });

  it('rebuilds clients when configuration changes at runtime', () => {
    const finatic = new FinaticConnect({
      token: 'one-time-token',
      sdkConfig: { environment: 'development' },
    });

    expect(finatic.getConfig().baseUrl).toBe('http://localhost:8000');

    const updated = finatic.configure({
      environment: 'sandbox',
      headers: { 'x-test': 'true' },
    });

    expect(updated.environment).toBe('sandbox');
    expect(updated.baseUrl).toBe('https://sandbox-api.finatic.dev');
    expect(updated.portalConfig.baseUrl).toBeUndefined();
    expect(updated.headers['x-test']).toBe('true');
    expect((finatic as any).config.basePath).toBe('https://sandbox-api.finatic.dev');
  });
});
