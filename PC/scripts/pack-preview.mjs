import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, basename } from "node:path";
import { build } from "esbuild";
const root = resolve(import.meta.dirname, "..");
const dist = resolve(root, "dist");
let html = readFileSync(resolve(dist, "index.html"), "utf8");
const jsPath = html.match(/<script[^>]+src="([^"]+)"[^>]*><\/script>/)?.[1];
const cssPath = html.match(/<link[^>]+href="([^"]+\.css)"[^>]*>/)?.[1];
if (!jsPath || !cssPath) throw new Error("Run npm run build first.");
const bundled = await build({
  entryPoints: [resolve(dist, jsPath)],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
});
const js = bundled.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
let css = readFileSync(resolve(dist, cssPath), "utf8");
css = css.replace(/url\(([^)]+)\)/g, (match, input) => {
  const file = resolve(dist, "assets", basename(input.replace(/["']/g, "")));
  if (!existsSync(file)) throw new Error(`Missing preview asset: ${file}`);
  const mime = file.endsWith(".otf")
    ? "font/otf"
    : file.endsWith(".jpeg")
      ? "image/jpeg"
      : "application/octet-stream";
  return `url(data:${mime};base64,${readFileSync(file).toString("base64")})`;
});
html = html.replace(
  /<script[^>]+src="[^"]+"[^>]*><\/script>/,
  () => `<script type="module">${js}</script>`,
);
html = html.replace(
  /<link[^>]+href="[^"]+\.css"[^>]*>/,
  () => `<style>${css}</style>`,
);
const output = resolve(root, "Archive-2.0-Preview.html");
writeFileSync(output, html);
console.log(output);
