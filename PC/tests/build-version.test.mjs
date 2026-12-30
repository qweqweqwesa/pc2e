import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyReleaseVersions } from "../scripts/build-version.mjs";

const source = fileURLToPath(new URL("../", import.meta.url));

test("real source versions are equal before producing a PC installer", () => {
  const packageVersion = JSON.parse(readFileSync(path.join(source, "package.json"), "utf8")).version;
  assert.equal(verifyReleaseVersions(source).version, packageVersion);
});

test("a stale Tauri or Cargo version fails before producing an installer", () => {
  const temp = mkdtempSync(path.join(tmpdir(), "archive-release-check-"));
  try {
    mkdirSync(path.join(temp, "src-tauri"));
    for (const filename of ["package.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml"]) {
      copyFileSync(path.join(source, filename), path.join(temp, filename));
    }
    const tauri = path.join(temp, "src-tauri/tauri.conf.json");
    const tauriConfig = JSON.parse(readFileSync(tauri, "utf8"));
    tauriConfig.version = "999.999.999";
    writeFileSync(tauri, JSON.stringify(tauriConfig));
    assert.throws(() => verifyReleaseVersions(temp), /version mismatch/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
