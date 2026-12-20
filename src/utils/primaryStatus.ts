import { ERROR_THEME, NIGHT_THEME, STATUS_THEMES, type StatusCode } from "../types";
import type { ParkHoursState } from "./parkHours";

/** Madrid alert closures take priority over regular night hours. */
export function resolvePrimaryStatus(code: StatusCode | null | undefined, hours: ParkHoursState) {
  if (!code) return { mode: "unavailable", theme: ERROR_THEME } as const;
  if (hours === "closed_for_night" && code <= 4) {
    return { mode: "night", theme: NIGHT_THEME } as const;
  }
  return { mode: "official", theme: STATUS_THEMES[code] } as const;
}
