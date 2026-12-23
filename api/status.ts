import type { IncomingMessage, ServerResponse } from "node:http";
import type { RetiroStatus, StatusCode } from "../src/types.js";
import { getStatusType } from "../src/utils/statusType.js";
import { MADRID_FEED_URL, normalizeMadridAlertCode, parseMadridAlert } from "../src/utils/madridFeed.js";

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
    observations: mockCode === 5
      ? "La reapertura se anunciará en los accesos del parque."
      : mockCode === 2 ? "Obras en la zona del estanque" : null,
    updated_at: new Date().toISOString(),
    source_updated_at: mockSourceDate,
    reopening_guidance: mockCode === 5 ? 2 : mockCode === 6 ? 1 : undefined,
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
  // Node suppresses the response body for HEAD.
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD, OPTIONS");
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
    const result = await fetchMadridStatus(res);
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.setHeader("Vercel-CDN-Cache-Control", "public, max-age=60, must-revalidate");
    return res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = error instanceof Error && error.name === "AbortError" ? 504 : 502;
    return res.end(JSON.stringify({ error: "Failed to fetch park status" }));
  }
}

async function fetchMadridStatus(res: ServerResponse): Promise<RetiroStatus> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(MADRID_FEED_URL, { signal: controller.signal });
    // Madrid may deny the hosting provider while still serving visitors.
    if (response.status === 403) res.setHeader("X-Madrid-Status", "403");
    return await parseMadridAlert(response);
  } finally {
    clearTimeout(timeout);
  }
}
