import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { useFinaticRealtime, type UseFinaticRealtimeOptions } from '../../src/react';
import type { RealtimeHandler, RealtimeStatus } from '../../src/realtime';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function fakeSource() {
  const statusListeners = new Set<(s: RealtimeStatus) => void>();
  const unsubscribe = jest.fn();
  const client = {
    getStatus: jest.fn(() => 'idle' as RealtimeStatus),
    onStatusChange: jest.fn((l: (s: RealtimeStatus) => void) => {
      statusListeners.add(l);
      return () => statusListeners.delete(l);
    }),
    onResumeGap: jest.fn(() => jest.fn()),
    subscribe: jest.fn((_options: unknown, _handler: RealtimeHandler) => ({
      id: 's1',
      unsubscribe,
    })),
  };
  return {
    source: { realtime: () => client as any },
    client,
    unsubscribe,
    setStatus: (s: RealtimeStatus) => statusListeners.forEach((l) => l(s)),
    statusListeners,
  };
}

function mount(source: any, options: UseFinaticRealtimeOptions, handler: RealtimeHandler) {
  let status: RealtimeStatus = 'idle';
  const Probe = (props: {
    source: any;
    options: UseFinaticRealtimeOptions;
    handler: RealtimeHandler;
  }) => {
    status = useFinaticRealtime(props.source, props.options, props.handler).status;
    return null;
  };
  let renderer!: ReturnType<typeof create>;
  const element = (s: any, o: UseFinaticRealtimeOptions, h: RealtimeHandler) =>
    createElement(Probe, { source: s, options: o, handler: h });
  act(() => {
    renderer = create(element(source, options, handler));
  });
  return {
    rerender: (o: UseFinaticRealtimeOptions, h: RealtimeHandler, s: any = source) =>
      act(() => renderer.update(element(s, o, h))),
    unmount: () => act(() => renderer.unmount()),
    status: () => status,
  };
}

describe('useFinaticRealtime', () => {
  it('subscribes on mount, forwards messages, and cleans up on unmount', () => {
    const { source, client, unsubscribe, statusListeners } = fakeSource();
    const handler = jest.fn();
    const view = mount(source, { events: ['order.filled'], accounts: ['a1'] }, handler);

    expect(client.subscribe).toHaveBeenCalledTimes(1);
    expect(client.subscribe.mock.calls[0]![0]).toEqual({
      events: ['order.filled'],
      accounts: ['a1'],
    });
    const message = { sequence: 1, subscriptionId: 's1', event: {} as any };
    client.subscribe.mock.calls[0]![1](message);
    expect(handler).toHaveBeenCalledWith(message);

    view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(statusListeners.size).toBe(0);
  });

  it('stays subscribed across re-renders with a new handler or equal filters', () => {
    const { source, client, unsubscribe } = fakeSource();
    const first = jest.fn();
    const second = jest.fn();
    const view = mount(source, { events: ['order.filled'] }, first);

    view.rerender({ events: ['order.filled'] }, second);
    expect(client.subscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();

    client.subscribe.mock.calls[0]![1]({ sequence: 2, subscriptionId: 's1', event: {} as any });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('resubscribes when the filters change', () => {
    const { source, client, unsubscribe } = fakeSource();
    const view = mount(source, { events: ['order.filled'] }, jest.fn());
    view.rerender({ events: ['order.cancelled'] }, jest.fn());
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(client.subscribe).toHaveBeenCalledTimes(2);
    expect(client.subscribe.mock.calls[1]![0]).toEqual({ events: ['order.cancelled'] });
  });

  it('exposes the connection status and the resume-gap callback', () => {
    const { source, client, setStatus } = fakeSource();
    const onResumeGap = jest.fn();
    const view = mount(source, { onResumeGap }, jest.fn());
    expect(view.status()).toBe('idle');
    act(() => setStatus('open'));
    expect(view.status()).toBe('open');

    const gap = {
      action: 'refresh_via_rest',
      fromSequence: 1,
      earliestSequence: 2,
      latestSequence: 3,
    };
    (client.onResumeGap.mock.calls[0] as any)[0](gap);
    expect(onResumeGap).toHaveBeenCalledWith(gap);
  });

  it('does nothing until a client is available', () => {
    const view = mount(null, {}, jest.fn());
    expect(view.status()).toBe('idle');
    view.unmount();
  });
});
