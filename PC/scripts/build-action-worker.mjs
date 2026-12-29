import { build } from "esbuild";
await build({
  entryPoints: ["src/lib/action-worker.ts"],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  outfile: "src/lib/action-worker-bundle.js",
  minify: true,
});
