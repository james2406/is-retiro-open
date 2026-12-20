import template from "../dist/index.html?raw";
import { servePage } from "../src/entry-server";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Locale } from "../src/i18n";

export function page(locale: Locale, localOrigin?: string) {
  return (req: IncomingMessage, res: ServerResponse) =>
    servePage(req, res, locale, template, localOrigin);
}
