import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { noteOcrAssets } from "./scripts/note-ocr-assets.mjs";

export default defineConfig({
  plugins: [react(), noteOcrAssets()],
  base: "./",
  clearScreen: false,
  assetsInclude: ["**/*.bcmap", "**/*.pfb", "**/*.wasm"],
  server: { port: 1420, strictPort: true },
  build: {
    target: "es2022",
    cssCodeSplit: true,
    // Keep lazy imports as split points. Forcing whole feature directories
    // into chunks creates a cycle between the editor and its TipTap base.
    modulePreload: false,
  },
});
