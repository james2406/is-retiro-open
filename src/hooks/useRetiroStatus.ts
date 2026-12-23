import { useEffect, useState } from "react";
import { onPageResume } from "./onPageResume";
import type { RetiroStatus } from "../types";
import { fetchRetiroStatus, REQUEST_TIMEOUT_MS, STATUS_MAX_AGE_MS, type ParkSimulation } from "../utils/madridApi";
import type { ParkSchedule } from "./useParkSchedule";

type CheckResult =
  | { kind: "verified"; reading: RetiroStatus }
  | { kind: "unavailable"; previous: RetiroStatus | null };

export type ParkStatus = CheckResult | { kind: "checking" } | { kind: "scheduled-closure" };

const MISSED_REFRESH_MS = STATUS_MAX_AGE_MS + REQUEST_TIMEOUT_MS;

export function useRetiroStatus(
  { canCheck, confirmPeriod, clock, period }: ParkSchedule,
  simulation?: ParkSimulation,
): ParkStatus {
  const [result, setResult] = useState<{ period: string; status: CheckResult } | null>(null);

  useEffect(() => {
    if (!period) {
      setResult(null);
      return;
    }
    const { now } = clock;
    let timer: number | undefined;
    let startedAt = 0;
    let offlineTick: number | undefined;
    let pending: AbortController | undefined;
    let last: CheckResult | undefined;

    const lastReading = () => last?.kind === "verified" ? last.reading : last?.previous ?? null;
    const publish = (status: CheckResult) => {
      last = status;
      setResult({ period, status });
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
      const missedRefresh = time - (offlineTick ?? startedAt) >= MISSED_REFRESH_MS;
      offlineTick = undefined;
      if (missedRefresh || (resuming && last?.kind !== "unavailable")) setResult(null);
      startedAt = time;
      // Measure the minute from dispatch, so a slow request or timeout
      // doesn't postpone the next check.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => check(), STATUS_MAX_AGE_MS);
      pending = new AbortController();
      const { signal } = pending;
      const next = await fetchRetiroStatus({ ...clock, signal, simulation }).catch(() => null);
      if (signal.aborted || !confirmPeriod()) return;
      pending = undefined;
      if (now() - startedAt >= STATUS_MAX_AGE_MS) {
        // The deadline fired on wake before the next poll could run.
        void check(true);
        return;
      }
      const previous = lastReading();
      if (!next || (previous && Date.parse(next.updated_at) < Date.parse(previous.updated_at))) {
        publish({ kind: "unavailable", previous });
      } else {
        publish({ kind: "verified", reading: next });
      }
    }

    // While offline, keep track of elapsed minutes without polling. A
    // suspended timer leaves a gap even if it fires just before reconnect.
    function trackOfflineTime() {
      const time = now();
      if (offlineTick !== undefined && time - offlineTick >= MISSED_REFRESH_MS) return;
      offlineTick = time;
      timer = window.setTimeout(trackOfflineTime, STATUS_MAX_AGE_MS);
    }

    function offline() {
      window.clearTimeout(timer);
      pending?.abort();
      pending = undefined;
      if (!confirmPeriod()) return;
      trackOfflineTime();
      publish({ kind: "unavailable", previous: lastReading() });
    }

    function resume(event?: Event) {
      if (event instanceof PageTransitionEvent && !event.persisted) return;
      // A cached response can age out before the next scheduled poll.
      if (pending || last?.kind !== "verified") return void check(true);
      const lastCheck = Math.min(startedAt, Date.parse(last.reading.updated_at));
      if (now() - lastCheck >= STATUS_MAX_AGE_MS) void check(true);
    }

    if (navigator.onLine) resume();
    else offline();
    window.addEventListener("offline", offline);
    const unsubscribe = onPageResume(resume);
    return () => {
      window.clearTimeout(timer);
      pending?.abort();
      window.removeEventListener("offline", offline);
      unsubscribe();
    };
  }, [canCheck, confirmPeriod, clock, period, simulation]);

  // A new period must never render the last period's answer, even before
  // React has cleaned up the previous effect.
  if (!period) return { kind: "scheduled-closure" };
  return result?.period === period ? result.status : { kind: "checking" };
}
