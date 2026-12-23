import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import { onPageResume } from "./onPageResume";
import { resolveParkHours, type ParkHoursInfo } from "../utils/parkHours";

export interface PageTiming {
  renderedAt: number;
  /** Device wall time at page load, before external scripts run. */
  loadedAt?: number;
  /** Time since navigation when the same inline script ran. */
  parsedAt?: number;
}

function pageClock(timing?: PageTiming) {
  if (!timing || timing.loadedAt === undefined || timing.parsedAt === undefined) {
    return { now: Date.now, uncertainty: 0 };
  }
  const { renderedAt, loadedAt, parsedAt } = timing;
  const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  // Rendering happened after the browser sent the request and before
  // it received the first byte. Parsing delays count in both bounds.
  const sent = navigation?.requestStart ?? 0;
  const received = navigation?.responseStart || parsedAt;
  const earliest = renderedAt + Math.max(0, Math.floor(parsedAt - received));
  const latest = renderedAt + Math.max(0, Math.ceil(parsedAt - sent));
  return {
    // Wall time advances during sleep, regardless of the device's time zone or offset.
    now: () => earliest + (Date.now() - loadedAt),
    uncertainty: latest - earliest,
  };
}

function scheduleAt(earliest: number, uncertainty: number) {
  const hours = resolveParkHours(new Date(earliest));
  // Wait for the earliest estimate to reach opening. Stop as soon as the
  // latest estimate could be outside this checking period.
  if (!hours.period) return { hours, time: earliest };
  const latest = earliest + uncertainty;
  const end = resolveParkHours(new Date(latest));
  if (end.period !== hours.period) {
    return { hours: { ...end, state: "closed_for_night" as const, period: null }, time: earliest };
  }
  return { hours: end, time: latest };
}

function useParkHours(initial: ParkHoursInfo, clock: ReturnType<typeof pageClock>, fixed?: boolean) {
  const [hours, setHours] = useState(initial);
  useEffect(() => {
    if (fixed) return;
    // Hydrate with the server's schedule, then catch a boundary crossed in
    // transit. Align future checks to the minute, including after a tab sleeps.
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      const { hours, time } = scheduleAt(clock.now(), clock.uncertainty);
      setHours(hours);
      timer = window.setTimeout(update, 60_000 - (time % 60_000));
    }
    update();
    const unsubscribe = onPageResume(update);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [fixed, clock, hours.period]);

  // A response can settle before any delayed timers or wake events.
  const confirmPeriod = useCallback(() => {
    if (fixed) return true;
    const { hours: current } = scheduleAt(clock.now(), clock.uncertainty);
    if (current.period === hours.period) return true;
    setHours(current);
    return false;
  }, [fixed, clock, hours.period]);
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
  const [clock] = useState(() => pageClock(timing));
  const { parkHours, confirmPeriod } = useParkHours(initialHours, clock, fixedHours);
  const { period } = parkHours;
  // A poll can run before React commits the schedule change at closing.
  const canCheck = useCallback(() => {
    return period !== null && confirmPeriod() && isAvailable();
  }, [confirmPeriod, period]);
  // The tab may already be offline before the query client subscribes.
  const available = useSyncExternalStore(subscribeToAvailability, isAvailable, () => false);
  const enabled = period !== null && available;
  return { parkHours, period, now: clock.now, enabled, canCheck, confirmPeriod };
}

export type ParkSchedule = ReturnType<typeof useParkSchedule>;
