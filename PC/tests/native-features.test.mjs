import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("../src/lib/native-features.ts", import.meta.url))],
  bundle: true,
  write: false,
  format: "esm",
  plugins: [{
    name: "installed-app-bridge",
    setup(builder) {
      builder.onResolve({ filter: /^\.\/desktop$|^@tauri-apps\/api\/core$/ },
        ({ path }) => ({ path, namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
        contents: path === "./desktop"
          ? "export const isDesktop = true;"
          : "export const invoke = (...args) => globalThis.__archiveFeaturesInvoke(...args);",
      }));
    },
  }],
});
const { journalStatusChange, notePinTarget } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64")
);

test("installed PC uses Rust results for journal status and note pinning", async () => {
  globalThis.__archiveFeaturesInvoke = async (command, args) => {
    if (command === "core_note_pin_target") {
      assert.deepEqual(args, { total: 2, pinned: 1 });
      return false;
    }
    assert.equal(command, "core_journal_completion");
    assert.equal(args.wasCompleted, false);
    assert.equal(args.isCompleted, true);
    assert.equal(args.hasDate, false);
    assert.equal(args.startDay, 20261109);
    assert.equal(typeof args.today, "number");
    return 0;
  };
  try {
    assert.deepEqual(
      await journalStatusChange({ status: "active", startDate: "2026-11-09", completedDate: "" }, "completed"),
      { status: "completed", completedDate: "" },
    );
    assert.equal(await notePinTarget(2, 1), false);
  } finally {
    delete globalThis.__archiveFeaturesInvoke;
  }
});
