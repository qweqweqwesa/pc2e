import { readFileSync } from "node:fs";
import path from "node:path";

function cargoPackageVersion(toml) {
  const packageSection = toml.match(/^\[package\]\s*\r?\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m);
  const version = packageSection?.[1].match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  if (!version) throw new Error("Could not read [package] version in src-tauri/Cargo.toml.");
  return version;
}

// Prevent a source update being shipped as an installer with an old version label.
export function verifyReleaseVersions(root) {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const tauri = JSON.parse(readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  const rust = readFileSync(path.join(root, "src-tauri", "Cargo.toml"), "utf8");
  const versions = {
    package: pkg.version,
    tauri: tauri.version,
    cargo: cargoPackageVersion(rust),
  };
  if (Object.values(versions).some((version) => version !== versions.tauri)) {
    throw new Error(
      `PC release version mismatch: package.json=${versions.package}, tauri.conf.json=${versions.tauri}, src-tauri/Cargo.toml=${versions.cargo}. Set all three to the new release version.`,
    );
  }
  return { version: versions.tauri };
}
