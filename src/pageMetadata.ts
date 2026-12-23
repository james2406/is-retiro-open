import { getTranslations, type Locale } from "./i18n";
import { socialImage } from "./socialImage";
import type { ParkHoursInfo } from "./utils/parkHours";

export const SITE_URL = "https://www.estaabiertoelretiro.com";

const META_DESCRIPTIONS: Record<Locale, string> = {
  es: "Consulta el horario habitual y las alertas del Parque del Retiro de Madrid para planificar tu visita. Comprueba a qué hora cierra hoy.",
  en: "Check regular hours and park alerts for Retiro Park in Madrid. Plan your visit with today's opening hours and information from Madrid City Council.",
};

const APP_TITLES: Record<Locale, string> = {
  es: "¿Retiro Abierto?",
  en: "Is Retiro Open?",
};

const OG_LOCALES: Record<Locale, string> = { es: "es_ES", en: "en_GB" };

const PLACE_NAMES: Record<Locale, string> = {
  es: "Parque del Retiro",
  en: "Retiro Park",
};

// Safe JSON serializer to prevent XSS when injecting data into HTML
export function serializeForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function pageMetadata(
  template: string,
  locale: Locale,
  parkHours: ParkHoursInfo,
  imageOrigin: string,
) {
  const schemaCloses = parkHours.closeTime === "00:00" ? "23:59" : parkHours.closeTime;
  const canonicalUrl = locale === "es" ? SITE_URL : `${SITE_URL}/${locale}`;
  const t = getTranslations(locale);
  const ogImage = `${imageOrigin}/og/${locale}.png`;
  const image = socialImage(locale);
  const alt = `${image.title} ${image.subtitle}`;
  const description = META_DESCRIPTIONS[locale];
  const ogLocaleAlternate =
    locale === "es" ? OG_LOCALES.en : OG_LOCALES.es;

  const jsonLd = serializeForScript({
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: t.headerTitle,
    description: META_DESCRIPTIONS[locale],
    url: canonicalUrl,
    inLanguage: locale === "es" ? "es-ES" : "en-GB",
    isPartOf: {
      "@type": "WebSite",
      name: t.headerTitle,
      url: SITE_URL,
    },
    about: {
      "@type": ["Place", "Park"],
      name: PLACE_NAMES[locale],
      openingHoursSpecification: {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: [
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
          "Sunday",
        ],
        opens: parkHours.openTime,
        closes: schemaCloses,
      },
    },
  });

  return template
    .replace('lang="es"', `lang="${locale}"`)
    .replaceAll("__MANIFEST_URL__", locale === "es" ? "/manifest.webmanifest" : `/${locale}/manifest.webmanifest`)
    .replaceAll("__META_DESCRIPTION__", META_DESCRIPTIONS[locale])
    .replaceAll("__APP_TITLE__", APP_TITLES[locale])
    .replaceAll("__PAGE_TITLE__", t.headerTitle)
    .replaceAll("__CANONICAL_URL__", canonicalUrl)
    .replaceAll("__ALT_ES__", SITE_URL)
    .replaceAll("__ALT_EN__", `${SITE_URL}/en`)
    .replaceAll("__ALT_DEFAULT__", SITE_URL)
    .replaceAll("__OG_URL__", canonicalUrl)
    .replaceAll("__OG_TITLE__", t.headerTitle)
    .replaceAll("__OG_SITE_NAME__", t.headerTitle)
    .replaceAll("__OG_DESCRIPTION__", description)
    .replaceAll("__OG_IMAGE__", ogImage)
    .replaceAll("__OG_IMAGE_ALT__", alt)
    .replaceAll("__OG_LOCALE__", OG_LOCALES[locale])
    .replaceAll("__OG_LOCALE_ALTERNATE__", ogLocaleAlternate)
    .replaceAll("__TWITTER_TITLE__", t.headerTitle)
    .replaceAll("__TWITTER_DESCRIPTION__", description)
    .replaceAll("__TWITTER_IMAGE__", ogImage)
    .replaceAll("__TWITTER_IMAGE_ALT__", alt)
    .replaceAll("__JSON_LD__", jsonLd);

}
