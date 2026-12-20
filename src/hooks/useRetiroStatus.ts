import { useRef, useState, useEffect } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { RetiroStatus } from "../types";
import { fetchRetiroStatus } from "../utils/madridApi";

const POLL_INTERVAL = 60_000;

interface UseRetiroStatusResult {
  data: RetiroStatus | null;
  previous: RetiroStatus | null;
  lastChangedAt: string | null;
  lastCheckedAt: number | null;
  refetch: UseQueryResult<RetiroStatus, Error>["refetch"];
}

/** Fields that indicate a meaningful status change from Madrid. */
function statusFingerprint(d: RetiroStatus): string {
  return JSON.stringify([d.code, d.source_updated_at, d.incidents, d.observations, d.predicted_opening]);
}

/**
 * Custom hook to fetch and manage the status of El Retiro park.
 * Uses TanStack Query for caching, background updates, and offline support.
 *
 * Tracks `lastChangedAt` — the timestamp when we last detected a change in
 * the underlying Madrid data. Initialised from `builtAt` (builds only trigger
 * on data changes) and updated on client-side refetches when the data differs.
 */
export function useRetiroStatus(
  initialData: RetiroStatus | null = null,
  builtAt?: string,
): UseRetiroStatusResult {
  const [lastChangedAt, setLastChangedAt] = useState<string | null>(
    builtAt ?? initialData?.updated_at ?? null,
  );
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(
    initialData ? Date.parse(initialData.updated_at) : null,
  );
  const prevFingerprint = useRef<string | null>(
    initialData ? statusFingerprint(initialData) : null,
  );

  const { data, isError, refetch } = useQuery({
    queryKey: ['retiroStatus'],
    queryFn: () => fetchRetiroStatus(),
    retry: false,
    initialData: initialData || undefined,
    initialDataUpdatedAt: initialData?.updated_at ? new Date(initialData.updated_at).getTime() : undefined,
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

  // Detect data changes across refetches and update lastChangedAt + lastCheckedAt
  useEffect(() => {
    if (!data) return;
    setLastCheckedAt(Date.parse(data.updated_at));
    const fp = statusFingerprint(data);
    if (prevFingerprint.current === null) {
      // First fetch (no initial data) — seed fingerprint and ensure lastChangedAt is set
      prevFingerprint.current = fp;
      setLastChangedAt((current) => current ?? data.updated_at);
      return;
    }
    if (fp !== prevFingerprint.current) {
      setLastChangedAt(new Date().toISOString());
    }
    prevFingerprint.current = fp;
  }, [data]);

  const unavailable = disconnected || isError;
  return {
    data: unavailable ? null : data ?? null,
    previous: unavailable ? data ?? null : null,
    lastChangedAt,
    lastCheckedAt,
    refetch
  };
}
