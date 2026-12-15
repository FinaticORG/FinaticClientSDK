/**
 * React hook for Finatic realtime events (`@finatic/client/react`).
 * Needs `react` >= 17; works in React Native.
 *
 * Beta: realtime is rolling out and may not be enabled on every environment
 * yet.
 */

import { useEffect, useRef, useState } from 'react';

import type {
  RealtimeClient,
  RealtimeHandler,
  RealtimeResumeGap,
  RealtimeStatus,
  RealtimeSubscribeOptions,
} from '../realtime';

/** A `FinaticConnect` instance (anything with `realtime()`). */
export interface RealtimeSource {
  realtime(): RealtimeClient;
}

/** Filters for `useFinaticRealtime`, plus the resume-gap callback. */
export interface UseFinaticRealtimeOptions extends RealtimeSubscribeOptions {
  /** Missed events could not be replayed: reload state through the REST API. */
  onResumeGap?: (gap: RealtimeResumeGap) => void;
}

/**
 * Subscribes while the component is mounted and unsubscribes on unmount.
 * Pass `null` until the session is ready. The subscription only restarts when
 * `finatic` or the `events`/`accounts` filters change; `handler` and
 * `onResumeGap` may change on every render without resubscribing.
 */
export function useFinaticRealtime(
  finatic: RealtimeSource | null | undefined,
  options: UseFinaticRealtimeOptions,
  handler: RealtimeHandler
): { status: RealtimeStatus } {
  const latest = useRef({ options, handler });
  latest.current = { options, handler };
  const [status, setStatus] = useState<RealtimeStatus>('idle');
  const filterKey = JSON.stringify([options.events, options.accounts]);

  useEffect(() => {
    if (!finatic) {
      return undefined;
    }
    const client = finatic.realtime();
    setStatus(client.getStatus());
    const offStatus = client.onStatusChange((next) => setStatus(next));
    const offGap = client.onResumeGap((gap) => latest.current.options.onResumeGap?.(gap));
    const { events, accounts } = latest.current.options;
    const subscription = client.subscribe(
      { ...(events && { events }), ...(accounts && { accounts }) },
      (message) => latest.current.handler(message)
    );
    return () => {
      subscription.unsubscribe();
      offStatus();
      offGap();
    };
  }, [finatic, filterKey]);

  return { status };
}
