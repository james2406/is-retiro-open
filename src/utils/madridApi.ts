import type { RetiroStatus } from "../types.js";

interface StatusRequest {
  /** Server rendering supplies a trusted site origin and optional preview credentials. */
  origin?: string;
  headers?: HeadersInit;
  search?: string;
}

function isReading(value: unknown): value is RetiroStatus {
  if (!value || typeof value !== "object") return false;
  const reading = value as Partial<RetiroStatus>;
  const { code, updated_at, reopening_guidance } = reading;
  if (typeof code !== "number" || !Number.isInteger(code) || code < 1 || code > 6) return false;
  return reading.status === (code >= 5 ? "closed" : code === 4 ? "restricted" : "open") &&
    typeof reading.message === "string" &&
    typeof updated_at === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(updated_at) &&
    Number.isFinite(Date.parse(updated_at)) &&
    (reopening_guidance === undefined || reopening_guidance === 1 || reopening_guidance === 2) &&
    [reading.incidents, reading.observations, reading.source_updated_at]
      .every(field => field === null || typeof field === "string");
}

function simulationQuery(search?: string) {
  if (search === undefined && typeof window !== "undefined" &&
      (import.meta.env?.DEV || import.meta.env?.VITE_VERCEL_ENV === "preview")) {
    search = window.location.search;
  }
  const params = new URLSearchParams(search);
  const query = new URLSearchParams();
  const mock = params.get("mock");
  if (mock === "true" || mock === "unavailable") query.set("mock", mock);
  const code = params.get("code");
  if (code !== null) query.set("code", code);
  return query.size ? `?${query}` : "";
}

/** Polls and server rendering use the same path, independent of language and page query. */
export async function fetchRetiroStatus({
  origin, headers, search,
}: StatusRequest = {}): Promise<RetiroStatus> {
  const path = "/api/status" + simulationQuery(search);
  const url = origin ? new URL(path, origin).href : path;
  const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Status check failed: HTTP ${response.status}`);
  const data: unknown = await response.json();
  if (!isReading(data)) throw new Error("Invalid park status response");
  return data;
}
