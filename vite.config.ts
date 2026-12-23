import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, type PreviewServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import retiredStatus from "./api/status";
import vercel from "./vercel.json";

function localPages(server: ViteDevServer | PreviewServer) {
  server.middlewares.use(async (req, res, next) => {
    try {
      const url = req.url ?? "/";
      const { pathname, search } = new URL(url, "http://localhost");
      const redirect = vercel.redirects.find(rule => rule.source === pathname);
      if (redirect) {
        res.writeHead(redirect.permanent ? 308 : 307, { Location: redirect.destination + search });
        return res.end();
      }
      const destination = vercel.rewrites.find(rule => rule.source === pathname)?.destination ?? pathname;
      if (destination === "/api/status") return retiredStatus(req, res);
      if (pathname !== "/" && pathname !== "/en") return next();
      const locale = pathname === "/" ? "es" : "en";
      const { localAddress, localPort } = req.socket;
      const host = localAddress?.includes(":") ? `[${localAddress}]` : localAddress;
      const origin = `http://${host}:${localPort}`;
      if ("ssrLoadModule" in server) {
        const { servePage } = await server.ssrLoadModule("/src/entry-server.tsx");
        const template = await server.transformIndexHtml(url, await readFile("index.html", "utf8"));
        await servePage(req, res, locale, template, origin);
      } else {
        const { default: renderer } = await import(pathToFileURL(resolve("dist-ssr/page.cjs")).href);
        await renderer.page(locale, origin)(req, res);
      }
    } catch (error) {
      next(error);
    }
  });
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "local-park-pages",
      configureServer: localPages,
      configurePreviewServer: localPages,
    },
  ],
  define: {
    "import.meta.env.VITE_VERCEL_ENV": JSON.stringify(process.env.VERCEL_ENV ?? ""),
  },
  ssr: { noExternal: ["lucide-react"] },
});
