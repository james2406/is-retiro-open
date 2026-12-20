import type { Locale } from "./i18n";
import type { RetiroStatus } from "./types";
import type { ParkHoursInfo } from "./utils/parkHours";

export const SITE_URL = "https://www.estaabiertoelretiro.com";

// Static meta descriptions aimed at search snippets. These promise that the page
// answers the "horario / a qué hora cierra" intent (a top search query) without
// stating the actual times — so visitors click through to see the live status and
// caveats rather than trusting a static snippet that could be out of date.
const META_DESCRIPTIONS: Record<Locale, string> = {
  es: "¿Está abierto el Retiro? Mira en tiempo real si el Parque del Retiro de Madrid está abierto, su horario y a qué hora cierra hoy, con datos oficiales.",
  en: "Is Retiro Park open right now? Check the live status, today's opening hours and what time Retiro Park in Madrid closes, with official city data.",
};

// Open Graph status text (matches i18n.ts status.big values)
const OG_STATUS: Record<number, Record<Locale, string>> = {
  1: { es: "ABIERTO", en: "OPEN" },
  2: { es: "ABIERTO*", en: "OPEN*" },
  3: { es: "ABIERTO*", en: "OPEN*" },
  4: { es: "ABIERTO*", en: "OPEN*" },
  5: { es: "CERRADO", en: "CLOSED" },
  6: { es: "CERRADO", en: "CLOSED" },
};

// Open Graph descriptions
const OG_DESCRIPTIONS: Record<number, Record<Locale, string>> = {
  1: { es: "El Retiro está abierto.", en: "Retiro Park is open." },
  2: {
    es: "El Retiro está abierto con incidencias.",
    en: "Retiro Park is open with incidents.",
  },
  3: {
    es: "El Retiro está abierto con precaución.",
    en: "Retiro Park is open with caution.",
  },
  4: {
    es: "El Retiro tiene acceso restringido.",
    en: "Retiro Park has restricted access.",
  },
  5: { es: "El Retiro está cerrado.", en: "Retiro Park is closed." },
  6: { es: "El Retiro está cerrado.", en: "Retiro Park is closed." },
};

const OG_TITLES: Record<Locale, string> = {
  es: "¿Está abierto el Retiro?",
  en: "Is Retiro Open?",
};

const PAGE_TITLES: Record<Locale, string> = {
  es: "¿Está abierto el Retiro?",
  en: "Is Retiro Open?",
};

const OG_SITE_NAMES: Record<Locale, string> = {
  es: "¿Está abierto el Retiro?",
  en: "Is Retiro Open?",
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
  data: RetiroStatus | null,
  locale: Locale,
  parkHours: ParkHoursInfo,
) {
  const schemaCloses = parkHours.closeTime === "00:00" ? "23:59" : parkHours.closeTime;
  const code = data?.code;
  const canonicalUrl = locale === "es" ? SITE_URL : `${SITE_URL}/${locale}`;
  const ogImage = code ? `${SITE_URL}/og/${locale}-${code}.png` : "" ;
  const ogLocaleAlternate =
    locale === "es" ? OG_LOCALES.en : OG_LOCALES.es;

  const jsonLd = serializeForScript({
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: PAGE_TITLES[locale],
    description: META_DESCRIPTIONS[locale],
    url: canonicalUrl,
    inLanguage: locale === "es" ? "es-ES" : "en-GB",
    dateModified: data?.updated_at,
    isPartOf: {
      "@type": "WebSite",
      name: OG_SITE_NAMES[locale],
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
    .replaceAll("__PAGE_TITLE__", PAGE_TITLES[locale])
    .replaceAll("__CANONICAL_URL__", canonicalUrl)
    .replaceAll("__ALT_ES__", SITE_URL)
    .replaceAll("__ALT_EN__", `${SITE_URL}/en`)
    .replaceAll("__ALT_DEFAULT__", SITE_URL)
    .replaceAll("__OG_URL__", canonicalUrl)
    .replaceAll("__OG_TITLE__", OG_TITLES[locale])
    .replaceAll("__OG_SITE_NAME__", OG_SITE_NAMES[locale])
    .replaceAll("__OG_DESCRIPTION__", code ? OG_DESCRIPTIONS[code][locale] : META_DESCRIPTIONS[locale])
    .replaceAll("__OG_IMAGE__", ogImage)
    .replaceAll(
      "__OG_IMAGE_ALT__",
      `${OG_TITLES[locale]} ${code ? OG_STATUS[code][locale] : ""}`
    )
    .replaceAll("__OG_LOCALE__", OG_LOCALES[locale])
    .replaceAll("__OG_LOCALE_ALTERNATE__", ogLocaleAlternate)
    .replaceAll("__TWITTER_TITLE__", OG_TITLES[locale])
    .replaceAll("__TWITTER_DESCRIPTION__", code ? OG_DESCRIPTIONS[code][locale] : META_DESCRIPTIONS[locale])
    .replaceAll("__TWITTER_IMAGE__", ogImage)
    .replaceAll(
      "__TWITTER_IMAGE_ALT__",
      `${OG_TITLES[locale]} ${code ? OG_STATUS[code][locale] : ""}`
    )
    .replaceAll("__JSON_LD__", jsonLd);

}
