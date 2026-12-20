import { useEffect, useRef } from 'react';

interface SmartPollingOptions {
  /** Interval in milliseconds while the tab is visible. */
  intervalMs: number;
  /** Whether polling is enabled (defaults to true). */
  enabled?: boolean;
  /** Minimum elapsed time before triggering an immediate refresh when returning to the tab. */
  minResumeGapMs?: number;
}

/**
 * Visibility-aware polling hook:
 * - Pauses automatically while `document.hidden === true` (zero wasted requests in background tabs).
 * - Prevents overlapping async requests (`inFlightRef`).
 * - Refreshes once when the user switches back to the tab if enough time has elapsed.
 */
export function useSmartPolling(
  callback: () => void | Promise<unknown>,
  { intervalMs, enabled = true, minResumeGapMs = 5000 }: SmartPollingOptions
) {
  const callbackRef = useRef(callback);
  const inFlightRef = useRef(false);
  const lastRunRef = useRef<number>(Date.now());

  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;

    const runSafe = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      lastRunRef.current = Date.now();
      try {
        await callbackRef.current();
      } finally {
        inFlightRef.current = false;
      }
    };

    const timer = window.setInterval(runSafe, intervalMs);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastRunRef.current >= minResumeGapMs) {
          void runSafe();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [intervalMs, enabled, minResumeGapMs]);
}
