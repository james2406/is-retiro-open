import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "dev-park-status",
      configureServer(server) {
        server.middlewares.use("/api/status", async (req, res, next) => {
          try {
            const { default: status } = await server.ssrLoadModule("/api/status.ts");
            await status(req, res);
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
  define: {
    "import.meta.env.VITE_VERCEL_ENV": JSON.stringify(process.env.VERCEL_ENV ?? ""),
  },
  build: {
    rollupOptions: {
      input: {
        main: "./index.html",
      },
    },
  },
  ssr: {
    // Bundle these dependencies in the SSR build (required for SSR compatibility)
    noExternal: ["lucide-react"],
  },
});
