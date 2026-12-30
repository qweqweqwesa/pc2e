import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

const bundle = await build({
  entryPoints: ["src/modules/Home.tsx"],
  platform: "node",
  format: "cjs",
  bundle: true,
  write: false,
  jsx: "automatic",
  loader: { ".css": "empty" },
  external: ["react", "react/jsx-runtime"],
  define: { "import.meta.env": "{}" },
});
const component = { exports: {} };
new Function("module", "exports", "require", bundle.outputFiles[0].text)(
  component,
  component.exports,
  createRequire(import.meta.url),
);
const { Home, titles } = component.exports;
function render(desktop) {
  return renderToStaticMarkup(
    createElement(Home, {
      desktop,
      order: Object.keys(titles),
      hidden: ["notes"],
      open: () => {},
    }),
  );
}
test("Windows Home keeps every destination, including hidden modules and maintenance", () => {
  const html = render(true);
  for (const label of [
    ...Object.values(titles),
    "팩 관리",
    "모듈 관리",
    "앱 업데이트 및 복구",
    "새 메모",
    "통합 검색",
    "사이드바에서 숨김",
  ])
    assert.ok(html.includes(label), label);
  assert.equal(
    (html.match(/data-module=/g) || []).length,
    Object.keys(titles).length,
  );
});
test("Web Home omits native-only operations", () => {
  const html = render(false);
  assert.doesNotMatch(html, /팩 관리|앱 업데이트 및 복구|파일 전송|드라이브/);
  assert.match(html, /모듈 관리/);
});
