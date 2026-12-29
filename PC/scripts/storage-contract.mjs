import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
function samePath(a, b) {
  const normalize = (p) => realpathSync(p).replaceAll("\\", "/");
  const x = normalize(a),
    y = normalize(b);
  return process.platform === "win32"
    ? x.toLowerCase() === y.toLowerCase()
    : x === y;
}
export function verifyStorageMetadata(root, metadata) {
  const expected = path.join(root, "crates", "archive-core", "Cargo.toml");
  const app = metadata.packages?.find((p) => p.id === metadata.resolve?.root);
  if (
    !app ||
    !samePath(app.manifest_path, path.join(root, "src-tauri", "Cargo.toml"))
  )
    throw Error("Cargo 앱 manifest 경로를 확인할 수 없습니다.");
  const appNode = metadata.resolve.nodes.find((n) => n.id === app.id);
  const dependency = appNode?.deps?.find((d) => d.name === "archive_core");
  const core = metadata.packages.find((p) => p.id === dependency?.pkg);
  if (
    !core ||
    core.name !== "archive-core" ||
    core.version !== "0.2.0" ||
    !samePath(core.manifest_path, expected)
  )
    throw Error(
      "앱이 현재 소스의 archive-core 0.2.0을 참조하지 않습니다. 코어 연결 경로가 다릅니다.",
    );
  const coreNode = metadata.resolve.nodes.find((n) => n.id === core.id);
  if (!coreNode?.features?.includes("desktop-storage-v2"))
    throw Error("코어 desktop-storage-v2 기능이 연결되지 않았습니다.");
  const source = readFileSync(
    path.join(root, "crates", "archive-core", "src", "lib.rs"),
    "utf8",
  );
  for (const method of ["add_initial_journals", "sync_quarantine"])
    if (!source.includes(`pub fn ${method}(`))
      throw Error(`선택한 코어 소스에 ${method} API가 없습니다.`);
  if (!source.includes("pub const DESKTOP_STORAGE_API_VERSION: u32 = 2;"))
    throw Error("코어 API 버전 표식이 다릅니다.");
  return {
    version: core.version,
    manifest: core.manifest_path,
    sha256: createHash("sha256").update(source).digest("hex"),
  };
}
export async function checkStorageContract(root, probe, run, say = () => {}) {
  const target = process.env.CARGO_BUILD_TARGET || "x86_64-pc-windows-msvc";
  const args=["metadata","--manifest-path","src-tauri/Cargo.toml","--format-version","1","--locked","--filter-platform",target];
  let raw;
  try { raw=await probe("cargo",[...args,"--offline"]); }
  catch (error) {
    if(!/offline|failed to download|not found in registry/i.test(error.diagnostics||String(error))) throw error;
    say("저장소 검사에 필요한 패키지가 없어 네트워크를 허용하고 다시 확인합니다.");
    raw=await probe("cargo",[...args,"--config","net.offline=false"]);
  }
  const metadata=JSON.parse(raw);
  const result = verifyStorageMetadata(root, metadata);
  say(
    `코어 연결 확인: ${result.manifest} · v${result.version} · SHA256 ${result.sha256}`,
  );
  // The exact integration target is required; a missing/old test cannot silently be skipped.
  await run("cargo", [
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
  ]);
  return result;
}
