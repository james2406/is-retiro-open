import type { RetiroStatus, StatusCode } from "../types.js";
import { getStatusType } from "./statusType.js";

export function normalizeMadridAlertCode(code: unknown): StatusCode {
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

const endpoint =
  "https://sigma.madrid.es/hosted/rest/services/MEDIO_AMBIENTE/ALERTAS_PARQUES/MapServer/0/query";

const params = new URLSearchParams({
  where: "1=1",
  outFields: "ZONA_VERDE,ALERTA_DESCRIPCION,FECHA_INCIDENCIA,HORARIO_INCIDENCIA,OBSERVACIONES,PREVISION_APERTURA",
  f: "json",
});
export const MADRID_FEED_URL = `${endpoint}?${params}`;

interface MadridResponse {
  features?: Array<{ attributes?: Record<string, unknown> }>;
}

export async function parseMadridAlert(response: Response, checkedAt?: number): Promise<RetiroStatus> {
  if (!response.ok) throw new Error(`Madrid responded with status ${response.status}`);
  const data: MadridResponse = await response.json();
  if (!Array.isArray(data?.features)) throw new Error("Invalid Madrid response");
  const record = data.features.find(feature => {
    const name = feature?.attributes?.ZONA_VERDE;
    return typeof name === "string" &&
      /^(?:jardines del buen |parque del |el |buen )?retiro$/i.test(name.trim());
  })?.attributes;
  if (!record) throw new Error("Retiro park data not found");

  const code = normalizeMadridAlertCode(record.ALERTA_DESCRIPCION);
  const guidance = record.PREVISION_APERTURA;
  return {
    status: getStatusType(code),
    code,
    message: "Estado actual del parque",
    incidents: incidentText(record.HORARIO_INCIDENCIA),
    observations: incidentText(record.OBSERVACIONES),
    source_updated_at: incidentText(record.FECHA_INCIDENCIA),
    reopening_guidance: guidance === 1 || guidance === 2 ? guidance : undefined,
    updated_at: new Date(checkedAt ?? Date.now()).toISOString(),
  };
}
