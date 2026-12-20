import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { RetiroStatus } from "../types";
import { fetchRetiroStatus, STATUS_MAX_AGE_MS } from "../utils/madridApi";

const queryKey = ["retiroStatus"];

export interface PageTiming {
  requestReceivedAt: number;
  renderedAt: number;
  /** Browser time when the inline page data was parsed, before hydration. */
  parsedAt?: number;
}

// Server timestamps at the browser's monotonic time origin.
function elapsedClock(earliest: number, latest: number) {
  return {
    earliest: () => earliest + performance.now(),
    latest: () => latest + performance.now(),
  };
}

function serverTimeBounds(timing?: PageTiming) {
  if (!timing || typeof window === "undefined") return { earliest: Date.now, latest: Date.now };
  const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  const sent = navigation?.requestStart ?? 0;
  const received = navigation?.responseStart || (timing.parsedAt ?? performance.now());
  // The server received the request after it was sent and rendered the page
  // before it arrived. Recheck on possible expiry, reject only on known expiry.
  return elapsedClock(timing.renderedAt - received, timing.requestReceivedAt - sent);
}

export function useRetiroStatus(initialData: RetiroStatus | null, timing?: PageTiming) {
  const [serverNow, setServerNow] = useState(() => serverTimeBounds(timing));
  const client = useQueryClient();
  const { data, dataUpdatedAt, isError, refetch } = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchRetiroStatus({
      now: serverNow.earliest,
      latest: serverNow.latest,
      onServerTime(time) {
        // A successful check can recover time lost while the device slept.
        // A cached response must never move the schedule backwards.
        if (signal.aborted || !timing || time <= serverNow.earliest()) return;
        const origin = time - performance.now();
        setServerNow(elapsedClock(origin, Math.max(origin, serverNow.latest() - performance.now())));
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
  }, [client, refetch]);

  // A CDN hit may already be nearly a minute old when the poll succeeds.
  // Check its original timestamp on tab switches and window focus.
  useEffect(() => {
    const wallOrigin = Date.now() - performance.now();
    const onFocus = () => {
      if (document.hidden || !navigator.onLine) return;
      // Even a short sleep can cross closing time. A wall clock jump is
      // grounds to check the server, never to change the schedule directly.
      const paused = Date.now() - performance.now() > wallOrigin + 1000;
      const overdue = Date.now() - dataUpdatedAt >= STATUS_MAX_AGE_MS;
      if (isError || !data || paused || overdue || serverNow.latest() - Date.parse(data.updated_at) >= STATUS_MAX_AGE_MS) {
        void refetch({ cancelRefetch: false });
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [data, dataUpdatedAt, isError, refetch, serverNow]);

  const unavailable = disconnected || isError;
  return {
    now: serverNow.earliest,
    data: unavailable ? null : data ?? null,
    previous: unavailable ? data ?? null : null,
  };
}
