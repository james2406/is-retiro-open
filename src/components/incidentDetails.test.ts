import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import App from "../App";
import { resolveParkHours } from "../utils/parkHours";
import type { Locale } from "../i18n";
import type { RetiroStatus } from "../types";
import { Providers } from "./Providers";

function statusHtml(locale: Locale, details: Partial<RetiroStatus>) {
  const initialData: RetiroStatus = {
    code: 6, status: "closed", message: "Estado actual del parque",
    updated_at: "2026-08-14T22:15:00.000Z",
    source_updated_at: "13/08/2026",
    incidents: "De 14:00 a 20:00", observations: null,
    ...details,
  };
  return renderToStaticMarkup(createElement(Providers, {
    children: createElement(App, { initialData, locale, initialHours: resolveParkHours(new Date(initialData.updated_at)) }),
  }));
}

for (const locale of ["es", "en"] as const) {
  const es = locale === "es";
  test(`${locale}: a closure with guidance 1 lasts until inspections finish`, () => {
    const html = statusHtml(locale, { reopening_guidance: 1 });
    assert.match(html, es ? /CERRADO/ : /CLOSED/);
    assert.match(html, /14:00 - 20:00/);
    assert.match(html, es ? /finalicen las inspecciones/ : /inspections are complete/);
    assert.doesNotMatch(html, /Previsión de apertura|Expected to open at/);
  });

  test(`${locale}: guidance 2 includes Madrid's observations in the original language`, () => {
    const html = statusHtml(locale, { reopening_guidance: 2, observations: "Acceso <norte> cerrado" });
    assert.match(html, es ? /Consulta las observaciones/ : /See Madrid’s observations/);
    assert.match(html, /lang="es">Acceso &lt;norte&gt; cerrado/);
  });

  test(`${locale}: guidance 2 explains when Madrid supplies no observations`, () => {
    for (const observations of [null, "   "]) {
      const html = statusHtml(locale, { reopening_guidance: 2, observations });
      assert.match(html, es ? /no se han facilitado/ : /none were provided/);
      assert.doesNotMatch(html, /Consulta las observaciones|See Madrid’s observations/);
    }
  });

  test(`${locale}: restrictions include incident hours, incident date and observations without guidance`, () => {
    const html = statusHtml(locale, { code: 3, status: "open", observations: "Zona vallada" });
    assert.match(html, es ? /Horario de la incidencia.*14:00 - 20:00/ : /Incident hours.*14:00 - 20:00/);
    assert.match(html, es ? /Fecha de la incidencia.*13\/08\/2026/ : /Incident date.*13\/08\/2026/);
    assert.match(html, /Zona vallada/);
    assert.doesNotMatch(html, /reabrir|reapertura|reopen/i);
  });

  test(`${locale}: the last successful check uses the Madrid date and time on a Pacific device`, (t) => {
    const original = process.env.TZ;
    t.after(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });
    process.env.TZ = "America/Los_Angeles";
    const html = statusHtml(locale, {});
    assert.match(html, es ? /Última comprobación.*15\/08\/2026.*00:15/ : /Last successful check.*15\/08\/2026.*00:15/);
    assert.match(html, /<time dateTime="2026-08-14T22:15:00.000Z"/i);
    assert.doesNotMatch(html, /Official status as of|Estado oficial desde/);
  });
}
