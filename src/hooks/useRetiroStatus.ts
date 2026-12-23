import type { PageTiming, ParkSchedule } from "./useParkSchedule";
import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { RetiroStatus } from "../types";
import { fetchRetiroStatus, STATUS_MAX_AGE_MS } from "../utils/madridApi";

const queryKey = ["retiroStatus"];

// Server timestamps at the browser's monotonic time origin.
function elapsedClock(earliest: number, latest: number) {
  // Some devices pause the monotonic timer during sleep. A wall clock jump
  // invalidates our upper bound but must never change park hours directly.
  const wallOrigin = Date.now() - performance.now();
  return {
    earliest: () => earliest + performance.now(),
    latest: () => {
      const elapsed = performance.now();
      return Date.now() - elapsed > wallOrigin + 1000 ? Infinity : latest + elapsed;
    },
  };
}

function serverTimeBounds(timing?: PageTiming) {
  if (!timing || typeof window === "undefined") return { earliest: Date.now, latest: Date.now };
  const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  const sent = navigation?.requestStart ?? 0;
  const received = navigation?.responseStart || (timing.parsedAt ?? performance.now());
  // The server received the request after it was sent and rendered the page
  // before it arrived. Use these bounds until the next verified reading.
  return elapsedClock(timing.renderedAt - received, timing.requestReceivedAt - sent);
}

export function useRetiroStatus(
  initialData: RetiroStatus | null,
  { enabled, canCheck, period }: ParkSchedule,
  timing?: PageTiming,
) {
  const [serverNow, setServerNow] = useState(() => serverTimeBounds(timing));
  const client = useQueryClient();
  const { data, dataUpdatedAt, isError, refetch } = useQuery({
    queryKey: [...queryKey, period],
    gcTime: 0,
    enabled,
    queryFn: ({ signal }) => !canCheck() ? null : fetchRetiroStatus({
      clock: {
        ...serverNow,
        advance(earliest, latest) {
          if (signal.aborted || !timing) return;
          const previousUpper = serverNow.latest();
          const previousLower = serverNow.earliest();
          if (earliest <= previousLower && Number.isFinite(previousUpper)) return;

          // Recover after sleep without letting an older cached reply rewind time.
          const elapsed = performance.now();
          const lower = Math.max(earliest, previousLower);
          const upper = Number.isFinite(previousUpper) && previousUpper >= lower
            ? Math.min(latest, previousUpper) : latest;
          setServerNow(elapsedClock(lower - elapsed, Math.max(lower, upper) - elapsed));
        },
      },
    }),
    retry: false,
    initialData: initialData ?? undefined,
    initialDataUpdatedAt: initialData
      ? Date.now() - (serverNow.latest() - Date.parse(initialData.updated_at))
      : undefined,
    staleTime: STATUS_MAX_AGE_MS,
    refetchInterval: STATUS_MAX_AGE_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Keep the earlier answer historical until a reconnect check settles, even
  // if the disconnection lasted less than a minute. Hydrate from SSR first.
  const [disconnected, setDisconnected] = useState(false);
  useEffect(() => {
    if (!period) return;
    const offline = () => {
      setDisconnected(true);
      // Discard any outstanding check, including an initial load with no data.
      // Otherwise reconnect can join that request and restore an old answer.
      void client.cancelQueries({ queryKey });
    };
    const online = async () => {
      await refetch({ cancelRefetch: false });
      setDisconnected(!navigator.onLine);
    };
    if (!navigator.onLine) offline();
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, [client, period, refetch]);

  // A CDN hit may already be nearly a minute old when the poll succeeds.
  // Check its original timestamp on tab switches and window focus.
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => {
      if (document.hidden || !navigator.onLine) return;
      const overdue = Date.now() - dataUpdatedAt >= STATUS_MAX_AGE_MS;
      if (isError || !data || overdue || serverNow.latest() - Date.parse(data.updated_at) >= STATUS_MAX_AGE_MS) {
        void refetch({ cancelRefetch: false });
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [data, dataUpdatedAt, enabled, isError, refetch, serverNow]);

  if (!period) return { data: null, previous: null };
  const unavailable = disconnected || isError;
  return {
    data: unavailable ? null : data ?? null,
    previous: unavailable ? data ?? null : null,
  };
}
