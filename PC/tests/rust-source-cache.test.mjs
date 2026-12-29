import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ensureRustSources,
  rustSourceInputs,
} from "../scripts/rust-source-cache.mjs";
async function context() {
  const root = mkdtempSync(path.join(tmpdir(), "archive-source-content-"));
  for (const name of ["archive-core", "archive-media"]) {
    const dir = path.join(root, "crates", name);
    mkdirSync(path.join(dir, "src"), { recursive: true });
    writeFileSync(
      path.join(dir, "Cargo.toml"),
      `[package]\nname="${name}"\nversion="0.1.0"\n`,
    );
    writeFileSync(path.join(dir, "src", "lib.rs"), "pub fn old() {}");
  }
  mkdirSync(path.join(root, "src-tauri", "src"), { recursive: true });
  writeFileSync(
    path.join(root, "src-tauri", "Cargo.toml"),
    '[package]\nname="archive-desktop"\nversion="1.0.0"\n',
  );
  writeFileSync(path.join(root, "src-tauri", "src", "lib.rs"), "fn main() {}");
  return {
    root,
    cache: path.join(root, "cache"),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}
test("first use invalidates only named local packages; identical source reuses cache without cargo clean", async () => {
  const f = await context(),
    calls = [];
  try {
    const run = async (command, args) => calls.push([command, args]);
    assert.deepEqual(await ensureRustSources(f.root, f.cache, run), [
      "archive-core",
      "archive-desktop",
      "archive-media",
    ]);
    assert.deepEqual(calls[0], [
      "cargo",
      [
        "clean",
        "--manifest-path",
        "src-tauri/Cargo.toml",
        "--locked",
        "--offline",
        "--package",
        "archive-core",
        "--package",
        "archive-desktop",
        "--package",
        "archive-media",
      ],
    ]);
    assert.deepEqual(await ensureRustSources(f.root, f.cache, run), []);
    assert.equal(calls.length, 1);
  } finally {
    f.dispose();
  }
});
test("a same-size source edit with an old timestamp invalidates core and its app, but not unrelated local modules", async () => {
  const f = await context();
  try {
    await ensureRustSources(f.root, f.cache, async () => {});
    const file = path.join(f.root, "crates", "archive-core", "src", "lib.rs");
    writeFileSync(file, "pub fn new() {}");
    utimesSync(file, new Date(0), new Date(0));
    assert.deepEqual(await ensureRustSources(f.root, f.cache, async () => {}), [
      "archive-core",
      "archive-desktop",
    ]);
    utimesSync(file, new Date(), new Date());
    assert.deepEqual(
      await ensureRustSources(f.root, f.cache, async () => {}),
      [],
    );
    writeFileSync(
      path.join(f.root, "crates", "archive-core", "src", "schema.sql"),
      "new SQL",
    );
    assert.deepEqual(await ensureRustSources(f.root, f.cache, async () => {}), [
      "archive-core",
      "archive-desktop",
    ]);
  } finally {
    f.dispose();
  }
});
test("failed package cleanup cannot advance the content stamp or silently reuse the old core", async () => {
  const f = await context();
  try {
    const stamp = path.join(f.cache, "rust-source-content.json");
    await assert.rejects(
      ensureRustSources(f.root, f.cache, async () => {
        throw Error("locked cache");
      }),
      /locked cache/,
    );
    assert.equal(existsSync(stamp), false);
    await ensureRustSources(f.root, f.cache, async () => {});
    const prior = readFileSync(stamp, "utf8");
    writeFileSync(
      path.join(f.root, "crates", "archive-core", "src", "lib.rs"),
      "pub fn changed() {}",
    );
    await assert.rejects(
      ensureRustSources(f.root, f.cache, async () => {
        throw Error("locked cache");
      }),
    );
    assert.equal(readFileSync(stamp, "utf8"), prior);
    assert.deepEqual(await ensureRustSources(f.root, f.cache, async () => {}), [
      "archive-core",
      "archive-desktop",
    ]);
  } finally {
    f.dispose();
  }
});
test("lockfile and target artifacts do not cause source rebuild loops; embedded journal changes rebuild the app", async () => {
  const f = await context();
  try {
    const first = rustSourceInputs(f.root);
    writeFileSync(
      path.join(f.root, "crates", "archive-core", "Cargo.lock"),
      "lock",
    );
    mkdirSync(path.join(f.root, "crates", "archive-core", "target"));
    writeFileSync(
      path.join(f.root, "crates", "archive-core", "target", "cache"),
      "generated",
    );
    assert.deepEqual(rustSourceInputs(f.root), first);
    await ensureRustSources(f.root, f.cache, async () => {});
    mkdirSync(path.join(f.root, "src", "data"), { recursive: true });
    writeFileSync(
      path.join(f.root, "src", "data", "journal-initial.json"),
      "{}",
    );
    assert.deepEqual(await ensureRustSources(f.root, f.cache, async () => {}), [
      "archive-desktop",
    ]);
  } finally {
    f.dispose();
  }
});
test("desktop links the packaged core; required public APIs and the integration compile target are shipped", () => {
  const cargo = readFileSync(
    new URL("../src-tauri/Cargo.toml", import.meta.url),
    "utf8",
  );
  assert.match(
    cargo,
    /archive-core\s*=\s*\{\s*path\s*=\s*"\.\.\/crates\/archive-core"/,
  );
  const source = readFileSync(
    new URL("../crates/archive-core/src/lib.rs", import.meta.url),
    "utf8",
  ).split("#[cfg(test)]")[0];
  const probe = readFileSync(
    new URL("../crates/archive-core/tests/public_api.rs", import.meta.url),
    "utf8",
  );
  for (const name of ["add_initial_journals", "sync_quarantine"]) {
    assert.ok(source.includes(`pub fn ${name}(`));
    assert.ok(probe.includes(`db.${name}(`));
  }
  const pkg = JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
  assert.match(pkg.scripts["desktop:build"],/--locked/);
  const workflow=readFileSync(new URL("../../.github/workflows/windows.yml",import.meta.url),"utf8");
  assert.ok(workflow.includes("npm run desktop:build"));
  assert.ok(workflow.indexOf("create-installer.ps1")>workflow.indexOf("npm run desktop:build"));
});
