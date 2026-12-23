import { ERROR_THEME, NIGHT_THEME, STATUS_THEMES, type StatusCode } from "../types";
import type { Translations } from "../i18n";
import type { ParkHoursState } from "./parkHours";

export function resolvePrimaryStatus(code: StatusCode | null | undefined, hours: ParkHoursState) {
  if (hours === "closed_for_night") {
    return { variant: "night", theme: NIGHT_THEME } as const;
  }
  if (!code) return { variant: "unavailable", theme: ERROR_THEME } as const;
  return { variant: code, theme: STATUS_THEMES[code] } as const;
}

export type StatusVariant = StatusCode | "night" | "unavailable";

export function statusHeadline(variant: StatusVariant, t: Translations) {
  if (variant === "unavailable") return t.unavailable.big;
  if (variant === "night") return t.scheduledClosure;
  return t.status[variant].big;
}
