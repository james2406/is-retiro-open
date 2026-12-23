import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import { onPageResume } from "./onPageResume";
import { resolveParkHours, type ParkHoursInfo } from "../utils/parkHours";

export interface PageTiming {
  renderedAt: number;
  /** Device wall time at page load, before external scripts run. */
  loadedAt?: number;
}

function useParkHours(initial: ParkHoursInfo, serverNow: () => number, fixed?: boolean) {
  const [hours, setHours] = useState(initial);
  useEffect(() => {
    if (fixed) return;
    // Hydrate with the server's schedule, then catch a boundary crossed in
    // transit. Align future checks to the minute, including after a tab sleeps.
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      const now = new Date(serverNow());
      setHours(resolveParkHours(now));
      timer = window.setTimeout(update, 60_000 - (now.getTime() % 60_000));
    }
    update();
    const unsubscribe = onPageResume(update);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [fixed, serverNow, hours.period]);

  // A response can settle before any delayed timers or wake events.
  const confirmPeriod = useCallback(() => {
    if (fixed) return true;
    const current = resolveParkHours(new Date(serverNow()));
    if (current.period === hours.period) return true;
    setHours(current);
    return false;
  }, [fixed, serverNow, hours.period]);
  return { parkHours: hours, confirmPeriod };
}

function subscribeToAvailability(update: () => void) {
  const unsubscribe = onPageResume(update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("offline", update);
    unsubscribe();
  };
}

function isAvailable() {
  return !document.hidden && navigator.onLine;
}

export function useParkSchedule(initialHours: ParkHoursInfo, timing?: PageTiming, fixedHours?: boolean) {
  // Only the difference between device readings matters. Unlike a monotonic
  // clock on some platforms, the wall clock also advances during sleep.
  const [now] = useState<() => number>(() => {
    if (!timing) return Date.now;
    const loadedAt = timing.loadedAt ?? Date.now();
    return () => timing.renderedAt + (Date.now() - loadedAt);
  });
  const { parkHours, confirmPeriod } = useParkHours(initialHours, now, fixedHours);
  const { period } = parkHours;
  // A poll can run before React commits the schedule change at closing.
  const canCheck = useCallback(() => {
    return period !== null && confirmPeriod() && isAvailable();
  }, [confirmPeriod, period]);
  // The tab may already be offline before the query client subscribes.
  const available = useSyncExternalStore(subscribeToAvailability, isAvailable, () => false);
  const enabled = period !== null && available;
  return { parkHours, period, now, enabled, canCheck, confirmPeriod };
}

export type ParkSchedule = ReturnType<typeof useParkSchedule>;
