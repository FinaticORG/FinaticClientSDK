type LoggerModule = typeof import('../../src/utils/logger');

function load(): LoggerModule {
  jest.resetModules();
  return require('../../src/utils/logger');
}

describe('logger', () => {
  const saved = { ...process.env };
  let spies: any;

  beforeEach(() => {
    delete process.env['FINATIC_LOG_LEVEL'];
    spies = {
      debug: jest.spyOn(console, 'debug').mockImplementation(() => {}),
      info: jest.spyOn(console, 'info').mockImplementation(() => {}),
      warn: jest.spyOn(console, 'warn').mockImplementation(() => {}),
      error: jest.spyOn(console, 'error').mockImplementation(() => {}),
    };
  });
  afterEach(() => {
    process.env = { ...saved };
    Object.values(spies).forEach((s: any) => s.mockRestore());
  });

  it('defaults to error-only', () => {
    const log = load().getLogger();
    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');
    expect(spies.debug).not.toHaveBeenCalled();
    expect(spies.info).not.toHaveBeenCalled();
    expect(spies.warn).not.toHaveBeenCalled();
    expect(spies.error).toHaveBeenCalledWith('[ERROR] e');
  });

  it('honours config.logLevel and FINATIC_LOG_LEVEL, config wins', () => {
    process.env['FINATIC_LOG_LEVEL'] = 'debug';
    const fromEnv = load().getLogger();
    fromEnv.debug('d', { a: 1 });
    expect(spies.debug).toHaveBeenCalledWith('[DEBUG] d', { a: 1 });

    spies.debug.mockClear();
    const fromCfg = load().getLogger({ logLevel: 'warn' } as any);
    fromCfg.info('i');
    fromCfg.warn('w');
    expect(spies.info).not.toHaveBeenCalled();
    expect(spies.warn).toHaveBeenCalledWith('[WARN] w');
  });

  it('ignores an invalid env level', () => {
    process.env['FINATIC_LOG_LEVEL'] = 'chatty';
    const log = load().getLogger();
    log.info('i');
    expect(spies.info).not.toHaveBeenCalled();
  });

  it('silent logs nothing', () => {
    const log = load().getLogger({ logLevel: 'silent' } as any);
    log.error('e');
    log.warn('w');
    expect(spies.error).not.toHaveBeenCalled();
    expect(spies.warn).not.toHaveBeenCalled();
  });

  it('returns the same instance after first creation', () => {
    const m = load();
    const first = m.getLogger({ logLevel: 'info' } as any);
    expect(m.getLogger({ logLevel: 'silent' } as any)).toBe(first);
  });

  it('structured mode emits pino-style JSON with error details', () => {
    const log = load().getLogger({ logLevel: 'debug', structuredLogging: true } as any);
    log.info('hello', { order_id: 'o1' });
    const info = JSON.parse(spies.info.mock.calls[0][0]);
    expect(info).toMatchObject({ level: 30, msg: 'hello', order_id: 'o1' });
    expect(typeof info.time).toBe('number');

    log.error('bad', new TypeError('nope'));
    expect(JSON.parse(spies.error.mock.calls[0][0]).err).toMatchObject({
      type: 'TypeError',
      message: 'nope',
    });
    log.error('obj', { code: 7 });
    expect(JSON.parse(spies.error.mock.calls[1][0]).err).toEqual({ code: 7 });
    log.error('str', 'plain');
    expect(JSON.parse(spies.error.mock.calls[2][0]).err).toEqual({ message: 'plain' });
  });
});
