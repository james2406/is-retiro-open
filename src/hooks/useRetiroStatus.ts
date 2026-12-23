import { useEffect, useState } from "react";
import type { RetiroStatus } from "../types";
import { fetchRetiroStatus, REQUEST_TIMEOUT_MS, STATUS_MAX_AGE_MS, type ParkSimulation } from "../utils/madridApi";
import type { ParkSchedule } from "./useParkSchedule";

interface Result {
  period: string;
  reading: RetiroStatus | null;
  unavailable: boolean;
}

export function useRetiroStatus(
  { canCheck, now, period }: ParkSchedule,
  simulation?: ParkSimulation,
) {
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!period) {
      setResult(null);
      return;
    }
    let timer: number | undefined;
    let startedAt = 0;
    let pending: AbortController | undefined;
    let reading: RetiroStatus | null = null;
    let unavailable = false;

    const publish = (failed: boolean) => {
      unavailable = failed;
      setResult({ period, reading, unavailable });
    };

    async function check(resuming = false) {
      if (!canCheck()) return;
      const time = now();
      const elapsed = time - startedAt;
      if (pending) {
        // Device sleep can suspend both the fetch and its deadline.
        if (elapsed < REQUEST_TIMEOUT_MS) return;
        pending.abort();
      }
      // After a missed refresh window the old answer is only useful as
      // history if verification fails. Keep it off screen while checking.
      const missedRefresh = timer !== undefined && elapsed >= STATUS_MAX_AGE_MS + REQUEST_TIMEOUT_MS;
      if (missedRefresh || (resuming && !unavailable)) setResult(null);
      startedAt = time;
      // Measure the minute from dispatch, so a slow request or timeout
      // doesn't postpone the next check.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => check(), STATUS_MAX_AGE_MS);
      pending = new AbortController();
      const { signal } = pending;
      const next = await fetchRetiroStatus({ now, signal, simulation }).catch(() => null);
      if (signal.aborted) return;
      pending = undefined;
      if (now() - startedAt >= STATUS_MAX_AGE_MS) {
        // The deadline fired on wake before the next poll could run.
        void check(true);
        return;
      }
      if (next) reading = next;
      publish(!next);
    }

    function offline() {
      window.clearTimeout(timer);
      timer = undefined;
      pending?.abort();
      pending = undefined;
      publish(true);
    }

    function resume(event?: Event) {
      if (event instanceof PageTransitionEvent && !event.persisted) return;
      // A cached response can age out before the next scheduled poll.
      const lastCheck = reading && Math.min(startedAt, Date.parse(reading.updated_at));
      if (pending || unavailable || !lastCheck || now() - lastCheck >= STATUS_MAX_AGE_MS) void check(true);
    }

    if (navigator.onLine) resume();
    else offline();
    window.addEventListener("offline", offline);
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearTimeout(timer);
      pending?.abort();
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [canCheck, now, period, simulation]);

  // A new period must never render the last period's answer, even before
  // React has cleaned up the previous effect.
  const current = result?.period === period ? result : null;
  return {
    checking: !!period && !current,
    data: current && !current.unavailable ? current.reading : null,
    previous: current?.unavailable ? current.reading : null,
  };
}
