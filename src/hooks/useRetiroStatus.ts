import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { RetiroStatus } from "../types";
import { fetchRetiroStatus } from "../utils/madridApi";

const POLL_INTERVAL = 60_000;

export function useRetiroStatus(initialData: RetiroStatus | null) {
  const { data, isError, refetch } = useQuery({
    queryKey: ["retiroStatus"],
    queryFn: () => fetchRetiroStatus(),
    retry: false,
    initialData: initialData ?? undefined,
    initialDataUpdatedAt: initialData ? Date.parse(initialData.updated_at) : undefined,
    staleTime: POLL_INTERVAL,
    refetchInterval: POLL_INTERVAL,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Keep the earlier answer historical until a reconnect check settles, even
  // if the disconnection lasted less than a minute. Hydrate from SSR first.
  const [disconnected, setDisconnected] = useState(false);
  useEffect(() => {
    const offline = () => setDisconnected(true);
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
  }, [refetch]);

  // A CDN hit may already be nearly a minute old when the poll succeeds.
  // Check its original timestamp on tab switches and window focus.
  useEffect(() => {
    const onFocus = () => {
      if (document.hidden || !navigator.onLine) return;
      if (isError || !data || Date.now() - Date.parse(data.updated_at) >= POLL_INTERVAL) {
        void refetch({ cancelRefetch: false });
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [data, isError, refetch]);

  const unavailable = disconnected || isError;
  return {
    data: unavailable ? null : data ?? null,
    previous: unavailable ? data ?? null : null,
  };
}
