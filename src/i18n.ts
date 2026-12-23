export type Locale = "es" | "en";

export interface Translations {
  headerTitle: string;
  checking: string;
  enableJavaScript: string;
  incidentDate: string;
  incidentHours: string;
  closureWithHours: string;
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
  scheduledClosure: string;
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
  previousStatus: string;
  unavailable: { big: string; description: string };
}

const translations: Record<Locale, Translations> = {
  es: {
    checking: "Comprobando estado…",
    enableJavaScript: "Activa JavaScript para comprobar el acceso actual al parque.",
    headerTitle: "¿Está abierto el Retiro?",
    incidentDate: "Fecha de la incidencia",
    incidentHours: "Horario de la incidencia",
    closureWithHours: "Cerrado por alerta meteorológica ({hours}).",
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
    scheduledClosure: "Cerrado por horario",
    parkHoursClosedForNight: "Las alertas pueden limitar el acceso incluso durante el horario habitual.",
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
    previousStatus: "Estado anterior",
    unavailable: {
      big: "Estado no disponible",
      description: "No se ha podido comprobar el estado actual del parque.",
    },
  },
  en: {
    checking: "Checking status…",
    enableJavaScript: "Enable JavaScript to check current access to the park.",
    headerTitle: "Is Retiro Open?",
    incidentDate: "Incident date",
    incidentHours: "Incident hours",
    closureWithHours: "Closed due to weather warning ({hours}).",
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
    scheduledClosure: "Closed outside regular hours",
    parkHoursClosedForNight: "Alerts may restrict access even during regular hours.",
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
    previousStatus: "Previous status",
    unavailable: {
      big: "Status unavailable",
      description: "We couldn’t verify the current park status.",
    },
  },
};

export function getTranslations(locale: Locale): Translations {
  return translations[locale];
}
