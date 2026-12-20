export type Locale = "es" | "en";

export interface Translations {
  headerTitle: string;
  loading: string;
  incidentDate: string;
  incidentHours: string;
  reopeningMissingObservations: string;
  reopeningObservations: string;
  reopeningInspections: string;
  lastChecked: string;
  likelyClosedNowAlert: string;
  likelyClosedNowDescription: string;
  warningSoonAlert: string;
  closingLaterTodayAlert: string;
  warningSoonDescription: string;
  closingLaterTodayDescription: string;
  adjustedStatusNote: string;
  parkHoursClosedForNight: string;
  parkHoursClosingSoon: string;
  parkHoursRegular: string;
  dataProvidedBy: string;
  license: string;
  checkOfficialSite: string;
  status: {
    1: { big: string; description: string };
    2: { big: string; description: string };
    3: { big: string; description: string };
    4: { big: string; description: string };
    5: { big: string; description: string };
    6: { big: string; description: string };
  };
  error: { big: string; description: string };
  offline: { big: string; description: string };
}

const translations: Record<Locale, Translations> = {
  es: {
    headerTitle: "¿Está abierto el Retiro?",
    loading: "Cargando...",
    incidentDate: "Fecha de la incidencia",
    incidentHours: "Horario de la incidencia",
    reopeningMissingObservations: "El Ayuntamiento remite a las observaciones sobre la reapertura, pero no se han facilitado.",
    reopeningObservations: "Consulta las observaciones del Ayuntamiento sobre la reapertura.",
    reopeningInspections: "Para reabrir el parque hay que esperar a que finalicen las inspecciones.",
    lastChecked: "Última comprobación (hora de Madrid)",
    likelyClosedNowAlert: "Alerta activa · Verifica en @MADRID →",
    likelyClosedNowDescription: "Podría estar cerrado por alerta meteorológica activa.",
    warningSoonAlert: "Aviso próximo · Verifica en @MADRID →",
    closingLaterTodayAlert: "Aviso hoy · Verifica en @MADRID →",
    warningSoonDescription: "Podría cerrar pronto.",
    closingLaterTodayDescription: "Posible cierre más tarde hoy.",
    adjustedStatusNote:
      "El parte oficial del parque puede retrasarse durante alertas activas de AEMET.",
    parkHoursClosedForNight: "Horario nocturno. Abre a las 06:00.",
    parkHoursClosingSoon: "Cierra a las {time}",
    parkHoursRegular: "Horario habitual: {open} – {close}",
    dataProvidedBy: "Datos facilitados por el",
    license: "Licencia: Madrid Open Data",
    checkOfficialSite: "Ver web oficial",
    status: {
      1: { big: "ABIERTO", description: "El parque está abierto." },
      2: { big: "ABIERTO*", description: "Incidencias reportadas." },
      3: {
        big: "ABIERTO*",
        description:
          "Precaución: acceso restringido a zonas infantiles, deportivas y de mayores, y a Jardines de Cecilio Rodríguez. Evita permanecer bajo el arbolado.",
      },
      4: {
        big: "ABIERTO*",
        description:
          "Acceso restringido en varias zonas, incluidos los Jardines de Cecilio Rodríguez y Herrero Palacios. Eventos al aire libre suspendidos; se recomienda abandonar el parque.",
      },
      5: { big: "CERRADO", description: "Cerrado por alerta meteorológica." },
      6: { big: "CERRADO", description: "Cerrado por alerta meteorológica." },
    },
    error: { big: "?", description: "Error obteniendo datos." },
    offline: { big: "?", description: "Sin conexión." },
  },
  en: {
    headerTitle: "Is Retiro Open?",
    loading: "Loading...",
    incidentDate: "Incident date",
    incidentHours: "Incident hours",
    reopeningMissingObservations: "Madrid refers to observations about reopening, but none were provided.",
    reopeningObservations: "See Madrid’s observations below for reopening details.",
    reopeningInspections: "The park cannot reopen until inspections are complete.",
    lastChecked: "Last successful check (Madrid time)",
    likelyClosedNowAlert: "Active warning · Verify on @MADRID →",
    likelyClosedNowDescription: "It may already be closed due to an active weather warning.",
    warningSoonAlert: "Warning soon · Verify on @MADRID →",
    closingLaterTodayAlert: "Warning today · Verify on @MADRID →",
    warningSoonDescription: "May close soon.",
    closingLaterTodayDescription: "May close later today.",
    adjustedStatusNote:
      "Official park status may lag while an AEMET warning is active.",
    parkHoursClosedForNight: "Night hours. Opens at 06:00.",
    parkHoursClosingSoon: "Closes at {time}",
    parkHoursRegular: "Regular hours: {open} – {close}",
    dataProvidedBy: "Data provided by",
    license: "License: Madrid Open Data",
    checkOfficialSite: "Check official site",
    status: {
      1: { big: "OPEN", description: "The park is open." },
      2: { big: "OPEN*", description: "Incidents reported." },
      3: {
        big: "OPEN*",
        description:
          "Caution: restricted access to children's, sports, and senior areas, and to Cecilio Rodríguez Gardens. Avoid staying under trees.",
      },
      4: {
        big: "OPEN*",
        description:
          "Restricted access in multiple areas, including Cecilio Rodríguez and Herrero Palacios Gardens. Outdoor events are suspended; visitors are advised to leave the park.",
      },
      5: { big: "CLOSED", description: "Closed due to weather warning." },
      6: { big: "CLOSED", description: "Closed due to weather warning." },
    },
    error: { big: "?", description: "Error fetching data." },
    offline: { big: "?", description: "No internet connection." },
  },
};

export function detectLocale(): Locale {
  // SSR check
  if (typeof window === "undefined") {
    return "es"; // Default to Spanish for SSR
  }

  // 1. Check for injected locale (SSG hydration)
  if (typeof window !== "undefined" && (window as any).__INITIAL_LOCALE__) {
    return (window as any).__INITIAL_LOCALE__ as Locale;
  }

  // 2. Check URL parameter
  const urlParams = new URLSearchParams(window.location.search);
  const langParam = urlParams.get("lang");
  if (langParam === "en" || langParam === "es") {
    return langParam;
  }

  // 3. Check browser language
  const browserLang = navigator.language.toLowerCase();
  if (browserLang.startsWith("es")) {
    return "es";
  }

  // 4. Default to Spanish for all other languages
  return "es";
}

export function getTranslations(locale: Locale): Translations {
  return translations[locale];
}
