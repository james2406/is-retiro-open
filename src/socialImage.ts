import { getTranslations, type Locale } from "./i18n";

// Keep each card and its accessible alternative in sync.
export function socialImage(locale: Locale) {
  return {
    title: getTranslations(locale).headerTitle,
    subtitle: locale === "es" ? "Horario habitual y alertas del parque" : "Regular hours and park alerts",
  };
}
