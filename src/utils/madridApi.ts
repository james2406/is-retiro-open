import type { RetiroStatus } from "../types.js";
import { getStatusType } from "./statusType.js";

export const STATUS_MAX_AGE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

interface StatusRequest {
  /** Server time bounds at the browser, including any clock recalibration. */
  clock?: {
    earliest: () => number;
    latest: () => number;
    advance?: (earliest: number, latest: number) => void;
  };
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
  return reading.status === getStatusType(code) &&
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

async function readStatus(url: string, init: RequestInit) {
  const wallStart = Date.now();
  const sentAt = performance.now();
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Status check failed: HTTP ${response.status}`);
  const headersAt = performance.now();
  const data: unknown = await response.json();
  if (!isReading(data)) throw new Error("Invalid park status response");

  // The check predates caching. Age alone can prove expiry, even without
  // Date. A proxy may refresh Date, so count the two independently.
  const checkedAt = Date.parse(data.updated_at);
  const date = Date.parse(response.headers.get("Date") ?? "");
  const age = Number(response.headers.get("Age"));
  const ageAtHeaders = Math.max(
    Number.isFinite(date) ? date - checkedAt : 0,
    Number.isFinite(age) ? age * 1000 : 0,
  );
  const finishedAt = performance.now();
  const elapsed = finishedAt - sentAt;
  // The download is definitely part of the age. Time spent waiting for
  // headers might instead have been spent on the way to the CDN.
  return {
    data,
    checkedAt,
    paused: Date.now() - wallStart > elapsed + 1000,
    minAge: ageAtHeaders + (finishedAt - headersAt),
    // Date and Age only report whole seconds.
    maxAge: ageAtHeaders + 1000 + elapsed,
  };
}

/** Polls and server rendering use the same path, independent of language and page query. */
export async function fetchRetiroStatus({
  origin, headers, search, clock,
}: StatusRequest = {}): Promise<RetiroStatus> {
  const path = "/api/status" + simulationQuery(search);
  const url = origin ? new URL(path, origin).href : path;
  const deadline = performance.now() + REQUEST_TIMEOUT_MS;
  const init: RequestInit = { headers, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };

  // If transit could have taken the reply past expiry, confirm once on
  // the same cache key within the original timeout. Never retry a known error.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, checkedAt, minAge, maxAge, paused } = await readStatus(url, init);
    const earliestAge = (clock?.earliest() ?? Date.now()) - checkedAt;
    if (Math.max(earliestAge, minAge) > STATUS_MAX_AGE_MS) break;
    // A suspended timer cannot bound this request or recalibrate the page.
    if (clock && paused) continue;
    // Server rendering has a local clock. A browser can rule out expiry
    // only when its upper estimate also agrees with the response headers.
    const latestAge = (clock?.latest() ?? Date.now()) - checkedAt;
    const confirmedFresh = latestAge >= minAge && latestAge <= STATUS_MAX_AGE_MS;
    if (!clock || maxAge <= STATUS_MAX_AGE_MS || confirmedFresh) {
      clock?.advance?.(checkedAt + minAge, checkedAt + maxAge);
      return data;
    }
    // Two immediate hits in the final cache second can have the same
    // ambiguous Age. Allow that second to roll over before confirming.
    const remaining = Math.ceil(STATUS_MAX_AGE_MS - minAge);
    if (attempt === 0 && remaining <= 1000 && performance.now() + remaining < deadline) {
      await new Promise(resolve => setTimeout(resolve, remaining));
    }
  }
  throw new Error("Expired park status response");
}
