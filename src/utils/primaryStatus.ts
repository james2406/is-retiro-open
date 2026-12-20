import { ERROR_THEME, NIGHT_THEME, STATUS_THEMES, type StatusCode } from "../types";
import type { Translations } from "../i18n";
import type { ParkHoursState } from "./parkHours";

/** Madrid alert closures take priority over regular night hours. */
export function resolvePrimaryStatus(code: StatusCode | null | undefined, hours: ParkHoursState) {
  if (!code) return { variant: "unavailable", theme: ERROR_THEME } as const;
  if (hours === "closed_for_night" && code <= 4) {
    return { variant: "night", theme: NIGHT_THEME } as const;
  }
  return { variant: code, theme: STATUS_THEMES[code] } as const;
}

export type StatusVariant = StatusCode | "night" | "unavailable";

export function statusHeadline(variant: StatusVariant, t: Translations) {
  if (variant === "unavailable") return t.unavailable.big;
  return t.status[variant === "night" ? 5 : variant].big;
}
