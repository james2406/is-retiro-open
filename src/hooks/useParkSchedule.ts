import { useState, useEffect, useCallback } from "react";
import { resolveParkHours, type ParkHoursInfo } from "../utils/parkHours";

export interface PageTiming {
  requestReceivedAt: number;
  renderedAt: number;
  /** Browser time when the inline page data was parsed, before hydration. */
  parsedAt?: number;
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
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("pageshow", update);
    window.addEventListener("online", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("pageshow", update);
      window.removeEventListener("online", update);
    };
  }, [fixed, serverNow]);
  return hours;
}

export function useParkSchedule(initialHours: ParkHoursInfo, timing?: PageTiming, fixedHours?: boolean) {
  // Only the difference between device readings matters. Unlike a monotonic
  // clock on some platforms, the wall clock also advances during sleep.
  const [now] = useState<() => number>(() => {
    if (!timing) return Date.now;
    const loadedAt = timing.loadedAt ?? Date.now();
    return () => timing.renderedAt + (Date.now() - loadedAt);
  });
  const parkHours = useParkHours(initialHours, now, fixedHours);
  const { period } = parkHours;
  // A poll can run before React commits the schedule change at closing.
  const canCheck = useCallback(() => {
    const hours = fixedHours ? initialHours : resolveParkHours(new Date(now()));
    return period !== null && period === hours.period && !document.hidden && navigator.onLine;
  }, [fixedHours, initialHours, now, period]);
  const enabled = period !== null && (typeof document === "undefined" || !document.hidden);
  return { parkHours, period, now, enabled, canCheck };
}

export type ParkSchedule = ReturnType<typeof useParkSchedule>;
