import type { Translations } from "./i18n";
import { ERROR_THEME, NIGHT_THEME, STATUS_THEMES } from "./types";
import { statusHeadline, type StatusVariant } from "./utils/primaryStatus";

export type SocialVariant = StatusVariant;

// Keep the text drawn on each card and its accessible alternative in sync.
export function socialImage(variant: SocialVariant, t: Translations) {
  const headline = statusHeadline(variant, t);
  if (variant === "unavailable") {
    return { theme: ERROR_THEME, headline };
  }
  if (variant === "night") {
    return { theme: NIGHT_THEME, headline, subtitle: t.parkHoursClosedForNight };
  }
  return { theme: STATUS_THEMES[variant], headline };
}
