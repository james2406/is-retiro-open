import type { RetiroStatus } from "../types.js";
import { MADRID_FEED_URL, parseMadridAlert } from "./madridFeed.js";

export const STATUS_MAX_AGE_MS = 60_000;
export const REQUEST_TIMEOUT_MS = 10_000;

export type ParkSimulation = number | "random" | "unavailable";

interface StatusRequest {
  simulation?: ParkSimulation;
  now: () => number;
  uncertaintyMs?: number;
  signal?: AbortSignal;
}

function hasNoStore(headers: Headers) {
  // Quoted field lists such as private="foo, no-store, bar" are one directive.
  const policy = headers.get("Cache-Control") ?? "";
  const directives = policy.replace(/"(?:\\.|[^"\\])*(?:"|$)/g, '""');
  return /(?:^|,)[ \t]*no-store[ \t]*(?:,|$)/i.test(directives);
}

function responseAge(headers: Headers, now: number, uncertaintyMs: number) {
  const rawAge = headers.get("Age");
  const readableAge = rawAge !== null && /^\d+$/.test(rawAge);
  // A proxy can refresh Date independently. CORS may hide Age entirely.
  if (!readableAge && !hasNoStore(headers)) {
    throw new Error("Cannot verify Madrid alert freshness");
  }
  const date = Date.parse(headers.get("Date") ?? "");
  // Even a malformed numeric Age can disprove freshness.
  const ageMs = Number(rawAge) * 1000;
  const age = Math.max(0, Number.isNaN(ageMs) ? 0 : ageMs, Number.isFinite(date) ? now - date : 0);
  // Only an absolute Date depends on our estimate of Madrid time. Use
  // the latest possible time to reject stale data, never to date a check.
  const maxAge = Number.isFinite(date) ? Math.max(age, now + uncertaintyMs - date) : age;
  return { age, maxAge };
}

function simulatedReading(simulation: ParkSimulation, now: number) {
  if (simulation === "unavailable") throw new Error("Simulated outage");
  const code = simulation === "random" ? 1 + Math.floor(Math.random() * 6) : simulation;
  const attributes = {
    ZONA_VERDE: "El Retiro",
    ALERTA_DESCRIPCION: code,
    FECHA_INCIDENCIA: new Date(now).toLocaleDateString("en-GB", { timeZone: "Europe/Madrid" }),
    HORARIO_INCIDENCIA: code >= 5 ? "14:00 a 20:00" : null,
    OBSERVACIONES: code === 5 ? "La reapertura se anunciará en los accesos del parque."
      : code === 2 ? "Obras en la zona del estanque" : null,
    PREVISION_APERTURA: code === 5 ? 2 : code >= 6 ? 1 : undefined,
  };
  return parseMadridAlert(Response.json({ features: [{ attributes }] }), now);
}

export async function fetchRetiroStatus(request: StatusRequest): Promise<RetiroStatus> {
  const { now, signal, simulation } = request;
  if (simulation !== undefined) return simulatedReading(simulation, now());
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await checkAlert(request, signal ? AbortSignal.any([signal, controller.signal]) : controller.signal);
  } catch (error) {
    // Headers alone can invalidate a response while its body is still arriving.
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function checkAlert({ now, uncertaintyMs = 0 }: StatusRequest, signal: AbortSignal) {
  const sent = now();
  const start = performance.now();
  const response = await fetch(MADRID_FEED_URL, {
    signal, redirect: "error", cache: "no-store",
    credentials: "omit", referrerPolicy: "no-referrer",
  });
  const received = now();
  const { age, maxAge } = responseAge(response.headers, received, uncertaintyMs);
  if (maxAge > STATUS_MAX_AGE_MS) throw new Error("Expired park status response");
  const reading = await parseMadridAlert(response, received - age);
  // Whole-second headers may understate the age by a second. Count the
  // entire round trip, including the body and time spent asleep.
  const elapsed = Math.max(performance.now() - start, now() - sent);
  signal.throwIfAborted();
  if (elapsed >= REQUEST_TIMEOUT_MS) throw new Error("Madrid check timed out");
  if (maxAge + 1000 + elapsed > STATUS_MAX_AGE_MS) throw new Error("Expired park status response");
  return reading;
}
