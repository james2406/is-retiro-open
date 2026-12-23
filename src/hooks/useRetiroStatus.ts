import type { ParkSchedule } from "./useParkSchedule";
import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchRetiroStatus, STATUS_MAX_AGE_MS, type ParkSimulation } from "../utils/madridApi";

const queryKey = ["retiroStatus"];

export function useRetiroStatus(
  { enabled, canCheck, now, period }: ParkSchedule,
  simulation?: ParkSimulation,
) {
  const client = useQueryClient();
  const { data, dataUpdatedAt, isError, refetch } = useQuery({
    // Changing the Madrid date also discards history if we slept through closing.
    queryKey: [...queryKey, period],
    gcTime: 0,
    enabled,
    queryFn: ({ signal }) => canCheck() ? fetchRetiroStatus({ now, signal, simulation }) : null,
    retry: false,
    staleTime: STATUS_MAX_AGE_MS,
    refetchInterval: STATUS_MAX_AGE_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Keep the earlier answer historical until a reconnect check settles, even
  // if the disconnection lasted less than a minute. Hydrate from SSR first.
  const [disconnected, setDisconnected] = useState(false);
  useEffect(() => {
    if (!period) {
      setDisconnected(false);
      return;
    }
    const offline = () => {
      setDisconnected(true);
      // Discard any outstanding check, including an initial load with no data.
      // Otherwise reconnect can join that request and restore an old answer.
      void client.cancelQueries({ queryKey });
    };
    const online = async () => {
      if (canCheck()) await refetch({ cancelRefetch: false });
      setDisconnected(!navigator.onLine);
    };
    if (!navigator.onLine) offline();
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, [canCheck, client, period, refetch]);

  // A CDN hit may already be nearly a minute old when the poll succeeds.
  // Check its original timestamp on tab switches and window focus.
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => {
      if (!canCheck()) return;
      const overdue = Date.now() - dataUpdatedAt >= STATUS_MAX_AGE_MS;
      if (isError || !data || overdue || now() - Date.parse(data.updated_at) >= STATUS_MAX_AGE_MS) {
        void refetch({ cancelRefetch: false });
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [canCheck, data, dataUpdatedAt, enabled, isError, now, refetch]);

  if (!period) return { checking: false, data: null, previous: null };
  const unavailable = disconnected || isError;
  return {
    checking: !unavailable && !data,
    data: unavailable ? null : data ?? null,
    previous: unavailable ? data ?? null : null,
  };
}
