import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import App from "../App";
import { Providers } from "./Providers";

for (const [locale, headline, hours, link] of [
  ["es", "Estado no disponible", "Horario habitual", "Ver web oficial"],
  ["en", "Status unavailable", "Regular hours", "Check official site"],
] as const) {
  test(`${locale}: unavailable HTML announces no status and still provides hours and the official link`, () => {
    const html = renderToStaticMarkup(createElement(Providers, {
      children: createElement(App, { initialData: null, initialLocale: locale }),
    }));
    assert.match(html, new RegExp(`role="status"[^]*<h1[^>]*>${headline}</h1>`));
    assert.match(html, new RegExp(`${hours}: 06:00 – (22|00):00`));
    assert.match(html, new RegExp(`href="https://www.madrid.es/portales/[^"]+"[^>]*>${link}</a>`));
    assert.doesNotMatch(html, /<time|ABIERTO|CERRADO|OPEN|CLOSED/);
  });
}
