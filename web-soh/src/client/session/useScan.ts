/**
 * React binding for a ScanSession plus the browser-side session hygiene:
 * screen wake lock, focus/visibility tracking and a leave-page warning.
 * Background tabs are throttled and can drop the Bluetooth link, so the user
 * is told to keep the page in front, and warned when it loses focus.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProfileId } from '../../shared/profiles';
import type { Locale } from '../../shared/report';
import { reportEvent, submitCanDebug } from '../api';
import type { Transport } from '../obd/transport/types';
import { ScanSession, type SessionState } from './scanSession';

export function useScan() {
  const [state, setState] = useState<SessionState | null>(null);
  const [focusLost, setFocusLost] = useState(false);
  const sessionRef = useRef<ScanSession | null>(null);
  const focusLossCount = useRef(0);
  const isAway = useRef(false);
  const running = state?.phase === 'running';

  const start = useCallback(
    (transport: Transport, options: { locale: Locale; profile: ProfileId | 'auto'; userCapacityKwh?: number; debugCan?: boolean }) => {
      const session = new ScanSession(transport, options);
      sessionRef.current = session;
      setFocusLost(false);
      focusLossCount.current = 0;
      isAway.current = false;
      const startedAt = Date.now();
      const base = { transport: transport.kind, adapter: transport.name.slice(0, 80), profile: options.profile };
      reportEvent({ type: 'scan.started', data: base });
      let reported = false;
      session.subscribe((next) => {
        setState(next);
        if (reported || next.phase === 'running') return;
        reported = true;
        const vehicle = next.report.vehicle;
        reportEvent({
          type: next.phase === 'done' ? 'scan.completed' : next.phase === 'stopped' ? 'scan.stopped' : 'scan.failed',
          message: next.phase === 'error' ? next.error : undefined,
          data: {
            ...base,
            profile: next.report.meta.profileId,
            make: vehicle.make,
            model: vehicle.model,
            durationMs: Math.min(Date.now() - startedAt, 3_600_000),
            focusLost: focusLossCount.current,
            steps: next.steps.length,
          },
        });
        if (options.debugCan && transport.kind !== 'simulator') {
          submitCanDebug({
            phase: next.phase,
            profileId: next.report.meta.profileId ?? (options.profile === 'auto' ? null : options.profile),
            make: vehicle.make ?? null,
            model: vehicle.model ?? null,
            year: vehicle.year ?? null,
            transport: transport.kind,
            adapterName: next.report.meta.adapter.name ?? transport.name.slice(0, 120),
            adapterFirmware: next.report.meta.adapter.firmware ?? null,
            protocol: next.report.meta.protocol ?? null,
            errorMessage: next.error ?? null,
            entries: session.getCanTrace(),
          });
        }
      });
      void session.run();
    },
    [],
  );

  const stop = useCallback(() => sessionRef.current?.stop(), []);
  const reset = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setState(null);
  }, []);

  // Keep the screen on while scanning; re-acquire after the tab becomes visible.
  useEffect(() => {
    if (!running || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        lock = await navigator.wakeLock.request('screen');
        if (cancelled) void lock.release();
      } catch {
        // Denied (e.g. battery saver) — the focus notice still applies.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [running]);

  // Track focus / visibility and warn before leaving mid-scan.
  useEffect(() => {
    if (!running) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden' || !document.hasFocus()) {
        if (!isAway.current) focusLossCount.current += 1;
        isAway.current = true;
        setFocusLost(true);
      }
    };
    const onShow = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) {
        isAway.current = false;
        setFocusLost(false);
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', onHide);
    window.addEventListener('focus', onShow);
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('blur', onHide);
      window.removeEventListener('focus', onShow);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [running]);

  return { state, start, stop, reset, focusLost };
}
