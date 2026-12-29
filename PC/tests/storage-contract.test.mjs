import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  verifyStorageMetadata,
  checkStorageContract,
} from "../scripts/storage-contract.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
function metadata() {
  return {
    packages: [
      {
        id: "app-id",
        name: "archive-desktop",
        manifest_path: path.join(root, "src-tauri", "Cargo.toml"),
      },
      {
        id: "core-id",
        name: "archive-core",
        version: "0.2.0",
        manifest_path: path.join(root, "crates", "archive-core", "Cargo.toml"),
      },
    ],
    resolve: {
      root: "app-id",
      nodes: [
        { id: "app-id", deps: [{ name: "archive_core", pkg: "core-id" }] },
        { id: "core-id", features: ["desktop-storage-v2"] },
      ],
    },
  };
}
test("resolved dependency edge selects the expected core API version and exact local path", () => {
  const result = verifyStorageMetadata(root, metadata());
  assert.equal(result.version, "0.2.0");
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  const manifest = readFileSync(
    path.join(root, "src-tauri", "Cargo.toml"),
    "utf8",
  );
  assert.match(
    manifest,
    /archive-core\s*=\s*\{[^\n]*version\s*=\s*"=0.2.0"[^\n]*desktop-storage-v2/,
  );
  const lock = readFileSync(
    path.join(root, "crates", "archive-core", "Cargo.lock"),
    "utf8",
  );
  assert.ok(lock.replace(/\r\n/g, '\n').includes('name = "archive-core"\nversion = "0.2.0"'));
});
test("old versions, wrong paths, missing features and misleading same-named unused packages fail before compilation", () => {
  for (const mutate of [
    (m) => (m.packages[1].version = "0.1.0"),
    (m) =>
      (m.packages[1].manifest_path = path.join(
        root,
        "crates",
        "archive-media",
        "Cargo.toml",
      )),
    (m) => (m.resolve.nodes[1].features = []),
    (m) => (m.resolve.nodes[0].deps[0].pkg = "unresolved-id"),
    (m) => (m.packages[0].manifest_path = m.packages[1].manifest_path),
  ]) {
    const m = metadata();
    mutate(m);
    assert.throws(() => verifyStorageMetadata(root, m));
  }
});
test("preflight requires the exact integration target with the desktop feature and cannot swallow compile failures", async () => {
  const calls = [];
  const probe = async (command, args) => {
    assert.equal(command, "cargo");
    assert.ok(args.includes("--offline"));
    assert.ok(!args.includes("--no-deps"));
    return JSON.stringify(metadata());
  };
  await checkStorageContract(root, probe, async (command, args) =>
    calls.push([command, args]),
  );
  assert.deepEqual(calls, [
    [
      "cargo",
      [
        "test",
        "--manifest-path",
        "crates/archive-core/Cargo.toml",
        "--test",
        "public_api",
        "--features",
        "desktop-storage-v2",
        "--locked",
        "--",
        "--nocapture",
      ],
    ],
  ]);
  await assert.rejects(
    checkStorageContract(root, probe, async () => {
      throw Error("public API compile failure");
    }),
    /public API compile failure/,
  );
  const bad = metadata();
  bad.packages[1].version = "0.1.0";
  let ran = false;
  await assert.rejects(
    checkStorageContract(
      root,
      async () => JSON.stringify(bad),
      async () => {
        ran = true;
      },
    ),
  );
  assert.equal(ran, false);
  const pkg = JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
  assert.match(pkg.scripts["desktop:build"],/--locked/);
  const workflow=readFileSync(new URL("../../.github/workflows/windows.yml",import.meta.url),"utf8");
  assert.ok(workflow.includes("npm run desktop:build"));
  assert.ok(workflow.indexOf("create-installer.ps1")>workflow.indexOf("npm run desktop:build"));
});
