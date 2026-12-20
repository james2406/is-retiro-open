import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

// Embed Vite's hashed asset URLs and all runtime dependencies in one private
// Node bundle. No static index may take precedence over the page functions.
await build({
  entryPoints: ["scripts/page.ts"],
  bundle: true,
  platform: "node",
  outfile: "dist-ssr/page.cjs",
  loader: { ".html": "text" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" },
});
await rm("dist/index.html");

const manifest = JSON.parse(await readFile("dist/manifest.webmanifest", "utf8"));
await mkdir("dist/en", { recursive: true });
for (const [path, name] of [["/", "¿Retiro Abierto?"], ["/en/", "Is Retiro Open?"]]) {
  await writeFile(`dist${path}manifest.webmanifest`, JSON.stringify({
    ...manifest, name, short_name: name, start_url: path === "/" ? "/" : "/en",
  }));
}
