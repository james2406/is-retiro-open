export type StatusCode = 1 | 2 | 3 | 4 | 5 | 6;

export type StatusType = "open" | "restricted" | "closed";

export type WarningSeverity = "minor" | "moderate" | "severe" | "extreme" | null;

export interface RetiroStatus {
  status: StatusType;
  code: StatusCode;
  message: string;
  incidents: string | null;
  observations: string | null;
  /** ISO instant of the last successful check against Madrid. */
  updated_at: string;
  /** Incident date(s) from FECHA_INCIDENCIA. The legacy field name is kept for API consumers. */
  source_updated_at: string | null;
  /** PREVISION_APERTURA: 1 awaits inspections, 2 refers to observations. */
  reopening_guidance?: 1 | 2;
}

export interface WeatherWarningSignal {
  hasActiveWarning: boolean;
  hasWarningWithin2Hours: boolean;
  hasWarningLaterToday: boolean;
  activeWarningSeverity: WarningSeverity;
  nextWarningOnset: string | null;
  nextWarningSeverity: WarningSeverity;
  fetchedAt: string | null;
}

export interface StatusTheme {
  bgColor: string;
  textColor: string;
  detailColor: string;
}

export const STATUS_THEMES: Record<StatusCode, StatusTheme> = {
  1: { bgColor: "#2ECC71", textColor: "#FFFFFF", detailColor: "#111111" },
  2: { bgColor: "#3498DB", textColor: "#FFFFFF", detailColor: "#111111" },
  3: { bgColor: "#F1C40F", textColor: "#000000", detailColor: "#111111" },
  4: { bgColor: "#E67E22", textColor: "#FFFFFF", detailColor: "#111111" },
  5: { bgColor: "#C0392B", textColor: "#FFFFFF", detailColor: "#FFFFFF" },
  6: { bgColor: "#C0392B", textColor: "#FFFFFF", detailColor: "#FFFFFF" },
};

export const ERROR_THEME: StatusTheme = {
  bgColor: "#7F8C8D",
  textColor: "#FFFFFF",
  detailColor: "#111111",
};

export const NIGHT_THEME: StatusTheme = {
  bgColor: "#1B2A4A",
  textColor: "#FFFFFF",
  detailColor: "#FFFFFF",
};
