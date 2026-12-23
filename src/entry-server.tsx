import type { IncomingMessage, ServerResponse } from "node:http";
import { renderToString } from "react-dom/server";
import App, { type AppProps } from "./App";
import { Providers } from "./components/Providers";
import type { Locale } from "./i18n";
import { pageMetadata, serializeForScript, SITE_URL } from "./pageMetadata";
import { fetchRetiroStatus } from "./utils/madridApi";
import { resolvePrimaryStatus } from "./utils/primaryStatus";
import { resolveParkHours } from "./utils/parkHours";

export async function servePage(
  req: IncomingMessage,
  res: ServerResponse,
  locale: Locale,
  template: string,
  localOrigin?: string,
) {
  const requestReceivedAt = Date.now();
  // Only a trusted deployment URL may receive preview credentials. Never use
  // the incoming Host, cookies or forwarded headers for the status request.
  const preview = !localOrigin && process.env.VERCEL_ENV === "preview";
  const siteOrigin = preview ? `https://${process.env.VERCEL_URL}` : SITE_URL;
  const secret = preview && process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const url = localOrigin || preview ? new URL(req.url ?? "/", SITE_URL) : undefined;
  const time = url?.searchParams.get("time");
  const fixedHours = time === "day" || time === "night";
  const timing = { requestReceivedAt, renderedAt: Date.now() };
  const now = new Date(timing.renderedAt);
  if (fixedHours) now.setUTCHours(time === "day" ? 12 : 1);
  const initialHours = resolveParkHours(now);
  const initialData = initialHours.state === "closed_for_night" ? null : await fetchRetiroStatus({
    origin: localOrigin ?? siteOrigin,
    headers: secret ? { "x-vercel-protection-bypass": secret } : undefined,
    search: url?.search,
  }).catch(() => null);

  const props: AppProps = { initialData, locale, initialHours, fixedHours, timing };
  const markup = renderToString(<Providers><App {...props} /></Providers>);
  const { theme } = resolvePrimaryStatus(initialData?.code, initialHours.state);
  const html = pageMetadata(template, initialData, locale, initialHours, siteOrigin)
    .replaceAll("__THEME__", theme.bgColor)
    .replace("<!--app-data-->", () => `<script>window.__INITIAL_PAGE__=${serializeForScript(props)};
      window.__INITIAL_PAGE__.timing.parsedAt=performance.now();
      window.__INITIAL_PAGE__.timing.loadedAt=Date.now()</script>`)
    .replace("<!--app-html-->", () => markup);

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(req.method === "HEAD" ? undefined : html);
}
