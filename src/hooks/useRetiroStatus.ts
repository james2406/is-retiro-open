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

function serverTimeBounds(timing?: PageTiming) {
  if (!timing || typeof window === "undefined") return { earliest: Date.now, latest: Date.now };
  const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  const sent = navigation?.requestStart ?? 0;
  const received = navigation?.responseStart || (timing.parsedAt ?? performance.now());
  // The server received the request after it was sent and rendered the page
  // before it arrived. Recheck on possible expiry, reject only on known expiry.
  return {
    latest: () => timing.requestReceivedAt + (performance.now() - sent),
    earliest: () => timing.renderedAt + (performance.now() - received),
  };
}

export function useRetiroStatus(initialData: RetiroStatus | null, timing?: PageTiming) {
  const [serverNow] = useState(() => serverTimeBounds(timing));
  const client = useQueryClient();
  const { data, dataUpdatedAt, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchRetiroStatus({ now: serverNow.earliest }),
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
    const onFocus = () => {
      if (document.hidden || !navigator.onLine) return;
      // Some platforms pause the monotonic clock while asleep.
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
  }, [data, dataUpdatedAt, isError, refetch, serverNow]);

  const unavailable = disconnected || isError;
  return {
    data: unavailable ? null : data ?? null,
    previous: unavailable ? data ?? null : null,
  };
}
