import type { IncomingMessage, ServerResponse } from "node:http";
import type { RetiroStatus, StatusCode, StatusType } from "../src/types.js";

function normalizeMadridAlertCode(code: unknown): StatusCode {
  if (code === 7) return 6;
  if (typeof code === "number" && Number.isInteger(code) && code >= 1 && code <= 6) {
    return code as StatusCode;
  }
  throw new Error("Invalid Madrid alert code");
}

function incidentText(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new Error("Invalid incident details");
  return value;
}

/** Converts an ArcGIS epoch-ms date to "HH:MM" in the Europe/Madrid timezone. */
function formatAperturaTime(epochMs: number | null): string | null {
  if (epochMs === null) return null;
  const date = new Date(epochMs);
  if (isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

const RETIRO_API_URL =
  "https://sigma.madrid.es/hosted/rest/services/MEDIO_AMBIENTE/ALERTAS_PARQUES/MapServer/0/query";

function getStatusType(code: StatusCode): StatusType {
  if (code >= 5) return "closed";
  return code === 4 ? "restricted" : "open";
}

function getMockData(mockCode: StatusCode): RetiroStatus {
  const messages: Record<number, string> = {
    1: "Abierto según horario habitual",
    2: "Incidencias en algunas zonas",
    3: "Alerta amarilla: acceso restringido y no permanecer bajo el arbolado",
    4: "Alerta naranja: acceso restringido, eventos suspendidos y recomendación de abandonar el parque",
    5: "Cerrado por condiciones meteorológicas",
    6: "Cerrado por condiciones meteorológicas",
  };

  // Format today's date as DD/MM/YYYY for mock data
  const today = new Date();
  const mockSourceDate = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;

  return {
    status: getStatusType(mockCode),
    code: mockCode,
    message: messages[mockCode],
    incidents: mockCode >= 5 ? "14:00 a 20:00" : null,
    observations: mockCode === 2 ? "Obras en la zona del estanque" : null,
    updated_at: new Date().toISOString(),
    source_updated_at: mockSourceDate,
    predicted_opening: mockCode >= 5 ? "18:00" : null,
  };
}

/**
 * Serverless function handler for the Retiro status API.
 * Acts as a proxy to the Madrid API with caching and error handling.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.end();
  }

  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (req.method !== "GET") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, OPTIONS");
    return res.end(JSON.stringify({ error: "Method not allowed" }));
  }

  const env = process.env.VERCEL_ENV ?? process.env.NODE_ENV;
  if (env === "development" || env === "preview") {
    const params = new URL(req.url ?? "/", "http://localhost").searchParams;
    const mock = params.get("mock");
    const code = params.get("code");
    if (mock === "unavailable") {
      res.statusCode = 502;
      return res.end(JSON.stringify({ error: "Failed to fetch park status" }));
    }
    if (code !== null && !/^[1-7]$/.test(code)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: "Invalid simulation code" }));
    }
    if (mock === "true" || code !== null) {
      const value = code === null ? Math.floor(Math.random() * 6) + 1 : Number(code);
      return res.end(JSON.stringify(getMockData(normalizeMadridAlertCode(value))));
    }
  }

  try {
    const result = await fetchMadridStatus();
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.setHeader("Vercel-CDN-Cache-Control", "public, max-age=60, must-revalidate");
    return res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = error instanceof Error && error.name === "AbortError" ? 504 : 502;
    return res.end(JSON.stringify({ error: "Failed to fetch park status" }));
  }
}

export async function fetchMadridStatus(): Promise<RetiroStatus> {
  const params = new URLSearchParams({
    where: "1=1",
    outFields: "ZONA_VERDE,ALERTA_DESCRIPCION,FECHA_INCIDENCIA,HORARIO_INCIDENCIA,OBSERVACIONES,PREVISION_APERTURA",
    f: "json",
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  let data: { features?: Array<{ attributes?: Record<string, unknown> }> };
  try {
    const response = await fetch(`${RETIRO_API_URL}?${params}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`Madrid responded with status ${response.status}`);
    data = await response.json();
  } finally {
    clearTimeout(timeout);
  }

  if (!Array.isArray(data?.features)) throw new Error("Invalid Madrid response");
  const record = data.features.find(feature => {
    const name = feature?.attributes?.ZONA_VERDE;
    return typeof name === "string" &&
      /^(?:jardines del buen |parque del |el |buen )?retiro$/i.test(name.trim());
  })?.attributes;
  if (!record) throw new Error("Retiro park data not found");

  const code = normalizeMadridAlertCode(record.ALERTA_DESCRIPCION);
  return {
    status: getStatusType(code),
    code,
    message: "Estado actual del parque",
    incidents: incidentText(record.HORARIO_INCIDENCIA),
    observations: incidentText(record.OBSERVACIONES),
    source_updated_at: incidentText(record.FECHA_INCIDENCIA),
    predicted_opening: formatAperturaTime(typeof record.PREVISION_APERTURA === "number" ? record.PREVISION_APERTURA : null),
    updated_at: new Date().toISOString(),
  };
}
