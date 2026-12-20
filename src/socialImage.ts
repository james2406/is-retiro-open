import type { Translations } from "./i18n";
import { ERROR_THEME, NIGHT_THEME, STATUS_THEMES, type StatusCode } from "./types";

export type SocialVariant = StatusCode | "night" | "unavailable";

// Keep the text drawn on each card and its accessible alternative in sync.
export function socialImage(variant: SocialVariant, t: Translations) {
  if (variant === "unavailable") {
    return { theme: ERROR_THEME, headline: t.unavailable.big };
  }
  if (variant === "night") {
    return { theme: NIGHT_THEME, headline: t.status[5].big, subtitle: t.parkHoursClosedForNight };
  }
  return { theme: STATUS_THEMES[variant], headline: t.status[variant].big };
}
