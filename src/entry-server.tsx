import type { IncomingMessage, ServerResponse } from "node:http";
import { renderToString } from "react-dom/server";
import App, { type AppProps } from "./App";
import { Providers } from "./components/Providers";
import type { Locale } from "./i18n";
import { pageMetadata, serializeForScript, SITE_URL } from "./pageMetadata";
import { resolvePrimaryStatus } from "./utils/primaryStatus";
import { resolveParkHours } from "./utils/parkHours";

function parkSimulation(params: URLSearchParams) {
  const mock = params.get("mock");
  const code = params.get("code");
  if (mock === "unavailable") return "unavailable";
  if (code !== null) return /^[1-7]$/.test(code) ? Number(code) : "unavailable";
  if (mock === "true") return "random";
}

export async function servePage(
  req: IncomingMessage,
  res: ServerResponse,
  locale: Locale,
  template: string,
  localOrigin?: string,
) {
  const requestReceivedAt = Date.now();
  const preview = !localOrigin && process.env.VERCEL_ENV === "preview";
  const siteOrigin = preview ? `https://${process.env.VERCEL_URL}` : SITE_URL;
  const url = localOrigin || preview ? new URL(req.url ?? "/", SITE_URL) : undefined;
  const simulation = url && parkSimulation(url.searchParams);
  const time = url?.searchParams.get("time");
  const fixedHours = time === "day" || time === "night";
  const timing = { requestReceivedAt, renderedAt: Date.now() };
  const now = new Date(timing.renderedAt);
  if (fixedHours) now.setUTCHours(time === "day" ? 12 : 1);
  const initialHours = resolveParkHours(now);
  const props: AppProps = { simulation, locale, initialHours, fixedHours, timing };
  const markup = renderToString(<Providers><App {...props} /></Providers>);
  const { theme } = resolvePrimaryStatus(undefined, initialHours.state);
  const html = pageMetadata(template, locale, initialHours, siteOrigin)
    .replaceAll("__THEME__", theme.bgColor)
    .replace("<!--app-data-->", () => `<script>window.__INITIAL_PAGE__=${serializeForScript(props)};
      window.__INITIAL_PAGE__.timing.parsedAt=performance.now()</script>`)
    .replace("<!--app-html-->", () => markup);

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(req.method === "HEAD" ? undefined : html);
}
