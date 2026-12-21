import { EventEmitter } from '../../src/utils/events';

describe('EventEmitter', () => {
  it('delivers args to every listener and counts them', () => {
    const e = new EventEmitter();
    const a = jest.fn();
    const b = jest.fn();
    e.on('x', a);
    e.on('x', b);
    e.emit('x', 1, 'two');
    expect(a).toHaveBeenCalledWith(1, 'two');
    expect(b).toHaveBeenCalledWith(1, 'two');
    expect(e.listenerCount('x')).toBe(2);
    expect(e.listeners('x')).toEqual([a, b]);
  });

  it('does not register the same callback twice', () => {
    const e = new EventEmitter();
    const a = jest.fn();
    e.on('x', a);
    e.on('x', a);
    e.emit('x');
    expect(a).toHaveBeenCalledTimes(1);
  });

  it('off removes only the given listener and tolerates unknown events', () => {
    const e = new EventEmitter();
    const a = jest.fn();
    const b = jest.fn();
    e.on('x', a);
    e.on('x', b);
    e.off('x', a);
    e.off('nope', a);
    e.emit('x');
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('once fires a single time', () => {
    const e = new EventEmitter();
    const a = jest.fn();
    e.once('x', a);
    e.emit('x', 'v');
    e.emit('x', 'v');
    expect(a).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledWith('v');
    expect(e.listenerCount('x')).toBe(0);
  });

  it('a throwing handler is logged and does not stop other handlers', () => {
    const e = new EventEmitter();
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const good = jest.fn();
    e.on('x', () => {
      throw new Error('boom');
    });
    e.on('x', good);
    expect(() => e.emit('x')).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('emit with no listeners is a no-op', () => {
    expect(() => new EventEmitter().emit('none')).not.toThrow();
  });

  it('removeAllListeners clears one event or all', () => {
    const e = new EventEmitter();
    e.on('x', jest.fn());
    e.on('y', jest.fn());
    e.removeAllListeners('x');
    expect(e.listenerCount('x')).toBe(0);
    expect(e.listenerCount('y')).toBe(1);
    e.removeAllListeners();
    expect(e.listenerCount('y')).toBe(0);
    expect(e.listeners('y')).toEqual([]);
  });
});
